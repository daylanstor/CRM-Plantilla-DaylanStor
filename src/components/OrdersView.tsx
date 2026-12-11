"use client";
import { useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";

// Pedidos: lista de solo lectura. Se crean y se marcan como pagados desde el chat (panel del contacto).
type Item = { name: string; quantity: number; unitPricePen: string; subtotalPen: string };
type Order = { id: string; items: Item[]; totalPen: string; status: "PENDING" | "PAID" | "CANCELLED"; closedBy: string; paidAt: string | null; createdAt: string; conversationId: string; contact: string; phone: string; district?: string | null; address?: string | null; reference?: string | null; deliveryDay?: string | null; locationUrl?: string | null; paymentMethod?: string | null };
type Tab = "PENDING" | "PAID" | "CANCELLED" | "ALL";
const tabs: Array<[Tab, string]> = [["PENDING", "Por confirmar"], ["PAID", "Pagados"], ["CANCELLED", "Cancelados"], ["ALL", "Todos"]];
const statusLabel = { PENDING: "Pago pendiente", PAID: "Pagado", CANCELLED: "Cancelado" } as const;
const closerLabel: Record<string, string> = { AI: "IA", HUMAN: "Asesor", UNKNOWN: "—" };
const money = (value: string | number) => `S/ ${Number(value).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value: string) => new Date(value).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export default function OrdersView() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [tab, setTab] = useState<Tab>("PENDING");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/orders", { cache: "no-store" })
      .then(async r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(data => setOrders(Array.isArray(data.orders) ? data.orders : []))
      .catch(() => setError("No se pudieron cargar los pedidos. Vuelve a intentar o inicia sesión otra vez."))
      .finally(() => setLoading(false));
  }, []);

  const count = (value: Tab) => value === "ALL" ? orders.length : orders.filter(o => o.status === value).length;
  const visible = useMemo(() => orders.filter(o =>
    (tab === "ALL" || o.status === tab) &&
    `${o.contact} ${o.phone} ${(o.items || []).map(i => i.name).join(" ")}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())), [orders, tab, query]);
  const paidTotal = orders.filter(o => o.status === "PAID").reduce((sum, o) => sum + Number(o.totalPen), 0);
  const pendingTotal = orders.filter(o => o.status === "PENDING").reduce((sum, o) => sum + Number(o.totalPen), 0);

  const exportCsv = () => {
    const rows = [["Fecha", "Cliente", "Teléfono", "Productos", "Total (S/)", "Estado", "Cerró", "Pago", "Día de entrega", "Distrito", "Dirección", "Referencia", "Ubicación"], ...visible.map(o => [date(o.createdAt), o.contact, o.phone, (o.items || []).map(i => `${i.quantity} x ${i.name}`).join(" | "), o.totalPen, statusLabel[o.status], closerLabel[o.closedBy] ?? "", o.paymentMethod === "CONTRA_ENTREGA" ? "Contra entrega" : "", o.deliveryDay ?? "", o.district ?? "", o.address ?? "", o.reference ?? "", o.locationUrl ?? ""])];
    const csv = rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    link.download = `pedidos-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return <main className="app-shell"><AppSidebar /><section className="crm-page store-page">
    <header className="store-head">
      <div><h1>Pedidos</h1><span>Los pedidos se crean desde el chat, en el panel del contacto. Aquí ves todos juntos.</span></div>
      <div className="store-actions"><button className="ghost-button" onClick={exportCsv} disabled={!visible.length}>⇩ Exportar</button><a className="primary-link" href="/?vista=ventas">+ Nuevo pedido</a></div>
    </header>
    <div className="store-kpis">
      <article><span>Por confirmar</span><b>{count("PENDING")}</b><small>{money(pendingTotal)} por cobrar</small></article>
      <article><span>Pagados</span><b>{count("PAID")}</b><small>{money(paidTotal)} cobrados</small></article>
      <article><span>Cerrados por IA</span><b>{orders.filter(o => o.status === "PAID" && o.closedBy === "AI").length}</b><small>pedidos pagados sin asesor</small></article>
    </div>
    <nav className="store-tabs" aria-label="Estado del pedido">{tabs.map(([value, label]) => <button key={value} className={tab === value ? "active" : ""} onClick={() => setTab(value)}>{label}<b>{count(value)}</b></button>)}</nav>
    <div className="store-toolbar"><input aria-label="Buscar pedidos" placeholder="⌕  Buscar por cliente, teléfono o producto…" value={query} onChange={e => setQuery(e.target.value)} /></div>
    <div className="m-orders" aria-label="Pedidos">
      {loading && <p className="store-empty">Cargando pedidos…</p>}
      {error && <p className="store-empty error">{error}</p>}
      {!loading && !error && !visible.length && <p className="store-empty">{orders.length ? "No hay pedidos con este filtro." : "Todavía no hay pedidos."}</p>}
      {groupByDay(visible).map(([day, list]) => <section key={day}>
        <h3>{day}</h3>
        <div className="m-orders-card">{list.map(o => {
          const units = (o.items || []).reduce((sum, i) => sum + Number(i.quantity || 0), 0);
          return <a key={o.id} href={`/?conversation=${o.conversationId}`}>
            <span className={`m-orders-box ${(o.items || []).length > 1 ? "multi" : ""}`}>📦</span>
            <span className="m-orders-copy"><strong>{o.contact}</strong><small>{(o.items || []).map(i => i.name).join(", ") || "Sin productos"}</small>
              <span className="m-orders-meta">{units ? `${units} ${units === 1 ? "unidad" : "unidades"}` : ""}<i className={`pill ${o.status.toLowerCase()}`}>{o.paymentMethod === "CONTRA_ENTREGA" && o.status === "PENDING" ? "Contra entrega" : statusLabel[o.status]}</i></span>
              {o.deliveryDay ? <small className="m-orders-delivery">🚚 {o.deliveryDay}{o.district ? ` · ${o.district}` : ""}</small> : null}</span>
            <span className="m-orders-side"><b>{money(o.totalPen)}</b><small>{new Date(o.createdAt).toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit", timeZone: "America/Lima" })}</small></span>
          </a>;
        })}</div>
      </section>)}
    </div>
    <div className="store-table">
      <div className="store-row head orders"><span>Cliente</span><span>Productos</span><span>Total</span><span>Cerró</span><span>Fecha</span><span>Estado</span></div>
      {loading && <p className="store-empty">Cargando pedidos…</p>}
      {error && <p className="store-empty error">{error}</p>}
      {!loading && !error && !visible.length && <p className="store-empty">{orders.length ? "No hay pedidos con este filtro." : "Todavía no hay pedidos. Regístralos desde el chat cuando el cliente confirme."}</p>}
      {visible.map(o => <a key={o.id} className="store-row orders" href={`/?conversation=${o.conversationId}`}>
        <span><strong>{o.contact}</strong><small>{o.phone}</small></span>
        <span className="items">{(o.items || []).map(i => `${i.quantity} × ${i.name}`).join(", ")}{(o.deliveryDay || o.address) && <small className="order-delivery">🚚 {[o.paymentMethod === "CONTRA_ENTREGA" ? "Contra entrega" : null, o.deliveryDay, [o.address, o.district].filter(Boolean).join(", "), o.reference ? `Ref: ${o.reference}` : null].filter(Boolean).join(" · ")}{o.locationUrl ? " · 📍 con ubicación" : o.address ? " · sin ubicación" : ""}</small>}</span>
        <span><strong>{money(o.totalPen)}</strong></span>
        <span>{closerLabel[o.closedBy] ?? "—"}</span>
        <span>{date(o.createdAt)}</span>
        <span><i className={`pill ${o.status.toLowerCase()}`}>{statusLabel[o.status]}</i></span>
      </a>)}
    </div>
  </section></main>;
}

// Agrupa los pedidos por día (hora de Lima) para la vista del celular: "SÁB, 28 NOV".
function groupByDay(list: Order[]) {
  const groups = new Map<string, Order[]>();
  for (const order of list) {
    const label = new Date(order.createdAt).toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short", timeZone: "America/Lima" }).replace(/\./g, "").toUpperCase();
    groups.set(label, [...(groups.get(label) ?? []), order]);
  }
  return [...groups.entries()];
}
