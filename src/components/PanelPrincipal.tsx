"use client";
import { useEffect, useMemo, useRef, useState } from "react";

// Panel principal: KPIs, embudo, rendimiento por anuncio, clientes y ventas, ventas por período,
// top productos y horarios de mayor actividad/venta. Lee /api/analytics/panel.

type Kpis = { conversations: number; incoming: number; answered: number; orders: number; pendingOrders: number; withSale: number; amount: number; units: number; conversionRate: number };
type Point = { bucket: string; clients: number; withSale: number; orders: number; amount: number };
type Cell = { day: number; hour: number; value: number };
type Product = { name: string; units: number; amount: number };
type Ad = { adId: string; headline: string | null; conversations: number; sales: number; amount: number; rate: number; spend: number | null };
type Data = { range: { from: string; to: string; today: string }; kpis: Kpis; previous: Kpis | null;
  adSpend: { configured: boolean; total: number; currency: string | null; error: string | null };
  series: Point[]; heatmap: { activity: Cell[]; sales: Cell[] }; products: Product[]; ads: Ad[] };

const WIDGETS = [["funnel", "Funnel de conversión"], ["ads", "Rendimiento por anuncio"], ["clients", "Clientes y ventas"],
  ["sales", "Ventas por período"], ["products", "Top productos vendidos"], ["heatmap", "Horarios de mayor actividad y de mayor venta"]] as const;
type WidgetId = typeof WIDGETS[number][0];
const NAVY = "#2b3a67", INDIGO = "#5b55a8", PURPLE = "#8d3f87";

const num = (value: number) => Number(value || 0).toLocaleString("en-US");
const soles = (value: number) => `S/ ${Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const soles2 = (value: number) => `S/ ${Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (value: number, digits = 1) => `${(Number(value || 0) * 100).toFixed(digits)}%`;
const shortDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("es-PE", { day: "numeric", month: "short", timeZone: "UTC" }).replace(".", "");
const monthLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("es-PE", { month: "short", year: "2-digit", timeZone: "UTC" }).replace(".", "");
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const limaToday = () => new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);

function periodFor(preset: string, today: string) {
  if (preset === "7") return { from: addDays(today, -6), to: today };
  if (preset === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  return { from: addDays(today, -29), to: today };
}

// Curva suave (Catmull-Rom → Bézier) por los puntos.
function smoothPath(points: Array<[number, number]>) {
  if (!points.length) return "";
  if (points.length < 3) return points.map(([x, y], index) => `${index ? "L" : "M"}${x},${y}`).join(" ");
  let path = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i], p1 = points[i], p2 = points[i + 1], p3 = points[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    path += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0]},${p2[1]}`;
  }
  return path;
}
function niceMax(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((item) => item * power >= value) ?? 10;
  return step * power;
}
const tickEvery = (count: number, wanted = 10) => Math.max(1, Math.ceil(count / wanted));

export default function PanelPrincipal() {
  const [today, setToday] = useState("");
  const [preset, setPreset] = useState("30");
  const [range, setRange] = useState({ from: "", to: "" });
  const [granularity, setGranularity] = useState("day");
  const [source, setSource] = useState("all");
  const [compare, setCompare] = useState(false);
  const [editing, setEditing] = useState(false);
  const [hidden, setHidden] = useState<WidgetId[]>([]);
  const [menu, setMenu] = useState<string | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const toolbar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const day = limaToday();
    setToday(day);
    setRange(periodFor("30", day));
    try { const saved = JSON.parse(localStorage.getItem("panel-principal-hidden") ?? "[]"); if (Array.isArray(saved)) setHidden(saved); } catch { /* sin datos guardados */ }
  }, []);
  useEffect(() => {
    const close = (event: MouseEvent) => { if (toolbar.current && !toolbar.current.contains(event.target as Node)) setMenu(null); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const query = useMemo(() => range.from && range.to
    ? new URLSearchParams({ from: range.from, to: range.to, granularity, source, compare: compare ? "1" : "0" }).toString() : "", [range, granularity, source, compare]);
  useEffect(() => {
    if (!query) return;
    let live = true;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      setLoading(true);
      fetch(`/api/analytics/panel?${query}`, { cache: "no-store" })
        .then(async (response) => { const body = await response.json(); if (!response.ok) throw new Error(body.error ?? "No se pudo cargar el panel."); return body; })
        .then((body) => { if (live) { setData(body); setError(""); } })
        .catch((reason) => { if (live) setError(reason instanceof Error ? reason.message : "No se pudo cargar el panel."); })
        .finally(() => { if (live) setLoading(false); });
    };
    load();
    const timer = window.setInterval(load, 60_000);
    return () => { live = false; window.clearInterval(timer); };
  }, [query]);

  const saveHidden = (next: WidgetId[]) => { setHidden(next); try { localStorage.setItem("panel-principal-hidden", JSON.stringify(next)); } catch { /* sin almacenamiento */ } };
  const choosePreset = (value: string) => { setPreset(value); if (value !== "custom") { setRange(periodFor(value, today)); setMenu(null); } };
  const presetLabel: Record<string, string> = { "7": "Últimos 7 días", "30": "Últimos 30 días", month: "Este mes", custom: range.from ? `${shortDate(range.from)} – ${shortDate(range.to)}` : "Personalizado" };
  const granularityLabel: Record<string, string> = { day: "Diario", week: "Semanal", month: "Mensual" };
  const sourceLabel: Record<string, string> = { all: "Agregar filtro", meta: "Origen: Meta Ads", other: "Origen: otros" };

  const exportCsv = () => {
    if (!data) return;
    const rows: Array<Array<string | number>> = [["Panel principal", `${data.range.from} a ${data.range.to}`], [],
      ["Monto en pedidos (S/)", data.kpis.amount], ["Ventas (unidades)", data.kpis.units], ["Pedidos", data.kpis.orders], ["Conversaciones", data.kpis.conversations],
      ["Tasa de conversión", pct(data.kpis.conversionRate)], ["Inversión publicitaria (S/)", data.adSpend.total], [],
      ["Funnel", "Entrantes", data.kpis.incoming, "Respondidas", data.kpis.answered, "Con venta", data.kpis.withSale], [],
      ["Período", "Clientes", "Con venta", "Pedidos", "Monto (S/)"], ...data.series.map((p) => [p.bucket, p.clients, p.withSale, p.orders, p.amount]), [],
      ["Producto", "Unidades", "Monto (S/)"], ...data.products.map((p) => [p.name, p.units, p.amount]), [],
      ["Anuncio", "ID", "Conversaciones", "Ventas", "Tasa", "Monto (S/)", "Gasto"], ...data.ads.map((a) => [a.headline ?? "Sin título", a.adId, a.conversations, a.sales, pct(a.rate), a.amount, a.spend ?? ""])];
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
    link.download = `panel-principal-${data.range.from}-a-${data.range.to}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const k = data?.kpis;
  const p = data?.previous;
  const delta = (current: number, before?: number) => {
    if (!compare || before === undefined) return null;
    if (!before) return <em className="pp-delta">{current ? "nuevo" : "sin cambio"}</em>;
    const change = (current - before) / before;
    return <em className={`pp-delta ${change >= 0 ? "up" : "down"}`}>{change >= 0 ? "▲" : "▼"} {Math.abs(change * 100).toFixed(1)}% vs. período anterior</em>;
  };
  const visible = WIDGETS.filter(([id]) => !hidden.includes(id));
  const widget = (id: WidgetId, title: string, body: React.ReactNode, subtitle?: string, extra?: React.ReactNode) =>
    <article className={`pp-card pp-w-${id}`} key={id}>
      <header><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{extra}{editing && <button type="button" className="pp-remove" onClick={() => saveHidden([...hidden, id])} aria-label={`Quitar ${title}`}>✕</button>}</header>
      {body}
    </article>;

  return <section className="pp" aria-label="Panel principal">
    <div className="pp-head">
      <h1>Panel principal <span aria-hidden>⌄</span></h1>
      <p>Tu panel de métricas, a tu medida.</p>
      <small>{range.from ? `Del ${shortDate(range.from)} al ${shortDate(range.to)}${range.to === today ? " · hoy sigue en curso" : ""}` : ""}{loading ? " · actualizando…" : ""}</small>
    </div>
    <div className="pp-toolbar" ref={toolbar}>
      <div className="pp-menu-wrap">
        <button type="button" className={`pp-btn pp-ghost ${source !== "all" ? "on" : ""}`} onClick={() => setMenu(menu === "filter" ? null : "filter")}>☰ {sourceLabel[source]}</button>
        {menu === "filter" && <div className="pp-menu">{[["all", "Todos los orígenes"], ["meta", "Solo anuncios de Meta"], ["other", "Otros orígenes"]].map(([value, label]) =>
          <button type="button" key={value} className={source === value ? "on" : ""} onClick={() => { setSource(value); setMenu(null); }}>{label}{source === value && " ✓"}</button>)}</div>}
      </div>
      <div className="pp-menu-wrap">
        <button type="button" className="pp-btn" onClick={() => setMenu(menu === "gran" ? null : "gran")}>▦ {granularityLabel[granularity]} ⌄</button>
        {menu === "gran" && <div className="pp-menu">{Object.entries(granularityLabel).map(([value, label]) =>
          <button type="button" key={value} className={granularity === value ? "on" : ""} onClick={() => { setGranularity(value); setMenu(null); }}>{label}{granularity === value && " ✓"}</button>)}</div>}
      </div>
      <div className="pp-menu-wrap">
        <button type="button" className="pp-btn" onClick={() => setMenu(menu === "period" ? null : "period")}>▦ {presetLabel[preset]} ⌄</button>
        {menu === "period" && <div className="pp-menu">{[["7", "Últimos 7 días"], ["30", "Últimos 30 días"], ["month", "Este mes"], ["custom", "Personalizado"]].map(([value, label]) =>
          <button type="button" key={value} className={preset === value ? "on" : ""} onClick={() => choosePreset(value)}>{label}{preset === value && " ✓"}</button>)}
          {preset === "custom" && <div className="pp-custom"><label>Desde<input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((old) => ({ ...old, from: e.target.value }))} /></label>
            <label>Hasta<input type="date" value={range.to} min={range.from} max={today} onChange={(e) => e.target.value && setRange((old) => ({ ...old, to: e.target.value }))} /></label></div>}
        </div>}
      </div>
      <button type="button" className={`pp-btn ${compare ? "on" : ""}`} aria-pressed={compare} onClick={() => setCompare(!compare)}>⇆ Comparar</button>
      <div className="pp-menu-wrap">
        <button type="button" className="pp-btn" onClick={() => setMenu(menu === "add" ? null : "add")}>＋ Agregar widget</button>
        {menu === "add" && <div className="pp-menu">{hidden.length ? WIDGETS.filter(([id]) => hidden.includes(id)).map(([id, label]) =>
          <button type="button" key={id} onClick={() => { saveHidden(hidden.filter((item) => item !== id)); setMenu(null); }}>＋ {label}</button>)
          : <span className="pp-menu-note">Todos los widgets ya están en el panel. Usa “Editar” para quitar alguno.</span>}</div>}
      </div>
      <button type="button" className="pp-btn" onClick={exportCsv} disabled={!data}>⤓ Exportar</button>
      <button type="button" className={`pp-btn ${editing ? "on" : ""}`} aria-pressed={editing} onClick={() => setEditing(!editing)}>✎ {editing ? "Listo" : "Editar"}</button>
      <div className="pp-menu-wrap">
        <button type="button" className="pp-help" onClick={() => setMenu(menu === "help" ? null : "help")} aria-label="Cómo se calculan">?</button>
        {menu === "help" && <div className="pp-menu pp-help-text">
          <p><b>Monto en pedidos y pedidos*:</b> pedidos registrados en el CRM (pagados y pendientes, sin anulados).</p>
          <p><b>Ventas:</b> unidades vendidas en esos pedidos.</p>
          <p><b>Conversaciones:</b> chats con algún mensaje en el período.</p>
          <p><b>Tasa de conversión:</b> chats con pedido ÷ chats entrantes.</p>
          <p><b>Inversión publicitaria:</b> gasto real de Meta Ads (requiere conectar Meta Ads).</p>
          <p>Horarios en hora de Lima.</p>
        </div>}
      </div>
    </div>

    {error && <p className="send-error" role="alert">{error}</p>}
    {!data && !error && <p className="pp-loading">Cargando panel…</p>}
    {data && k && <>
      <div className="pp-kpis">
        <article className="pp-kpi accent"><span>Monto en pedidos</span><b>{soles(k.amount)}<sup>*</sup></b>{delta(k.amount, p?.amount)}</article>
        <article className="pp-kpi"><span>Ventas</span><b>{num(k.units)}</b>{delta(k.units, p?.units)}</article>
        <article className="pp-kpi"><span>Pedidos</span><b>{num(k.orders)}<sup>*</sup></b>{delta(k.orders, p?.orders)}{k.pendingOrders > 0 && <small>{num(k.pendingOrders)} pendiente(s) de pago</small>}</article>
        <article className="pp-kpi"><span>Conversaciones</span><b>{num(k.conversations)}</b>{delta(k.conversations, p?.conversations)}</article>
        <article className="pp-kpi wide"><span>Tasa de conversión</span><b>{pct(k.conversionRate)}</b>{delta(k.conversionRate, p?.conversionRate)}</article>
        <article className="pp-kpi wide accent"><span>Inversión publicitaria</span><b>{soles2(data.adSpend.total)}</b>
          <small>{!data.adSpend.configured ? "Conecta Meta Ads para ver tu gasto real." : data.adSpend.error ? `No se pudo leer Meta Ads: ${data.adSpend.error}` : data.adSpend.total && k.amount ? `ROAS ${(k.amount / data.adSpend.total).toFixed(2)}× · costo por pedido ${k.orders ? soles2(data.adSpend.total / k.orders) : "—"}` : "Gasto de Meta Ads en el período."}</small></article>
      </div>
      {editing && <p className="pp-edit-note">Modo edición: toca ✕ para quitar un widget. Vuelve a agregarlo con “Agregar widget”.</p>}
      <div className="pp-grid">
        {visible.map(([id]) => {
          if (id === "funnel") return widget(id, "Funnel de conversión", <Funnel k={k} />, "De cada 100 mensajes que entran, así se distribuyen hasta la venta");
          if (id === "ads") return widget(id, "Rendimiento por anuncio · top 10", <AdList ads={data.ads} configured={data.adSpend.configured} />);
          if (id === "clients") return widget(id, "Clientes y ventas", <ClientsChart series={data.series} granularity={granularity} />);
          if (id === "sales") return widget(id, "Ventas por período", <SalesChart series={data.series} granularity={granularity} />);
          if (id === "products") return widget(id, "Top productos vendidos", <ProductList products={data.products} />);
          return <Heatmap key={id} data={data.heatmap} editing={editing} onRemove={() => saveHidden([...hidden, id])} />;
        })}
      </div>
      {!visible.length && <p className="pp-loading">No hay widgets en el panel. Agrégalos con “Agregar widget”.</p>}
      <p className="pp-foot">* Incluye pedidos pendientes de pago. Datos del CRM en hora de Lima; se actualiza cada minuto.</p>
    </>}
  </section>;
}

function Funnel({ k }: { k: Kpis }) {
  const W = 525, base = Math.max(1, k.incoming);
  const answeredRate = k.answered / base, saleRate = k.withSale / base;
  const bottom = Math.max(0.08, Math.min(1, saleRate)) * W;
  const middleTop = Math.max(bottom, answeredRate * W);
  const cx = W / 2;
  return <div className="pp-funnel">
    <svg viewBox={`0 0 ${W} 255`} role="img" aria-label={`Entrantes ${k.incoming}, respondidas ${k.answered}, con venta ${k.withSale}`}>
      <rect x="0" y="0" width={W} height="82" fill={NAVY} />
      <polygon points={`${cx - middleTop / 2},86 ${cx + middleTop / 2},86 ${cx + bottom / 2},170 ${cx - bottom / 2},170`} fill={INDIGO} />
      <rect x={cx - bottom / 2} y="173" width={bottom} height="82" fill={PURPLE} />
    </svg>
    <dl>
      <div><dt>Entrantes</dt><dd><b>{num(k.incoming)}</b> <span>100%</span></dd></div>
      <div><dt>Respondidas</dt><dd><b>{num(k.answered)}</b> <span>{pct(answeredRate, 0)}</span></dd></div>
      <div><dt>Con venta</dt><dd><b>{num(k.withSale)}</b> <span>{pct(saleRate, 0)}</span></dd></div>
    </dl>
  </div>;
}

function RankList<T>({ rows, render, empty }: { rows: T[]; render: (row: T, index: number) => React.ReactNode; empty: string }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return <p className="pp-empty">{empty}</p>;
  const shown = open ? rows : rows.slice(0, 10);
  return <div className="pp-rank-wrap">
    <ol className="pp-rank">{shown.map(render)}</ol>
    {!open && rows.length > 10 &&<button type="button" className="pp-more" onClick={() => setOpen(true)}>+{rows.length - 10} más ⌄</button>}
  </div>;
}

function ProductList({ products }: { products: Product[] }) {
  const max = Math.max(1, ...products.map((item) => item.units));
  return <RankList rows={products} empty="Aún no hay pedidos registrados en este período." render={(item, index) =>
    <li key={item.name}><i>{index + 1}</i><div><span>{item.name}</span><u><s style={{ width: `${Math.max(3, item.units / max * 100)}%` }} /></u></div><em><b>{num(item.units)}</b><small>{num(Math.round(item.amount))}</small></em></li>} />;
}

function AdList({ ads, configured }: { ads: Ad[]; configured: boolean }) {
  const max = Math.max(1, ...ads.map((item) => item.conversations));
  return <RankList rows={ads} empty="Aún no llegan chats desde anuncios de Meta en este período." render={(item, index) => {
    const label = `${item.headline || "Anuncio sin título"}${item.adId ? ` · ${item.adId}` : ""}`;
    const link = item.adId ? `https://adsmanager.facebook.com/adsmanager/manage/ads?selected_ad_ids=${encodeURIComponent(item.adId)}` : null;
    return <li key={item.adId || index}><i>{index + 1}</i><div><span title={label}>{label}{link && <a href={link} target="_blank" rel="noreferrer" aria-label="Abrir en Meta Ads Manager">↗</a>}</span><u><s style={{ width: `${Math.max(3, item.conversations / max * 100)}%` }} /></u></div>
      <em><b>{num(item.conversations)}</b><small>{num(item.sales)} · {pct(item.rate)}{configured && item.spend !== null ? ` · ${soles2(item.spend)}` : ""}</small></em></li>;
  }} />;
}

function xLabel(bucket: string, granularity: string) { return granularity === "month" ? monthLabel(bucket) : shortDate(bucket); }

function ClientsChart({ series, granularity }: { series: Point[]; granularity: string }) {
  const W = 640, left = 62, right = 10, plot = W - left - right;
  const n = series.length, step = n > 1 ? plot / (n - 1) : 0;
  const x = (i: number) => left + (n > 1 ? i * step : plot / 2);
  const clientsMax = niceMax(Math.max(...series.map((p) => p.clients), 2));
  const saleMax = niceMax(Math.max(...series.map((p) => p.withSale), 2));
  const rates = series.map((p) => p.clients ? p.withSale / p.clients : 0);
  const rateMax = Math.max(0.1, niceMax(Math.max(...rates, 0.01)));
  const block = (top: number, height: number, max: number, format: (v: number) => string) => [0.5, 1].map((f) =>
    <g key={f}><line x1={left} x2={W - right} y1={top + height - height * f} y2={top + height - height * f} className="pp-grid-line" /><text x={left - 6} y={top + height - height * f + 4} textAnchor="end">{format(max * f)}</text></g>);
  const line = (values: number[], top: number, height: number, max: number) => values.map((v, i) => [x(i), +(top + height - (v / max) * height).toFixed(1)] as [number, number]);
  const clientPts = line(series.map((p) => p.clients), 22, 50, clientsMax);
  const ratePts = line(rates, 222, 42, rateMax);
  const every = tickEvery(n);
  const barW = Math.max(3, Math.min(16, step * 0.6 || 16));
  return <svg className="pp-chart" viewBox={`0 0 ${W} 290`} role="img" aria-label="Clientes, clientes con venta y tasa de conversión por período">
    <text x="4" y="12" className="pp-chart-title" fill={PURPLE}>Clientes</text>
    {block(22, 50, clientsMax, num)}
    {n > 0 && <path d={`${smoothPath(clientPts)} L${x(n - 1)},72 L${x(0)},72 Z`} fill="#f3e8f2" opacity=".8" />}
    <path d={smoothPath(clientPts)} fill="none" stroke={PURPLE} strokeWidth="2" />
    {clientPts.map(([px, py], i) => <circle key={i} cx={px} cy={py} r="3" fill={PURPLE}><title>{`${xLabel(series[i].bucket, granularity)}: ${num(series[i].clients)} clientes`}</title></circle>)}
    <text x="4" y="106" className="pp-chart-title" fill={NAVY}>Con venta</text>
    {block(116, 50, saleMax, num)}
    {series.map((p, i) => { const h = (p.withSale / saleMax) * 50; return <rect key={i} x={x(i) - barW / 2} y={166 - h} width={barW} height={Math.max(h, p.withSale ? 2 : 0)} rx="2" fill={NAVY}><title>{`${xLabel(p.bucket, granularity)}: ${num(p.withSale)} con venta`}</title></rect>; })}
    <text x="4" y="208" className="pp-chart-title" fill={INDIGO}>Tasa de conversión</text>
    {block(222, 42, rateMax, (v) => `${(v * 100).toFixed(1)}%`)}
    <path d={smoothPath(ratePts)} fill="none" stroke={INDIGO} strokeWidth="2" />
    {ratePts.map(([px, py], i) => <circle key={i} cx={px} cy={py} r="3" fill={INDIGO}><title>{`${xLabel(series[i].bucket, granularity)}: ${pct(rates[i])}`}</title></circle>)}
    {series.map((p, i) => i % every === 0 ? <text key={i} x={x(i)} y="284" textAnchor="middle">{xLabel(p.bucket, granularity)}</text> : null)}
  </svg>;
}

function SalesChart({ series, granularity }: { series: Point[]; granularity: string }) {
  const W = 640, H = 290, left = 48, right = 14, top = 12, bottom = 34, plot = W - left - right, height = H - top - bottom;
  const n = series.length;
  const max = niceMax(Math.max(...series.map((p) => p.orders), 5));
  const x = (i: number) => left + (n > 1 ? i * plot / (n - 1) : plot / 2);
  const pts = series.map((p, i) => [x(i), +(top + height - (p.orders / max) * height).toFixed(1)] as [number, number]);
  const ticks = [0, 0.2, 0.4, 0.6, 0.8, 1];
  const every = tickEvery(n);
  return <svg className="pp-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Pedidos por período">
    {ticks.map((f) => <g key={f}><line x1={left} x2={W - right} y1={top + height - height * f} y2={top + height - height * f} className="pp-grid-line" /><text x={left - 8} y={top + height - height * f + 4} textAnchor="end">{num(Math.round(max * f))}</text></g>)}
    {n > 0 && <path d={`${smoothPath(pts)} L${x(n - 1)},${top + height} L${x(0)},${top + height} Z`} fill="#f3e8f2" opacity=".75" />}
    <path d={smoothPath(pts)} fill="none" stroke={PURPLE} strokeWidth="2.4" />
    {pts.map(([px, py], i) => <circle key={i} cx={px} cy={py} r="3.5" fill={PURPLE}><title>{`${xLabel(series[i].bucket, granularity)}: ${num(series[i].orders)} pedidos · ${soles(series[i].amount)}`}</title></circle>)}
    {series.map((p, i) => i % every === 0 ? <text key={i} x={x(i)} y={H - 10} textAnchor="middle">{xLabel(p.bucket, granularity)}</text> : null)}
  </svg>;
}

function Heatmap({ data, editing, onRemove }: { data: { activity: Cell[]; sales: Cell[] }; editing: boolean; onRemove: () => void }) {
  const [mode, setMode] = useState<"activity" | "sales">("activity");
  const cells = data[mode];
  const value = (day: number, hour: number) => cells.find((c) => c.day === day && c.hour === hour)?.value ?? 0;
  const max = Math.max(1, ...cells.map((c) => c.value));
  const hours = [21, 18, 15, 12, 9, 6, 3, 0];
  const days = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  const color = (v: number) => {
    if (!v) return "#f5f0f4";
    const t = Math.min(1, v / max), from = [229, 211, 228], to = [106, 47, 101];
    return `rgb(${from.map((c, i) => Math.round(c + (to[i] - c) * (0.15 + 0.85 * t))).join(",")})`;
  };
  return <article className="pp-card pp-heatmap">
    <header><div><h2>Horarios de mayor actividad y de mayor venta</h2></div>{editing && <button type="button" className="pp-remove" onClick={onRemove} aria-label="Quitar horarios">✕</button>}</header>
    <div className="pp-toggle" role="tablist">{([["activity", "Actividad"], ["sales", "Ventas"]] as const).map(([id, label]) =>
      <button type="button" role="tab" key={id} aria-selected={mode === id} className={mode === id ? "on" : ""} onClick={() => setMode(id)}>{label}</button>)}</div>
    <div className="pp-heat">
      {hours.map((hour) => <div className="pp-heat-row" key={hour}><span>{hour}</span>{days.map((name, index) => { const v = value(index + 1, hour);
        return <i key={name} style={{ background: color(v) }} title={`${name} ${String(hour).padStart(2, "0")}:00–${String(hour + 2).padStart(2, "0")}:59 · ${num(v)} ${mode === "activity" ? "mensajes" : "pedidos"}`} />; })}</div>)}
      <div className="pp-heat-row pp-heat-days"><span />{days.map((name, index) => <b key={name} title={name}>{index + 1}</b>)}</div>
    </div>
    <div className="pp-legend"><div><span>0</span><span>{num(max)}</span></div><i /></div>
    <p className="pp-note">Días: 1 = lunes … 7 = domingo. Horas en bloques de 3 h (hora de Lima).</p>
  </article>;
}
