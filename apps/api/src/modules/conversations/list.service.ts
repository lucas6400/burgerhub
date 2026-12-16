import { prisma } from "../../lib/prisma.js";

/** Quantas conversas a Central de Atendimento mostra. */
const LIST_LIMIT = 200;
/** A lista mostra uma linha só de prévia; não precisa trafegar a mensagem inteira. */
const PREVIEW_CHARS = 160;

interface LastMessageRow {
  phone: string;
  customerId: string;
  body: string;
  direction: string;
  senderType: string;
  createdAt: Date;
}

/**
 * Uma linha por telefone (a mensagem mais recente), ordenadas da mais nova pra mais antiga.
 *
 * SQL direto de propósito: o `distinct` do Prisma filtra na memória da API, ou seja, baixava o histórico INTEIRO de
 * mensagens a cada consulta da tela (dezenas de MB por vez) só pra montar 200 linhas.
 */
export async function listConversations(tenantId: string) {
  const rows = await prisma.$queryRaw<LastMessageRow[]>`
    SELECT phone, "customerId", left(body, ${PREVIEW_CHARS}::int) AS body, direction, "senderType", "createdAt"
    FROM (
      SELECT DISTINCT ON (phone) phone, "customerId", body, direction, "senderType", "createdAt"
      FROM "WhatsAppMessage"
      WHERE "tenantId" = ${tenantId}
      ORDER BY phone, "createdAt" DESC
    ) AS latest
    ORDER BY "createdAt" DESC
    LIMIT ${LIST_LIMIT}::int
  `;
  if (rows.length === 0) return [];

  const [customers, unreadCounts] = await Promise.all([
    prisma.customer.findMany({
      where: { tenantId, id: { in: rows.map((r) => r.customerId) } },
      select: { id: true, name: true, phone: true, tier: true },
    }),
    prisma.whatsAppMessage.groupBy({
      by: ["phone"],
      where: { tenantId, direction: "IN", readAt: null },
      _count: { _all: true },
    }),
  ]);
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const unreadByPhone = new Map(unreadCounts.map((u) => [u.phone, u._count._all]));

  return rows.map((r) => ({
    phone: r.phone,
    customer: customerById.get(r.customerId) ?? null,
    lastMessage: { body: r.body, direction: r.direction, senderType: r.senderType, createdAt: r.createdAt },
    unreadCount: unreadByPhone.get(r.phone) ?? 0,
  }));
}

/**
 * Número do aviso no menu: não lidas das mesmas conversas que a lista mostra (conversa antiga, fora das 200 mais
 * recentes, não entra). Só o total sai do banco.
 */
export async function countUnread(tenantId: string): Promise<number> {
  const [row] = await prisma.$queryRaw<{ total: number }[]>`
    SELECT count(*)::int AS total
    FROM "WhatsAppMessage"
    WHERE "tenantId" = ${tenantId} AND direction = 'IN' AND "readAt" IS NULL AND phone IN (
      SELECT phone
      FROM "WhatsAppMessage"
      WHERE "tenantId" = ${tenantId}
      GROUP BY phone
      ORDER BY max("createdAt") DESC
      LIMIT ${LIST_LIMIT}::int
    )
  `;
  return row?.total ?? 0;
}
