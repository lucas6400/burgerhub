/**
 * Formas de pagamento que o bot aceita, conforme TenantSettings.paymentMethods (CSV, o mesmo do cardápio digital).
 * Sem isso o bot não sabia se a loja aceitava vale-refeição e jogava a pergunta pra equipe.
 */

export const BOT_PAYMENT_METHODS = ["PIX", "CASH", "CREDIT", "DEBIT", "VR", "VA"] as const;
export type BotPaymentMethod = (typeof BOT_PAYMENT_METHODS)[number];

const DEFAULT_ACCEPTED: BotPaymentMethod[] = ["PIX", "CASH", "CREDIT", "DEBIT"];

export const PAYMENT_LABEL: Record<string, string> = {
  PIX: "Pix",
  CASH: "dinheiro",
  CREDIT: "cartão de crédito",
  DEBIT: "cartão de débito",
  VR: "vale-refeição",
  VA: "vale-alimentação",
};

const SHORT_LABEL: Record<BotPaymentMethod, string> = {
  PIX: "*Pix*",
  CASH: "*dinheiro*",
  CREDIT: "*crédito*",
  DEBIT: "*débito*",
  VR: "*vale-refeição*",
  VA: "*vale-alimentação*",
};

export function acceptedPayments(csv: string | null | undefined): BotPaymentMethod[] {
  const wanted = new Set((csv ?? "").split(",").map((s) => s.trim().toUpperCase()));
  const list = BOT_PAYMENT_METHODS.filter((m) => wanted.has(m));
  return list.length > 0 ? list : DEFAULT_ACCEPTED;
}

/** Pago passando um cartão na maquininha (crédito, débito e os vales). */
export const isCardPayment = (method: string | undefined): boolean => method === "CREDIT" || method === "DEBIT" || method === "VR" || method === "VA";

const joinWithOr = (parts: string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} ou ${parts[parts.length - 1]}` : (parts[0] ?? ""));

/** "*Pix*, *dinheiro*, *crédito* ou *débito*" — pra perguntar a forma de pagamento. */
export const paymentOptionsText = (accepted: readonly BotPaymentMethod[]): string => joinWithOr(accepted.map((m) => SHORT_LABEL[m]));

const PAYMENT_PATTERNS: [BotPaymentMethod, RegExp][] = [
  ["VR", /\bvr\b|(vale|ticket|t[ií]quete|cart[aã]o)[\s-]*(de\s+)?refei[cç][aã]o/],
  ["VA", /(vale|ticket|t[ií]quete|cart[aã]o)[\s-]*(de\s+)?alimenta[cç][aã]o/],
  ["PIX", /\bpix\b/],
  ["DEBIT", /d[ée]bito/],
  ["CREDIT", /cr[ée]dito/],
  ["CASH", /dinheiro|esp[eé]cie/],
];

/** Forma de pagamento que o cliente escreveu — só se a loja aceita. */
export function extractPayment(text: string, accepted: readonly BotPaymentMethod[]): BotPaymentMethod | undefined {
  const lower = text.toLowerCase();
  const found = PAYMENT_PATTERNS.find(([, re]) => re.test(lower))?.[0];
  return found && accepted.includes(found) ? found : undefined;
}

/** Bloco de prompt com o que a loja aceita e o que não aceita. */
export function buildPaymentPolicyText(accepted: readonly BotPaymentMethod[]): string {
  const yes = accepted.map((m) => PAYMENT_LABEL[m]).join(", ");
  const no = BOT_PAYMENT_METHODS.filter((m) => !accepted.includes(m)).map((m) => PAYMENT_LABEL[m]);
  return `FORMAS DE PAGAMENTO DA LOJA: aceita ${yes}.${no.length > 0 ? ` NÃO aceita ${no.join(", ")}.` : ""} Se o cliente perguntar ou quiser pagar com algo que a loja não aceita, responda direto que não aceita e diga quais aceita — não diga que vai confirmar com a equipe nem chame ask_team por isso.`;
}
