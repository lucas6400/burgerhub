export function brl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Número nacional brasileiro válido: DDD (11–99) + 8 dígitos fixo/antigo, ou + 9 dígitos começando em 9 (celular). */
function isBrazilianNational(d: string): boolean {
  if (!/^[1-9][1-9]/.test(d)) return false;
  return d.length === 10 || (d.length === 11 && d[2] === "9");
}

type ParsedPhone = { kind: "br"; national: string } | { kind: "intl"; digits: string };

/**
 * Separa telefone brasileiro (DDD + número, com ou sem o 55) de estrangeiro. Os telefones guardados vêm de
 * dois jeitos — do cardápio sem o 55, do WhatsApp com o 55 (ou com o DDI de outro país) —, então decidir pelo
 * tamanho e pela forma evita tanto cortar o 55 errado quanto "abrasileirar" um número de fora.
 */
function parsePhone(value: string): ParsedPhone | null {
  const raw = value.replace(/\D/g, "");
  if (!raw) return null;
  if (isBrazilianNational(raw)) return { kind: "br", national: raw };
  if (raw.startsWith("55") && isBrazilianNational(raw.slice(2))) return { kind: "br", national: raw.slice(2) };
  return { kind: "intl", digits: raw };
}

/**
 * Telefone pra EXIBIR (nunca pra digitar): mantém o DDI e formata direito — "+55 (63) 99999-9999" pro Brasil,
 * "+<dígitos>" pra número estrangeiro. O formatPhoneBR serve só pra máscara de campo (corta em 11 dígitos, então
 * num número com 55 o DDD virava "(55)").
 */
export function formatPhoneDisplay(value: string): string {
  const p = parsePhone(value);
  if (!p) return "";
  if (p.kind === "intl") return `+${p.digits}`;
  const n = p.national;
  return n.length === 11 ? `+55 (${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : `+55 (${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
}

/** Só os dígitos com DDI ("5563999999999"; estrangeiro fica como está) — base do wa.me e do tel:. */
export function phoneWithCountryCode(value: string): string {
  const p = parsePhone(value);
  if (!p) return "";
  return p.kind === "br" ? `55${p.national}` : p.digits;
}

/** Link "wa.me" pro WhatsApp pessoal/comercial do lojista — funciona mesmo sem a API oficial conectada. */
export function waLink(phone: string, text: string): string {
  return `https://wa.me/${phoneWithCountryCode(phone)}?text=${encodeURIComponent(text)}`;
}

/** Link "tel:" internacional (com +DDI) — discar um número com 55 colado no DDD sem o "+" falha em alguns aparelhos. */
export function telLink(phone: string): string {
  return `tel:+${phoneWithCountryCode(phone)}`;
}

export function parseBrl(value: string): number {
  const clean = value.replace(/[^\d,.-]/g, "").replace(".", "").replace(",", ".");
  return Math.round(parseFloat(clean || "0") * 100);
}

/**
 * Formata dígitos como telefone BR: (XX) XXXX-XXXX ou (XX) XXXXX-XXXX,
 * dependendo da quantidade digitada. Recebe qualquer string (com ou sem
 * máscara) e sempre re-deriva a partir dos dígitos — não trava o cursor
 * nem impede apagar/corrigir o DDD.
 */
export function formatPhoneBR(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7, 11)}`;
}

/** Formata dígitos como CNPJ: XX.XXX.XXX/XXXX-XX (aceita qualquer string, com ou sem máscara). */
export function formatCnpj(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 14);
  if (d.length <= 2) return d;
  if (d.length <= 5) return `${d.slice(0, 2)}.${d.slice(2)}`;
  if (d.length <= 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`;
  if (d.length <= 12) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/** Formata dígitos como CEP: XXXXX-XXX. Recebe qualquer string (com ou sem máscara). */
export function formatCep(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

export function formatDate(date: string | Date): string {
  return new Date(date).toLocaleDateString("pt-BR");
}

export function formatDateTime(date: string | Date): string {
  return new Date(date).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function timeAgo(date: string | Date): string {
  const diff = Date.now() - new Date(date).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return formatDate(date);
}

export function elapsedMinutes(date: string | Date): number {
  return Math.floor((Date.now() - new Date(date).getTime()) / 60000);
}

export const ORDER_STATUS_LABELS: Record<string, string> = {
  AWAITING_PAYMENT: "Aguardando pagamento",
  NEW: "Novo",
  PREPARING: "Preparando",
  FINISHING: "Finalizando",
  READY: "Pronto",
  OUT_FOR_DELIVERY: "Saiu p/ entrega",
  DELIVERED: "Entregue",
  SETTLED: "Conta fechada",
  CANCELED: "Cancelado",
};

export const PAYMENT_LABELS: Record<string, string> = {
  PIX: "Pix",
  CASH: "Dinheiro",
  CREDIT: "Crédito",
  DEBIT: "Débito",
  VR: "VR",
  VA: "VA",
  ONLINE: "Online",
};

export const ORDER_TYPE_LABELS: Record<string, string> = {
  DELIVERY: "Entrega",
  PICKUP: "Retirada",
  DINE_IN: "No local",
};

export const ROLE_LABELS: Record<string, string> = {
  ADMIN: "Administrador",
  MANAGER: "Gerente",
  CASHIER: "Caixa",
  ATTENDANT: "Atendente",
  DISPATCHER: "Despachante",
  KITCHEN: "Cozinha",
  COURIER: "Entregador",
};
