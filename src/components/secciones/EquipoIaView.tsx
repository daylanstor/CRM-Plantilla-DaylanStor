"use client";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, chatHref, money, useJson } from "@/components/secciones/kit";

// Equipo IA: el plano de cómo trabaja el marketing del negocio, con datos reales de los últimos 7 días.
// 01 entradas → 02 datos → 03 cerebro (y lo que tú apruebas) → 04 departamentos → 05 resumen.
type Counts = Record<"newChats" | "adChats" | "contacts" | "ordersAll" | "ordersWeek" | "revenueWeek" | "aiOrdersWeek" | "crmCampaigns" | "pausedCampaigns" |
  "aiMessages" | "aiChats" | "waitingHuman" | "hotLeads" | "warmLeads" | "openTasks" | "overdueTasks" | "rompevistos" | "broadcastSent" | "toDeliver" |
  "delivered" | "draftKnowledge" | "proofsToCheck", number>;
type Data = {
  since: string; today: string; counts: Counts;
  days: { date: string; chats: number; orders: number }[];
  topAds: { adId: string; headline: string | null; chats: number; orders: number; revenue: number }[];
  weekSales: { name: string; conversationId: string; amount: number; status: string; closedBy: string; shippedAt: string | null }[];
  content: { products: number; withVideo: number; withPhoto: number };
  ads: { configured: boolean; spend: number; currency: string | null; weeklyBudget: number; activeCampaigns: number; conversations: number;
    split: { name: string; account: string; spend: number; conversations: number }[]; error?: string };
};
type Status = "on" | "manual" | "off";
const STATUS: Record<Status, string> = { on: "Agente activo", manual: "Lo haces con Claude", off: "Sin actividad" };

function Tool({ icon, label }: { icon: string; label: string }) {
  return <span className="eq-tool"><i>{icon}</i>{label}</span>;
}
function Dept({ n, title, tools, status, metrics, href, cta }: { n: string; title: string; tools: [string, string][]; status: Status;
  metrics: [string, React.ReactNode][]; href: string; cta: string }) {
  return <section className={`eq-dept ${status}`}>
    <header><small>{n}</small><h3>{title}</h3></header>
    <div className="eq-tools">{tools.map(([i, l]) => <Tool key={l} icon={i} label={l} />)}</div>
    <dl>{metrics.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    <footer><span className={`eq-pill ${status}`}>● {STATUS[status]}</span><a href={href} target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer">{cta} ›</a></footer>
  </section>;
}

function GrowthChart({ days }: { days: Data["days"] }) {
  const w = 560, h = 150, pad = 18;
  const max = Math.max(1, ...days.map((d) => d.chats));
  const x = (i: number) => pad + (i * (w - pad * 2)) / Math.max(1, days.length - 1);
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const line = (key: "chats" | "orders") => days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join(" ");
  const label = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("es-PE", { weekday: "short" }).replace(".", "");
  return <svg className="eq-chart" viewBox={`0 0 ${w} ${h + 16}`} role="img" aria-label="Chats nuevos y pedidos por día">
    {[0.5, 1].map((f) => <line key={f} x1={pad} x2={w - pad} y1={y(max * f)} y2={y(max * f)} stroke="#e2e8f0" strokeDasharray="3 4" />)}
    <path d={`${line("chats")} L${x(days.length - 1)},${h - pad} L${x(0)},${h - pad} Z`} fill="#22c55e14" />
    <path d={line("chats")} fill="none" stroke="#16a34a" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d={line("orders")} fill="none" stroke="#0f1b2d" strokeWidth="2" strokeDasharray="5 4" strokeLinecap="round" />
    {days.map((d, i) => <g key={d.date}>
      <circle cx={x(i)} cy={y(d.chats)} r="3.5" fill="#16a34a"><title>{`${d.chats} chats · ${d.orders} pedidos`}</title></circle>
      {d.orders > 0 && <circle cx={x(i)} cy={y(d.orders)} r="3" fill="#0f1b2d" />}
      <text x={x(i)} y={h + 10} textAnchor="middle" fontSize="11" fill="#64748b">{label(d.date)}</text>
    </g>)}
  </svg>;
}

export default function EquipoIaView() {
  const { data, error, loading, reload } = useJson<Data>("/api/equipo-ia");
  const c = data?.counts;
  const ads = data?.ads;
  const usd = (v: number) => ads?.currency && ads.currency !== "PEN" ? `${ads.currency} ${v.toFixed(2)}` : money(v);
  const approvals = c ? [
    { n: c.pausedCampaigns, label: "campañas listas en pausa para activar", href: "/campaigns" },
    { n: c.proofsToCheck, label: "capturas de adelanto por validar", href: "/por-cobrar" },
    { n: c.waitingHuman, label: "chats en manos de un asesor esperando respuesta", href: "/" },
    { n: c.overdueTasks, label: "seguimientos vencidos", href: "/tasks" },
    { n: c.draftKnowledge, label: "fichas del vendedor IA sin aprobar", href: "/knowledge" },
  ] : [];
  const pending = approvals.reduce((s, a) => s + a.n, 0);
  const maxSplit = Math.max(1, ...(ads?.split ?? []).map((r) => r.spend));
  const costPerChat = ads && ads.spend > 0 && (c?.adChats ?? 0) > 0 ? ads.spend / (c?.adChats ?? 1) : null;

  return <main className="app-shell"><AppSidebar /><section className="sx-page eq-page">
    <Hero kicker="🤖 EQUIPO IA" title="Tu equipo de agentes de marketing" text="Cómo se mueve tu negocio esta semana: de dónde llegan los clientes, qué hace cada agente y qué te toca aprobar a ti.">
      <Kpi label="gasto en anuncios · 7 días" value={ads ? (ads.configured ? usd(ads.spend) : "—") : "…"} />
      <Kpi label="chats nuevos" value={c?.newChats ?? "…"} />
      <Kpi label="pedidos" value={c?.ordersWeek ?? "…"} />
      <Kpi label="vendido" value={c ? money(c.revenueWeek) : "…"} />
      <Kpi label="te toca aprobar" value={c ? pending : "…"} tone={pending > 0 ? "warn" : undefined} />
    </Hero>
    <Help>Es el mapa del video "equipo de agentes": arriba lo que entra (anuncios, WhatsApp, tienda), al medio lo que decide la IA y abajo cada departamento con su agente y sus números de los últimos 7 días. Toca &quot;Abrir&quot; en cualquier bloque para ir a la sección donde se trabaja. Los videos se hacen en Flow y las voces en ElevenLabs con Claude; nada se publica ni gasta sin tu aprobación.</Help>
    {error && <p className="sx-error">{error}</p>}
    {loading && !data && <p className="sx-empty">Armando el plano de tu equipo…</p>}
    {data && c && ads && <>
      <div className="eq-flow">
        <section className="eq-stage"><h2><b>01</b> Entradas <small>de dónde llegan</small></h2>
          <div className="eq-inputs">
            <a href="/meta-ads"><i>∞</i>Anuncios Meta<b>{c.adChats}</b><small>chats de anuncios</small></a>
            <a href="/"><i>✆</i>WhatsApp<b>{Math.max(0, c.newChats - c.adChats)}</b><small>chats directos</small></a>
            <a href="/mi-tienda"><i>🛍</i>Tienda online<b>{c.ordersWeek}</b><small>pedidos (todos los canales)</small></a>
          </div></section>
        <section className="eq-stage"><h2><b>02</b> Datos <small>todo queda registrado</small></h2>
          <div className="eq-dbs">
            <a href="/campaigns" className="blue"><span />anuncios<b>{ads.activeCampaigns} activas</b><small>{c.crmCampaigns} creadas en el CRM</small></a>
            <a href="/contacts" className="green"><span />clientes<b>{c.contacts.toLocaleString("es-PE")}</b><small>contactos guardados</small></a>
            <a href="/pedidos" className="brown"><span />ventas<b>{c.ordersAll.toLocaleString("es-PE")}</b><small>pedidos en total</small></a>
          </div></section>
      </div>
      <div className="eq-arrow">↓</div>
      <section className="eq-brain">
        <h2><b>03</b> El cerebro · director de crecimiento</h2>
        <div className="eq-brain-row">
          <div><Tool icon="✳" label="Claude" /><p><b>Escribe</b> guiones, textos de anuncios y respuestas.</p></div>
          <div><Tool icon="🤖" label="Vendedor IA" /><p><b>Decide y responde</b> en WhatsApp: {c.aiChats} chats atendidos, {c.aiMessages} mensajes.</p></div>
          <div><Tool icon="🎬" label="Flow" /><Tool icon="Ⅱ" label="ElevenLabs" /><p><b>Crea</b> los videos (Flow) y les pone voz (ElevenLabs).</p></div>
          <div className={pending ? "eq-you warn" : "eq-you"}><Tool icon="✓" label="Tú" /><p><b>Solo apruebas.</b></p>
            <ul>{approvals.map((a) => <li key={a.label}><a href={a.href}><b>{a.n}</b> {a.label}</a></li>)}</ul></div>
        </div>
        <p className="eq-motto">Claude escribe · el vendedor IA decide · Flow y ElevenLabs producen · <b>tú apruebas</b>.</p>
      </section>
      <div className="eq-arrow">↓</div>
      <h2 className="eq-title"><b>04</b> Departamentos <small>cada área, sus herramientas y su agente</small></h2>
      <div className="eq-depts">
        <Dept n="01" title="Investigación" status="manual" href="https://www.facebook.com/ads/library/" cta="Biblioteca de anuncios"
          tools={[["∞", "Biblioteca Meta"], ["✳", "Claude"]]} metrics={[["Qué hace", "Revisa anuncios de la competencia y aprende su estructura (no se copian)"]]} />
        <Dept n="02" title="Anuncios" status={ads.activeCampaigns ? "on" : "off"} href="/campaigns" cta="Abrir campañas"
          tools={[["∞", "Campañas"], ["✳", "Escribe"], ["🎬", "Flow"], ["✓", "Apruebas"]]}
          metrics={[["Campañas activas", ads.activeCampaigns], ["Gasto 7 días", ads.configured ? usd(ads.spend) : "—"], ["Costo por chat", costPerChat ? usd(costPerChat) : "—"]]} />
        <Dept n="03" title="Contenido" status="manual" href="/catalogo" cta="Ver productos"
          tools={[["🎬", "Flow"], ["Ⅱ", "ElevenLabs"], ["✳", "Guiones"]]}
          metrics={[["Productos con foto", `${data.content.withPhoto}/${data.content.products}`], ["Productos con video", `${data.content.withVideo}/${data.content.products}`]]} />
        <Dept n="04" title="Clientes potenciales" status={c.adChats ? "on" : "off"} href="/?vista=meta" cta="Chats de anuncios"
          tools={[["∞", "Anuncios"], ["✆", "WhatsApp"], ["🏷", "Etiquetas"]]}
          metrics={[["Llegaron por anuncio", c.adChats], ["Calientes", c.hotLeads], ["Interesados", c.warmLeads]]} />
        <Dept n="05" title="Vendedor IA" status={c.aiMessages ? "on" : "off"} href="/knowledge" cta="Configurar vendedor"
          tools={[["🤖", "Vendedor IA"], ["✆", "WhatsApp"], ["📸", "Fotos y video"]]}
          metrics={[["Chats atendidos", c.aiChats], ["Ventas cerradas por IA", c.aiOrdersWeek], ["Pasaron a asesor", c.waitingHuman]]} />
        <Dept n="06" title="Seguimientos" status={c.rompevistos || c.broadcastSent || c.openTasks ? "on" : "off"} href="/tasks" cta="Ver seguimientos"
          tools={[["↻", "Rompevistos"], ["📣", "Difusiones"], ["✓", "Tareas"]]}
          metrics={[["Rompevistos enviados", c.rompevistos], ["Difusiones enviadas", c.broadcastSent], ["Tareas abiertas", c.openTasks]]} />
        <Dept n="07" title="Entregas" status={c.toDeliver || c.delivered ? "on" : "off"} href="/reparto" cta="Hoja de reparto"
          tools={[["🛵", "Lima"], ["🚚", "Shalom"], ["S/", "Cobros"]]}
          metrics={[["Por entregar", c.toDeliver], ["Despachados / cobrados", c.delivered], ["Capturas por validar", c.proofsToCheck]]} />
        <Dept n="08" title="Avisos al celular" status="on" href="/settings" cta="Notificaciones"
          tools={[["🔔", "Push"], ["✆", "WhatsApp"]]} metrics={[["Te avisa de", "chats nuevos, pedidos, pagos y clientes que piden asesor"]]} />
      </div>
      <div className="eq-arrow">↓</div>
      <h2 className="eq-title"><b>05</b> Datos y resumen <small>{data.since} → {data.today}</small></h2>
      <div className="eq-summary">
        <section className="sx-card eq-wide"><h2>Resumen de crecimiento<small>últimos 7 días</small></h2>
          <div className="eq-mini">
            <span><small>Gasto en anuncios</small><b>{ads.configured ? usd(ads.spend) : "—"}</b><em>tope semanal {ads.weeklyBudget ? usd(ads.weeklyBudget) : "—"}</em></span>
            <span><small>Chats nuevos</small><b>{c.newChats}</b><em>{c.adChats} por anuncios</em></span>
            <span><small>Pedidos</small><b>{c.ordersWeek}</b><em>{c.aiOrdersWeek} cerrados por la IA</em></span>
            <span><small>Vendido</small><b>{money(c.revenueWeek)}</b><em>{c.ordersWeek ? `ticket ${money(c.revenueWeek / c.ordersWeek)}` : "sin pedidos"}</em></span>
          </div>
          <GrowthChart days={data.days} />
          <p className="eq-legend"><i className="g" /> chats nuevos <i className="n" /> pedidos</p>
        </section>
        <section className="sx-card"><h2>Reparto del presupuesto<small>{ads.activeCampaigns} activas</small></h2>
          {!ads.configured ? <p className="sx-empty">Conecta Meta en Cuentas publicitarias para ver el gasto.</p>
            : ads.split.length ? <>{ads.split.map((r, i) => <div key={`${r.name}-${i}`} className="eq-split">
              <span><b>{r.name}</b><small>{r.account} · {r.conversations} conversaciones</small></span>
              <div><i style={{ width: `${Math.max(4, (r.spend / maxSplit) * 100)}%` }} className={i < 3 ? "top" : ""} /></div>
              <em>{usd(r.spend)}</em></div>)}
              {ads.weeklyBudget > 0 && <p className="eq-cap">Tope de la semana: <b>{usd(ads.weeklyBudget)}</b> · usado {Math.round((ads.spend / ads.weeklyBudget) * 100)}%</p>}</>
            : <p className="sx-empty">Sin gasto en los últimos 7 días.</p>}
          {ads.error && <p className="sx-error" style={{ fontSize: 12 }}>Meta: {ads.error}</p>}
        </section>
        <section className="sx-card"><h2>Mejores anuncios<small>por ventas</small></h2>
          {data.topAds.length ? data.topAds.map((a) => <div key={a.adId} className="sx-row">
            <span><strong>{a.headline || `Anuncio ${a.adId.slice(-5)}`}</strong><small>{a.chats} chats · {a.orders} pedidos</small></span>
            <b>{money(a.revenue)}</b></div>) : <p className="sx-empty">Aún no llegan chats por anuncios esta semana.</p>}
        </section>
        <section className="sx-card"><h2>Ventas de la semana<small>las más grandes</small></h2>
          {data.weekSales.length ? data.weekSales.map((s, i) => <a key={`${s.conversationId}-${i}`} className="sx-row" href={chatHref(s.conversationId)}>
            <span><strong>{s.name}</strong><small>{s.closedBy === "AI" ? "cerró la IA" : s.closedBy === "HUMAN" ? "cerró un asesor" : ""}</small></span>
            <span style={{ textAlign: "right" }}><b>{money(s.amount)}</b><small><span className={`sx-badge ${s.status === "PAID" ? "" : "warn"}`}>{s.status === "PAID" ? "pagado" : s.shippedAt ? "en camino" : "pendiente"}</span></small></span>
          </a>) : <p className="sx-empty">Sin ventas esta semana.</p>}
        </section>
      </div>
      <p style={{ textAlign: "center", marginTop: 18 }}><button className="sx-ghost" onClick={() => void reload()}>↻ Actualizar</button></p>
    </>}
  </section></main>;
}
