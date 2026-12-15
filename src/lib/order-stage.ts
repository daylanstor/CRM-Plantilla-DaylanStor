// Etapa de envío y cobro de un pedido, calculada con lo que ya guarda el pedido (sin base de datos: se prueba en los tests).
//  Lima contra entrega:  por despachar → en reparto → entregado y cobrado (Pagado). "No se entregó" vuelve a por despachar.
//  Provincia (Shalom):   esperando adelanto → en camino (N.° de orden) → en agencia, falta saldo → retirado (Pagado).
export type StageKey = "TO_SHIP" | "WAITING_ADVANCE" | "IN_ROUTE" | "IN_TRANSIT" | "AT_AGENCY" | "TO_CONFIRM" | "DONE" | "CANCELLED";
export type StageGroup = "TO_SHIP" | "ON_THE_WAY" | "TO_COLLECT" | "DONE" | "CANCELLED";
export type StageOrder = {
  status: "PENDING" | "PAID" | "CANCELLED"; paymentMethod?: string | null; totalPen: string | number; advancePen?: string | number | null;
  advancePaidAt?: string | null; proofAt?: string | null; shippedAt?: string | null; arrivedAt?: string | null; createdAt: string;
};
export type Stage = { key: StageKey; group: StageGroup; label: string; owedPen: number; owedLabel: string; since: string };

export const STAGE_GROUPS: Array<[StageGroup, string]> = [
  ["TO_SHIP", "Por despachar"], ["ON_THE_WAY", "En camino"], ["TO_COLLECT", "En agencia"], ["DONE", "Entregados"], ["CANCELLED", "Cancelados"],
];

const round = (value: number) => Math.max(0, Math.round(value * 100) / 100);

export function orderStage(order: StageOrder): Stage {
  const total = Number(order.totalPen) || 0;
  const advance = Number(order.advancePen ?? 0) || 0;
  const make = (key: StageKey, group: StageGroup, label: string, owedPen: number, owedLabel: string, since?: string | null): Stage =>
    ({ key, group, label, owedPen: round(owedPen), owedLabel, since: since || order.createdAt });
  if (order.status === "CANCELLED") return make("CANCELLED", "CANCELLED", "Cancelado", 0, "");
  const province = order.paymentMethod === "ADELANTO_YAPE";
  if (order.status === "PAID") return make("DONE", "DONE", province ? "Retirado en agencia" : order.paymentMethod === "CONTRA_ENTREGA" ? "Entregado y cobrado" : "Pagado", 0, "");
  if (province) {
    // Mandó la captura del Yape: ya pagó, falta que el asesor la valide (no es "esperando").
    if (!order.advancePaidAt && order.proofAt) return make("WAITING_ADVANCE", "TO_SHIP", "📸 Pagó el adelanto · captura por validar", total, "Validar la captura del adelanto", order.proofAt);
    if (!order.advancePaidAt) return make("WAITING_ADVANCE", "TO_SHIP", "Esperando adelanto", total, advance ? `Primero el adelanto de S/ ${advance.toFixed(2)}` : "Adelanto");
    if (!order.shippedAt && !order.arrivedAt) return make("TO_SHIP", "TO_SHIP", "Adelanto validado · por despachar", total - advance, "Saldo al llegar");
    if (order.arrivedAt) return make("AT_AGENCY", "TO_COLLECT", "En agencia · falta el saldo", total - advance, "Saldo", order.arrivedAt);
    return make("IN_TRANSIT", "ON_THE_WAY", "En camino a la agencia", total - advance, "Saldo al llegar", order.shippedAt);
  }
  if (order.paymentMethod === "CONTRA_ENTREGA") {
    if (order.shippedAt) return make("IN_ROUTE", "ON_THE_WAY", "En reparto", total, "Cobrar al entregar", order.shippedAt);
    return make("TO_SHIP", "TO_SHIP", "Por despachar", total, "Cobrar al entregar");
  }
  return make("TO_CONFIRM", "TO_SHIP", "Pago por confirmar", total, "Por cobrar");
}

// Días enteros (hora de Lima no importa a esta escala) entre una fecha y ahora.
export function daysSince(iso: string, now: number = Date.now()) {
  const value = Date.parse(iso);
  return Number.isFinite(value) ? Math.max(0, Math.floor((now - value) / 86_400_000)) : 0;
}
