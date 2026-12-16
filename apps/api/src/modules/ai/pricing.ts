/**
 * Preço por milhão de tokens, em CENTAVOS de dólar — conferir a tabela oficial
 * (anthropic.com/pricing) antes de editar quando o valor mudar. O custo de cada
 * chamada é calculado e gravado no momento em que ela acontece (ver usage-log.ts),
 * nunca recalculado depois — mudar aqui só afeta chamadas futuras.
 *
 * Casado por substring do nome do modelo (não por string exata) pra sobreviver
 * a troca de versão (ex.: "claude-haiku-4-5" → "claude-haiku-5") sem precisar
 * editar esta tabela toda vez — só quando o PREÇO mudar de verdade.
 */
interface ModelPricing {
  inputPerMTokCents: number;
  outputPerMTokCents: number;
  cachedInputPerMTokCents: number;
}

const PRICING_TABLE: { match: (model: string) => boolean; pricing: ModelPricing }[] = [
  // Os mais específicos primeiro. Haiku 5.5: preço de prompt até 100 mil tokens (o bot fica bem abaixo).
  { match: (m) => m.includes("haiku-5-5"), pricing: { inputPerMTokCents: 10, outputPerMTokCents: 50, cachedInputPerMTokCents: 1 } },
  { match: (m) => m.includes("haiku"), pricing: { inputPerMTokCents: 100, outputPerMTokCents: 500, cachedInputPerMTokCents: 10 } },
  // Sonnet 5.5: mesmo preço de entrada/saída do Sonnet 5, mas a leitura de cache custa metade (0,05x da entrada).
  { match: (m) => m.includes("sonnet-5-5"), pricing: { inputPerMTokCents: 200, outputPerMTokCents: 1000, cachedInputPerMTokCents: 10 } },
  { match: (m) => m === "claude-sonnet-5", pricing: { inputPerMTokCents: 200, outputPerMTokCents: 1000, cachedInputPerMTokCents: 20 } },
  { match: (m) => m.includes("sonnet"), pricing: { inputPerMTokCents: 300, outputPerMTokCents: 1500, cachedInputPerMTokCents: 30 } },
  { match: (m) => m.includes("opus"), pricing: { inputPerMTokCents: 1500, outputPerMTokCents: 7500, cachedInputPerMTokCents: 150 } },
];

function pricingFor(model: string): ModelPricing | null {
  return PRICING_TABLE.find((p) => p.match(model))?.pricing ?? null;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens?: number;
  /** Parte de cacheCreationInputTokens escrita no cache de 1 HORA (custa 2x o input; o de 5 min custa 1,25x). */
  cacheCreation1hInputTokens?: number;
  cacheReadInputTokens?: number;
}

/**
 * Custo estimado em centavos de dólar. `inputTokens` já vem SEM os tokens de
 * cache (a API devolve os três separados — ver doc do SDK); escrita de cache
 * custa ~25% a mais que input normal, leitura de cache custa a fração reduzida
 * da tabela. Devolve null (e loga um aviso) se o modelo não está na tabela —
 * melhor não gravar um custo inventado do que gravar um número errado.
 */
export function estimateCostCents(model: string, usage: TokenUsage): number | null {
  const micros = estimateCostMicros(model, usage);
  return micros === null ? null : Math.round(micros / MICROS_PER_CENT);
}

/** 1 centavo de dólar = 10.000 micro-dólares (milionésimos de dólar). */
export const MICROS_PER_CENT = 10_000;

/**
 * Mesmo cálculo em micro-dólares (milionésimos de dólar). Existe porque uma
 * chamada do Haiku 5.5 custa menos de meio centavo e arredondava pra zero em
 * centavos inteiros — somando o dia inteiro, o custo real sumia do relatório.
 */
export function estimateCostMicros(model: string, usage: TokenUsage): number | null {
  const pricing = pricingFor(model);
  if (!pricing) {
    console.warn(`[ai/pricing] modelo desconhecido na tabela de preço, custo não calculado: ${model}`);
    return null;
  }
  const cacheCreation1h = Math.min(usage.cacheCreation1hInputTokens ?? 0, usage.cacheCreationInputTokens ?? 0);
  const cacheCreation5m = (usage.cacheCreationInputTokens ?? 0) - cacheCreation1h;
  const cacheRead = usage.cacheReadInputTokens ?? 0;
  const cost =
    (usage.inputTokens / 1_000_000) * pricing.inputPerMTokCents +
    (cacheCreation5m / 1_000_000) * pricing.inputPerMTokCents * 1.25 +
    (cacheCreation1h / 1_000_000) * pricing.inputPerMTokCents * 2 +
    (cacheRead / 1_000_000) * pricing.cachedInputPerMTokCents +
    (usage.outputTokens / 1_000_000) * pricing.outputPerMTokCents;
  return Math.round(cost * MICROS_PER_CENT);
}
