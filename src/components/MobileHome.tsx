"use client";
import { useEffect, useState } from "react";
import { BRAND } from "@/lib/brand";
import { formatMoney } from "@/lib/money";
import PushToggle from "@/components/PushToggle";

// Inicio en el celular (pantallas chicas, ver mobile.css). En orden de lectura:
// 1) Hoy: lo vendido y la comparación con ayer. 2) Lo urgente, con un toque para ir. 3) Resultados de 7 o 30 días.
// 4) Ventas por día. 5) Productos más vendidos. 6) Accesos rápidos. El panel completo de la computadora queda oculto
// detrás de un botón para no cargar la pantalla.
type Counts = { attention: number; pendingOrders: number; overdueTasks: number; whatsappHandoff: number; conversations: number; userName?: string; role?: string };
type Kpis = { amount: number; conversionRate: number; withSale: number; orders: number; incoming: number };
type Panel = { kpis: Kpis; previous: Kpis | null; adSpend: { configured: boolean; total: number } | null;
  series: { bucket: string; amount: number; orders: number }[]; products: { name: string; units: number; amount: number }[] };
type Day = { sales: { todayOrders: number; todayRevenue: number; yesterdayOrders: number; yesterdayRevenue: number };
  toShip: unknown[]; atAgency: unknown[]; advance: unknown[]; hot: unknown[] };

const money = (value: number) => formatMoney(value, { decimals: 0 });
const pct = (value: number) => `${(Number(value || 0) * 100).toFixed(1)}%`;
const limaToday = () => new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);
const minusDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
const WEEK = ["D", "L", "M", "M", "J", "V", "S"];

function Delta({ now, before, money: isMoney }: { now: number; before: number | null | undefined; money?: boolean }) {
  if (before == null) return null;
  const diff = now - before;
  if (!before && !now) return <small className="mh-delta">sin cambio</small>;
  const text = isMoney ? `${diff >= 0 ? "+" : "−"}${money(Math.abs(diff))}` : before ? `${diff >= 0 ? "+" : "−"}${Math.abs(Math.round((diff / before) * 100))}%` : "nuevo";
  return <small className={`mh-delta ${diff > 0 ? "up" : diff < 0 ? "down" : ""}`}>{diff > 0 ? "▲" : diff < 0 ? "▼" : "•"} {text}</small>;
}

export default function MobileHome() {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [day, setDay] = useState<Day | null>(null);
  const [range, setRange] = useState<7 | 30>(7);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [loadingPanel, setLoadingPanel] = useState(false);
  const [greeting, setGreeting] = useState("Hola");
  const [dateLabel, setDateLabel] = useState("");
  const [full, setFull] = useState(false);

  useEffect(() => {
    const now = new Date();
    const hour = Number(new Intl.DateTimeFormat("es-PE", { hour: "numeric", hour12: false, timeZone: "America/Lima" }).format(now));
    setGreeting(hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches");
    setDateLabel(new Intl.DateTimeFormat("es-PE", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Lima" }).format(now));
    fetch("/api/nav-counts", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => { if (data) setCounts(data); }).catch(() => {});
    fetch("/api/mi-dia", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => { if (data?.sales) setDay(data); }).catch(() => {});
  }, []);

  useEffect(() => {
    if (counts?.role !== "ADMIN") return;
    const to = limaToday(), from = minusDays(to, range - 1);
    setLoadingPanel(true);
    fetch(`/api/analytics/panel?from=${from}&to=${to}&compare=1`, { cache: "no-store" }).then(r => r.ok ? r.json() : null)
      .then(data => { if (data?.kpis) setPanel(data); }).catch(() => {}).finally(() => setLoadingPanel(false));
  }, [counts?.role, range]);

  useEffect(() => { document.body.classList.toggle("m-show-full", full); }, [full]);

  const admin = counts?.role === "ADMIN";
  const name = (counts?.userName || BRAND.name).split(" ")[0];
  const urgent = [
    { n: counts?.attention ?? 0, text: "chats te esperan", one: "chat te espera", href: "/?vista=atencion", icon: "💬", tone: "red" },
    { n: counts?.pendingOrders ?? 0, text: "pedidos por confirmar", one: "pedido por confirmar", href: "/pedidos", icon: "📦", tone: "amber" },
    { n: day?.toShip.length ?? 0, text: "por despachar hoy", one: "por despachar hoy", href: "/mi-dia", icon: "🛵", tone: "teal" },
    { n: day?.advance.length ?? 0, text: "adelantos por validar", one: "adelanto por validar", href: "/mi-dia", icon: "💜", tone: "violet" },
    { n: day?.atAgency.length ?? 0, text: "por cobrar en agencia", one: "por cobrar en agencia", href: "/mi-dia", icon: "💰", tone: "amber" },
    { n: counts?.overdueTasks ?? 0, text: "seguimientos vencidos", one: "seguimiento vencido", href: "/tasks", icon: "⏰", tone: "red" },
    { n: counts?.whatsappHandoff ?? 0, text: "para atender en tu WhatsApp", one: "para atender en tu WhatsApp", href: "/mi-whatsapp", icon: "📱", tone: "teal" },
  ].filter(item => item.n > 0);

  const k = panel?.kpis, prev = panel?.previous;
  const spend = panel?.adSpend?.configured ? Number(panel.adSpend.total || 0) : null;
  const series = (panel?.series ?? []).slice(-range);
  const maxAmount = Math.max(1, ...series.map(s => Number(s.amount || 0)));
  const bestDay = series.reduce<{ bucket: string; amount: number } | null>((best, s) => (!best || s.amount > best.amount ? s : best), null);
  const topProducts = (panel?.products ?? []).filter(p => p.units > 0).slice(0, 3);

  const shortcuts = [
    { href: "/", icon: "💬", label: "Chats" },
    { href: "/pedidos", icon: "📦", label: "Pedidos" },
    { href: "/mi-dia", icon: "☀️", label: "Mi día" },
    { href: "/por-cobrar", icon: "💵", label: "Por cobrar" },
    ...(admin ? [{ href: "/meta-ads", icon: "📈", label: "Anuncios" }, { href: "/dashboard?asistente=1", icon: "✨", label: "Asistente" }] : [{ href: "/tasks", icon: "✓", label: "Seguimientos" }]),
  ];

  return <section className="m-home mh" aria-label="Inicio">
    <header className="mh-head">
      <div>
        <p className="mh-date">{dateLabel}</p>
        <h1>{greeting}, {name}</h1>
      </div>
      <a href="/settings" className="mh-avatar" aria-label="Configuración">{name.slice(0, 1).toUpperCase()}</a>
    </header>

    <PushToggle compact />
    <article className="mh-hero" aria-label="Ventas de hoy">
      <span className="mh-label">Vendido hoy</span>
      <b className="mh-big">{day ? money(day.sales.todayRevenue) : "…"}</b>
      <div className="mh-hero-row">
        <span>{day ? `${day.sales.todayOrders} ${day.sales.todayOrders === 1 ? "pedido" : "pedidos"}` : " "}</span>
        {day && <span>ayer {money(day.sales.yesterdayRevenue)}</span>}
        {day && <Delta now={day.sales.todayRevenue} before={day.sales.yesterdayRevenue} money />}
      </div>
    </article>

    <article className="mh-card">
      <header className="mh-card-head"><h2>Lo urgente</h2>{urgent.length ? <b className="mh-count">{urgent.reduce((s, u) => s + u.n, 0)}</b> : null}</header>
      {urgent.length ? urgent.map(item => <a key={item.text} href={item.href} className={`mh-row ${item.tone}`}>
        <i>{item.icon}</i><span><b>{item.n}</b> {item.n === 1 ? item.one : item.text}</span><em>›</em>
      </a>) : <p className="mh-empty">{counts ? "Todo al día. Nada pendiente por ahora ✨" : "Cargando…"}</p>}
    </article>

    {admin && <>
      <div className="mh-section-head">
        <h2>Resultados</h2>
        <div className="mh-seg" role="tablist" aria-label="Periodo">
          {([7, 30] as const).map(r => <button key={r} role="tab" aria-selected={range === r} className={range === r ? "on" : ""} onClick={() => setRange(r)}>{r} días</button>)}
        </div>
      </div>
      <div className={`mh-grid ${loadingPanel ? "loading" : ""}`}>
        <article><span>Ventas</span><b>{k ? money(k.amount) : "…"}</b>{k && <Delta now={k.amount} before={prev?.amount} />}</article>
        <article><span>Pedidos</span><b>{k ? k.orders : "…"}</b>{k && <Delta now={k.orders} before={prev?.orders} />}</article>
        <article><span>Clientes que escribieron</span><b>{k ? k.incoming : "…"}</b>{k && <Delta now={k.incoming} before={prev?.incoming} />}</article>
        <article><span>Compraron</span><b>{k ? pct(k.conversionRate) : "…"}</b>{k && <small className="mh-delta">{k.withSale} de {k.incoming}</small>}</article>
        {spend !== null && k && <article className="wide">
          <span>Anuncios Meta</span>
          <div className="mh-ads">
            <div><b>{money(spend)}</b><small>invertido</small></div>
            <div><b>{k.withSale ? money(spend / k.withSale) : "—"}</b><small>costo por venta</small></div>
            <div><b>{spend ? `${(k.amount / spend).toFixed(1)}x` : "—"}</b><small>retorno</small></div>
          </div>
        </article>}
      </div>

      {series.length > 0 && <article className="mh-card">
        <header className="mh-card-head"><h2>Ventas por día</h2>{bestDay && bestDay.amount > 0 && <small>mejor: {money(bestDay.amount)}</small>}</header>
        <div className={`mh-bars ${range === 30 ? "thin" : ""}`} aria-label="Ventas por día">
          {series.map(s => {
            const h = Math.round((Number(s.amount || 0) / maxAmount) * 100);
            const d = new Date(`${s.bucket}T12:00:00Z`);
            return <div key={s.bucket} className="mh-bar" title={`${s.bucket}: ${money(s.amount)} · ${s.orders} pedidos`}>
              <i style={{ height: `${Math.max(h, s.amount > 0 ? 6 : 2)}%` }} className={s.amount > 0 ? "" : "zero"} />
              {range === 7 && <small>{WEEK[d.getUTCDay()]}</small>}
            </div>;
          })}
        </div>
      </article>}

      {topProducts.length > 0 && <article className="mh-card">
        <header className="mh-card-head"><h2>Lo más vendido</h2></header>
        {topProducts.map((p, i) => <div key={p.name} className="mh-product">
          <i>{i + 1}</i><span>{p.name.split("·")[0].trim()}</span><b>{p.units} u.</b><small>{money(p.amount)}</small>
        </div>)}
      </article>}
    </>}

    <div className="mh-section-head"><h2>Accesos rápidos</h2></div>
    <nav className="mh-shortcuts" aria-label="Accesos rápidos">
      {shortcuts.map(s => <a key={s.href} href={s.href}><i>{s.icon}</i><span>{s.label}</span></a>)}
    </nav>

    {admin && <button className="mh-full" onClick={() => setFull(v => !v)}>{full ? "Ocultar panel completo ▲" : "Ver panel completo (como en la computadora) ▼"}</button>}
  </section>;
}
