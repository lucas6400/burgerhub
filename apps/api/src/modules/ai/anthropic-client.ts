import { Anthropic } from "@anthropic-ai/sdk";
import { env } from "../../config/env.js";

/**
 * Client único da Anthropic, compartilhado por toda chamada de IA do projeto
 * (conversa do bot, reconhecimento de intenção, leitura de comprovante Pix) —
 * antes cada arquivo instanciava o seu próprio, com o mesmo código triplicado.
 */
let client: Anthropic | null = null;

export function getAnthropicClient(): Anthropic {
  // O padrão do SDK espera até 10 min por resposta e tenta 2x sozinho — numa queda da API o cliente
  // ficava minutos sem resposta. Chamadas que precisam de outro limite passam o próprio por requisição.
  if (!client) client = new Anthropic({ apiKey: env.anthropic.apiKey, maxRetries: 1, timeout: 45_000 });
  return client;
}

export const AI_MODEL_HAIKU = env.anthropic.modelHaiku;
export const AI_MODEL_SONNET = env.anthropic.modelSonnet;
export const AI_MODEL_EXECUTOR = env.anthropic.modelExecutor;

/**
 * Parâmetro `thinking` pra chamadas em que o raciocínio só gastaria tempo e tokens (decisão por ferramentas).
 * O Sonnet 5.5 recusa `{ type: "disabled" }` (erro 400) e já não pensa antes de responder quando o parâmetro
 * é omitido; os demais modelos (Haiku 5.5, Sonnet 5) precisam do "disabled" explícito.
 */
export function thinkingOffFor(model: string): { thinking?: { type: "disabled" } } {
  return model.includes("sonnet-5-5") ? {} : { thinking: { type: "disabled" } };
}
