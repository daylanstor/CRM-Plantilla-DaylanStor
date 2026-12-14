"use client";
import { useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, chatHref, money, useJson } from "@/components/secciones/kit";

// Hoja de reparto de Lima: los pedidos contra entrega de un día, agrupados por distrito, para imprimir o pasar al motorizado.
type Item = { name: string; quantity: number };
type Order = { id: string; conversationId: string; items: Item[]; total: number; name: string; phone: string; district: string | null; address: string | null; reference: string | null;
  locationUrl: string | null; deliveryDay: string | null; deliveryDate: string | null; shippedAt: string | null; attempts: number; lastNote: string | null };
type Data = { date: string; today: string; orders: Order[] };
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long" });

export default function RepartoView() {
  const [date, setDate] = useState<string | null>(null);
  const { data, error, loading } = useJson<Data>(`/api/reparto${date ? `?date=${date}` : ""}`);
  const current = data?.date ?? date ?? "";
  const groups = useMemo(() => {
    const map = new Map<string, Order[]>();
    for (const o of data?.orders ?? []) { const k = o.district || "Sin distrito"; map.set(k, [...(map.get(k) ?? []), o]); }
    return [...map.entries()];
  }, [data]);
  const total = data?.orders.reduce((s, o) => s + o.total, 0) ?? 0;
  const shareText = () => (data?.orders ?? []).map((o, i) => `${i + 1}. ${o.name} · ${o.phone}\n${[o.address, o.district].filter(Boolean).join(", ")}${o.reference ? `\nRef: ${o.reference}` : ""}${o.locationUrl ? `\n${o.locationUrl}` : ""}\nCobrar: ${money(o.total)}\n${(o.items || []).map((it) => `${it.quantity} × ${it.name}`).join(", ")}`).join("\n\n");
  const copy = async () => { try { await navigator.clipboard.writeText(`Reparto ${current ? longDate(current) : ""}\n\n${shareText()}`); window.alert("Copiado. Pégalo en el WhatsApp del motorizado."); } catch { window.alert("No se pudo copiar."); } };

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🛵 HOJA DE REPARTO" title={current ? `Reparto del ${longDate(current)}` : "Hoja de reparto"} text="Los pedidos de Lima contra entrega del día, ordenados por distrito, con lo que hay que cobrar.">
      <Kpi label="entregas" value={data?.orders.length ?? "…"} />
      <Kpi label="por cobrar" value={money(total)} />
      <Kpi label="distritos" value={groups.length} />
    </Hero>
    <Help>Hoy incluye también los pedidos atrasados y los que no tienen fecha. Imprímela o cópiala para mandarla por WhatsApp al motorizado. Cuando salga y cuando entregue, márcalo en Pedidos (“Salió a reparto” / “Entregado y cobrado”).</Help>
    <div className="sx-toolbar no-print">
      <div className="sx-tabs"><button onClick={() => setDate(addDays(current, -1))} disabled={!current}>‹ Día anterior</button>
        <button className={current === data?.today ? "on" : ""} onClick={() => setDate(data?.today ?? null)}>Hoy</button>
        <button onClick={() => setDate(addDays(current, 1))} disabled={!current}>Día siguiente ›</button></div>
      <div style={{ display: "flex", gap: 8 }}><button className="sx-ghost" onClick={copy} disabled={!data?.orders.length}>⧉ Copiar para WhatsApp</button><button className="sx-btn" onClick={() => window.print()} disabled={!data?.orders.length}>🖨 Imprimir</button></div>
    </div>
    {error && <p className="sx-error">{error}</p>}
    {loading && !data && <p className="sx-empty">Cargando…</p>}
    {data && !data.orders.length && <section className="sx-card"><p className="sx-empty">No hay entregas para este día.</p></section>}
    {groups.map(([district, list]) => <section key={district} className="sx-card" style={{ marginBottom: 14 }}>
      <h2>📍 {district}<small>{list.length} · {money(list.reduce((s, o) => s + o.total, 0))}</small></h2>
      <table className="sx-table"><thead><tr><th>Cliente</th><th>Dirección</th><th>Productos</th><th>Cobrar</th><th>Estado</th></tr></thead><tbody>
        {list.map((o) => <tr key={o.id}>
          <td><a href={chatHref(o.conversationId)} style={{ color: "inherit", fontWeight: 700 }}>{o.name}</a><br /><a href={`tel:${o.phone}`} style={{ color: "#15803d" }}>{o.phone}</a></td>
          <td>{o.address || "—"}{o.reference ? <><br /><small>Ref: {o.reference}</small></> : null}{o.locationUrl ? <><br /><a href={o.locationUrl} target="_blank" rel="noreferrer" style={{ color: "#15803d" }}>📍 Ver ubicación</a></> : null}</td>
          <td>{(o.items || []).map((it) => `${it.quantity} × ${it.name}`).join(", ")}</td>
          <td><b>{money(o.total)}</b></td>
          <td>{o.shippedAt ? <span className="sx-badge blue">en reparto</span> : o.deliveryDate && o.deliveryDate < data!.today ? <span className="sx-badge bad">atrasado</span> : <span className="sx-badge warn">por salir</span>}
            {o.attempts ? <><br /><small>⚠ {o.attempts} intento(s): {o.lastNote}</small></> : null}</td>
        </tr>)}</tbody></table>
    </section>)}
  </section></main>;
}
