"use client";
import { useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import { LEAD_LEVELS } from "@/lib/broadcast-rules";

// Difusiones: un mensaje a muchos contactos, con público filtrado y gasto a la vista antes de enviar.
type Broadcast = { id: string; name: string; mode: "FREE" | "TEMPLATE"; templateName: string | null; status: string; priceUsd: number | null; total: number;
  sent: number; skipped: number; failed: number; pending: number; replies: number; summary: string; createdBy: string | null; createdAt: string };
type Data = { broadcasts: Broadcast[]; tags: string[]; products: string[]; marketingPrice: { priceUsd: number; currency: string; basedOn: number } | null; sendingNow: boolean };
type Preview = { total: number; tooMany: boolean; free: number; paid: number; outsideWindow: number; sample: string[]; summary: string };
const date = (iso: string) => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
const usd = (n: number) => `US$ ${n.toFixed(2)}`;
const STATUS: Record<string, [string, string]> = { SENDING: ["enviando", "blue"], PAUSED: ["en pausa", "warn"], DONE: ["terminada", ""], CANCELLED: ["cancelada", "bad"] };

export default function DifusionesView() {
  const { data, error, reload } = useJson<Data>("/api/difusiones");
  const [mode, setMode] = useState<"FREE" | "TEMPLATE">("FREE");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [templateLanguage, setTemplateLanguage] = useState("es");
  const [templateImage, setTemplateImage] = useState("");
  const [templateParam, setTemplateParam] = useState("NONE");
  const [levels, setLevels] = useState<string[]>([]);
  const [tag, setTag] = useState("");
  const [product, setProduct] = useState("");
  const [bought, setBought] = useState("ANY");
  const [coverage, setCoverage] = useState("ALL");
  const [activeDays, setActiveDays] = useState("30");
  const [skipRecentDays, setSkipRecentDays] = useState("7");
  const [price, setPrice] = useState("");
  const [accept, setAccept] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const audience = { levels, tag: tag || null, product: product || null, bought, coverage, activeDays: Number(activeDays), skipRecentDays: Number(skipRecentDays) };
  const reset = () => { setPreview(null); setAccept(false); };
  const call = async (body: Record<string, unknown>) => {
    setBusy(true); setNotice("");
    const response = await fetch("/api/difusiones", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) { setNotice(res?.error || "No se pudo completar."); return null; }
    return res;
  };
  const priceNumber = Number(price || data?.marketingPrice?.priceUsd || 0);
  const cost = preview && mode === "TEMPLATE" ? Math.round(preview.paid * priceNumber * 100) / 100 : 0;

  const send = async () => {
    const res = await call({ action: "create", name, mode, message, mediaUrl, templateName, templateLanguage, templateImage, templateParam, audience,
      priceUsd: priceNumber, acceptCost: accept, acceptedPaid: preview?.paid ?? 0 });
    if (res) { setNotice(`Difusión creada: ${res.total} contactos. Sale de a poco (20 por minuto) y no envía de 9 p. m. a 8 a. m.`); reset(); setName(""); void reload(); }
  };

  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const thisMonth = data?.broadcasts.filter((b) => Date.parse(b.createdAt) >= monthStart.getTime()) ?? [];
  const sentMonth = thisMonth.reduce((s, b) => s + b.sent, 0);
  const spentMonth = thisMonth.reduce((s, b) => s + (b.mode === "TEMPLATE" && b.priceUsd ? b.sent * b.priceUsd : 0), 0);

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="📣 DIFUSIONES" title="Difusiones por WhatsApp" text="Un mensaje a muchos clientes a la vez: ofertas, novedades, recordatorios. Antes de enviar ves a cuántos llega y cuánto cuesta.">
      <Kpi label="difusiones este mes" value={data ? thisMonth.length : "…"} />
      <Kpi label="mensajes enviados" value={sentMonth} />
      <Kpi label="gasto estimado del mes" value={usd(spentMonth)} tone={spentMonth > 0 ? "warn" : undefined} />
    </Hero>
    <Help>
      <p><b>Gratis:</b> solo le llega a quien te escribió en las últimas 24 h (o está en la ventana gratis del anuncio). Puedes poner texto con foto o video. Los demás se saltan.</p>
      <p><b>Con plantilla:</b> llega a todos, pero Meta cobra cada mensaje fuera de la ventana gratis. Necesitas una plantilla de marketing aprobada en YCloud. El CRM te muestra el gasto estimado y no envía hasta que lo aceptes.</p>
      <p>Campos: <code>{"{nombre}"}</code> y <code>{"{producto}"}</code>. Nunca le llega a quien tenga la etiqueta “No escribir”. Por defecto, tampoco a quien recibió otra difusión en los últimos 7 días.</p>
    </Help>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={notice.startsWith("Difusión creada") || notice.startsWith("Listo") ? "sx-notice" : "sx-error"}>{notice}</p>}
    {data && !data.sendingNow && <p className="sx-error">Los envíos están apagados (BROADCASTS_ENABLED=false). Las difusiones quedan en cola.</p>}

    <div className="sx-grid">
      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2>Nueva difusión</h2>
        <div className="sx-tabs" style={{ marginBottom: 12 }}>
          <button className={mode === "FREE" ? "on" : ""} onClick={() => { setMode("FREE"); reset(); }}>Gratis (24 h)</button>
          <button className={mode === "TEMPLATE" ? "on" : ""} onClick={() => { setMode("TEMPLATE"); reset(); }}>Con plantilla (tiene costo)</button>
        </div>
        <div className="sx-form">
          <label>Nombre (solo para ti)<input value={name} maxLength={80} placeholder="Oferta fin de semana" onChange={(e) => setName(e.target.value)} /></label>
          {mode === "FREE" ? <>
            <label>Foto o video (opcional)<input value={mediaUrl} placeholder="/products/perrito-robot-1.jpg o https://…" onChange={(e) => setMediaUrl(e.target.value)} /></label>
            <label className="wide">Mensaje<textarea value={message} maxLength={1000} placeholder="Hola {nombre} 👋 hoy tenemos…" onChange={(e) => setMessage(e.target.value)} /></label>
          </> : <>
            <label>Nombre de la plantilla aprobada<input value={templateName} placeholder="promo_fin_de_semana" onChange={(e) => { setTemplateName(e.target.value); reset(); }} /></label>
            <label>Idioma<input value={templateLanguage} onChange={(e) => setTemplateLanguage(e.target.value)} /></label>
            <label>Variable {"{{1}}"} de la plantilla<select value={templateParam} onChange={(e) => setTemplateParam(e.target.value)}><option value="NONE">No tiene variables</option><option value="NOMBRE">Nombre del cliente</option><option value="PRODUCTO">Producto que le interesó</option></select></label>
            <label>Imagen de cabecera (si la plantilla la pide)<input value={templateImage} placeholder="/products/… o https://…" onChange={(e) => setTemplateImage(e.target.value)} /></label>
            <label className="wide">Texto de la plantilla (para verlo en el chat)<textarea value={message} maxLength={1000} placeholder="Copia aquí el texto aprobado" onChange={(e) => setMessage(e.target.value)} /></label>
          </>}
        </div>

        <h2 style={{ marginTop: 16 }}>¿A quién le llega?</h2>
        <div className="sx-chips" style={{ marginBottom: 10 }}>
          {Object.entries(LEAD_LEVELS).map(([key, label]) => <button key={key} className={levels.includes(key) ? "on" : ""}
            onClick={() => { setLevels(levels.includes(key) ? levels.filter((l) => l !== key) : [...levels, key]); reset(); }}>{label}</button>)}
          <small style={{ alignSelf: "center", color: "#64748b" }}>{levels.length ? "" : "Sin elegir = todas las etapas"}</small>
        </div>
        <div className="sx-form">
          <label>¿Compraron?<select value={bought} onChange={(e) => { setBought(e.target.value); reset(); }}><option value="ANY">Todos</option><option value="YES">Ya compraron</option><option value="NO">No compraron</option></select></label>
          <label>Zona (según su último pedido)<select value={coverage} onChange={(e) => { setCoverage(e.target.value); reset(); }}><option value="ALL">Todas</option><option value="LIMA">Lima</option><option value="PROVINCIA">Provincia</option></select></label>
          <label>Etiqueta<select value={tag} onChange={(e) => { setTag(e.target.value); reset(); }}><option value="">Cualquiera</option>{data?.tags.map((t) => <option key={t}>{t}</option>)}</select></label>
          <label>Le interesó<select value={product} onChange={(e) => { setProduct(e.target.value); reset(); }}><option value="">Cualquier producto</option>{data?.products.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label>Te escribió en los últimos (días)<input type="number" min={1} max={365} value={activeDays} onChange={(e) => { setActiveDays(e.target.value); reset(); }} /></label>
          <label>No repetir si recibió difusión hace (días)<input type="number" min={0} max={60} value={skipRecentDays} onChange={(e) => { setSkipRecentDays(e.target.value); reset(); }} /></label>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button className="sx-ghost" disabled={busy} onClick={async () => { const res = await call({ action: "preview", mode, audience }); if (res) { setPreview(res); setAccept(false); } }}>Calcular público</button>
        </div>

        {preview && <div className={`sx-cost ${mode === "FREE" || preview.paid === 0 ? "free" : ""}`}>
          <b>{preview.total} contactos</b> · {preview.summary}{preview.tooMany ? " · (máximo 1.000 por difusión)" : ""}<br />
          {preview.sample.length > 0 && <small>Ej.: {preview.sample.join(", ")}…</small>}
          {mode === "FREE" ? <p style={{ margin: "6px 0 0" }}>✅ <b>{preview.free}</b> dentro de las 24 h: les llega <b>gratis</b>. {preview.outsideWindow > 0 && <>⏭ {preview.outsideWindow} fuera de la ventana se saltan (para ellos usa plantilla).</>}</p>
            : <>
              <p style={{ margin: "6px 0 0" }}>{preview.free > 0 && <>✅ {preview.free} gratis (ventana de anuncio) · </>}💲 <b>{preview.paid}</b> con costo.</p>
              {preview.paid > 0 && <>
                <div className="sx-form" style={{ marginTop: 6 }}>
                  <label>Precio por mensaje de marketing (US$)<input type="number" step="0.0001" min="0" value={price} placeholder={data?.marketingPrice ? String(data.marketingPrice.priceUsd) : "Míralo en YCloud"} onChange={(e) => { setPrice(e.target.value); setAccept(false); }} /></label>
                </div>
                {data?.marketingPrice && !price && <small>Precio tomado de tus últimas {data.marketingPrice.basedOn} plantillas de marketing.</small>}
                {priceNumber > 0 && <label><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />Acepto gastar aprox. {usd(cost)} ({preview.paid} × US$ {priceNumber}). Meta lo cobra en tu cuenta de YCloud.</label>}
              </>}
            </>}
        </div>}
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          <button className="sx-btn" disabled={busy || !preview || !name.trim() || (mode === "FREE" ? preview.free === 0 || message.trim().length < 3 : !templateName || (preview.paid > 0 && (!accept || priceNumber <= 0)))}
            onClick={() => { if (window.confirm(mode === "FREE" ? `¿Enviar “${name}” gratis a ${preview?.free} contactos?` : `¿Enviar “${name}” a ${preview?.total} contactos? Gasto aprox. ${usd(cost)}.`)) void send(); }}>
            Enviar difusión</button>
        </div>
      </section>

      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2>Historial <small>Respuestas = clientes que escribieron en los 3 días siguientes</small></h2>
        {data?.broadcasts.length ? <table className="sx-table"><thead><tr><th>Difusión</th><th>Tipo</th><th>Avance</th><th>Respuestas</th><th>Estado</th><th></th></tr></thead><tbody>
          {data.broadcasts.map((b) => {
            const done = b.sent + b.skipped + b.failed;
            const [label, tone] = STATUS[b.status] ?? [b.status, ""];
            return <tr key={b.id}>
              <td><b>{b.name}</b><br /><small style={{ color: "#64748b" }}>{date(b.createdAt)} · {b.summary}</small></td>
              <td>{b.mode === "FREE" ? "Gratis" : <>Plantilla<br /><small>{b.templateName}{b.priceUsd ? ` · ${usd(b.sent * b.priceUsd)}` : ""}</small></>}</td>
              <td style={{ minWidth: 150 }}><div className="sx-meter"><i style={{ width: `${b.total ? (done / b.total) * 100 : 0}%` }} /></div>
                <small>✅ {b.sent} · ⏭ {b.skipped} · ✖ {b.failed}{b.pending ? ` · en cola ${b.pending}` : ""}</small></td>
              <td><b>{b.replies}</b>{b.sent ? <small> ({Math.round((b.replies / b.sent) * 100)} %)</small> : null}</td>
              <td><span className={`sx-badge ${tone}`}>{label}</span></td>
              <td style={{ whiteSpace: "nowrap" }}>
                {b.status === "SENDING" && <button className="sx-ghost" disabled={busy} onClick={async () => { if (await call({ action: "pause", id: b.id })) void reload(); }}>Pausar</button>}
                {b.status === "PAUSED" && <button className="sx-ghost" disabled={busy} onClick={async () => { if (await call({ action: "resume", id: b.id })) void reload(); }}>Reanudar</button>}
                {(b.status === "SENDING" || b.status === "PAUSED") && <button className="sx-ghost" style={{ color: "#991b1b" }} disabled={busy} onClick={async () => { if (window.confirm("¿Cancelar lo que falta enviar?") && await call({ action: "cancel", id: b.id })) void reload(); }}>Cancelar</button>}
              </td>
            </tr>;
          })}</tbody></table> : <p className="sx-empty">Todavía no enviaste ninguna difusión.</p>}
      </section>
    </div>
  </section></main>;
}
