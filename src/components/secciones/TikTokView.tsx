"use client";
import { useEffect, useRef, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { ago, Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import { sendForm, sendJson } from "@/lib/api-client";
import { analyzeMedia } from "@/lib/media-fingerprint";
import { formatMoney } from "@/lib/money";
import { makeCard } from "@/lib/tiktok-card";
import type { TikTokDefaults } from "@/lib/tiktok-rules";

// TikTok: solo pones los videos y la foto. El mensaje viene escrito y lo demás copia tu campaña modelo.
type Campaign = { id: string; name: string; dailyBudget: number; currency: string | null; message: string; status: "CREATING" | "BUILDING" | "PAUSED" | "ACTIVE" | "ERROR"; error: string | null;
  cardThumb: string | null; campaignId: string | null; createdAt: string; videos: number; thumb: string | null };
type Data = { configured: boolean; missing: string[]; account: { name: string; currency: string } | null; connectionError: string | null; template: { name: string; phone: string } | null;
  defaults: TikTokDefaults; limits: { maxVideos: number; maxVideoMb: number; maxMessage: number }; campaigns: Campaign[] };
type Item = { key: string; file: File; thumb: string | null; state: "ready" | "uploading" | "ok" | "error"; error?: string };
type Card = { source: File; file: File; preview: string; thumb: string };
const STATUS: Record<Campaign["status"], [string, string]> = { CREATING: ["Sin terminar", "warn"], BUILDING: ["Creando…", "warn"], PAUSED: ["Apagada · no gasta", "paused"], ACTIVE: ["Activa", "on"], ERROR: ["Con error", "bad"] };

export default function TikTokView() {
  const { data, error: loadError, reload } = useJson<Data>("/api/tiktok");
  const [items, setItems] = useState<Item[]>([]);
  const [card, setCard] = useState<Card | null>(null);
  const [whole, setWhole] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [defaults, setDefaults] = useState<TikTokDefaults | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null); // intento a medias: al reintentar no se vuelve a empezar
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [over, setOver] = useState("");
  const cardJob = useRef(0);

  useEffect(() => { if (data && !defaults) setDefaults(data.defaults); }, [data, defaults]);
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const limits = data?.limits ?? { maxVideos: 20, maxVideoMb: 200, maxMessage: 100 };
  const saved = data?.defaults;
  const text = message ?? saved?.message ?? "";
  const length = [...text].length;
  const money = (n: number, c?: string | null) => formatMoney(n, { currency: c ?? data?.account?.currency });
  const phone = saved?.phone || data?.template?.phone || "";
  const locked = !!busy || !!draftId;

  function addVideos(files: FileList | File[]) {
    if (busy) return;
    setError(""); setNotice("");
    const problems: string[] = [];
    const fresh: Item[] = [];
    for (const file of Array.from(files)) {
      const key = `${file.name}|${file.size}|${file.lastModified}`;
      if (!file.type.startsWith("video/")) { problems.push(`“${file.name}” no es un video.`); continue; }
      if (file.size > limits.maxVideoMb * 1024 * 1024) { problems.push(`“${file.name}” pesa más de ${limits.maxVideoMb} MB.`); continue; }
      if ([...items, ...fresh].some((i) => i.key === key)) continue;
      if (items.length + fresh.length >= limits.maxVideos) { problems.push(`Máximo ${limits.maxVideos} videos.`); break; }
      fresh.push({ key, file, thumb: null, state: "ready" });
    }
    if (problems.length) setError(problems.join(" "));
    setItems((list) => [...list, ...fresh]);
    if (!name && fresh[0]) setName(fresh[0].file.name.replace(/\.[^.]+$/, "").slice(0, 80));
    void (async () => {
      for (const item of fresh) {
        const thumb = await analyzeMedia(item.file).then((a) => a.thumb).catch(() => null);
        setItems((list) => list.map((i) => (i.key === item.key ? { ...i, thumb } : i)));
      }
    })();
  }
  async function pickCard(file: File | undefined, showWhole = whole) {
    if (!file || locked) return;
    const job = ++cardJob.current;
    setError(""); setWhole(showWhole);
    try {
      const ready = await makeCard(file, showWhole);
      if (job === cardJob.current) setCard({ source: file, ...ready });
    } catch (e) { if (job === cardJob.current) setError(e instanceof Error ? e.message : "No se pudo leer la foto."); }
  }
  function clear() { setItems([]); setCard(null); setWhole(false); setName(""); setMessage(null); setDraftId(null); }

  async function create() {
    if (!card || !saved) return;
    setError(""); setNotice("");
    let id = draftId;
    if (!id) {
      setBusy("Subiendo la foto…");
      const form = new FormData();
      form.set("action", "start"); form.set("name", name); form.set("message", text); form.set("dailyBudget", String(saved.dailyBudget));
      form.set("card", card.file); form.set("cardThumb", card.thumb);
      const r = await sendForm("/api/tiktok", form, { fallback: "No se pudo subir la foto." });
      if (!r.ok) { setBusy(""); setError(r.error ?? ""); return; }
      id = String(r.data.id); setDraftId(id);
    }
    let failed = 0;
    for (const [n, item] of items.entries()) {
      if (item.state === "ok") continue;
      setBusy(`Subiendo video ${n + 1} de ${items.length}…`);
      const mark = (patch: Partial<Item>) => setItems((list) => list.map((i) => (i.key === item.key ? { ...i, ...patch } : i)));
      mark({ state: "uploading", error: undefined });
      const form = new FormData();
      form.set("action", "video"); form.set("id", id); form.set("media", item.file); if (item.thumb) form.set("thumb", item.thumb);
      const r = await sendForm("/api/tiktok", form, { fallback: "No se pudo subir este video." });
      if (r.ok) mark({ state: "ok" }); else { failed++; mark({ state: "error", error: r.error ?? "" }); }
    }
    if (failed) { setBusy(""); setError(`${failed === 1 ? "Un video no subió" : `${failed} videos no subieron`}. Quítalos o toca “Reintentar”. Todavía no se creó nada en TikTok.`); void reload(); return; }
    setBusy("Creando la campaña en TikTok…");
    const r = await sendJson("/api/tiktok", { action: "finish", id }, { fallback: "No se pudo crear en TikTok." });
    setBusy("");
    if (!r.ok) setError(r.error ?? "");
    else { setNotice(`Listo: “${name}” se creó apagada. Actívala abajo cuando quieras que empiece a gastar.`); clear(); }
    void reload();
  }

  async function act(c: Campaign, action: "activate" | "pause" | "finish" | "discard") {
    const extra: Record<string, unknown> = {};
    if (action === "activate") {
      const typed = window.prompt(`“${c.name}” gastará unos ${money(c.dailyBudget, c.currency)} por día hasta que la apagues.\n\nEscribe el presupuesto diario (${c.dailyBudget}) para activarla:`);
      if (typed === null) return;
      if (Number(typed.replace(",", ".")) !== c.dailyBudget) { setError("El monto no coincide: no se activó."); return; }
      extra.acceptSpend = true; extra.confirmDaily = c.dailyBudget;
    }
    if (action === "discard" && !window.confirm(`¿Quitar “${c.name}” de esta lista? En TikTok no se creó ninguna campaña.`)) return;
    setError(""); setNotice(""); setBusy("Un momento…");
    const r = await sendJson("/api/tiktok", { action, id: c.id, ...extra }, { fallback: "TikTok no hizo el cambio." });
    setBusy("");
    if (!r.ok) setError(r.error ?? "");
    else {
      setNotice({ activate: "Listo: campaña activa.", pause: "Listo: campaña apagada.", finish: "Listo: campaña creada, apagada.", discard: "Listo: quitada de la lista." }[action]);
      if (c.id === draftId) clear();
    }
    void reload();
  }
  async function saveDefaults() {
    if (!defaults) return;
    setError(""); setNotice(""); setBusy("Guardando…");
    const r = await sendJson("/api/tiktok", { action: "saveDefaults", ...defaults });
    setBusy("");
    if (!r.ok) { setError(r.error ?? ""); return; }
    setDefaults(r.data.defaults); setNotice("Listo: valores por defecto guardados."); void reload();
  }

  const missing = [!items.length && "al menos un video", !card && "la foto", !name.trim() && "el nombre", !text.trim() && "el mensaje", length > limits.maxMessage && "un mensaje más corto",
    data && !data.configured && "conectar TikTok"].filter(Boolean) as string[];
  const drop = (zone: string, use: (files: FileList) => void) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(zone); }, onDragLeave: () => setOver(""),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(""); use(e.dataTransfer.files); },
  });

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="Anuncios TikTok" title="Subir a TikTok" text="Pon tus videos y la foto. Lo demás ya está listo, igual que en tu campaña de pestañas.">
      <Kpi label="Activas" value={data ? data.campaigns.filter((c) => c.status === "ACTIVE").length : "–"} />
      <Kpi label="Por día" value={saved ? money(saved.dailyBudget) : "–"} />
    </Hero>
    <Help title="¿Cómo funciona?">
      <p>Se crea una campaña con un anuncio que junta todos tus videos, la foto y el botón “Comprar ahora”, que abre tu WhatsApp.</p>
      <p>Nace apagada. Empieza a gastar solo cuando la activas y confirmas el monto diario.</p>
      <p>Los videos que subes aquí salen solo como anuncio: no aparecen en tu perfil de TikTok.</p>
    </Help>
    {loadError ? <div className="sx-error" role="alert">{loadError}</div> : null}
    {data && !data.configured ? <div className="sx-cost" role="status"><b>Falta conectar TikTok.</b> Agrega en EasyPanel: {data.missing.join(" y ")}. Mientras tanto puedes preparar los valores por defecto.</div> : null}
    {data?.connectionError ? <div className="sx-error" role="alert">{data.connectionError}</div> : null}
    {data?.account && !data.connectionError && !phone ? <div className="sx-cost" role="status">No encontré la campaña modelo “{saved?.templateName}”. Escribe tu WhatsApp en “Valores por defecto”.</div> : null}

    <div className="sc-flow" style={{ marginTop: 16 }}>
      <section className="sc-step c3"><span className="sc-num">1</span><div>
        <h3>Videos</h3><span className="sc-hint">Hasta {limits.maxVideos}, verticales (9:16), de hasta {limits.maxVideoMb} MB cada uno.</span>
        <label className={`sc-drop tt ${over === "v" ? "over" : ""}`} {...drop("v", addVideos)}><b>Elige o arrastra tus videos</b><small>MP4 o MOV</small>
          <input type="file" accept="video/*" multiple disabled={!!busy} onChange={(e) => { if (e.target.files) addVideos(e.target.files); e.target.value = ""; }} /></label>
        {items.map((i) => <div key={i.key} className={`sc-mkitem ${i.state}`}>
          {i.thumb ? <img src={i.thumb} alt="" /> : <span className="ph">🎬</span>}
          <span className="nm"><b>{i.file.name}</b>{i.state === "error" ? <small className="bad">{i.error}</small> : i.state === "ok" ? <small className="ok">Subido</small> : i.state === "uploading" ? <small>Subiendo…</small> : <small>{(i.file.size / 1048576).toFixed(1)} MB</small>}</span>
          {i.state !== "ok" ? <span className="ops"><button type="button" disabled={!!busy} aria-label={`Quitar ${i.file.name}`} onClick={() => setItems((l) => l.filter((x) => x.key !== i.key))}>✕</button></span> : null}
        </div>)}
      </div></section>

      <section className="sc-step c2"><span className="sc-num">2</span><div>
        <h3>Foto</h3><span className="sc-hint">Es la tarjeta que aparece sobre el video. Se ajusta sola a 750 × 421 px y menos de 2 MB.</span>
        {card ? <>
          <img className="tt-card" src={card.preview} alt="Así se verá la foto en el anuncio" />
          <label className="tt-check"><input type="checkbox" checked={whole} disabled={locked} onChange={(e) => void pickCard(card.source, e.target.checked)} />Mostrar la foto completa, sin recortar</label>
          <button type="button" className="sx-ghost" disabled={locked} onClick={() => setCard(null)}>Cambiar foto</button>
        </> : <label className={`sc-drop tt ${over === "f" ? "over" : ""}`} {...drop("f", (f) => void pickCard(f[0]))}><b>Elige o arrastra la foto</b><small>JPG o PNG, mejor horizontal</small>
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={locked} onChange={(e) => { void pickCard(e.target.files?.[0]); e.target.value = ""; }} /></label>}
      </div></section>

      <section className="sc-step c5"><span className="sc-num">3</span><div>
        <h3>Mensaje</h3><span className="sc-hint">Es el texto que se lee sobre el video. Ya viene escrito; cámbialo si quieres.</span>
        <label className="sc-field">Mensaje del anuncio<input value={text} disabled={locked} onChange={(e) => setMessage(e.target.value)} /></label>
        <div className={`tt-count ${length > limits.maxMessage ? "over" : ""}`}>{length} de {limits.maxMessage}</div>
        <label className="sc-field">Nombre de la campaña (solo lo ves tú)<input value={name} maxLength={100} disabled={locked} placeholder="Ej.: pestañas etiketa 2" onChange={(e) => setName(e.target.value)} /></label>
      </div></section>

      <section className="sc-step c6"><span className="sc-num">4</span><div>
        <h3>Crear</h3><span className="sc-hint">Todo esto ya va incluido:</span>
        <ul className="tt-defaults"><li>Clientes potenciales</li><li>WhatsApp{phone ? ` ${phone}` : ""}</li><li>{saved ? `${money(saved.dailyBudget)} por día` : "…"}</li><li>Perú, 18 años a más</li><li>Público automático</li><li>Solo TikTok</li><li>Máximo de resultados</li><li>Botón “Comprar ahora”</li></ul>
        <button type="button" className="sx-btn sc-create" disabled={!!busy || missing.length > 0} onClick={() => void create()}>{busy || (draftId ? "Reintentar" : "Crear campaña apagada")}</button>
        {draftId && !busy ? <button type="button" className="sx-ghost" style={{ marginTop: 8 }} onClick={clear}>Empezar de nuevo</button> : null}
        {!busy && missing.length ? <div className="sc-missing">Falta: {missing.join(", ")}.</div> : null}
        <div aria-live="polite">{error ? <div className="sx-error">{error}</div> : null}{notice ? <div className="sx-notice">{notice}</div> : null}</div>
      </div></section>
    </div>

    <details className="sx-help"><summary>Valores por defecto</summary>{defaults ? <div>
      <div className="sx-form">
        <label>Presupuesto por día<input type="number" min={1} step="0.5" value={defaults.dailyBudget} onChange={(e) => setDefaults({ ...defaults, dailyBudget: Number(e.target.value) })} /></label>
        <label>WhatsApp<input inputMode="tel" value={defaults.phone} placeholder={data?.template?.phone ? `${data.template.phone} (de la campaña modelo)` : "9 dígitos"} onChange={(e) => setDefaults({ ...defaults, phone: e.target.value })} /></label>
        <label>Campaña modelo<input value={defaults.templateName} onChange={(e) => setDefaults({ ...defaults, templateName: e.target.value })} /></label>
        <label className="wide">Mensaje<input value={defaults.message} onChange={(e) => setDefaults({ ...defaults, message: e.target.value })} /></label>
      </div>
      <button type="button" className="sx-btn" disabled={!!busy} onClick={() => void saveDefaults()}>Guardar</button>
    </div> : <div>Cargando…</div>}</details>

    <div className="sx-toolbar"><b>Tus campañas de TikTok</b></div>
    {data && !data.campaigns.length ? <p className="sx-empty">Aquí aparecerán las campañas que crees desde el CRM.</p> : null}
    {data?.campaigns.map((c) => <article key={c.id} className={`sc-camp ${c.status === "ERROR" ? "err" : ""}`}>
      {c.thumb ?? c.cardThumb ? <img className="thumb" src={(c.thumb ?? c.cardThumb)!} alt="" /> : <span className="thumb">🎬</span>}
      <div><h4>{c.name}<span className={`cm-tag ${STATUS[c.status][1]}`}>{STATUS[c.status][0]}</span></h4>
        <div className="sc-meta">{money(c.dailyBudget, c.currency)} por día · {c.videos} {c.videos === 1 ? "video" : "videos"} · {ago(c.createdAt)}</div>
        {c.error ? <div className="cm-error">{c.error}</div> : null}
        <div className="cm-actions">
          {c.status === "PAUSED" ? <button type="button" className="cm-btn go" disabled={!!busy} onClick={() => void act(c, "activate")}>Activar</button> : null}
          {c.status === "ACTIVE" ? <button type="button" className="cm-btn pause" disabled={!!busy} onClick={() => void act(c, "pause")}>Apagar</button> : null}
          {(c.status === "ERROR" || c.status === "CREATING") && c.videos ? <button type="button" className="cm-btn go" disabled={!!busy} onClick={() => void act(c, "finish")}>Crear con {c.videos === 1 ? "su video" : `sus ${c.videos} videos`}</button> : null}
          {(c.status === "ERROR" || c.status === "CREATING") && !c.campaignId ? <button type="button" className="sx-ghost" disabled={!!busy} onClick={() => void act(c, "discard")}>Quitar</button> : null}
        </div></div>
    </article>)}
  </section></main>;
}
