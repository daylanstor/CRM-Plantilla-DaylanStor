"use client";
import { useEffect } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, ago, chatHref, money, useJson } from "@/components/secciones/kit";
import PushToggle from "@/components/PushToggle";

// Mi día: una sola pantalla con lo que toca hoy (despachar, cobrar, responder, llamar, seguimientos).
type Person = { conversationId: string; name: string; phone: string; amount?: number | null; since?: string; note?: string | null; level?: string; deliveryDay?: string | null; deliveryDate?: string | null; district?: string | null };
type Data = { today: string; name: string; sales: { todayOrders: number; todayRevenue: number; yesterdayOrders: number; yesterdayRevenue: number };
  toShip: Person[]; atAgency: Person[]; advance: Person[]; hot: Person[]; tasks: Person[]; calls: Person[]; closing: Person[] };

function Block({ title, hint, list, empty, right }: { title: string; hint: string; list: Person[]; empty: string; right: (p: Person) => React.ReactNode }) {
  return <section className="sx-card"><h2>{title}<small>{list.length}</small></h2><p>{hint}</p>
    {list.length ? list.map((p, i) => <a key={`${p.conversationId}-${i}`} className="sx-row" href={chatHref(p.conversationId)}>
      <span><strong>{p.name}</strong><small>{p.phone}</small></span><span style={{ textAlign: "right" }}>{right(p)}</span></a>) : <p className="sx-empty">{empty}</p>}
  </section>;
}

export default function MiDiaView() {
  // La app instalada antes abría aquí: al lanzarla (sin venir de otra pantalla) se va al Inicio, una vez por sesión.
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    if (standalone && !document.referrer && !sessionStorage.getItem("app-launched")) { sessionStorage.setItem("app-launched", "1"); window.location.replace("/dashboard"); }
    sessionStorage.setItem("app-launched", "1");
  }, []);
  const { data, error, loading } = useJson<Data>("/api/mi-dia");
  const hour = new Date().toLocaleString("es-PE", { hour: "numeric", hour12: false, timeZone: "America/Lima" });
  const greeting = Number(hour) < 12 ? "Buenos días" : Number(hour) < 19 ? "Buenas tardes" : "Buenas noches";
  const todo = data ? data.toShip.length + data.atAgency.length + data.hot.length + data.tasks.length + data.calls.length + data.closing.length : 0;
  const diff = data ? data.sales.todayRevenue - data.sales.yesterdayRevenue : 0;
  return <main className="app-shell"><AppSidebar /><section className="sx-page"><PushToggle compact />
    <Hero kicker="☀ MI DÍA" title={`${greeting}${data?.name ? `, ${data.name.split(" ")[0]}` : ""}`} text="Lo que toca hoy, en orden: primero lo que deja plata, después lo que se puede enfriar.">
      <Kpi label="vendido hoy" value={data ? money(data.sales.todayRevenue) : "…"} />
      <Kpi label={`pedidos · ayer ${data?.sales.yesterdayOrders ?? 0}`} value={data?.sales.todayOrders ?? "…"} />
      <Kpi label="vs. ayer" value={data ? `${diff >= 0 ? "+" : "−"}${money(Math.abs(diff))}` : "…"} tone={diff < 0 ? "warn" : undefined} />
      <Kpi label="cosas por hacer" value={todo} tone={todo > 15 ? "warn" : undefined} />
    </Hero>
    <Help>Junta en una pantalla lo que antes tenías que buscar en Pedidos, Por cobrar, Oportunidades y Seguimientos. Toca a un cliente para abrir su chat. Un asesor ve solo sus chats; el administrador ve todo.</Help>
    {error && <p className="sx-error">{error}</p>}
    {loading && !data && <p className="sx-empty">Cargando tu día…</p>}
    {data && <div className="sx-grid" style={{ marginTop: 16 }}>
      <Block title="🛵 Despachar hoy" hint="Lima contra entrega y provincia (Shalom) con adelanto validado: para hoy o atrasados que aún no salen." list={data.toShip} empty="Nada por despachar."
        right={(p) => <><b>{money(p.amount ?? 0)}</b><small>{p.deliveryDate && p.deliveryDate < data.today ? <span className="sx-badge bad">atrasado</span> : p.deliveryDay || (p.deliveryDate === data.today ? "hoy" : p.deliveryDate ? p.deliveryDate.split("-").reverse().slice(0, 2).join("/") : "sin fecha")}{p.district ? ` · ${p.district}` : ""}</small></>} />
      <Block title="💰 Cobrar saldo en agencia" hint="Ya llegaron a Shalom: falta que paguen para mandarles la clave." list={data.atAgency} empty="Nadie esperando en agencia."
        right={(p) => <><b>{money(p.amount ?? 0)}</b><small>llegó {ago(p.since)}</small></>} />
      <Block title="🔥 Calientes esperando respuesta" hint="Listos para comprar o con pago pendiente, y el último mensaje es del cliente." list={data.hot} empty="Ningún cliente caliente esperando."
        right={(p) => <><span className={`sx-badge ${p.level === "PAYMENT_PENDING" ? "warn" : ""}`}>{p.level === "PAYMENT_PENDING" ? "pago pendiente" : "listo para comprar"}</span><small>{ago(p.since)}</small></>} />
      <Block title="📞 Para llamar" hint="La IA leyó la conversación y recomienda llamar." list={data.calls} empty="Nadie para llamar."
        right={(p) => <small style={{ maxWidth: 220 }}>{p.note || "—"}</small>} />
      <Block title="⏳ Ventana de 24 h por cerrarse" hint="Escribieron hace 20 a 24 h. Después, responderles cuesta (plantilla)." list={data.closing} empty="Ninguna ventana por cerrarse."
        right={(p) => <span className="sx-badge warn">{ago(p.since)}</span>} />
      <Block title="✓ Seguimientos de hoy" hint="Tareas vencidas o que vencen hoy." list={data.tasks} empty="Sin seguimientos pendientes."
        right={(p) => <><small style={{ maxWidth: 220 }}>{p.note || "Seguimiento"}</small><small>{p.since && Date.parse(p.since) < Date.now() ? <span className="sx-badge bad">vencido</span> : "hoy"}</small></>} />
      <Block title="⌛ Adelantos de provincia" hint="Pidieron por Shalom. Si ya mandaron la captura, valídala en su chat y el pedido pasa a despacho." list={data.advance} empty="Nadie debe adelanto."
        right={(p) => <><b>{money(p.amount ?? 0)}</b>{p.note === "captura" ? <span className="sx-badge">📸 pagó · validar</span> : <small>sin pagar · {ago(p.since)}</small>}</>} />
    </div>}
  </section></main>;
}
