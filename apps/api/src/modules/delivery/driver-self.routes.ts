import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { h } from "../../lib/http.js";
import { requireAuth, tenantOf } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/error.js";
import { updateOrderStatus } from "../orders/orders.service.js";
import {
  advanceDeliveryStatus,
  createDeliveryMessage,
  listDeliveryMessages,
  rejectDelivery,
  type DeliveryStatus,
} from "./delivery.service.js";
import { recordDriverLocation, setDriverStatus } from "./driver.service.js";

/**
 * Área do próprio entregador — diferente de driver.routes.ts (operador vê
 * todos). Aqui cada usuário só enxerga e mexe no que é dele mesmo (item 40
 * do módulo de entregas: RBAC — entregador só vê pedidos atribuídos a ele).
 */
export const driverSelfRoutes = Router();
driverSelfRoutes.use(requireAuth);

async function myDriver(req: Request) {
  if (req.auth!.role !== "COURIER") {
    throw new AppError(403, "Essa área é exclusiva de entregadores");
  }
  const driver = await prisma.driver.findFirst({ where: { userId: req.auth!.userId, tenantId: tenantOf(req) } });
  if (!driver) throw new AppError(404, "Sua conta não está vinculada a um cadastro de entregador");
  return driver;
}

driverSelfRoutes.get(
  "/me",
  h(async (req, res) => {
    const driver = await myDriver(req);
    res.json(driver);
  }),
);

/** Ficar online/offline/em pausa — os demais status são derivados do avanço das entregas. */
const SELF_DRIVER_STATUSES = ["OFFLINE", "AVAILABLE", "PAUSED"] as const;
driverSelfRoutes.patch(
  "/me/status",
  h(async (req, res) => {
    const driver = await myDriver(req);
    const { status } = z.object({ status: z.enum(SELF_DRIVER_STATUSES) }).parse(req.body);
    await setDriverStatus(tenantOf(req), driver.id, status);
    res.json({ ok: true });
  }),
);

driverSelfRoutes.post(
  "/me/location",
  h(async (req, res) => {
    const driver = await myDriver(req);
    const data = z
      .object({
        lat: z.number(),
        lng: z.number(),
        speed: z.number().optional(),
        heading: z.number().optional(),
        accuracy: z.number().optional(),
      })
      .parse(req.body);
    await recordDriverLocation(tenantOf(req), driver.id, data);
    res.json({ ok: true });
  }),
);

/** Entregas atribuídas a mim, ainda não finalizadas — a "corrida" atual do entregador. */
driverSelfRoutes.get(
  "/me/deliveries",
  h(async (req, res) => {
    const driver = await myDriver(req);
    const deliveries = await prisma.delivery.findMany({
      where: { driverId: driver.id, status: { notIn: ["DELIVERED", "FAILED", "CANCELED"] } },
      include: { order: { include: { customer: true, items: true } } },
      orderBy: [{ stopSequence: "asc" }, { assignedAt: "asc" }],
    });
    res.json(deliveries);
  }),
);

driverSelfRoutes.patch(
  "/me/deliveries/:id/accept",
  h(async (req, res) => {
    const driver = await myDriver(req);
    const delivery = await prisma.delivery.findFirst({ where: { id: req.params.id, tenantId: tenantOf(req) } });
    if (!delivery || delivery.driverId !== driver.id) throw new AppError(403, "Essa entrega não está atribuída a você");
    const updated = await advanceDeliveryStatus({
      tenantId: tenantOf(req),
      deliveryId: delivery.id,
      toStatus: "HEADING_TO_STORE",
      userId: req.auth!.userId,
    });
    res.json(updated);
  }),
);

driverSelfRoutes.patch(
  "/me/deliveries/:id/reject",
  h(async (req, res) => {
    const driver = await myDriver(req);
    const updated = await rejectDelivery({
      tenantId: tenantOf(req),
      deliveryId: req.params.id,
      driverId: driver.id,
      userId: req.auth!.userId,
    });
    res.json(updated);
  }),
);

/** Chat da entrega — entregador consulta as mensagens trocadas com o cliente. */
driverSelfRoutes.get(
  "/me/deliveries/:id/messages",
  h(async (req, res) => {
    const driver = await myDriver(req);
    const delivery = await prisma.delivery.findFirst({ where: { id: req.params.id, tenantId: tenantOf(req) } });
    if (!delivery || delivery.driverId !== driver.id) throw new AppError(403, "Essa entrega não está atribuída a você");
    const messages = await listDeliveryMessages(tenantOf(req), delivery.id);
    res.json(messages);
  }),
);

/** Chat da entrega — entregador responde o cliente. */
driverSelfRoutes.post(
  "/me/deliveries/:id/messages",
  h(async (req, res) => {
    const driver = await myDriver(req);
    const { body } = z.object({ body: z.string().trim().min(1).max(500) }).parse(req.body);
    const delivery = await prisma.delivery.findFirst({ where: { id: req.params.id, tenantId: tenantOf(req) } });
    if (!delivery || delivery.driverId !== driver.id) throw new AppError(403, "Essa entrega não está atribuída a você");
    const message = await createDeliveryMessage({ tenantId: tenantOf(req), deliveryId: delivery.id, sender: "DRIVER", body });
    res.status(201).json(message);
  }),
);

/** Transições que o próprio entregador pode disparar durante a corrida. */
const SELF_ADVANCE_STATUSES = ["WAITING_PICKUP", "PICKED_UP", "OUT_FOR_DELIVERY", "ARRIVING", "DELIVERED", "FAILED"] as const;
const ORDER_SYNC_STATUS: Partial<Record<DeliveryStatus, "OUT_FOR_DELIVERY" | "DELIVERED">> = {
  OUT_FOR_DELIVERY: "OUT_FOR_DELIVERY",
  DELIVERED: "DELIVERED",
};

/** Avança a entrega e, nos passos "saiu"/"entregue", espelha no status do pedido (avisa o cliente). */
async function advanceAsDriver(params: {
  tenantId: string;
  userId: string;
  deliveryId: string;
  status: DeliveryStatus;
  failedReason?: string;
}) {
  const updated = await advanceDeliveryStatus({
    tenantId: params.tenantId,
    deliveryId: params.deliveryId,
    toStatus: params.status,
    userId: params.userId,
    failedReason: params.failedReason,
  });
  const orderSyncStatus = ORDER_SYNC_STATUS[params.status];
  if (orderSyncStatus) {
    await updateOrderStatus({
      tenantId: params.tenantId,
      orderId: updated.orderId,
      toStatus: orderSyncStatus,
      userId: params.userId,
    }).catch((err) => console.warn(`Não foi possível sincronizar Order.status para ${updated.orderId}:`, err));
  }
  return updated;
}

driverSelfRoutes.patch(
  "/me/deliveries/:id/status",
  h(async (req, res) => {
    const driver = await myDriver(req);
    const { status, failedReason } = z
      .object({ status: z.enum(SELF_ADVANCE_STATUSES), failedReason: z.string().optional() })
      .parse(req.body);
    const tenantId = tenantOf(req);
    const delivery = await prisma.delivery.findFirst({ where: { id: req.params.id, tenantId } });
    if (!delivery || delivery.driverId !== driver.id) throw new AppError(403, "Essa entrega não está atribuída a você");

    const updated = await advanceAsDriver({ tenantId, userId: req.auth!.userId, deliveryId: delivery.id, status, failedReason });
    res.json(updated);
  }),
);

/** Passos da rota que valem pra todas as entregas de uma vez (aceitar/recusar e as etapas da loja). */
const BATCH_ACTIONS = ["ACCEPT", "REJECT", "WAITING_PICKUP", "PICKED_UP", "OUT_FOR_DELIVERY"] as const;
const BATCH_MAX = 8;

/**
 * Avança várias entregas do próprio entregador num único pedido, em ordem de parada e uma de cada vez
 * (cada passo atualiza o status do entregador — em paralelo um sobrescreveria o outro). Uma falha não
 * interrompe as demais: volta a lista de erros pro app mostrar.
 */
driverSelfRoutes.patch(
  "/me/deliveries/batch",
  h(async (req, res) => {
    const driver = await myDriver(req);
    const { action, deliveryIds } = z
      .object({ action: z.enum(BATCH_ACTIONS), deliveryIds: z.array(z.string()).min(1).max(BATCH_MAX) })
      .parse(req.body);
    const tenantId = tenantOf(req);
    const deliveries = await prisma.delivery.findMany({
      where: { id: { in: deliveryIds }, tenantId, driverId: driver.id },
      include: { order: { select: { number: true } } },
      orderBy: [{ stopSequence: "asc" }, { assignedAt: "asc" }],
    });
    if (deliveries.length !== new Set(deliveryIds).size) {
      throw new AppError(403, "Uma ou mais entregas não estão atribuídas a você");
    }

    const errors: { orderNumber: number; message: string }[] = [];
    let done = 0;
    for (const delivery of deliveries) {
      try {
        if (action === "REJECT") {
          await rejectDelivery({ tenantId, deliveryId: delivery.id, driverId: driver.id, userId: req.auth!.userId });
        } else {
          await advanceAsDriver({
            tenantId,
            userId: req.auth!.userId,
            deliveryId: delivery.id,
            status: action === "ACCEPT" ? "HEADING_TO_STORE" : action,
          });
        }
        done += 1;
      } catch (err) {
        errors.push({ orderNumber: delivery.order.number, message: err instanceof Error ? err.message : "erro ao atualizar" });
      }
    }
    res.json({ done, errors });
  }),
);
