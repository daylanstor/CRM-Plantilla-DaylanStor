"use client";
import { useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import { spendEstimate, type Location } from "@/lib/meta-campaign-rules";

// Subir campaña a Meta: anuncio que abre WhatsApp. Se crea en pausa; activarla pide confirmar el presupuesto.
type Campaign = { id: string; name: string; dailyBudget: number; currency: string | null; days: number | null; ageMin: number; ageMax: number; gender: string;
  locations: Location[]; primaryText: string; headline: string | null; mediaKind: string; mediaName: string | null; status: string; error: string | null;
  metaCampaignId: string | null; metaAdId: string | null; createdBy: string | null; createdAt: string; activatedAt: string | null };
type Data = { configured: boolean; missing: string[]; account: { currency: string; timezone: string; name: string; status: number } | null; accountError: string | null;
  adAccountId: string | null; limits: { minDaily: number; maxDaily: number; maxDays: number; maxVideoMb: number; maxImageMb: number }; campaigns: Campaign[] };
const STATUS: Record<string, [string, string]> = { CREATING: ["creando…", "blue"], PAUSED: ["en pausa · no gasta", "warn"], ACTIVE: ["activa · gastando", ""], ERROR: ["con error", "bad"] };
const date = (iso: string) => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
const PERU: Location = { key: "PE", name: "Todo Perú", type: "country" };

export default function MetaCampanasView() {
  const { data, error, reload } = useJson<Data>("/api/meta-campanas");
  const [name, setName] = useState("");
  const [mediaKind, setMediaKind] = useState<"VIDEO" | "IMAGE">("VIDEO");
  const [file, setFile] = useState<File | null>(null);
  const [primaryText, setPrimaryText] = useState("");
  const [headline, setHeadline] = useState("");
  const [dailyBudget, setDailyBudget] = useState("20");
  const [days, setDays] = useState("7");
  const [ageMin, setAgeMin] = useState("25");
  const [ageMax, setAgeMax] = useState("55");
  const [gender, setGender] = useState("ALL");
  const [locations, setLocations] = useState<Location[]>([PERU]);
  const [placeQuery, setPlaceQuery] = useState("");
  const [places, setPlaces] = useState<Location[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const currency = data?.account?.currency || "";
  const cur = (n: number) => `${currency === "PEN" ? "S/" : currency === "USD" ? "US$" : currency} ${n.toFixed(2)}`;
  const estimate = useMemo(() => spendEstimate(Number(dailyBudget) || 0, days ? Number(days) : null), [dailyBudget, days]);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const searchPlaces = async () => {
    if (placeQuery.trim().length < 2) return;
    const res = await fetch(`/api/meta-campanas?lugar=${encodeURIComponent(placeQuery.trim())}`).then((r) => r.json()).catch(() => null);
    setPlaces(res?.locations ?? []);
    if (res?.error) setNotice(res.error);
  };
  const addPlace = (l: Location) => { setLocations((prev) => [...prev.filter((p) => p.type !== "country"), l].filter((p, i, a) => a.findIndex((x) => x.key === p.key) === i)); setPlaces([]); setPlaceQuery(""); };
  const removePlace = (key: string) => setLocations((prev) => { const next = prev.filter((p) => p.key !== key); return next.length ? next : [PERU]; });

  const create = async () => {
    if (!file) { setNotice(mediaKind === "VIDEO" ? "Sube el video." : "Sube la imagen."); return; }
    if (!window.confirm(`Se va a crear “${name}” en Meta EN PAUSA (no gasta nada). Luego la activas tú. ¿Continuar?`)) return;
    setBusy(true); setNotice(mediaKind === "VIDEO" ? "Subiendo el video a Meta… puede tardar 1 a 3 minutos, no cierres esta página." : "Subiendo a Meta…");
    const form = new FormData();
    Object.entries({ name, mediaKind, primaryText, headline, dailyBudget, days, ageMin, ageMax, gender, locations: JSON.stringify(locations) }).forEach(([k, v]) => form.set(k, v));
    form.set("media", file);
    const response = await fetch("/api/meta-campanas", { method: "POST", body: form }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) { setNotice(res?.error || "No se pudo crear. Revisa tu conexión."); void reload(); return; }
    setNotice("Listo: campaña creada en Meta en pausa. Revísala y actívala cuando quieras.");
    setName(""); setFile(null); setPrimaryText(""); setHeadline(""); void reload();
  };

  const act = async (c: Campaign, action: "activate" | "pause") => {
    const est = spendEstimate(c.dailyBudget, c.days);
    if (action === "activate") {
      const typed = window.prompt(`Activar “${c.name}” empieza a GASTAR en tu cuenta de Meta:\n\n• ${cur(c.dailyBudget)} por día\n• Hasta ${cur(est.total)} en ${est.basis}\n\nPara confirmar escribe el presupuesto diario (${c.dailyBudget}):`);
      if (typed === null) return;
      if (Number(typed.replace(",", ".")) !== c.dailyBudget) { setNotice("El monto no coincide. No se activó."); return; }
    } else if (!window.confirm(`¿Pausar “${c.name}”? Deja de gastar.`)) return;
    setBusy(true); setNotice("");
    const response = await fetch("/api/meta-campanas", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: c.id, action, acceptSpend: action === "activate", confirmDaily: c.dailyBudget }) }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setBusy(false);
    setNotice(response?.ok ? (action === "activate" ? "Listo: campaña activa. Meta la revisa (puede tardar hasta 24 h) y empieza a mostrarse." : "Listo: campaña en pausa.") : res?.error || "No se pudo.");
    void reload();
  };

  const active = data?.campaigns.filter((c) => c.status === "ACTIVE") ?? [];
  const dailyActive = active.reduce((s, c) => s + c.dailyBudget, 0);
  const ready = !!data?.configured && !data.accountError;

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🚀 META ADS" title="Subir campaña" text="Crea un anuncio de Facebook e Instagram que abre tu WhatsApp, desde aquí. Siempre se crea en pausa: no gasta nada hasta que tú lo actives.">
      <Kpi label="campañas creadas" value={data ? data.campaigns.length : "…"} />
      <Kpi label="activas ahora" value={active.length} />
      <Kpi label="gasto diario activo" value={currency ? cur(dailyActive) : "—"} tone={dailyActive > 0 ? "warn" : undefined} />
    </Hero>
    <Help>
      <p><b>1.</b> Sube tu video (o imagen), escribe el texto, elige presupuesto, edad y lugares. <b>2.</b> “Crear en pausa” lo sube a Meta sin gastar. <b>3.</b> Revísalo y pulsa “Activar”: te pide escribir el presupuesto diario para confirmar el gasto.</p>
      <p>El anuncio es de <b>mensajes a WhatsApp</b> (botón “Enviar mensaje”): los chats llegan a tu CRM como siempre y salen en “Anuncios Meta”. Meta revisa cada anuncio antes de mostrarlo.</p>
      <p>Para editar detalles avanzados (ubicaciones de anuncio, mensaje de bienvenida) usa el Administrador de anuncios: el botón “Ver en Meta” te lleva a la campaña.</p>
    </Help>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={notice.startsWith("Listo") || notice.startsWith("Subiendo") ? "sx-notice" : "sx-error"}>{notice}</p>}
    {data && !data.configured && <p className="sx-error">Falta configurar en EasyPanel → Environment: <b>{data.missing.join(", ")}</b>. El token debe tener el permiso <b>ads_management</b>, y META_PAGE_ID es el ID de tu página de Facebook con el WhatsApp conectado.</p>}
    {data?.accountError && <p className="sx-error">Meta: {data.accountError}</p>}

    <div className="sx-grid">
      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2>Nueva campaña {data?.account && <small>Cuenta {data.account.name} · moneda {data.account.currency}</small>}</h2>
        <div className="sx-form">
          <label>Nombre de la campaña<input value={name} maxLength={120} placeholder="Perro robot · diciembre" onChange={(e) => setName(e.target.value)} /></label>
          <label>Tipo de anuncio<select value={mediaKind} onChange={(e) => { setMediaKind(e.target.value as "VIDEO" | "IMAGE"); setFile(null); }}><option value="VIDEO">Video (recomendado)</option><option value="IMAGE">Imagen</option></select></label>
          <label className="wide">{mediaKind === "VIDEO" ? `Video (MP4, vertical 9:16, máx. ${data?.limits.maxVideoMb ?? 200} MB)` : `Imagen (JPG o PNG, máx. ${data?.limits.maxImageMb ?? 8} MB)`}
            <input type="file" accept={mediaKind === "VIDEO" ? "video/mp4,video/quicktime,video/*" : "image/jpeg,image/png"} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          {preview && <div className="wide" style={{ display: "flex", justifyContent: "center" }}>
            {mediaKind === "VIDEO" ? <video src={preview} controls muted style={{ maxHeight: 320, borderRadius: 12 }} /> : <img src={preview} alt="Vista previa" style={{ maxHeight: 320, borderRadius: 12 }} />}</div>}
          <label className="wide">Texto del anuncio<textarea value={primaryText} maxLength={1500} placeholder="🤖🐶 ¡El perro robot que baila y gira 360°! Envío a todo el Perú. Escríbenos y te lo separamos 👇" onChange={(e) => setPrimaryText(e.target.value)} /></label>
          <label>Título (opcional)<input value={headline} maxLength={60} placeholder="Pídelo por WhatsApp" onChange={(e) => setHeadline(e.target.value)} /></label>
        </div>

        <h2 style={{ marginTop: 16 }}>Presupuesto y público</h2>
        <div className="sx-form">
          <label>Presupuesto diario ({currency || "moneda de tu cuenta"})<input type="number" min={data?.limits.minDaily ?? 3} max={data?.limits.maxDaily ?? 500} step="1" value={dailyBudget} onChange={(e) => setDailyBudget(e.target.value)} /></label>
          <label>Duración en días (vacío = sin fin)<input type="number" min={1} max={data?.limits.maxDays ?? 90} value={days} onChange={(e) => setDays(e.target.value)} /></label>
          <label>Edad mínima<input type="number" min={18} max={65} value={ageMin} onChange={(e) => setAgeMin(e.target.value)} /></label>
          <label>Edad máxima<input type="number" min={18} max={65} value={ageMax} onChange={(e) => setAgeMax(e.target.value)} /></label>
          <label>Sexo<select value={gender} onChange={(e) => setGender(e.target.value)}><option value="ALL">Todos</option><option value="FEMALE">Mujeres</option><option value="MALE">Hombres</option></select></label>
          <label>Agregar región o ciudad<span style={{ display: "flex", gap: 6 }}><input value={placeQuery} placeholder="Lima, Arequipa, Trujillo…" disabled={!ready}
            onChange={(e) => setPlaceQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void searchPlaces(); } }} />
            <button type="button" className="sx-ghost" disabled={!ready} onClick={() => void searchPlaces()}>Buscar</button></span></label>
        </div>
        {places.length > 0 && <div className="sx-chips" style={{ margin: "8px 0" }}>{places.map((p) => <button key={p.key} onClick={() => addPlace(p)}>＋ {p.name} <small>({p.type === "city" ? "ciudad" : "región"})</small></button>)}</div>}
        <div className="sx-chips" style={{ margin: "8px 0" }}>{locations.map((l) => <button key={l.key} className="on" onClick={() => removePlace(l.key)} title="Quitar">📍 {l.name} ✕</button>)}</div>

        <div className="sx-cost">
          💰 <b>{currency ? cur(Number(dailyBudget) || 0) : dailyBudget} por día</b> · gasto máximo aprox. <b>{currency ? cur(estimate.total) : estimate.total}</b> en {estimate.basis}.<br />
          <small>Se crea en pausa: no gasta hasta que pulses “Activar”. Meta cobra a la tarjeta de tu cuenta publicitaria.</small>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="sx-btn" disabled={busy || !ready || !name.trim() || !primaryText.trim() || !file} onClick={() => void create()}>{busy ? "Subiendo…" : "Crear en pausa"}</button>
        </div>
      </section>

      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2>Campañas creadas desde el CRM</h2>
        {data?.campaigns.length ? <table className="sx-table"><thead><tr><th>Campaña</th><th>Presupuesto</th><th>Público</th><th>Estado</th><th></th></tr></thead><tbody>
          {data.campaigns.map((c) => {
            const [label, tone] = STATUS[c.status] ?? [c.status, ""];
            return <tr key={c.id}>
              <td><b>{c.name}</b><br /><small style={{ color: "#64748b" }}>{date(c.createdAt)} · {c.mediaKind === "VIDEO" ? "🎬" : "🖼"} {c.mediaName}{c.createdBy ? ` · ${c.createdBy}` : ""}</small>
                {c.error && <><br /><small style={{ color: "#991b1b" }}>{c.error}</small></>}</td>
              <td>{cur(c.dailyBudget)}/día<br /><small>{c.days ? `${c.days} días` : "sin fin"}</small></td>
              <td><small>{c.ageMin}–{c.ageMax} años · {c.gender === "ALL" ? "todos" : c.gender === "FEMALE" ? "mujeres" : "hombres"}<br />{c.locations.map((l) => l.name).join(", ")}</small></td>
              <td><span className={`sx-badge ${tone}`}>{label}</span></td>
              <td style={{ whiteSpace: "nowrap" }}>
                {c.status === "PAUSED" && c.metaAdId && <button className="sx-btn" disabled={busy} onClick={() => void act(c, "activate")}>Activar</button>}
                {c.status === "ACTIVE" && <button className="sx-ghost" disabled={busy} onClick={() => void act(c, "pause")}>Pausar</button>}
                {c.metaCampaignId && data.adAccountId && <a className="sx-ghost" target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}
                  href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${data.adAccountId}&selected_campaign_ids=${c.metaCampaignId}`}>Ver en Meta</a>}
              </td>
            </tr>;
          })}</tbody></table> : <p className="sx-empty">Todavía no creaste campañas desde el CRM.</p>}
      </section>
    </div>
  </section></main>;
}
