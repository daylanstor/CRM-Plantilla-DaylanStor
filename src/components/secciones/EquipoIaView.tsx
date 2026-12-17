"use client";
import AppSidebar from "@/components/AppSidebar";
import { chatHref, money, useJson } from "@/components/secciones/kit";

// Equipo IA: el plano del equipo de agentes que maneja el marketing (como un diagrama de arquitectura):
// archivos a la izquierda, 01 entradas · 02 datos · lo que corta el ciclo, 03 cerebro, 04 departamentos, 05 datos y resumen,
// y a la derecha 06 tú, tu equipo y la velocidad. Todo con datos reales de los últimos 7 días y enlaces a cada sección.
type Counts = Record<"newChats" | "adChats" | "contacts" | "ordersAll" | "ordersWeek" | "revenueWeek" | "aiOrdersWeek" | "crmCampaigns" | "pausedCampaigns" |
  "aiMessages" | "aiChats" | "waitingHuman" | "hotLeads" | "warmLeads" | "openTasks" | "overdueTasks" | "rompevistos" | "broadcastSent" | "toDeliver" |
  "delivered" | "draftKnowledge" | "proofsToCheck", number>;
type Data = {
  since: string; today: string; counts: Counts;
  extra: { bigSales: number; calls: number; todayOrders: number; todayRevenue: number; aiToday: number; replySeconds: number };
  team: { name: string; role: string }[];
  files: { folder: string; name: string; href: string }[];
  days: { date: string; chats: number; orders: number }[];
  topAds: { adId: string; headline: string | null; chats: number; orders: number; revenue: number }[];
  weekSales: { name: string; conversationId: string; amount: number; status: string; closedBy: string; shippedAt: string | null }[];
  content: { products: number; withVideo: number; withPhoto: number };
  ads: { configured: boolean; spend: number; currency: string | null; weeklyBudget: number; activeCampaigns: number; conversations: number;
    split: { name: string; account: string; spend: number; conversations: number }[]; error?: string };
};

// Íconos de herramienta: un cuadrito de color con un glifo (no se usan logos de otras marcas).
const T = {
  meta: ["∞", "#e8f0fe", "#1d4ed8"], ig: ["◎", "#fde7f3", "#be185d"], tiktok: ["♪", "#f1f5f9", "#0f172a"], fb: ["f", "#e0ecff", "#1d4ed8"],
  wa: ["✆", "#dcfce7", "#15803d"], shop: ["▤", "#f1f5f9", "#334155"], claude: ["✳", "#fff1ea", "#c2410c"], ia: ["◆", "#fbcfe8", "#9d174d"],
  flow: ["▶", "#ecfccb", "#3f6212"], voz: ["Ⅱ", "#f1f5f9", "#0f172a"], ok: ["✓", "#dcfce7", "#15803d"], tag: ["#", "#f1f5f9", "#334155"],
  cal: ["▦", "#e0f2fe", "#0369a1"], call: ["☎", "#f1f5f9", "#0f172a"], rv: ["↻", "#ede9fe", "#6d28d9"], send: ["📣", "#fef9c3", "#854d0e"],
  truck: ["🚚", "#fef3c7", "#92400e"], moto: ["🛵", "#fef3c7", "#92400e"], cash: ["S/", "#dcfce7", "#15803d"], bell: ["🔔", "#fef9c3", "#854d0e"],
  lib: ["▣", "#e8f0fe", "#1d4ed8"], doc: ["≡", "#f1f5f9", "#334155"], clock: ["◷", "#f1f5f9", "#334155"], search: ["⌕", "#f1f5f9", "#334155"],
} as const;
type ToolKey = keyof typeof T;
function Ico({ k, label }: { k: ToolKey; label?: string }) {
  const [g, bg, fg] = T[k];
  return <span className="pl-ico"><i style={{ background: bg, color: fg }}>{g}</i>{label && <small>{label}</small>}</span>;
}
function Node({ n }: { n: string }) { return <span className="pl-node">{n}</span>; }
function Head({ n, title, sub }: { n: string; title: string; sub: string }) {
  return <header className="pl-head"><b>{n ? `${n} · ${title}` : title}</b><small>{sub}</small></header>;
}
function Dept({ title, tools, on, stat, href }: { title: string; tools: [ToolKey, string][]; on: boolean; stat: string; href: string }) {
  return <a className={`pl-dept${on ? " on" : ""}`} href={href} target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
    <h4>{title}</h4>
    <div className="pl-row">{tools.map(([k, l]) => <Ico key={l} k={k} label={l} />)}</div>
    <p>{stat}</p>
    <footer><span>● {on ? "Agente activo" : "En espera"}</span><em>{on ? "en línea" : "manual"}</em></footer>
  </a>;
}

function GrowthChart({ days }: { days: Data["days"] }) {
  const w = 560, h = 140, pad = 16;
  const max = Math.max(1, ...days.map((d) => d.chats));
  const x = (i: number) => pad + (i * (w - pad * 2)) / Math.max(1, days.length - 1);
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const line = (key: "chats" | "orders") => days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join(" ");
  const label = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("es-PE", { weekday: "short" }).replace(".", "");
  return <svg className="pl-chart" viewBox={`0 0 ${w} ${h + 16}`} role="img" aria-label="Chats nuevos y pedidos por día">
    <line x1={pad} x2={w - pad} y1={y(max / 2)} y2={y(max / 2)} stroke="#e2e8f0" strokeDasharray="3 4" />
    <path d={`${line("chats")} L${x(days.length - 1)},${h - pad} L${x(0)},${h - pad} Z`} fill="#22c55e14" />
    <path d={line("chats")} fill="none" stroke="#16a34a" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d={line("orders")} fill="none" stroke="#0f172a" strokeWidth="1.8" strokeDasharray="5 4" />
    {days.map((d, i) => <g key={d.date}><circle cx={x(i)} cy={y(d.chats)} r="3.5" fill="#16a34a"><title>{`${d.chats} chats · ${d.orders} pedidos`}</title></circle>
      <text x={x(i)} y={h + 10} textAnchor="middle" fontSize="11" fill="#64748b">{label(d.date)}</text></g>)}
  </svg>;
}

export default function EquipoIaView() {
  const { data, error, loading, reload } = useJson<Data>("/api/equipo-ia");
  const c = data?.counts, x = data?.extra, ads = data?.ads;
  const cur = (v: number) => ads?.currency && ads.currency !== "PEN" ? `${ads.currency} ${v.toFixed(2)}` : money(v);
  const pending = c ? c.pausedCampaigns + c.proofsToCheck + c.waitingHuman + c.overdueTasks + c.draftKnowledge : 0;
  const usedPct = ads && ads.weeklyBudget > 0 ? Math.round((ads.spend / ads.weeklyBudget) * 100) : null;
  const folders = data ? [...new Set(data.files.map((f) => f.folder))] : [];
  const maxSplit = Math.max(1, ...(ads?.split ?? []).map((r) => r.spend));
  const secs = x ? Math.round(x.replySeconds) : 0;

  return <main className="app-shell"><AppSidebar /><section className="sx-page pl-page">
    <div className="pl-board">
      <div className="pl-brand">≡ Mi Negocio · Equipo IA</div>
      <div className="pl-logos"><Ico k="claude" /><Ico k="voz" /><Ico k="flow" /><Ico k="ia" /></div>
      <h1>Equipo de agentes IA<br />que maneja tu marketing</h1>
      {error && <p className="sx-error">{error}</p>}
      {loading && !data && <p className="sx-empty">Dibujando el plano de tu equipo…</p>}
      {data && c && x && ads && <div className="pl-layout">
        {/* Archivos: lo que el equipo tiene guardado. */}
        <aside className="pl-files">
          <b>ARCHIVOS</b>
          <a href="/knowledge">marca.md</a><a href="/knowledge">reglas.md</a>
          {folders.map((f) => <div key={f}><a className="dir" href={data.files.find((i) => i.folder === f)?.href}>{f}/</a>
            {data.files.filter((i) => i.folder === f).map((i, n) => <a key={`${i.name}-${n}`} href={i.href} title={i.name}>{i.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 22)}.md</a>)}</div>)}
          <a className="dir" href="/contacts">clientes/</a><a href="/contacts">{c.contacts}-contactos.db</a>
          <a className="dir" href="/pedidos">ventas/</a><a href="/pedidos">{c.ordersAll}-pedidos.db</a>
          <a className="dir" href="/reportes">resumen/</a><a href="/reportes">hoy.md</a><a href="/reportes">semana.md</a>
        </aside>

        <div className="pl-main">
          <div className="pl-top">
            <section className="pl-box"><Head n="01" title="ENTRADAS" sub="de dónde llegan" />
              <div className="pl-grid3">
                <a href="/meta-ads"><Ico k="meta" label="Anuncios" /></a><a href="/meta-ads"><Ico k="ig" label="Instagram" /></a><a href="/meta-ads"><Ico k="fb" label="Facebook" /></a>
                <a href="/"><Ico k="wa" label="WhatsApp" /></a><a href="/mi-tienda"><Ico k="shop" label="Tienda" /></a><a href="/?vista=meta"><Ico k="tag" label="Etiquetas" /></a>
              </div>
              <p className="pl-note"><b>{c.adChats}</b> por anuncios · <b>{Math.max(0, c.newChats - c.adChats)}</b> directos</p></section>
            <section className="pl-box"><Head n="02" title="DATOS" sub="todo queda registrado" />
              <div className="pl-dbs">
                <a href="/campaigns"><span className="db blue" />anuncios.db<b>{ads.activeCampaigns} activas</b></a>
                <a href="/contacts"><span className="db green" />clientes.db<b>{c.contacts}</b></a>
                <a href="/pedidos"><span className="db brown" />ventas.db<b>{c.ordersAll}</b></a>
              </div></section>
            <section className="pl-box"><Head n="" title="LO QUE CORTA EL CICLO" sub="te llega a ti" />
              <div className="pl-alerts">
                <a href="/pedidos" className={x.bigSales ? "hot" : ""}><Ico k="wa" /><span>Venta grande<b>{x.bigSales}</b></span></a>
                <a href="/" className={c.waitingHuman ? "hot" : ""}><Ico k="call" /><span>Pide asesor<b>{c.waitingHuman}</b></span></a>
                <a href="/meta-ads" className={usedPct !== null && usedPct >= 90 ? "hot" : ""}><Ico k="cash" /><span>Tope de gasto<b>{usedPct === null ? "—" : `${usedPct}%`}</b></span></a>
                <a href="/por-cobrar" className={c.proofsToCheck ? "hot" : ""}><Ico k="ia" /><span>Pago por validar<b>{c.proofsToCheck}</b></span></a>
              </div></section>
          </div>
          <div className="pl-wire"><Node n="01" /><Node n="02" /><em>Flujo A</em><Node n="03" /></div>

          <section className="pl-brain"><Head n="03" title="EL CEREBRO · DIRECTOR DE CRECIMIENTO" sub="el vendedor IA y Claude manejan todo" />
            <div className="pl-brain-cols">
              <div><h5>Ordena</h5><div className="pl-row"><Ico k="ia" label="Vendedor IA" /><Ico k="claude" label="Claude" /></div><p>{c.aiChats} chats esta semana</p></div>
              <a href="/redactor" className="pl-link"><h5>Escribe y crea ›</h5><div className="pl-row"><Ico k="claude" label="Claude" /><Ico k="flow" label="Flow" /></div><p>Redactor de anuncios</p></a>
              <div><h5>Habla</h5><div className="pl-row"><Ico k="voz" label="ElevenLabs" /><Ico k="wa" label="WhatsApp" /></div><p>{c.aiMessages} mensajes enviados</p></div>
              <div><h5>Revisa</h5><div className="pl-row"><Ico k="ia" label="Vendedor IA" /><Ico k="ok" label="Tú" /></div><p>{pending} cosas por aprobar</p></div>
            </div>
            <p className="pl-motto">Claude escribe. El vendedor IA decide. ElevenLabs habla. Flow crea. <b>Tú solo apruebas.</b></p>
          </section>
          <div className="pl-wire"><Node n="04" /></div>

          <section className="pl-depts-box"><Head n="04" title="DEPARTAMENTOS" sub="cada área, sus herramientas y su agente" />
            <div className="pl-depts">
              <Dept title="Investigación" href="https://www.facebook.com/ads/library/" on={false} stat="Mira anuncios de la competencia y aprende la estructura"
                tools={[["lib", "Biblioteca"], ["claude", "Claude"], ["doc", "Resume"]]} />
              <Dept title="Anuncios" href="/redactor" on={ads.activeCampaigns > 0} stat={`${ads.activeCampaigns} activas · ${ads.configured ? cur(ads.spend) : "—"} en 7 días`}
                tools={[["claude", "Redacta"], ["meta", "Campañas"], ["flow", "Video"], ["ok", "Apruebas"]]} />
              <Dept title="Contenido" href="/catalogo" on={data.content.withVideo > 0} stat={`${data.content.withPhoto}/${data.content.products} con foto · ${data.content.withVideo}/${data.content.products} con video`}
                tools={[["claude", "Guiones"], ["flow", "Flow"], ["voz", "Voces"]]} />
              <Dept title="Publicaciones" href="/difusiones" on={c.broadcastSent > 0} stat={`${c.broadcastSent} difusiones enviadas`}
                tools={[["send", "Difusiones"], ["shop", "Tienda"], ["wa", "Estados"]]} />
              <Dept title="Clientes potenciales" href="/?vista=meta" on={c.adChats > 0} stat={`${c.adChats} nuevos · ${c.hotLeads} calientes · ${c.warmLeads} interesados`}
                tools={[["meta", "Anuncios"], ["wa", "Mensajes"], ["tag", "Etiquetas"]]} />
              <Dept title="Llamadas a compradores" href="/mi-dia" on={x.calls > 0} stat={`${x.calls} clientes para llamar`}
                tools={[["call", "Llama"], ["ia", "Agenda"], ["wa", "Te avisa"]]} />
              <Dept title="Seguimientos" href="/tasks" on={c.rompevistos + c.openTasks > 0} stat={`${c.rompevistos} rompevistos · ${c.openTasks} tareas abiertas`}
                tools={[["rv", "Rompevistos"], ["wa", "Mensajes"], ["bell", "Avisos"]]} />
              <Dept title="Entregas y cobros" href="/por-cobrar" on={c.toDeliver + c.delivered > 0} stat={`${c.toDeliver} por entregar · ${c.delivered} despachados`}
                tools={[["truck", "Shalom"], ["cash", "Cobros"], ["ia", "Valida"]]} />
              <Dept title="Agenda" href="/reparto" on={c.toDeliver > 0} stat={`Hoy: ${x.todayOrders} pedidos · ${money(x.todayRevenue)}`}
                tools={[["cal", "Reparto"], ["moto", "Lima"], ["wa", "Confirma"]]} />
            </div>
          </section>
          <div className="pl-wire"><em>Flujo B</em><Node n="05" /><em>Flujo C</em></div>

          <section className="pl-box"><Head n="05" title="DATOS Y RESUMEN" sub="qué anuncio te trajo cada cliente" />
            <div className="pl-sum">
              <a href="/meta-ads"><Ico k="search" /><span>Atribución<b>{data.topAds[0]?.orders ? `${data.topAds[0].orders} ventas del mejor anuncio` : `${c.adChats} chats de anuncios`}</b></span></a>
              <a href="/reportes"><Ico k="doc" /><span>Resumen diario<b>{x.todayOrders} pedidos hoy</b></span></a>
              <a href="/insights"><Ico k="clock" /><span>Velocidad<b>{secs ? `${secs} s por respuesta` : "—"}</b></span></a>
              <a href="/insights"><Ico k="ia" /><span>Registro de agentes<b>{x.aiToday} mensajes hoy</b></span></a>
            </div>
          </section>
        </div>

        {/* Columna derecha: tú, tu equipo y la velocidad. */}
        <aside className="pl-side">
          <section className="pl-box"><Head n="06" title="TÚ" sub="apruebas" />
            <Ico k="wa" />
            <p className="pl-small">Ningún anuncio sale sin tu ok</p>
            <ul className="pl-approve">
              {[[c.pausedCampaigns, "campañas", "/campaigns"], [c.waitingHuman, "chats", "/"], [c.proofsToCheck, "pagos", "/por-cobrar"], [c.overdueTasks, "tareas", "/tasks"], [c.draftKnowledge, "fichas", "/knowledge"]]
                .map(([n, l, h]) => <li key={String(l)}><a href={String(h)}><b>{n}</b> {l}</a></li>)}
            </ul>
            <a className="pl-btn" href={c.pausedCampaigns ? "/campaigns" : "/"}>Aprobar</a>
          </section>
          <section className="pl-box"><Head n="" title="TU EQUIPO" sub="de verdad" />
            <div className="pl-team">{data.team.map((u) => <span key={u.name} title={`${u.name} · ${u.role === "ADMIN" ? "administrador" : "asesor"}`}>{u.name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase()}</span>)}</div>
          </section>
          <section className="pl-box"><Head n="" title="VELOCIDAD" sub="de respuesta" />
            <Ico k="clock" /><b className="pl-big">{secs || "—"}<small> s</small></b><p className="pl-small">tarda la IA en responder (mediana)</p>
          </section>
        </aside>
      </div>}
    </div>

    {data && c && ads && <div className="pl-extra">
      <section className="sx-card pl-wide"><h2>Resumen de crecimiento<small>{data.since} → {data.today}</small></h2>
        <div className="pl-kpis">
          <span><small>Gasto en anuncios</small><b>{ads.configured ? cur(ads.spend) : "—"}</b><em>tope semanal {ads.weeklyBudget ? cur(ads.weeklyBudget) : "—"}</em></span>
          <span><small>Compradores nuevos</small><b>{c.ordersWeek}</b><em>{c.aiOrdersWeek} cerró la IA</em></span>
          <span><small>Chats nuevos</small><b>{c.newChats}</b><em>{c.adChats} por anuncios</em></span>
          <span><small>Vendido</small><b>{money(c.revenueWeek)}</b><em>{c.ordersWeek ? `ticket ${money(c.revenueWeek / c.ordersWeek)}` : "sin pedidos"}</em></span>
        </div>
        <GrowthChart days={data.days} />
      </section>
      <section className="sx-card"><h2>Reparto del presupuesto · esta semana<small>{ads.activeCampaigns} activas</small></h2>
        {ads.split.length ? ads.split.map((r, i) => <div key={`${r.name}-${i}`} className="pl-split">
          <span><b>{r.name}</b><small>{r.account} · {r.conversations} conversaciones</small></span>
          <div><i className={i < 3 ? "top" : ""} style={{ width: `${Math.max(4, (r.spend / maxSplit) * 100)}%` }} /></div><em>{cur(r.spend)}</em></div>)
          : <p className="sx-empty">{ads.configured ? "Sin gasto en los últimos 7 días." : "Conecta Meta en Cuentas publicitarias."}</p>}
        {ads.weeklyBudget > 0 && <p className="pl-cap">Total {cur(ads.spend)} / {cur(ads.weeklyBudget)} · tope fijo, nunca se pasa sin tu ok</p>}
      </section>
      <section className="sx-card"><h2>Mejores anuncios<small>por ventas</small></h2>
        {data.topAds.length ? data.topAds.map((a) => <div key={a.adId} className="sx-row"><span><strong>{a.headline || `Anuncio ${a.adId.slice(-5)}`}</strong><small>{a.chats} chats · {a.orders} pedidos</small></span><b>{money(a.revenue)}</b></div>)
          : <p className="sx-empty">Sin chats de anuncios esta semana.</p>}
      </section>
      <section className="sx-card"><h2>Ventas de la semana</h2>
        {data.weekSales.length ? data.weekSales.map((s, i) => <a key={`${s.conversationId}-${i}`} className="sx-row" href={chatHref(s.conversationId)}>
          <span><strong>{s.name}</strong><small>{s.closedBy === "AI" ? "cerró la IA" : s.closedBy === "HUMAN" ? "cerró un asesor" : ""}</small></span>
          <span style={{ textAlign: "right" }}><b>{money(s.amount)}</b><small><span className={`sx-badge ${s.status === "PAID" ? "" : "warn"}`}>{s.status === "PAID" ? "pagado" : s.shippedAt ? "en camino" : "agendado"}</span></small></span></a>)
          : <p className="sx-empty">Sin ventas esta semana.</p>}
      </section>
      <p className="pl-refresh"><button className="sx-ghost" onClick={() => void reload()}>↻ Actualizar</button></p>
    </div>}
  </section></main>;
}
