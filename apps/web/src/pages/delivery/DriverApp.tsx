import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { LogOut, Map as MapIcon, MapPin, MessageCircle, Navigation, Phone } from "lucide-react";
import { api, ApiError } from "../../lib/api";
import { brl, telLink, waLink } from "../../lib/format";
import { Button, Card, Toggle } from "../../components/ui";
import { useAuth } from "../../stores/auth";
import { homePathFor } from "../../lib/access";
import { collectLine, placeLabel } from "../../lib/dispatch";
import { DRIVER_STATUS_LABELS, type DeliveryOrderSummary, type DeliveryRow, type DriverRow, type DriverStatus } from "./types";

const POLL_MS = 10_000;
/** Intervalo de localização (item 8 do módulo de entregas): mais frequente enquanto ocupado. */
const LOCATION_TICK_MS = 5_000;
const LOCATION_INTERVAL_IDLE_MS = 45_000;
const LOCATION_INTERVAL_BUSY_MS = 15_000;

const NEXT_ACTION: Partial<Record<DeliveryRow["status"], { label: string; next: string }>> = {
  HEADING_TO_STORE: { label: "Cheguei na loja", next: "WAITING_PICKUP" },
  WAITING_PICKUP: { label: "Retirei o pedido", next: "PICKED_UP" },
  PICKED_UP: { label: "Saí para entrega", next: "OUT_FOR_DELIVERY" },
  OUT_FOR_DELIVERY: { label: "Cheguei no cliente", next: "ARRIVING" },
  ARRIVING: { label: "Entreguei o pedido", next: "DELIVERED" },
};

// Falha de rede (sem conexão, sinal caindo etc.) não é um ApiError — chega como
// TypeError puro do fetch, com texto do próprio navegador ("Load failed" no
// Safari, "Failed to fetch" no Chrome), que não faz sentido mostrar pro usuário.
function friendlyLoadError(err: unknown) {
  if (err instanceof ApiError) return err.message;
  return "Não foi possível conectar. Verifique sua internet e tente novamente.";
}

function wazeUrl(lat: number, lng: number) {
  return `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
}
function googleMapsUrl(lat: number, lng: number) {
  // "dir" (modo rota) tenta ancorar a coordenada no endereço catalogado mais próximo — em
  // Palmas isso já jogou entregas de verdade pra uma quadra errada (ex.: "103 Sul") mesmo com o
  // pino certo. "search" mostra as coordenadas exatas sem tentar adivinhar o nome do lugar.
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

/** Primeira mensagem pro cliente: quem está chegando e qual pedido. */
function whatsappGreeting(d: DeliveryRow) {
  const first = d.order.customer?.name?.split(" ")[0];
  return `Olá${first ? `, ${first}` : ""}! Sou o entregador do seu pedido #${d.order.number} e estou a caminho 🛵`;
}

/** Rota completa no Google Maps, da posição atual do celular até a última parada (sem origem = onde o entregador está). */
function routeUrl(points: { lat: number; lng: number }[]) {
  const last = points[points.length - 1];
  const via = points.slice(0, -1).map((p) => `${p.lat},${p.lng}`).join("|");
  return `https://www.google.com/maps/dir/?api=1&destination=${last.lat},${last.lng}${via ? `&waypoints=${encodeURIComponent(via)}` : ""}&travelmode=driving`;
}

/** Etapas que valem pra rota inteira de uma vez (loja): com 2+ pedidos no mesmo passo, um toque só avança todos. */
const BATCH_LABELS: Partial<Record<DeliveryRow["status"], { label: (n: number) => string; next: string }>> = {
  DRIVER_ASSIGNED: { label: (n) => `Aceitar a rota (${n} pedidos)`, next: "ACCEPT" },
  HEADING_TO_STORE: { label: () => "Cheguei na loja", next: "WAITING_PICKUP" },
  WAITING_PICKUP: { label: (n) => `Retirei os ${n} pedidos`, next: "PICKED_UP" },
  PICKED_UP: { label: (n) => `Saí pra entregar os ${n} pedidos`, next: "OUT_FOR_DELIVERY" },
};

// Localização aproximada (geocodificador caiu no centro do bairro — comum nas
// quadras de Palmas): abrir o pino levaria sempre ao mesmo ponto errado. O
// Google/Waze entendem o texto do endereço por quadra muito melhor.
function addressQuery(o: DeliveryOrderSummary) {
  return [o.addressStreet, o.addressNumber, o.addressNeighborhood, o.addressCity]
    .filter((p) => p && p !== "S/N" && p !== "Sn")
    .join(", ");
}
function wazeTextUrl(query: string) {
  return `https://waze.com/ul?q=${encodeURIComponent(query)}&navigate=yes`;
}
function googleMapsTextUrl(query: string) {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`;
}

export function DriverAppPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [driver, setDriver] = useState<DriverRow | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const statusRef = useRef<DriverStatus>("OFFLINE");
  const lastLocationAtRef = useRef(0);
  // Enquanto um lote ("aceitar/retirei os N pedidos") roda no servidor, a lista não pode ser atualizada pela metade.
  const batchRunningRef = useRef(false);

  function load() {
    if (batchRunningRef.current) return;
    api
      .get<DriverRow>("/driver/me")
      .then((d) => {
        setDriver(d);
        setError("");
        statusRef.current = d.status;
      })
      .catch((err) => setError(friendlyLoadError(err)));
    api
      .get<DeliveryRow[]>("/driver/me/deliveries")
      .then(setDeliveries)
      .catch(() => {});
  }

  useEffect(() => {
    if (user && user.role !== "COURIER") {
      navigate(homePathFor(user.role));
      return;
    }
    load();
    const poll = setInterval(load, POLL_MS);
    return () => clearInterval(poll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Envia localização periodicamente enquanto não estiver offline/pausado —
  // intervalo curto quando ocupado, mais espaçado quando só disponível (item 8).
  useEffect(() => {
    const tick = setInterval(() => {
      const status = statusRef.current;
      if (status === "OFFLINE" || status === "PAUSED") return;
      const interval = status === "AVAILABLE" ? LOCATION_INTERVAL_IDLE_MS : LOCATION_INTERVAL_BUSY_MS;
      if (Date.now() - lastLocationAtRef.current < interval) return;
      if (!navigator.geolocation) return;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          lastLocationAtRef.current = Date.now();
          api
            .post("/driver/me/location", {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              speed: pos.coords.speed ?? undefined,
              heading: pos.coords.heading ?? undefined,
              accuracy: pos.coords.accuracy ?? undefined,
            })
            .catch(() => {});
        },
        () => {},
        { enableHighAccuracy: true, timeout: 8000 },
      );
    }, LOCATION_TICK_MS);
    return () => clearInterval(tick);
  }, []);

  async function toggleOnline() {
    if (!driver) return;
    const nextStatus: DriverStatus = driver.status === "OFFLINE" ? "AVAILABLE" : "OFFLINE";
    setDriver({ ...driver, status: nextStatus });
    statusRef.current = nextStatus;
    try {
      await api.patch("/driver/me/status", { status: nextStatus });
    } catch {
      load();
    }
  }

  async function accept(delivery: DeliveryRow) {
    setBusyId(delivery.id);
    try {
      await api.patch(`/driver/me/deliveries/${delivery.id}/accept`, {});
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao aceitar");
    } finally {
      setBusyId(null);
    }
  }

  async function reject(delivery: DeliveryRow) {
    if (!confirm(`Recusar a entrega do pedido #${delivery.order.number}?`)) return;
    setBusyId(delivery.id);
    try {
      await api.patch(`/driver/me/deliveries/${delivery.id}/reject`, {});
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao recusar");
    } finally {
      setBusyId(null);
    }
  }

  async function advance(delivery: DeliveryRow, next: string) {
    setBusyId(delivery.id);
    try {
      await api.patch(`/driver/me/deliveries/${delivery.id}/status`, { status: next });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao atualizar");
    } finally {
      setBusyId(null);
    }
  }

  /** Avança vários pedidos do mesmo passo, um de cada vez (evita corrida no servidor) — o próximo passo vale pra rota toda. */
  async function runBatch(list: DeliveryRow[], action: string) {
    setBusyId("batch");
    batchRunningRef.current = true;
    setError("");
    try {
      const result = await api.patch<{ done: number; errors: { orderNumber: number; message: string }[] }>(
        "/driver/me/deliveries/batch",
        { action, deliveryIds: list.map((d) => d.id) },
      );
      if (result.errors.length > 0) setError(result.errors.map((e) => `Pedido #${e.orderNumber}: ${e.message}`).join(" · "));
    } catch (err) {
      setError(friendlyLoadError(err));
    } finally {
      batchRunningRef.current = false;
      load();
      setBusyId(null);
    }
  }

  if (!driver) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-50 p-4 dark:bg-surface-950">
        {error ? (
          <div className="max-w-xs text-center">
            <p className="text-sm text-red-500">{error}</p>
            <Button type="button" variant="secondary" className="mt-4" onClick={load}>
              Tentar novamente
            </Button>
          </div>
        ) : (
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
        )}
      </div>
    );
  }

  const isOnline = driver.status !== "OFFLINE";

  // Rota = tudo que está na minha mão. Com 2+ pedidos, vira um painel só (lista, total, mapa e botões em lote).
  const isRoute = deliveries.length >= 2;
  const batches = Object.entries(BATCH_LABELS)
    .map(([status, cfg]) => ({ status, cfg: cfg!, list: deliveries.filter((d) => d.status === status) }))
    .filter((b) => isRoute && b.list.length >= 2);
  const batchedStatuses = new Set(batches.map((b) => b.status));
  const beforePickup = deliveries.some((d) => ["DRIVER_ASSIGNED", "HEADING_TO_STORE", "WAITING_PICKUP"].includes(d.status));
  const mapPoints = [
    ...(beforePickup && deliveries[0] ? [{ lat: deliveries[0].pickupLat, lng: deliveries[0].pickupLng }] : []),
    ...deliveries.filter((d) => d.destinationLat != null && d.destinationLng != null).map((d) => ({ lat: d.destinationLat!, lng: d.destinationLng! })),
  ];
  const toCollectCents = deliveries.filter((d) => d.order.paymentStatus !== "PAID").reduce((sum, d) => sum + d.order.totalCents, 0);

  return (
    <div className="min-h-screen bg-surface-50 pb-8 dark:bg-surface-950">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-surface-200 bg-white/90 px-4 py-3 backdrop-blur-md dark:border-surface-800 dark:bg-surface-900/90">
        <div>
          <p className="text-sm font-bold">{driver.name}</p>
          <p className="text-xs text-surface-400">{DRIVER_STATUS_LABELS[driver.status]}</p>
        </div>
        <button onClick={logout} className="p-2 text-surface-400 hover:text-red-500">
          <LogOut size={18} />
        </button>
      </header>

      <div className="mx-auto max-w-lg space-y-4 p-4">
        <Card className="flex items-center justify-between p-4">
          <div>
            <p className="text-sm font-semibold">{isOnline ? "Você está online" : "Você está offline"}</p>
            <p className="text-xs text-surface-400">
              {isOnline ? "Recebendo entregas normalmente" : "Fique online pra começar a receber pedidos"}
            </p>
          </div>
          <Toggle checked={isOnline} onChange={toggleOnline} />
        </Card>

        {error && (
          <p className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">{error}</p>
        )}

        {deliveries.length === 0 ? (
          <Card className="p-8 text-center">
            <p className="text-sm text-surface-400">
              {isOnline ? "Nenhuma entrega no momento — aguardando novo pedido." : "Fique online pra receber entregas."}
            </p>
          </Card>
        ) : (
          <>
            {isRoute && (
              <Card className="space-y-3 border-2 border-emerald-400 p-4">
                <div className="flex items-center justify-between">
                  <p className="text-base font-bold">🛵 Sua rota — {deliveries.length} paradas</p>
                  {toCollectCents > 0 && <p className="text-sm font-bold text-brand-600 dark:text-brand-400">Cobrar {brl(toCollectCents)}</p>}
                </div>
                <ol className="space-y-1 text-sm">
                  {deliveries.map((d, i) => (
                    <li key={d.id} className="flex gap-2">
                      <span className="w-5 shrink-0 font-bold text-emerald-600 dark:text-emerald-400">{i + 1}.</span>
                      <span>
                        <span className="font-semibold">#{d.order.number}</span> {placeLabel(d.order) || "só o pino do mapa"}
                      </span>
                    </li>
                  ))}
                </ol>
                {mapPoints.length > 0 && (
                  <a
                    href={routeUrl(mapPoints)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 rounded-xl border border-surface-200 py-2.5 text-sm font-semibold text-surface-700 dark:border-surface-700 dark:text-surface-200"
                  >
                    <MapIcon size={16} /> Abrir a rota completa no Maps
                    {beforePickup ? " (loja + paradas)" : ""}
                  </a>
                )}
                {batches.map((b) => (
                  <div key={b.status} className="flex gap-2">
                    {b.status === "DRIVER_ASSIGNED" && (
                      <Button
                        variant="secondary"
                        className="flex-1"
                        disabled={busyId === "batch"}
                        onClick={() => confirm("Recusar a rota inteira?") && runBatch(b.list, "REJECT")}
                      >
                        Recusar
                      </Button>
                    )}
                    <Button className="flex-[2]" disabled={busyId === "batch"} onClick={() => runBatch(b.list, b.cfg.next)}>
                      {busyId === "batch" ? "..." : b.cfg.label(b.list.length)}
                    </Button>
                  </div>
                ))}
              </Card>
            )}
            {deliveries.map((d, i) => {
            const isPending = d.status === "DRIVER_ASSIGNED";
            const action = NEXT_ACTION[d.status];
            const totalStops = deliveries.length;
            // A lista já vem ordenada por stopSequence (API) — o primeiro card é
            // sempre pra onde ir agora, não precisa o entregador comparar números.
            const isNextStop = i === 0 && totalStops > 1;
            const destination =
              d.status === "HEADING_TO_STORE"
                ? { lat: d.pickupLat, lng: d.pickupLng, label: "loja" }
                : d.destinationLat != null && d.destinationLng != null
                  ? { lat: d.destinationLat, lng: d.destinationLng, label: "cliente" }
                  : null;
            const batched = batchedStatuses.has(d.status);
            // Já saiu pra entrega: só a próxima parada fica aberta, as outras viram uma linha (toque pra abrir).
            const collapsed = isRoute && !isNextStop && ["OUT_FOR_DELIVERY", "ARRIVING"].includes(d.status) && expandedId !== d.id;
            if (collapsed) {
              return (
                <Card key={d.id} className="p-3">
                  <button onClick={() => setExpandedId(d.id)} className="flex w-full items-center justify-between gap-2 text-left">
                    <span className="text-sm">
                      <span className="font-bold text-blue-600 dark:text-blue-400">{i + 1}ª</span>{" "}
                      <span className="font-semibold">#{d.order.number}</span> {placeLabel(d.order) || "só o pino do mapa"}
                    </span>
                    <span className="shrink-0 text-xs text-surface-400">Abrir ▾</span>
                  </button>
                </Card>
              );
            }

            return (
              <Card
                key={d.id}
                className={`p-4 ${isPending ? "border-2 border-brand-400" : isNextStop ? "border-2 border-emerald-400" : ""}`}
              >
                {isPending && (
                  <p className="mb-2 text-xs font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400">
                    🔔 Nova entrega
                  </p>
                )}
                {isNextStop && (
                  <p className="mb-2 flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                    👉 Vá pra cá primeiro
                  </p>
                )}
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <p className="text-base font-bold">Pedido #{d.order.number}</p>
                    {d.stopSequence != null && totalStops > 1 && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          isNextStop
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            : "bg-blue-500/10 text-blue-600 dark:text-blue-400"
                        }`}
                      >
                        {i + 1}ª parada de {totalStops}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-brand-600 dark:text-brand-400">{brl(d.order.totalCents)}</p>
                </div>
                <p className="text-sm font-medium">{d.order.customer?.name ?? "Cliente"}</p>
                <p className="flex items-start gap-1 text-sm font-medium">
                  <MapPin size={14} className="mt-0.5 shrink-0" />
                  <span>{placeLabel(d.order) || "Só o pino do mapa — use o Waze ou o Maps abaixo"}</span>
                </p>
                {(d.order.addressComplement || d.order.addressReference) && (
                  <p className="mt-0.5 pl-[18px] text-sm font-semibold text-amber-700 dark:text-amber-400">
                    {[d.order.addressComplement, d.order.addressReference].filter(Boolean).join(" · ")}
                  </p>
                )}
                {/* Quanto cobrar (e o troco a levar) — o entregador não tinha essa informação na tela. */}
                <p className="mt-2 rounded-lg bg-surface-100 px-2.5 py-2 text-sm font-bold dark:bg-surface-800">{collectLine(d.order)}</p>
                <p className={d.order.deliveryLocationPrecise === false ? "mb-3 mt-1.5" : "mb-3"}>
                  {d.order.deliveryLocationPrecise === false && (
                    <span className="flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                      ⚠️ Localização aproximada — confirme o endereço com o cliente antes de sair
                    </span>
                  )}
                </p>

                <div className="mb-3 flex gap-2">
                  {d.order.customer?.phone && (
                    <a
                      href={telLink(d.order.customer.phone)}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-surface-200 py-2 text-xs font-medium text-surface-600 dark:border-surface-700 dark:text-surface-300"
                    >
                      <Phone size={13} /> Ligar
                    </a>
                  )}
                  {destination && (
                    <>
                      <a
                        href={
                          d.order.deliveryLocationPrecise === false
                            ? wazeTextUrl(addressQuery(d.order))
                            : wazeUrl(destination.lat, destination.lng)
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-surface-200 py-2 text-xs font-medium text-surface-600 dark:border-surface-700 dark:text-surface-300"
                      >
                        <Navigation size={13} /> Waze
                      </a>
                      <a
                        href={
                          d.order.deliveryLocationPrecise === false
                            ? googleMapsTextUrl(addressQuery(d.order))
                            : googleMapsUrl(destination.lat, destination.lng)
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-surface-200 py-2 text-xs font-medium text-surface-600 dark:border-surface-700 dark:text-surface-300"
                      >
                        <Navigation size={13} /> Maps
                      </a>
                    </>
                  )}
                  {d.order.customer?.phone && (
                    <a
                      href={waLink(d.order.customer.phone, whatsappGreeting(d))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 py-2 text-xs font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                    >
                      <MessageCircle size={13} /> WhatsApp
                    </a>
                  )}
                </div>

                {batched ? null : isPending ? (
                  <div className="flex gap-2">
                    <Button variant="secondary" className="flex-1" onClick={() => reject(d)} disabled={busyId === d.id}>
                      Recusar
                    </Button>
                    <Button className="flex-1" onClick={() => accept(d)} disabled={busyId === d.id}>
                      {busyId === d.id ? "..." : "Aceitar corrida"}
                    </Button>
                  </div>
                ) : action ? (
                  <Button className="w-full" onClick={() => advance(d, action.next)} disabled={busyId === d.id}>
                    {busyId === d.id ? "..." : action.label}
                  </Button>
                ) : null}
              </Card>
            );
            })}
          </>
        )}
      </div>
    </div>
  );
}
