"use client";
import { useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, chatHref, money, useJson } from "@/components/secciones/kit";

// Reportes: orgánico contra anuncio, horarios, productos y por qué no compraron.
type Data = { range: { from: string; to: string; today: string };
  origin: Array<{ origin: "AD" | "ORGANIC"; chats: number; buyers: number; revenue: number }>;
  originDays: Array<{ date: string; ad: number; organic: number }>;
  heat: Array<{ dow: number; hour: number; count: number }>; salesHours: Array<{ hour: number; count: number }>;
  products: Array<{ product: string; units: number; revenue: number; orders: number }>;
  lost: Array<{ reason: string; name: string; conversationId: string }>; levels: Array<{ level: string; count: number }> };
type Tab = "origen" | "horarios" | "productos" | "perdidos";
const RANGES: Array<[number, string]> = [[7, "7 días"], [30, "30 días"], [90, "90 días"]];
const DOW = ["", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-PE", { day: "numeric", month: "short" });
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// Agrupa motivos parecidos por palabras clave para que se lean de un vistazo.
const BUCKETS: Array<[string, RegExp]> = [["Precio", /precio|caro|costo|plata|dinero|presupuesto|barato/i], ["Envío o entrega", /env[ií]o|entrega|delivery|agencia|shalom|provincia|demora|lejos/i],
  ["Dejó de responder", /no respond|dej[oó] de|sin respuesta|no contest|visto|silencio/i], ["Solo preguntaba", /solo pregunt|curios|informaci[oó]n|consult/i],
  ["Compró en otro lado", /otro lado|otra tienda|competencia|ya compr/i], ["Confianza o pago", /confian|estafa|pago|yape|adelanto|tarjeta/i]];
const bucket = (reason: string) => BUCKETS.find(([, re]) => re.test(reason))?.[0] ?? "Otros";

export default function ReportesView() {
  const [days, setDays] = useState(30);
  const [tab, setTab] = useState<Tab>("origen");
  const [today] = useState(() => new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10));
  const { data, error, loading } = useJson<Data>(`/api/reportes?from=${addDays(today, -(days - 1))}&to=${today}`);
  const ad = data?.origin.find((o) => o.origin === "AD") ?? { chats: 0, buyers: 0, revenue: 0 };
  const org = data?.origin.find((o) => o.origin === "ORGANIC") ?? { chats: 0, buyers: 0, revenue: 0 };
  const total = ad.revenue + org.revenue;
  const lostGroups = useMemo(() => {
    const map = new Map<string, Data["lost"]>();
    for (const item of data?.lost ?? []) { const key = bucket(item.reason); map.set(key, [...(map.get(key) ?? []), item]); }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [data]);
  const heatMax = Math.max(1, ...(data?.heat ?? []).map((h) => h.count));
  const heatAt = (dow: number, hour: number) => data?.heat.find((h) => h.dow === dow && h.hour === hour)?.count ?? 0;
  const best = [...(data?.heat ?? [])].sort((a, b) => b.count - a.count)[0];
  const dayMax = Math.max(1, ...(data?.originDays ?? []).map((d) => d.ad + d.organic));
  const salesMax = Math.max(1, ...(data?.salesHours ?? []).map((h) => h.count));
  const lostTotal = data?.levels.find((l) => l.level === "LOST")?.count ?? 0;
  const chats = (data?.levels ?? []).reduce((s, l) => s + l.count, 0);

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="📈 REPORTES" title="Reportes del negocio" text="De dónde vienen tus ventas, a qué hora te escriben, qué se vende y por qué se pierden clientes.">
      <Kpi label="ventas del periodo" value={money(total)} />
      <Kpi label="vienen de anuncios" value={`${total ? Math.round((ad.revenue / total) * 100) : 0}%`} />
      <Kpi label="orgánico (sin anuncio)" value={money(org.revenue)} />
      <Kpi label="chats perdidos" value={chats ? `${Math.round((lostTotal / chats) * 100)}%` : "—"} tone={chats && lostTotal / chats > 0.4 ? "warn" : undefined} />
    </Hero>
    <Help>“Anuncio” es un chat que llegó desde un anuncio de Meta; “orgánico” es todo lo demás (te escribieron directo, por recomendación o por tu perfil). Los motivos de “por qué no compraron” los escribe la IA al clasificar cada chat en Oportunidades.</Help>
    <div className="sx-toolbar">
      <div className="sx-tabs">{([["origen", "Orgánico vs anuncio"], ["horarios", "Horarios"], ["productos", "Productos"], ["perdidos", "Por qué no compraron"]] as Array<[Tab, string]>).map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      <div className="sx-tabs">{RANGES.map(([n, l]) => <button key={n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>{l}</button>)}</div>
    </div>
    {error && <p className="sx-error">{error}</p>}
    {loading && !data && <p className="sx-empty">Cargando…</p>}
    {data && tab === "origen" && <div className="sx-grid">
      {[["📣 Anuncios de Meta", ad], ["🌱 Orgánico", org]].map(([title, o]) => { const x = o as typeof ad; return <section key={title as string} className="sx-card"><h2>{title as string}</h2>
        <div className="sx-row"><span>Chats nuevos</span><b>{x.chats}</b></div>
        <div className="sx-row"><span>Hicieron pedido</span><b>{x.buyers}</b></div>
        <div className="sx-row"><span>Conversión</span><b>{x.chats ? `${((x.buyers / x.chats) * 100).toFixed(1)}%` : "—"}</b></div>
        <div className="sx-row"><span>Ventas</span><b>{money(x.revenue)}</b></div></section>; })}
      <section className="sx-card" style={{ gridColumn: "1/-1" }}><h2>Ventas por día<small>{shortDate(data.range.from)} – {shortDate(data.range.to)}</small></h2>
        {data.originDays.length < 2 ? <p className="sx-empty">Hacen falta ventas de al menos dos días para dibujar.</p> : <>
        <div className="sx-bars">{data.originDays.map((d) => <div key={d.date} title={`${shortDate(d.date)} · anuncio ${money(d.ad)} · orgánico ${money(d.organic)}`}>
          <i style={{ height: `${(d.organic / dayMax) * 100}%`, background: "#0f1b2d" }} /><i style={{ height: `${(d.ad / dayMax) * 100}%`, background: "#22c55e", borderRadius: d.organic ? 0 : undefined }} /></div>)}</div>
        <div className="sx-legend"><span><i style={{ background: "#22c55e" }} />anuncio</span><span><i style={{ background: "#0f1b2d" }} />orgánico</span></div></>}
      </section></div>}
    {data && tab === "horarios" && <div className="sx-grid">
      <section className="sx-card" style={{ gridColumn: "1/-1" }}><h2>¿Cuándo te escriben?<small>{best ? `más mensajes: ${DOW[best.dow]} ${best.hour}:00` : ""}</small></h2>
        <p>Mensajes de clientes por día y hora (Lima). Más verde = más mensajes. Úsalo para saber a qué hora tener a alguien atento o lanzar anuncios.</p>
        <div className="sx-heat"><span />{Array.from({ length: 24 }, (_, h) => <span key={h} style={{ textAlign: "center" }}>{h % 3 === 0 ? h : ""}</span>)}
          {[1, 2, 3, 4, 5, 6, 7].map((d) => [<span key={`l${d}`}>{DOW[d]}</span>, ...Array.from({ length: 24 }, (_, h) => { const c = heatAt(d, h); return <i key={`${d}-${h}`} title={`${DOW[d]} ${h}:00 · ${c} mensajes`} style={{ opacity: c ? 0.12 + 0.88 * (c / heatMax) : 0.05 }} />; })])}</div>
      </section>
      <section className="sx-card" style={{ gridColumn: "1/-1" }}><h2>¿A qué hora se cierran los pedidos?</h2>
        <div className="sx-bars" style={{ height: 120 }}>{Array.from({ length: 24 }, (_, h) => { const c = data.salesHours.find((s) => s.hour === h)?.count ?? 0; return <div key={h} title={`${h}:00 · ${c} pedidos`}><i style={{ height: `${(c / salesMax) * 100}%`, background: "#16a34a" }} /></div>; })}</div>
        <div className="sx-legend"><span>0 h</span><span style={{ marginLeft: "auto" }}>23 h</span></div></section></div>}
    {data && tab === "productos" && <section className="sx-card"><h2>Lo que más se vende<small>sin pedidos cancelados</small></h2>
      {data.products.length ? <table className="sx-table"><thead><tr><th>Producto</th><th>Unidades</th><th>Pedidos</th><th>Ventas</th></tr></thead><tbody>
        {data.products.map((p) => <tr key={p.product}><td>{p.product}</td><td>{p.units}</td><td>{p.orders}</td><td><b>{money(p.revenue)}</b></td></tr>)}</tbody></table> : <p className="sx-empty">Sin pedidos en este periodo.</p>}</section>}
    {data && tab === "perdidos" && <div className="sx-grid">
      {lostGroups.length ? lostGroups.map(([name, list]) => <section key={name} className="sx-card"><h2>{name}<small>{list.length}</small></h2>
        {list.slice(0, 8).map((l) => <a key={l.conversationId} className="sx-row" href={chatHref(l.conversationId)}><span><strong>{l.name}</strong><small>{l.reason}</small></span></a>)}</section>)
        : <section className="sx-card"><p className="sx-empty">Todavía no hay chats perdidos con motivo en este periodo. La IA escribe el motivo al clasificar en Oportunidades.</p></section>}
    </div>}
  </section></main>;
}
