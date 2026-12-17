"use client";
import { useEffect, useMemo, useState, type DragEvent } from "react";
import AppSidebar from "@/components/AppSidebar";
import { RV_FIELDS, RV_MEDIA_LIMITS, RV_STAGES, delayLabel, durationLabel, fillRompevisto, isVideoUrl, rvSendMode, sizeLabel, withVideoLink, type RvCoverage, type RvTrigger } from "@/lib/rompevistos-rules";
import { sendJson } from "@/lib/api-client";

// Rompevistos: mensajes de seguimiento automáticos que el dueño crea, activa y edita.
type Item = { key: string; id?: string; name: string; folder: string | null; active: boolean; trigger: RvTrigger; delayMinutes: number; stage: string | null;
  scheduleHour: number | null; coverage: RvCoverage; tag: string | null; product: string | null; message: string; mediaUrl: string | null;
  impressions?: number; reactivations?: number; conversions?: number };
type Unit = "min" | "h" | "d";
type Upload = { url: string; name: string; kind: string; size: number; duration: number | null };

// Duración del video leída en el navegador antes de subirlo (solo informativa).
const readDuration = (file: File) => new Promise<number | null>((resolve) => {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  const done = (value: number | null) => { URL.revokeObjectURL(url); resolve(value); };
  video.preload = "metadata"; video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : null); video.onerror = () => done(null);
  setTimeout(() => done(null), 8000); video.src = url;
});
const triggerLabel: Record<RvTrigger, string> = { SEEN: "Cliente dejó en visto", STAGE: "Permanencia en etapa", SCHEDULED: "Programado" };
const coverageLabel: Record<RvCoverage, string> = { ALL: "Todos", LIMA: "Lima · contra entrega", PROVINCIA: "Provincia · Shalom" };
const unitFactor: Record<Unit, number> = { min: 1, h: 60, d: 1440 };
const unitOf = (minutes: number): Unit => minutes % 1440 === 0 ? "d" : minutes % 60 === 0 ? "h" : "min";
const newKey = () => Math.random().toString(36).slice(2);
const blank = (n: number): Item => ({ key: newKey(), name: `Rompevistos ${n}`, folder: null, active: false, trigger: "SEEN", delayMinutes: 180, stage: null,
  scheduleHour: 10, coverage: "ALL", tag: null, product: null, message: "", mediaUrl: null });

export default function RompevistosView() {
  const [items, setItems] = useState<Item[]>([]);
  const [saved, setSaved] = useState("[]");
  const [tags, setTags] = useState<string[]>([]);
  const [products, setProducts] = useState<string[]>([]);
  const [media, setMedia] = useState<string[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null); // "page" o la tarjeta sobre la que se arrastra
  const [canEdit, setCanEdit] = useState(false);
  const [filter, setFilter] = useState<"ALL" | RvTrigger>("ALL");
  const [folders, setFolders] = useState(false);
  const [openFolder, setOpenFolder] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = async () => {
    const response = await fetch("/api/rompevistos", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) { setError(data.error || "No se pudieron cargar los rompevistos."); return; }
    const list: Item[] = (data.items ?? []).map((i: Item) => ({ ...i, key: i.id ?? newKey() }));
    setItems(list); setSaved(JSON.stringify(list.map(strip)));
    setTags(data.tags ?? []); setProducts(data.products ?? []); setMedia(data.media ?? []); setUploads(data.uploads ?? []); setCanEdit(Boolean(data.canEdit));
  };
  useEffect(() => { void load(); }, []);
  // Si sueltan un archivo fuera de la zona, que el navegador no lo abra (se perdería lo no guardado).
  useEffect(() => {
    const block = (event: globalThis.DragEvent) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); };
    window.addEventListener("dragover", block); window.addEventListener("drop", block);
    return () => { window.removeEventListener("dragover", block); window.removeEventListener("drop", block); };
  }, []);

  const strip = ({ key: _k, impressions: _i, reactivations: _r, conversions: _c, ...rest }: Item) => rest;
  const dirty = JSON.stringify(items.map(strip)) !== saved;
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = (key: string, patch: Partial<Item>) => setItems((list) => list.map((item) => item.key === key ? { ...item, ...patch } : item));
  const remove = (item: Item) => { if (window.confirm(`¿Eliminar "${item.name}"? Se borra al guardar los cambios.`)) setItems((list) => list.filter((i) => i.key !== item.key)); };
  const add = () => setItems((list) => [...list, { ...blank(list.length + 1), folder: folders ? openFolder : null }]);
  // Sube una foto o video propio y lo deja elegido en ese rompevistos (se guarda junto con "Guardar cambios").
  const uploadMedia = async (item: Item, file: File) => {
    setError(""); setNotice("");
    const isVideo = file.type.startsWith("video/");
    if (isVideo && file.size > RV_MEDIA_LIMITS.longVideo) { setError("El video pesa más de 100 MB: recórtalo o expórtalo en menor calidad."); return false; }
    if (!isVideo && file.size > RV_MEDIA_LIMITS.image) { setError("La foto pesa más de 5 MB: redúcela y vuelve a subirla."); return false; }
    setUploading(item.key);
    try {
      const form = new FormData();
      form.set("file", file);
      if (isVideo) { const duration = await readDuration(file); if (duration) form.set("duration", String(Math.round(duration))); }
      const response = await fetch("/api/rompevistos/media", { method: "POST", body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "No se pudo subir el archivo.");
      setUploads((list) => [data as Upload, ...list]);
      change(item.key, { mediaUrl: data.url });
      setNotice(`Archivo subido ✓ Toca «Guardar cambios» para dejarlo en «${item.name}».`);
      return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No se pudo subir el archivo."); return false; }
    finally { setUploading(null); }
  };
  // Arrastrar y soltar: sobre una tarjeta reemplaza su archivo; en cualquier otra parte de la pantalla
  // crea un rompevistos nuevo (apagado) por cada foto o video soltado.
  const mediaFiles = (list: FileList | null) => [...(list ?? [])].filter((f) => /^(image\/(jpeg|png)|video\/)/.test(f.type));
  const hasFiles = (e: DragEvent) => canEdit && [...e.dataTransfer.types].includes("Files");
  const dropOnPage = async (e: DragEvent) => {
    e.preventDefault(); setDragOver(null);
    if (!canEdit || uploading) return;
    const files = mediaFiles(e.dataTransfer.files);
    if (!files.length) { setError("Suelta fotos JPG o PNG, o videos MP4."); return; }
    for (const file of files) {
      const item = { ...blank(items.length + 1), name: file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "Rompevistos", folder: folders ? openFolder : null };
      setItems((list) => [...list, item]);
      // Si el archivo no sirve, no se deja una tarjeta vacía; se detiene para que el aviso de error se lea.
      if (!(await uploadMedia(item, file))) { setItems((list) => list.filter((i) => i.key !== item.key)); return; }
    }
    if (files.length > 1) setNotice(`${files.length} archivos subidos ✓ Escribe el mensaje de cada uno y toca «Guardar cambios».`);
  };
  const dropOnCard = async (e: DragEvent, item: Item) => {
    e.preventDefault(); e.stopPropagation(); setDragOver(null);
    if (!canEdit || uploading) return;
    const [file] = mediaFiles(e.dataTransfer.files);
    if (file) await uploadMedia(item, file); else setError("Suelta una foto JPG o PNG, o un video MP4.");
  };
  const uploadOf = (url: string | null) => url ? uploads.find((u) => u.url === url) : undefined;

  const save = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await sendJson("/api/rompevistos", { items: items.map(strip) }, { method: "PUT", fallback: "No se pudieron guardar los cambios." });
      if (!r.ok) throw new Error(r.error ?? "");
      await load(); setNotice("Cambios guardados ✓");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No se pudieron guardar los cambios."); }
    finally { setBusy(false); }
  };

  const folderNames = useMemo(() => [...new Set(items.map((i) => i.folder).filter(Boolean) as string[])].sort(), [items]);
  const visible = items.filter((i) => (filter === "ALL" || i.trigger === filter) && (!folders || (openFolder === null ? true : (i.folder ?? "") === openFolder)));
  const totals = items.reduce((acc, i) => ({ impressions: acc.impressions + (i.impressions ?? 0), reactivations: acc.reactivations + (i.reactivations ?? 0), conversions: acc.conversions + (i.conversions ?? 0) }), { impressions: 0, reactivations: 0, conversions: 0 });

  return <main className="app-shell"><AppSidebar /><section className={`rv-page ${dragOver === "page" ? "is-drop" : ""}`}
    onDragOver={(e) => { if (!hasFiles(e)) return; e.preventDefault(); if (dragOver !== "page") setDragOver("page"); }}
    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(null); }}
    onDrop={(e) => { if (hasFiles(e)) void dropOnPage(e); }}>
    {dragOver === "page" && <div className="rv-drop-veil"><span>⬇ Suelta aquí tus fotos o videos<small>Se crea un rompevistos nuevo (apagado) por cada archivo</small></span></div>}
    <header className="rv-hero">
      <div><span className="rv-kicker">Automatizaciones</span><h1>Rompevistos</h1>
        <p>Recupera la atención de tus clientes: mensajes automáticos para quien dejó de responder, para quien lleva tiempo en una etapa o a una hora programada.</p></div>
      <div className="rv-kpis"><span><b>{totals.impressions}</b>Impresiones</span><span><b>{totals.reactivations}</b>Reactivaciones</span><span><b>{totals.conversions}</b>Conversiones</span></div>
    </header>

    <button className="rv-help" onClick={() => setHelp(!help)}>ⓘ ¿Cómo funciona Rompevistos? <span>{help ? "▴" : "▾"}</span></button>
    {help && <div className="rv-help-body">
      <p><b>1. Elige el activador.</b> <i>Cliente dejó en visto</i>: la IA le escribió y el cliente no respondió en el tiempo que pongas. <i>Permanencia en etapa</i>: el chat o su pedido lleva ese tiempo en una etapa (por ejemplo, pedido en agencia Shalom sin recoger). <i>Programado</i>: sale una vez al día a la hora que elijas para los chats que cumplan los filtros.</p>
      <p><b>2. Filtra</b> por cobertura (Lima o provincia), etiqueta o producto. <b>3. Escribe el mensaje</b> con campos como {"{nombre}"} y {"{producto}"}, y si quieres agrega una foto o video de tus productos. <b>4. Actívalo</b> con el interruptor y toca <b>Guardar cambios</b>.</p>
      <p>Si tienes dos rompevistos iguales de 3 y 6 horas, primero sale el de 3 horas y 3 horas después el de 6. Mientras un rompevistos <i>Cliente dejó en visto</i> esté activo, se pausa el seguimiento automático fijo para no escribir dos veces.</p>
    </div>}
    <div className="rv-warning">⚠️ <span><b>Importante:</b> por las políticas de WhatsApp, estos mensajes solo salen dentro de las <b>24 horas</b> desde el último mensaje del cliente, solo a clientes que llegaron por un anuncio, y solo cuando son gratis. Nunca se escribe de 9 p. m. a 8 a. m.</span></div>

    <div className="rv-toolbar">
      <div className="rv-tabs">{(["ALL", "SEEN", "STAGE", "SCHEDULED"] as const).map((key) => <button key={key} className={filter === key ? "on" : ""} onClick={() => setFilter(key)}>{key === "ALL" ? "Todos" : triggerLabel[key]}</button>)}</div>
      <div className="rv-actions">
        {dirty && <span className="rv-dirty">• Hay cambios sin guardar</span>}
        <div className="rv-view"><button className={!folders ? "on" : ""} onClick={() => setFolders(false)} title="Tarjetas">▦</button><button className={folders ? "on" : ""} onClick={() => { setFolders(true); setOpenFolder(null); }} title="Carpetas">🗀</button></div>
        {canEdit && <button className="rv-ghost" onClick={add}>＋ Nueva secuencia</button>}
        {canEdit && <button className="rv-save" disabled={busy || !dirty} onClick={save}>{busy ? "Guardando…" : "Guardar cambios"}</button>}
      </div>
    </div>
    {notice && <p className="rv-notice">{notice}</p>}
    {error && <p className="rv-error">{error}</p>}
    {!canEdit && <p className="rv-notice">Solo el administrador puede editar los rompevistos.</p>}

    {folders && <div className="rv-folders">
      <button className={openFolder === null ? "on" : ""} onClick={() => setOpenFolder(null)}><span>🗂</span>Todas<small>{items.length}</small></button>
      <button className={openFolder === "" ? "on" : ""} onClick={() => setOpenFolder("")}><span>🗀</span>Sin carpeta<small>{items.filter((i) => !i.folder).length}</small></button>
      {folderNames.map((name) => <button key={name} className={openFolder === name ? "on" : ""} onClick={() => setOpenFolder(name)}><span>🗀</span>{name}<small>{items.filter((i) => i.folder === name).length}</small></button>)}
      {canEdit && <button className="rv-folder-new" onClick={() => { const name = window.prompt("Nombre de la carpeta (por ejemplo, el producto):")?.trim().slice(0, 40); if (name) setOpenFolder(name); }}><span>＋</span>Nueva carpeta</button>}
    </div>}

    <div className="rv-grid">
      {visible.map((item) => {
        const unit = unitOf(item.delayMinutes);
        const preview = fillRompevisto(item.message || "…", { nombre: "Rosa", producto: "el perro robot" });
        return <article key={item.key} className={`rv-card ${item.active ? "is-on" : ""} ${dragOver === item.key ? "is-drop" : ""}`}
          onDragOver={(e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); if (dragOver !== item.key) setDragOver(item.key); }}
          onDrop={(e) => { if (hasFiles(e)) void dropOnCard(e, item); }}>
          {dragOver === item.key && <div className="rv-card-drop">⬇ Suelta para usarlo en «{item.name}»</div>}
          <div className="rv-card-head">
            <span className="rv-grip">⋮⋮</span>
            <input className="rv-name" value={item.name} maxLength={60} disabled={!canEdit} onChange={(e) => change(item.key, { name: e.target.value })} />
            <label className="rv-switch" title={item.active ? "Activo" : "Apagado"}><input type="checkbox" checked={item.active} disabled={!canEdit} onChange={(e) => change(item.key, { active: e.target.checked })} /><i /></label>
            {canEdit && <button className="rv-del" onClick={() => remove(item)} aria-label="Eliminar">🗑</button>}
          </div>
          <div className="rv-fields">
            <label>Activador<select value={item.trigger} disabled={!canEdit} onChange={(e) => { const trigger = e.target.value as RvTrigger; change(item.key, { trigger, stage: trigger === "STAGE" ? item.stage ?? "ORDER_AGENCY" : null }); }}>
              {(Object.keys(triggerLabel) as RvTrigger[]).map((key) => <option key={key} value={key}>{triggerLabel[key]}</option>)}</select></label>
            {item.trigger === "SCHEDULED"
              ? <label>Hora de envío<select value={item.scheduleHour ?? 10} disabled={!canEdit} onChange={(e) => change(item.key, { scheduleHour: Number(e.target.value) })}>
                  {Array.from({ length: 13 }, (_, i) => i + 8).map((h) => <option key={h} value={h}>{h <= 12 ? `${h}:00 ${h === 12 ? "p. m." : "a. m."}` : `${h - 12}:00 p. m.`}</option>)}</select></label>
              : <label>Se envía luego de<span className="rv-delay"><input type="number" min={1} value={item.delayMinutes / unitFactor[unit]} disabled={!canEdit}
                  onChange={(e) => change(item.key, { delayMinutes: Math.max(1, Math.round(Number(e.target.value) || 1)) * unitFactor[unit] })} />
                  <select value={unit} disabled={!canEdit} onChange={(e) => change(item.key, { delayMinutes: Math.max(1, Math.round(item.delayMinutes / unitFactor[unit])) * unitFactor[e.target.value as Unit] })}>
                    <option value="min">Minutos</option><option value="h">Horas</option><option value="d">Días</option></select></span></label>}
            {item.trigger === "STAGE" && <label className="rv-wide">Etapa a monitorear<select value={item.stage ?? ""} disabled={!canEdit} onChange={(e) => change(item.key, { stage: e.target.value })}>
              {Object.entries(RV_STAGES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
            <label>Tipo de cobertura<select value={item.coverage} disabled={!canEdit} onChange={(e) => change(item.key, { coverage: e.target.value as RvCoverage })}>
              {(Object.keys(coverageLabel) as RvCoverage[]).map((key) => <option key={key} value={key}>{coverageLabel[key]}</option>)}</select></label>
            <label>Etiqueta<select value={item.tag ?? ""} disabled={!canEdit} onChange={(e) => change(item.key, { tag: e.target.value || null })}>
              <option value="">Todas las etiquetas</option>{tags.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
            <label>Producto<select value={item.product ?? ""} disabled={!canEdit} onChange={(e) => change(item.key, { product: e.target.value || null })}>
              <option value="">Todos</option>{products.map((p) => <option key={p} value={p}>{p.slice(0, 50)}</option>)}</select></label>
            <label>Carpeta<input value={item.folder ?? ""} maxLength={40} placeholder="Sin carpeta" disabled={!canEdit} onChange={(e) => change(item.key, { folder: e.target.value || null })} list="rv-folder-list" /></label>
          </div>
          <div className="rv-message">
            <div className="rv-chips">{RV_FIELDS.map((field) => <button key={field} disabled={!canEdit} onClick={() => change(item.key, { message: `${item.message}${item.message && !item.message.endsWith(" ") ? " " : ""}${field}` })}>＋ {field.replace(/[{}]/g, "")}</button>)}</div>
            <textarea value={item.message} maxLength={1000} rows={4} disabled={!canEdit} placeholder="Ej.: ¡Hola {nombre}! 😊 ¿Pudiste ver la información de {producto}?" onChange={(e) => change(item.key, { message: e.target.value })} />
            <label className="rv-media">📎 Foto o video<select value={item.mediaUrl ?? ""} disabled={!canEdit} onChange={(e) => change(item.key, { mediaUrl: e.target.value || null })}>
              <option value="">Sin archivo (solo texto)</option>
              {item.mediaUrl && !media.includes(item.mediaUrl) && !uploadOf(item.mediaUrl) && <option value={item.mediaUrl}>{item.mediaUrl.split("/").pop()}</option>}
              {uploads.length > 0 && <optgroup label="Mis fotos y videos">{uploads.map((u) => <option key={u.url} value={u.url}>
                {u.kind === "video" ? `🎬 ${u.name}${u.duration ? ` · ${durationLabel(u.duration)}` : ""} · ${rvSendMode("video", u.size) === "link" ? "largo" : "corto"}` : `🖼 ${u.name}`}</option>)}</optgroup>}
              {media.length > 0 && <optgroup label="De mis productos">{media.map((m) => <option key={m} value={m}>{isVideoUrl(m) ? "🎬 " : "🖼 "}{m.split("/").pop()}</option>)}</optgroup>}
            </select></label>
            {canEdit && <label className={`rv-upload ${uploading === item.key ? "is-busy" : ""}`}>
              {uploading === item.key ? "Subiendo… no cierres la página" : "⬆ Subir foto o video · o arrástralo a esta tarjeta"}
              <input type="file" accept="image/jpeg,image/png,video/mp4" disabled={uploading !== null} onChange={(e) => { const file = e.target.files?.[0]; if (file) void uploadMedia(item, file); e.target.value = ""; }} />
            </label>}
            {(() => { const u = uploadOf(item.mediaUrl); if (!u) return null;
              const mode = rvSendMode(u.kind === "video" ? "video" : "image", u.size);
              return <p className={`rv-media-info ${mode === "link" ? "is-long" : ""}`}>{u.kind === "video" ? "🎬" : "🖼"} {sizeLabel(u.size)}{u.duration ? ` · ${durationLabel(u.duration)}` : ""} · {mode === "link"
                ? "Video largo: WhatsApp no deja enviar más de 16 MB, así que sale como enlace para verlo."
                : mode === "video" ? "Video corto: se ve dentro del chat." : "Se envía como foto con el mensaje."}</p>; })()}
            <p className="rv-media-hint">Fotos JPG o PNG hasta 5 MB. Videos MP4: hasta 16 MB se ven dentro del chat; hasta 100 MB salen como enlace.</p>
          </div>
          <div className="rv-preview"><small>Vista previa</small>{item.mediaUrl && (isVideoUrl(item.mediaUrl) ? <video src={item.mediaUrl} controls playsInline preload="metadata" /> : <img src={item.mediaUrl} alt="" />)}
            <p>{(() => { const u = uploadOf(item.mediaUrl); return u && rvSendMode(u.kind === "video" ? "video" : "image", u.size) === "link" ? withVideoLink(preview, "(enlace del video)") : preview; })()}</p></div>
          <footer className="rv-metrics">
            <span title="Veces enviado"><b>{item.impressions ?? 0}</b>Impresiones</span>
            <span title="Chats que volvieron a escribir"><b>{item.reactivations ?? 0}</b>Reactivaciones</span>
            <span title="De esos, los que compraron"><b>{item.conversions ?? 0}</b>Conversiones</span>
            <em>{item.trigger === "SCHEDULED" ? `Diario · ${item.scheduleHour}:00` : delayLabel(item.delayMinutes)}</em>
          </footer>
        </article>;
      })}
      {!visible.length && <div className="rv-empty">No hay rompevistos aquí todavía.{canEdit && <button className="rv-save" onClick={add}>＋ Crear uno</button>}</div>}
    </div>
    <datalist id="rv-folder-list">{folderNames.map((name) => <option key={name} value={name} />)}</datalist>
  </section></main>;
}
