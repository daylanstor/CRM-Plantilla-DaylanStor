"use client";
import { useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, chatHref, money, useJson } from "@/components/secciones/kit";
import { sendJson } from "@/lib/api-client";
import dynamic from "next/dynamic";
import { mapPoints, mapsUrl, routeUrl, shareText } from "@/lib/reparto-rules";
const RepartoMap = dynamic(() => import("@/components/secciones/RepartoMap"), { ssr: false, loading: () => <div className="rp-map rp-map-loading">Cargando mapa…</div> });

// Hoja de reparto de Lima: los pedidos contra entrega de un día, agrupados por distrito, con mapa y botones
// para marcar "Salió", "Entregado y cobrado" o "No se entregó" (mismos pasos que en Pedidos; no le escriben al cliente).
type Item = { name: string; quantity: number };
type Order = { id: string; kind?: "order" | "stop"; conversationId: string | null; items: Item[]; total: number; name: string; phone: string; district: string | null; address: string | null; reference: string | null;
  locationUrl: string | null; deliveryDay: string | null; deliveryDate: string | null; shippedAt: string | null; attempts: number; lastNote: string | null };
type Draft = { id: string; name: string | null; phone: string | null; district: string | null; address: string | null; reference: string | null; locationUrl: string | null;
  total: number; items: string | null; texts: string[]; forwardedBy: string | null; lastMessageAt: string };
type Inbox = { drafts: Draft[]; forwarders: string[]; lines: string[] };
type Data = { date: string; today: string; role?: string; name?: string; mapKey?: string | null; orders: Order[]; inbox?: Inbox | null };
type Step = "dispatched" | "delivered" | "failed";
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long" });

export default function RepartoView() {
  const [date, setDate] = useState<string | null>(null);
  const { data, error, loading, reload } = useJson<Data>(`/api/reparto${date ? `?date=${date}` : ""}`);
  const [busy, setBusy] = useState("");
  const [fail, setFail] = useState("");
  const [notice, setNotice] = useState("");
  const current = data?.date ?? date ?? "";
  const groups = useMemo(() => {
    const map = new Map<string, Order[]>();
    for (const o of data?.orders ?? []) { const k = o.district || "Sin distrito"; map.set(k, [...(map.get(k) ?? []), o]); }
    return [...map.entries()];
  }, [data]);
  // Mismo orden que las tarjetas (por distrito), para que el número del mapa coincida con el de la tarjeta.
  const ordered = useMemo(() => groups.flatMap(([, list]) => list), [groups]);
  const number = useMemo(() => new Map(ordered.map((o, i) => [o.id, i + 1])), [ordered]);
  const points = useMemo(() => mapPoints(ordered).map((p) => { const o = ordered[p.n - 1]; return { ...p, label: `${p.n}. ${o.name} · ${o.district ?? ""}`, done: !!o.shippedAt }; }), [ordered]);
  const route = useMemo(() => routeUrl(ordered), [ordered]);
  const total = data?.orders.reduce((s, o) => s + o.total, 0) ?? 0;
  const out = data?.orders.filter((o) => o.shippedAt).length ?? 0;
  const copy = async () => {
    try { await navigator.clipboard.writeText(shareText(`🛵 Reparto ${current ? longDate(current) : ""}`, data?.orders ?? [])); setNotice("Copiado. Pégalo en el WhatsApp del motorizado."); }
    catch { setFail("No se pudo copiar."); }
  };

  async function mark(o: Order, step: Step) {
    let note = "";
    if (step === "delivered" && !window.confirm(`¿${o.name} recibió su pedido y pagó ${money(o.total)}?\n\nEl pedido queda como Pagado.`)) return;
    if (step === "failed") {
      const typed = window.prompt(`¿Por qué no se entregó el pedido de ${o.name}?\nEj.: no contestó, no estaba, cambió de fecha`);
      if (typed === null) return;
      note = typed.trim();
      if (!note) { setFail("Escribe por qué no se entregó."); return; }
    }
    setBusy(o.id); setFail(""); setNotice("");
    const r = o.kind === "stop"
      ? await sendJson("/api/reparto", { action: step, id: o.id, note }, { fallback: "No se pudo guardar." })
      : await sendJson(`/api/orders/${o.id}/delivery`, { action: step, note }, { fallback: "No se pudo guardar." });
    setBusy("");
    if (!r.ok) { setFail(r.error ?? "No se pudo guardar."); return; }
    setNotice({ dispatched: `Listo: el pedido de ${o.name} salió a reparto.`, delivered: `Listo: ${o.name} entregado y cobrado (${money(o.total)}).`, failed: `Anotado: el pedido de ${o.name} vuelve a “por salir”.` }[step]);
    void reload();
  }

  const courier = data?.role === "COURIER";
  async function logout() { await fetch("/api/auth/logout", { method: "POST" }).catch(() => null); window.location.href = "/login"; }

  return <main className={courier ? "rp-courier" : "app-shell"}>{courier ? null : <AppSidebar />}<section className="sx-page">
    {courier ? <div className="rp-top no-print"><b>🛵 {data?.name}</b><button type="button" className="sx-ghost" onClick={() => void logout()}>Salir</button></div> : null}
    <Hero kicker="🛵 HOJA DE REPARTO" title={current ? `Reparto del ${longDate(current)}` : "Hoja de reparto"} text="Los pedidos de Lima contra entrega del día, ordenados por distrito, con lo que hay que cobrar.">
      <Kpi label="entregas" value={data?.orders.length ?? "…"} />
      <Kpi label="en reparto" value={data ? out : "…"} />
      <Kpi label="por cobrar" value={money(total)} />
    </Hero>
    <Help>{courier ? "Marca cada pedido: “Salió” cuando lo llevas, “Entregado y cobrado” cuando el cliente pagó, o “No se entregó” con el motivo. Toca el mapa para llegar." : <>Hoy incluye también los pedidos atrasados y los que no tienen fecha. Marca cada pedido aquí mismo: <b>Salió</b> cuando el motorizado lo lleva, <b>Entregado y cobrado</b> cuando el cliente pagó (desaparece de la hoja) o <b>No se entregó</b> con el motivo (vuelve a “por salir”). Nada de esto le escribe al cliente.</>}</Help>
    <div className="sx-toolbar no-print">
      <div className="sx-tabs"><button onClick={() => setDate(addDays(current, -1))} disabled={!current}>‹ Día anterior</button>
        <button className={current === data?.today ? "on" : ""} onClick={() => setDate(data?.today ?? null)}>Hoy</button>
        <button onClick={() => setDate(addDays(current, 1))} disabled={!current}>Día siguiente ›</button></div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{courier ? null : <><button className="sx-ghost" onClick={copy} disabled={!data?.orders.length}>⧉ Copiar para WhatsApp</button><button className="sx-btn" onClick={() => window.print()} disabled={!data?.orders.length}>🖨 Imprimir</button></>}</div>
    </div>
    <div aria-live="polite" className="no-print">{fail ? <p className="sx-error">{fail}</p> : null}{notice ? <p className="sx-notice">{notice}</p> : null}</div>
    {error && <p className="sx-error">{error}</p>}
    {loading && !data && <p className="sx-empty">Cargando…</p>}
    {data && !data.orders.length && <section className="sx-card"><p className="sx-empty">No hay entregas para este día.</p></section>}
    {data?.inbox ? <ForwardInbox inbox={data.inbox} date={current} onChange={() => void reload()} /> : null}
    {data?.orders.length ? <section className="sx-card rp-group no-print">
      <h2>🗺 Mapa de entregas<small>{points.length} de {ordered.length} en el mapa</small></h2>
      <RepartoMap points={points} mapKey={data.mapKey} />
      {route ? <a className="sx-btn rp-route" href={route.url} target="_blank" rel="noreferrer">🧭 Abrir ruta completa en Google Maps ({route.stops} {route.stops === 1 ? "parada" : "paradas"})</a> : null}
      {route?.cut ? <small className="rp-hint">Google Maps acepta hasta 10 paradas: la ruta lleva las 10 primeras.</small> : null}
      {points.length < ordered.length ? <small className="rp-hint">Hay pedidos sin distrito reconocido: no salen en el mapa, pero sí en la lista.</small> : null}
    </section> : null}
    {groups.map(([district, list]) => <section key={district} className="sx-card rp-group">
      <h2>📍 {district}<small>{list.length} · {money(list.reduce((s, o) => s + o.total, 0))}</small></h2>
      <div className="rp-list">{list.map((o) => {
        const map = mapsUrl(o);
        const late = !o.shippedAt && !!o.deliveryDate && o.deliveryDate < data!.today;
        return <article key={o.id} id={`rp-${o.id}`} className={`rp-card ${o.shippedAt ? "out" : late ? "late" : ""}`}>
          <header><span className={`rp-pin ${o.locationUrl ? "exact" : "zone"}`} aria-label={`Punto ${number.get(o.id)} del mapa`}>{number.get(o.id)}</span><div className="rp-who">{courier || !o.conversationId ? <b className="rp-name">{o.name}{o.kind === "stop" && !courier ? <small className="rp-tag">reenviado</small> : null}</b> : <a href={chatHref(o.conversationId)} className="rp-name">{o.name}</a>}{o.phone ? <a href={`tel:${o.phone}`} className="rp-phone">📞 {o.phone}</a> : null}</div>
            <div className="rp-pay"><small>Cobrar</small><b>{money(o.total)}</b></div></header>
          <p className="rp-addr">{o.address || "Sin dirección"}{o.reference ? <small>Ref: {o.reference}</small> : null}</p>
          <p className="rp-items">{(o.items || []).map((it) => `${it.quantity} × ${it.name}`).join(", ")}</p>
          <div className="rp-state">{o.shippedAt ? <span className="sx-badge blue">🛵 en reparto</span> : late ? <span className="sx-badge bad">atrasado</span> : <span className="sx-badge warn">por salir</span>}
            {o.attempts ? <small>⚠ {o.attempts} intento(s): {o.lastNote}</small> : null}</div>
          <div className="rp-actions no-print">
            {map ? <a className="sx-ghost rp-map" href={map.url} target="_blank" rel="noreferrer">{map.exact ? "📍 Ubicación del cliente" : "🗺 Abrir en Google Maps"}</a> : null}
            {!o.shippedAt ? <button type="button" className="sx-ghost" disabled={!!busy} onClick={() => void mark(o, "dispatched")}>{busy === o.id ? "Guardando…" : "🛵 Salió"}</button> : null}
            <button type="button" className="sx-btn" disabled={!!busy} onClick={() => void mark(o, "delivered")}>✓ Entregado y cobrado</button>
            {o.shippedAt ? <button type="button" className="sx-ghost rp-bad" disabled={!!busy} onClick={() => void mark(o, "failed")}>✕ No se entregó</button> : null}
          </div>
          {map && !map.exact ? <small className="rp-hint no-print">Sin ubicación del cliente: el mapa busca la dirección escrita.</small> : null}
        </article>;
      })}</div>
    </section>)}
  </section></main>;
}

const FORWARD_TEMPLATE = "🛵 NUEVA ENTREGA\nNombre: \nCelular: \nDirección: \nDistrito: \nReferencia: \nProducto: \nCobrar: S/ ";

// Reenviados por WhatsApp: lo que mandas desde tu celular a un número del CRM llega aquí para revisarlo y pasarlo a la ruta.
function ForwardInbox({ inbox, date, onChange }: { inbox: Inbox; date: string; onChange: () => void }) {
  const [phones, setPhones] = useState(inbox.forwarders.map((p) => p.replace(/^\+51/, "")).join(", "));
  const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true); setErr(""); setMsg("");
    const r = await sendJson("/api/reparto", { action: "saveForwarders", phones }, { fallback: "No se pudo guardar." });
    setSaving(false);
    if (!r.ok) { setErr(r.error ?? ""); return; }
    const list = (r.data.forwarders ?? []) as string[];
    setPhones(list.map((p) => p.replace(/^\+51/, "")).join(", "));
    setMsg(list.length ? `Listo: ${list.length === 1 ? "tu número quedó autorizado" : `${list.length} números autorizados`}.` : "Sin números: no se reciben reenvíos.");
    onChange();
  }
  return <section className="sx-card rp-group no-print">
    <h2>📥 Reenviados por WhatsApp<small>{inbox.drafts.length ? `${inbox.drafts.length} por revisar` : "nada por revisar"}</small></h2>
    <details className="rp-howto" open={!inbox.drafts.length}><summary>📲 Pasos para mandar una entrega por WhatsApp</summary>
      <ol>
        <li><b>Una sola vez:</b> escribe abajo el celular desde el que vas a mandar (ej.: 905930826) y toca <b>Guardar</b>. Debe ser distinto al número del CRM.</li>
        <li>Desde ese celular, abre el chat con tu número del CRM{inbox.lines.length ? <> (<b>{inbox.lines.join(" o ")}</b>)</> : null}. Puedes usar el botón verde de abajo: abre WhatsApp con la plantilla ya escrita.</li>
        <li>Llena la plantilla y envíala:
          <pre className="rp-template">{FORWARD_TEMPLATE}</pre>
          <button type="button" className="sx-ghost" onClick={() => void navigator.clipboard?.writeText(FORWARD_TEMPLATE).then(() => setMsg("Plantilla copiada."), () => setErr("No se pudo copiar."))}>⧉ Copiar plantilla</button>
          {inbox.lines.map((line) => <a key={line} className="sx-btn rp-wa" href={`https://wa.me/${line.replace(/\D/g, "")}?text=${encodeURIComponent(FORWARD_TEMPLATE)}`} target="_blank" rel="noreferrer">📲 Abrir WhatsApp a {line}</a>)}</li>
        <li>Después manda la <b>ubicación</b>: 📎 → <b>Ubicación</b> → elige el lugar del cliente, o <b>reenvía</b> el pin que te mandó el cliente. También sirve un enlace de Google Maps.</li>
        <li>Lo que mandes en <b>15 minutos</b> se junta en una sola parada y aparece aquí abajo. Revisa los datos, elige el día y toca <b>➕ Agregar a la ruta</b>: ya sale en el mapa del motorizado.</li>
      </ol>
      <p className="rp-hint">También puedes reenviar el mensaje del cliente tal cual (sin plantilla): el CRM busca solo el nombre, celular, dirección y monto. Revisa antes de agregar. Lo que mandas desde tus números no crea chat, la IA no lo responde y no se le escribe a nadie.</p>
    </details>
    <div className="rp-fwd"><label>Tus números que reenvían (9 dígitos, separados por coma)<input inputMode="tel" value={phones} placeholder="987654321" onChange={(e) => setPhones(e.target.value)} /></label>
      <button type="button" className="sx-btn" disabled={saving} onClick={() => void save()}>{saving ? "Guardando…" : "Guardar"}</button></div>
    {err ? <p className="sx-error">{err}</p> : null}{msg ? <p className="sx-notice">{msg}</p> : null}
    {inbox.drafts.map((d) => <DraftCard key={d.id} draft={d} date={date} onDone={onChange} />)}
  </section>;
}

function DraftCard({ draft, date, onDone }: { draft: Draft; date: string; onDone: () => void }) {
  const [f, setF] = useState({ name: draft.name ?? "", phone: (draft.phone ?? "").replace(/^\+51/, ""), address: draft.address ?? "", district: draft.district ?? "",
    reference: draft.reference ?? "", locationUrl: draft.locationUrl ?? "", total: draft.total ? String(draft.total) : "", items: draft.items ?? "", date });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  async function send(action: "approve" | "discard") {
    if (action === "discard" && !window.confirm("¿Descartar esta parada reenviada?")) return;
    setBusy(true); setErr("");
    const r = await sendJson("/api/reparto", { action, id: draft.id, ...f }, { fallback: "No se pudo guardar." });
    setBusy(false);
    if (!r.ok) { setErr(r.error ?? ""); return; }
    onDone();
  }
  const map = mapsUrl({ address: f.address, district: f.district, locationUrl: f.locationUrl || null });
  return <article className="rp-draft">
    <div className="rp-draft-grid">
      <label>Nombre<input value={f.name} onChange={set("name")} /></label>
      <label>Celular<input inputMode="tel" value={f.phone} onChange={set("phone")} /></label>
      <label className="wide">Dirección<input value={f.address} onChange={set("address")} /></label>
      <label>Distrito<input value={f.district} onChange={set("district")} /></label>
      <label>Referencia<input value={f.reference} onChange={set("reference")} /></label>
      <label>Cobrar (S/)<input inputMode="decimal" value={f.total} onChange={set("total")} placeholder="0 si ya pagó" /></label>
      <label>Producto<input value={f.items} onChange={set("items")} /></label>
      <label>Día de entrega<input type="date" value={f.date} onChange={set("date")} /></label>
      <label className="wide">Ubicación (enlace)<input value={f.locationUrl} onChange={set("locationUrl")} placeholder="Llega solo si reenvías la ubicación" /></label>
    </div>
    <details><summary>Lo que reenviaste ({draft.texts.length})</summary><ul className="rp-texts">{draft.texts.map((t, i) => <li key={i}>{t}</li>)}</ul></details>
    {err ? <p className="sx-error">{err}</p> : null}
    <div className="rp-actions">
      {map ? <a className="sx-ghost" href={map.url} target="_blank" rel="noreferrer">{map.exact ? "📍 Ver ubicación" : "🗺 Ver dirección en el mapa"}</a> : null}
      <button type="button" className="sx-btn" disabled={busy} onClick={() => void send("approve")}>➕ Agregar a la ruta</button>
      <button type="button" className="sx-ghost rp-bad" disabled={busy} onClick={() => void send("discard")}>Descartar</button>
    </div>
  </article>;
}
