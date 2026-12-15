"use client";
import { useMemo } from "react";
import AppSidebar from "@/components/AppSidebar";
import { DeliveryActions, deliveryLine, money, useOrders, type Order } from "@/components/OrdersView";
import { daysSince, orderStage, type Stage, type StageKey } from "@/lib/order-stage";

// Por cobrar: todo el dinero que falta entrar, de los pedidos que siguen pendientes, agrupado por motivo.
const GROUPS: Array<{ keys: StageKey[]; title: string; hint: string }> = [
  { keys: ["AT_AGENCY"], title: "En agencia Shalom · falta el saldo", hint: "Ya llegaron. El cliente debe pagar el saldo para recibir su clave de retiro." },
  { keys: ["IN_ROUTE"], title: "Lima · en reparto", hint: "Salieron a entregar. Se cobra al entregar." },
  { keys: ["TO_SHIP"], title: "Lima · por despachar", hint: "Contra entrega que aún no sale." },
  { keys: ["IN_TRANSIT"], title: "Provincia · en camino", hint: "Pagaron el adelanto. El saldo se cobra cuando lleguen a la agencia." },
  { keys: ["WAITING_ADVANCE"], title: "Provincia · adelanto", hint: "Si dice “captura por validar”, el cliente ya pagó: valídalo en su chat y pasa a despacho. Si no, todavía no envía el adelanto." },
  { keys: ["TO_CONFIRM"], title: "Pago por confirmar", hint: "Pedidos registrados sin forma de entrega." },
];
const LATE_DAYS = 3;

export default function CollectView() {
  const { orders, loading, error, reload } = useOrders();
  const owed = useMemo(() => orders.map(order => ({ order, stage: orderStage(order) }))
    .filter(entry => entry.stage.owedPen > 0)
    .map(entry => ({ ...entry, days: daysSince(entry.stage.since) }))
    .sort((a, b) => b.days - a.days), [orders]);
  const total = owed.reduce((sum, e) => sum + e.stage.owedPen, 0);
  const avgDays = owed.length ? owed.reduce((sum, e) => sum + e.days, 0) / owed.length : 0;
  const oldest = owed[0];
  const late = owed.filter(e => e.days >= LATE_DAYS);

  return <main className="app-shell"><AppSidebar /><section className="crm-page store-page">
    <header className="store-head">
      <div><h1>Por cobrar</h1><span>Lo que falta entrar de tus pedidos pendientes. Los más antiguos van primero.</span></div>
      <div className="store-actions"><a className="ghost-button" href="/pedidos">▤ Pedidos</a></div>
    </header>
    <div className="store-kpis collect-kpis">
      <article><span>Total por cobrar</span><b>{money(total)}</b><small>{owed.length} {owed.length === 1 ? "pedido" : "pedidos"}</small></article>
      <article><span>Ticket promedio</span><b>{money(owed.length ? total / owed.length : 0)}</b><small>por pedido pendiente</small></article>
      <article><span>Días promedio</span><b>{avgDays.toFixed(1)}</b><small>{late.length} con {LATE_DAYS}+ días</small></article>
      <article><span>El más antiguo</span><b>{oldest ? `${oldest.days} d` : "—"}</b><small>{oldest ? oldest.order.contact : "nada pendiente"}</small></article>
    </div>
    {loading && <p className="store-empty">Cargando…</p>}
    {error && <p className="store-empty error">{error}</p>}
    {!loading && !error && !owed.length && <p className="store-empty">No hay nada por cobrar. 🎉</p>}
    {GROUPS.map(group => {
      const list = owed.filter(e => group.keys.includes(e.stage.key));
      if (!list.length) return null;
      return <section key={group.title} className="collect-group">
        <h2>{group.title}<small>{list.length} · {money(list.reduce((s, e) => s + e.stage.owedPen, 0))}</small></h2>
        <p>{group.hint}</p>
        <div className="store-table">{list.map(e => <Row key={e.order.id} order={e.order} stage={e.stage} days={e.days} onDone={reload} />)}</div>
      </section>;
    })}
  </section></main>;
}

function Row({ order: o, stage, days, onDone }: { order: Order; stage: Stage; days: number; onDone: () => void }) {
  const open = () => { window.location.href = `/?conversation=${o.conversationId}`; };
  return <div className="store-row collect clickable" role="link" tabIndex={0} onClick={open} onKeyDown={e => { if (e.key === "Enter") open(); }}>
    <span><strong>{o.contact}</strong><small>{o.phone}</small><a className="collect-call" href={`tel:${o.phone}`} onClick={e => e.stopPropagation()}>📞 Llamar</a></span>
    <span className="items">{(o.items || []).map(i => `${i.quantity} × ${i.name}`).join(", ")}{deliveryLine(o) && <small className="order-delivery">🚚 {deliveryLine(o)}</small>}{o.deliveryAttempts ? <small className="order-failed">⚠ {o.deliveryAttempts} intento(s) fallido(s){o.deliveryNote ? `: ${o.deliveryNote}` : ""}</small> : null}<DeliveryActions order={o} stage={stage} onDone={onDone} /></span>
    <span><strong>{money(stage.owedPen)}</strong><small>{stage.owedLabel}{stage.owedPen !== Number(o.totalPen) ? ` · total ${money(o.totalPen)}` : ""}</small></span>
    <span><span className={`collect-days ${days >= LATE_DAYS ? "late" : ""}`}>{days === 0 ? "hoy" : `${days} ${days === 1 ? "día" : "días"}`}</span><small>{stage.label}</small></span>
  </div>;
}
