"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { STAGE_GROUPS, daysSince, orderStage, type Stage, type StageGroup } from "@/lib/order-stage";

// Pedidos: se crean desde el chat. Aquí se ven por etapa de envío y se mueven los de Lima contra entrega
// (salió a reparto, no se entregó, entregado y cobrado). Los pasos de provincia (Shalom) siguen en el chat.
type Item = { name: string; quantity: number; unitPricePen: string; subtotalPen: string };
export type Order = {
  id: string; items: Item[]; totalPen: string; status: "PENDING" | "PAID" | "CANCELLED"; closedBy: string; paidAt: string | null; createdAt: string;
  conversationId: string; contact: string; phone: string; district?: string | null; address?: string | null; reference?: string | null;
  deliveryDay?: string | null; locationUrl?: string | null; paymentMethod?: string | null; city?: string | null; customerName?: string | null;
  advancePen?: string | null; advancePaidAt?: string | null; proofAt?: string | null; shippedAt?: string | null; arrivedAt?: string | null; tracking?: string | null;
  shippingCode?: string | null; deliveryAttempts?: number; deliveryNote?: string | null; deliveryFailedAt?: string | null;
};
type Tab = StageGroup | "ALL";
const tabs: Array<[Tab, string]> = [...STAGE_GROUPS, ["ALL", "Todos"]];
const closerLabel: Record<string, string> = { AI: "IA", HUMAN: "Asesor", UNKNOWN: "—" };
const pillClass: Record<string, string> = { TO_SHIP: "pending", WAITING_ADVANCE: "pending", TO_CONFIRM: "pending", IN_ROUTE: "route", IN_TRANSIT: "route", AT_AGENCY: "agency", DONE: "paid", CANCELLED: "cancelled" };
export const money = (value: string | number) => `S/ ${Number(value).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value: string) => new Date(value).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
const methodLabel = (o: Order) => o.paymentMethod === "CONTRA_ENTREGA" ? "Lima · contra entrega" : o.paymentMethod === "ADELANTO_YAPE" ? "Provincia · Shalom" : "";

export function useOrders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(() => fetch("/api/orders", { cache: "no-store" })
    .then(async r => { if (!r.ok) throw new Error(); return r.json(); })
    .then(data => { setOrders(Array.isArray(data.orders) ? data.orders : []); setError(""); })
    .catch(() => setError("No se pudieron cargar los pedidos. Vuelve a intentar o inicia sesión otra vez."))
    .finally(() => setLoading(false)), []);
  useEffect(() => { void load(); }, [load]);
  return { orders, loading, error, reload: load };
}

// Botones de envío de un pedido. Lima: se mueve aquí. Provincia: el paso se hace en el chat porque le escribe al cliente.
export function DeliveryActions({ order, stage, onDone }: { order: Order; stage: Stage; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (stage.group === "DONE" || stage.group === "CANCELLED") return null;
  const send = async (action: "dispatched" | "failed" | "delivered") => {
    let note = "";
    if (action === "failed") {
      note = window.prompt("¿Por qué no se entregó? (no contestó, no estaba, reprogramó…)")?.trim() ?? "";
      if (!note) return;
    }
    if (action === "delivered" && !window.confirm(`¿Confirmas que ${order.contact} recibió el pedido y pagó ${money(order.totalPen)}? Quedará como Pagado.`)) return;
    setBusy(true); setMessage("");
    const response = await fetch(`/api/orders/${order.id}/delivery`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, note }) }).catch(() => null);
    const data = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) { setMessage(data?.error || "No se pudo guardar. Vuelve a intentar."); return; }
    onDone();
  };
  const chat = `/?conversation=${order.conversationId}`;
  return <span className="order-actions" onClick={e => e.stopPropagation()}>
    {order.paymentMethod === "CONTRA_ENTREGA" ? <>
      {stage.key === "TO_SHIP" && <button disabled={busy} onClick={() => send("dispatched")}>🛵 Salió a reparto</button>}
      {stage.key === "IN_ROUTE" && <button disabled={busy} className="ghost" onClick={() => send("failed")}>✕ No se entregó</button>}
      <button disabled={busy} className="ok" onClick={() => send("delivered")}>✓ Entregado y cobrado</button>
    </> : <a href={chat}>{stage.key === "WAITING_ADVANCE" ? "Validar adelanto en el chat →" : stage.key === "IN_TRANSIT" ? "Marcar llegada en el chat →" : stage.key === "AT_AGENCY" ? "Validar saldo en el chat →" : "Confirmar pago en el chat →"}</a>}
    {message && <small className="order-actions-error">{message}</small>}
  </span>;
}

export function deliveryLine(o: Order) {
  return [methodLabel(o), o.deliveryDay, [o.address, o.district].filter(Boolean).join(", "), o.reference ? `Ref: ${o.reference}` : null,
    o.tracking ? `N.° orden Shalom ${o.tracking}` : null, o.shippingCode ? `Código ${o.shippingCode}` : null].filter(Boolean).join(" · ");
}

export default function OrdersView() {
  const { orders, loading, error, reload } = useOrders();
  const [tab, setTab] = useState<Tab>("TO_SHIP");
  const [query, setQuery] = useState("");
  const staged = useMemo(() => orders.map(order => ({ order, stage: orderStage(order) })), [orders]);
  const count = (value: Tab) => value === "ALL" ? staged.length : staged.filter(s => s.stage.group === value).length;
  const visible = useMemo(() => staged.filter(({ order: o, stage }) =>
    (tab === "ALL" || stage.group === tab) &&
    `${o.contact} ${o.phone} ${o.tracking ?? ""} ${(o.items || []).map(i => i.name).join(" ")}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())), [staged, tab, query]);
  const paidTotal = orders.filter(o => o.status === "PAID").reduce((sum, o) => sum + Number(o.totalPen), 0);
  const owedTotal = staged.reduce((sum, s) => sum + s.stage.owedPen, 0);

  const exportCsv = () => {
    const rows = [["Fecha", "Cliente", "Teléfono", "Productos", "Total (S/)", "Etapa", "Por cobrar (S/)", "Cerró", "Envío", "Día de entrega", "Distrito", "Dirección", "Referencia", "N.° orden Shalom", "Intentos fallidos", "Motivo", "Ubicación"],
      ...visible.map(({ order: o, stage }) => [date(o.createdAt), o.contact, o.phone, (o.items || []).map(i => `${i.quantity} x ${i.name}`).join(" | "), o.totalPen, stage.label, stage.owedPen.toFixed(2), closerLabel[o.closedBy] ?? "", methodLabel(o), o.deliveryDay ?? "", o.district ?? "", o.address ?? "", o.reference ?? "", o.tracking ?? "", String(o.deliveryAttempts ?? 0), o.deliveryNote ?? "", o.locationUrl ?? ""])];
    const csv = rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    link.download = `pedidos-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const open = (o: Order) => { window.location.href = `/?conversation=${o.conversationId}`; };
  const failedNote = (o: Order) => o.deliveryAttempts ? <small className="order-failed">⚠ {o.deliveryAttempts === 1 ? "1 intento fallido" : `${o.deliveryAttempts} intentos fallidos`}{o.deliveryNote ? `: ${o.deliveryNote}` : ""}</small> : null;

  return <main className="app-shell"><AppSidebar /><section className="crm-page store-page">
    <header className="store-head">
      <div><h1>Pedidos</h1><span>Se crean desde el chat. Aquí sigues cada envío hasta cobrarlo.</span></div>
      <div className="store-actions"><a className="ghost-button" href="/por-cobrar">S/ Por cobrar</a><button className="ghost-button" onClick={exportCsv} disabled={!visible.length}>⇩ Exportar</button><a className="primary-link" href="/?vista=ventas">+ Nuevo pedido</a></div>
    </header>
    <div className="store-kpis">
      <article><span>Por despachar</span><b>{count("TO_SHIP")}</b><small>{count("ON_THE_WAY")} en camino · {count("TO_COLLECT")} en agencia</small></article>
      <article><span>Por cobrar</span><b>{money(owedTotal)}</b><small><a href="/por-cobrar">ver quién debe →</a></small></article>
      <article><span>Cobrados</span><b>{count("DONE")}</b><small>{money(paidTotal)} · {orders.filter(o => o.status === "PAID" && o.closedBy === "AI").length} cerrados por IA</small></article>
    </div>
    <nav className="store-tabs" aria-label="Etapa del envío">{tabs.map(([value, label]) => <button key={value} className={tab === value ? "active" : ""} onClick={() => setTab(value)}>{label}<b>{count(value)}</b></button>)}</nav>
    <div className="store-toolbar"><input aria-label="Buscar pedidos" placeholder="⌕  Buscar por cliente, teléfono, producto o N.° de orden…" value={query} onChange={e => setQuery(e.target.value)} /></div>
    <div className="m-orders" aria-label="Pedidos">
      {loading && <p className="store-empty">Cargando pedidos…</p>}
      {error && <p className="store-empty error">{error}</p>}
      {!loading && !error && !visible.length && <p className="store-empty">{orders.length ? "No hay pedidos en esta etapa." : "Todavía no hay pedidos."}</p>}
      {groupByDay(visible).map(([day, list]) => <section key={day}>
        <h3>{day}</h3>
        <div className="m-orders-card">{list.map(({ order: o, stage }) => {
          const units = (o.items || []).reduce((sum, i) => sum + Number(i.quantity || 0), 0);
          return <div key={o.id} className="m-orders-item" role="link" tabIndex={0} onClick={() => open(o)} onKeyDown={e => { if (e.key === "Enter") open(o); }}>
            <span className={`m-orders-box ${(o.items || []).length > 1 ? "multi" : ""}`}>📦</span>
            <span className="m-orders-copy"><strong>{o.contact}</strong><small>{(o.items || []).map(i => i.name).join(", ") || "Sin productos"}</small>
              <span className="m-orders-meta">{units ? `${units} ${units === 1 ? "unidad" : "unidades"}` : ""}<i className={`pill ${pillClass[stage.key]}`}>{stage.label}</i></span>
              {deliveryLine(o) ? <small className="m-orders-delivery">🚚 {deliveryLine(o)}</small> : null}
              {failedNote(o)}
              <DeliveryActions order={o} stage={stage} onDone={reload} /></span>
            <span className="m-orders-side"><b>{money(o.totalPen)}</b>{stage.owedPen > 0 && stage.owedPen !== Number(o.totalPen) ? <small>debe {money(stage.owedPen)}</small> : null}<small>{new Date(o.createdAt).toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit", timeZone: "America/Lima" })}</small></span>
          </div>;
        })}</div>
      </section>)}
    </div>
    <div className="store-table">
      <div className="store-row head orders"><span>Cliente</span><span>Productos y envío</span><span>Total</span><span>Cerró</span><span>Fecha</span><span>Etapa</span></div>
      {loading && <p className="store-empty">Cargando pedidos…</p>}
      {error && <p className="store-empty error">{error}</p>}
      {!loading && !error && !visible.length && <p className="store-empty">{orders.length ? "No hay pedidos en esta etapa." : "Todavía no hay pedidos. Regístralos desde el chat cuando el cliente confirme."}</p>}
      {visible.map(({ order: o, stage }) => <div key={o.id} className="store-row orders clickable" role="link" tabIndex={0} onClick={() => open(o)} onKeyDown={e => { if (e.key === "Enter") open(o); }}>
        <span><strong>{o.contact}</strong><small>{o.phone}</small></span>
        <span className="items">{(o.items || []).map(i => `${i.quantity} × ${i.name}`).join(", ")}{deliveryLine(o) && <small className="order-delivery">🚚 {deliveryLine(o)}{o.locationUrl ? " · 📍 con ubicación" : ""}</small>}{failedNote(o)}<DeliveryActions order={o} stage={stage} onDone={reload} /></span>
        <span><strong>{money(o.totalPen)}</strong>{stage.owedPen > 0 && stage.owedPen !== Number(o.totalPen) ? <small>debe {money(stage.owedPen)}</small> : null}</span>
        <span>{closerLabel[o.closedBy] ?? "—"}</span>
        <span>{date(o.createdAt)}</span>
        <span><i className={`pill ${pillClass[stage.key]}`}>{stage.label}</i>{stage.group !== "DONE" && stage.group !== "CANCELLED" ? <small>hace {daysSince(stage.since)} d</small> : null}</span>
      </div>)}
    </div>
  </section></main>;
}

// Agrupa los pedidos por día (hora de Lima) para la vista del celular: "SÁB, 28 NOV".
function groupByDay<T extends { order: Order }>(list: T[]) {
  const groups = new Map<string, T[]>();
  for (const entry of list) {
    const label = new Date(entry.order.createdAt).toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short", timeZone: "America/Lima" }).replace(/\./g, "").toUpperCase();
    groups.set(label, [...(groups.get(label) ?? []), entry]);
  }
  return [...groups.entries()];
}
