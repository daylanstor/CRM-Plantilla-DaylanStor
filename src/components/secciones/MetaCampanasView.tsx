"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import { spendEstimate, type AdResult, type Location } from "@/lib/meta-campaign-rules";
import { analyzeMedia, fileSha, type MediaAnalysis } from "@/lib/media-fingerprint";

// Subir campaña a Meta: anuncio que abre WhatsApp. Se crea en pausa; activarla pide confirmar el presupuesto.
// Filtro de videos repetidos, configuraciones guardadas y título/texto con IA cuando se dejan vacíos.
type Campaign = { id: string; name: string; dailyBudget: number; currency: string | null; days: number | null; ageMin: number; ageMax: number; gender: string;
  locations: Location[]; primaryText: string; headline: string | null; mediaKind: string; mediaName: string | null; thumb: string | null; status: string; error: string | null;
  aiGenerated: boolean; repeatedMedia: boolean; purpose: "TEST" | "SCALE"; postId: string | null; sourceName: string | null; result: AdResult | null; metaCampaignId: string | null; metaAdId: string | null; createdBy: string | null; createdAt: string; activatedAt: string | null };
type Preset = { id: string; name: string; dailyBudget: number; days: number | null; ageMin: number; ageMax: number; gender: string; locations: Location[];
  mediaKind: "VIDEO" | "IMAGE"; aiAuto: boolean; aiNotes: string; isDefault: boolean; purpose: "TEST" | "SCALE" };
type Repeat = { id: string; name: string; createdAt: string; status: string; thumb: string | null; kind: "IDENTICAL" | "SIMILAR"; distance: number };
type AccountOpt = { accountId: string; label: string; niche: string | null; pageId: string | null; pageName: string | null; mode: string };
type Data = { accounts: AccountOpt[]; selected: AccountOpt | null; configured: boolean; missing: string[]; account: { currency: string; timezone: string; name: string; status: number } | null; accountError: string | null;
  adAccountId: string | null; limits: { minDaily: number; maxDaily: number; maxDays: number; maxVideoMb: number; maxImageMb: number }; campaigns: Campaign[];
  presets: Preset[]; aiReady: boolean; winners: string[]; resultsError: string | null };
const STATUS: Record<string, [string, string]> = { CREATING: ["creando…", "blue"], PAUSED: ["en pausa · no gasta", "warn"], ACTIVE: ["activa · gastando", ""], ERROR: ["con error", "bad"] };
const date = (iso: string) => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
const PERU: Location = { key: "PE", name: "Todo Perú", type: "country" };

export default function MetaCampanasView() {
  // Cuenta publicitaria elegida (por nicho). Se recuerda en este navegador; ?cuenta= en la dirección manda.
  const [cuenta, setCuenta] = useState<string | null>(null);
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("cuenta");
    setCuenta(fromUrl || localStorage.getItem("crm-meta-cuenta") || "");
  }, []);
  const chooseAccount = (id: string) => { localStorage.setItem("crm-meta-cuenta", id); setCuenta(id); window.history.replaceState(null, "", id ? `?cuenta=${id}` : window.location.pathname); };
  const { data, error, reload } = useJson<Data>(cuenta === null ? null : `/api/meta-campanas${cuenta ? `?cuenta=${cuenta}` : ""}`);
  const accountParam = data?.selected?.accountId ?? "";
  const [name, setName] = useState("");
  const [mediaKind, setMediaKind] = useState<"VIDEO" | "IMAGE">("VIDEO");
  const [purpose, setPurpose] = useState<"TEST" | "SCALE">("TEST");
  const [sourceId, setSourceId] = useState("");
  const [postIdInput, setPostIdInput] = useState("");
  const formTop = useRef<HTMLDivElement>(null);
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
  const [aiAuto, setAiAuto] = useState(true);
  const [aiNotes, setAiNotes] = useState("");
  const [aiUsed, setAiUsed] = useState(false);
  const [presetId, setPresetId] = useState("");
  const [presetName, setPresetName] = useState("");
  const [presetDefault, setPresetDefault] = useState(false);
  const [analysis, setAnalysis] = useState<MediaAnalysis | null>(null);
  const [sha, setSha] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [repeats, setRepeats] = useState<Repeat[]>([]);
  const [allowRepeat, setAllowRepeat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const defaultApplied = useRef(false);

  const currency = data?.account?.currency || "";
  const cur = (n: number) => `${currency === "PEN" ? "S/" : currency === "USD" ? "US$" : currency} ${n.toFixed(2)}`;
  const estimate = useMemo(() => spendEstimate(Number(dailyBudget) || 0, days ? Number(days) : null), [dailyBudget, days]);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const post = async (body: Record<string, unknown>) => {
    const response = await fetch("/api/meta-campanas", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId: accountParam, ...body }) }).catch(() => null);
    const res = await response?.json().catch(() => null);
    return { ok: !!response?.ok, res };
  };

  // ── Configuraciones guardadas ──
  const applyPreset = (p: Preset) => {
    setPresetId(p.id); setPresetName(p.name); setPresetDefault(p.isDefault); setPurpose(p.purpose ?? "TEST");
    setDailyBudget(String(p.dailyBudget)); setDays(p.days ? String(p.days) : ""); setAgeMin(String(p.ageMin)); setAgeMax(String(p.ageMax));
    setGender(p.gender); setLocations(p.locations.length ? p.locations : [PERU]); setAiAuto(p.aiAuto); setAiNotes(p.aiNotes);
    if (p.mediaKind !== mediaKind) { setMediaKind(p.mediaKind); clearFile(); }
  };
  useEffect(() => {
    const d = data?.presets.find((p) => p.isDefault);
    if (d && !defaultApplied.current) { defaultApplied.current = true; applyPreset(d); }
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const savePreset = async () => {
    const n = presetName.trim() || window.prompt("Nombre de esta configuración (ej.: Perú 20 soles · 7 días):", "")?.trim();
    if (!n) return;
    setBusy(true);
    const { ok, res } = await post({ action: "savePreset", presetName: n, purpose, dailyBudget, days, ageMin, ageMax, gender, locations, mediaKind, aiAuto, aiNotes, isDefault: presetDefault });
    setBusy(false);
    setNotice(ok ? `Listo: configuración “${n}” guardada.` : res?.error || "No se pudo guardar.");
    if (ok) { setPresetName(n); void reload(); }
  };
  const deletePreset = async () => {
    const p = data?.presets.find((x) => x.id === presetId);
    if (!p || !window.confirm(`¿Borrar la configuración “${p.name}”?`)) return;
    const { ok } = await post({ action: "deletePreset", id: p.id });
    if (ok) { setPresetId(""); setPresetName(""); setNotice("Listo: configuración borrada."); void reload(); }
  };

  // ── Archivo + filtro de repetidos ──
  const clearFile = () => { setFile(null); setAnalysis(null); setSha(null); setRepeats([]); setAllowRepeat(false); if (fileInput.current) fileInput.current.value = ""; };
  const pickFile = async (f: File | null) => {
    setFile(f); setAnalysis(null); setSha(null); setRepeats([]); setAllowRepeat(false);
    if (!f) return;
    setAnalyzing(true);
    try {
      const [a, s] = await Promise.all([analyzeMedia(f), fileSha(f)]);
      setAnalysis(a); setSha(s);
      const { res } = await post({ action: "check", sha: s, fingerprint: a.fingerprint.join(",") });
      setRepeats(res?.repeats ?? []);
    } catch (e) { setNotice(e instanceof Error ? e.message : "No se pudo analizar el archivo."); }
    finally { setAnalyzing(false); }
  };

  // ── IA ──
  const runAi = async (onlyEmpty: boolean) => {
    if (!data?.aiReady) { setNotice("La IA no está configurada en el CRM."); return null; }
    setNotice("✨ La IA está mirando el video y escribiendo…");
    const { ok, res } = await post({ action: "ai", name, mediaKind, notes: aiNotes, frames: analysis?.frames ?? [] });
    if (!ok) { setNotice(res?.error || "La IA no respondió."); return null; }
    const next = { headline: onlyEmpty && headline.trim() ? headline : res.headline as string, primaryText: onlyEmpty && primaryText.trim() ? primaryText : res.primaryText as string };
    setHeadline(next.headline); setPrimaryText(next.primaryText); setAiUsed(true);
    setNotice(`Listo: textos escritos por la IA${res.usedProduct?.length ? ` con la ficha de “${res.usedProduct.join(", ")}”` : ""}. Revísalos y cámbialos si quieres.`);
    return next;
  };

  const searchPlaces = async () => {
    if (placeQuery.trim().length < 2) return;
    const res = await fetch(`/api/meta-campanas?lugar=${encodeURIComponent(placeQuery.trim())}${accountParam ? `&cuenta=${accountParam}` : ""}`).then((r) => r.json()).catch(() => null);
    setPlaces(res?.locations ?? []);
    if (res?.error) setNotice(res.error);
  };
  const addPlace = (l: Location) => { setLocations((prev) => [...prev.filter((p) => p.type !== "country"), l].filter((p, i, a) => a.findIndex((x) => x.key === p.key) === i)); setPlaces([]); setPlaceQuery(""); };
  const removePlace = (key: string) => setLocations((prev) => { const next = prev.filter((p) => p.key !== key); return next.length ? next : [PERU]; });

  const create = async () => {
    if (!file) { setNotice(mediaKind === "VIDEO" ? "Sube el video." : "Sube la imagen."); return; }
    if (repeats.length && !allowRepeat) { setNotice("Este creativo ya se usó. Elige otro para dar variedad, o marca “Usarlo igual”."); return; }
    let texts = { headline, primaryText };
    if (!primaryText.trim() || (!headline.trim() && aiAuto)) {
      if (!aiAuto) { setNotice("Escribe el texto del anuncio o activa “Que la IA escriba lo que deje vacío”."); return; }
      setBusy(true);
      const generated = await runAi(true);
      setBusy(false);
      if (!generated) return;
      texts = generated;
    }
    if (!window.confirm(`Se va a crear “${name}” en Meta EN PAUSA (no gasta nada).\n\nTítulo: ${texts.headline || "(sin título)"}\n\nTexto:\n${texts.primaryText}\n\n¿Continuar?`)) return;
    setBusy(true); setNotice(mediaKind === "VIDEO" ? "Subiendo el video a Meta… puede tardar 1 a 3 minutos, no cierres esta página." : "Subiendo a Meta…");
    const form = new FormData();
    Object.entries({ name, mediaKind, primaryText: texts.primaryText, headline: texts.headline, dailyBudget, days, ageMin, ageMax, gender, locations: JSON.stringify(locations),
      fingerprint: analysis?.fingerprint.join(",") ?? "", thumb: analysis?.thumb ?? "", allowRepeat: String(allowRepeat), aiGenerated: String(aiUsed) }).forEach(([k, v]) => form.set(k, v));
    form.set("accountId", accountParam);
    form.set("media", file);
    const response = await fetch("/api/meta-campanas", { method: "POST", body: form }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setBusy(false);
    if (response?.status === 409 && res?.repeats) { setRepeats(res.repeats); setNotice(res.error); return; }
    if (!response?.ok) { setNotice(res?.error || "No se pudo crear. Revisa tu conexión."); void reload(); return; }
    setNotice("Listo: campaña creada en Meta en pausa. Revísala y actívala cuando quieras.");
    setName(""); clearFile(); setPrimaryText(""); setHeadline(""); setAiUsed(false); void reload();
  };

  // ── Escala con Post ID ──
  const startScale = (c: Campaign) => {
    setPurpose("SCALE"); setSourceId(c.id); setPostIdInput("");
    setName(`ESCALA · ${c.name.replace(/^ESCALA · /, "")}`);
    setNotice(`Escalando “${c.name}”: se reusa su publicación (likes y comentarios incluidos). Ajusta presupuesto y público.`);
    formTop.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const createScale = async () => {
    const src = data?.campaigns.find((c) => c.id === sourceId);
    if (!src && !postIdInput.trim()) { setNotice("Elige un testeo ganador o pega el Post ID."); return; }
    if (!window.confirm(`Se va a crear la campaña de ESCALA “${name}” EN PAUSA (no gasta nada), usando ${src ? `la publicación de “${src.name}”` : `el Post ID ${postIdInput.trim()}`}.\n\n${cur(Number(dailyBudget) || 0)} por día cuando la actives. ¿Continuar?`)) return;
    setBusy(true); setNotice("Creando la campaña de escala en Meta…");
    const { ok, res } = await post({ action: "scale", sourceId: src?.id ?? null, postId: postIdInput, name, dailyBudget, days, ageMin, ageMax, gender, locations });
    setBusy(false);
    if (!ok) { setNotice(res?.error || "No se pudo crear la escala."); void reload(); return; }
    setNotice(`Listo: campaña de escala creada en pausa con el Post ${res.postId}. Actívala cuando quieras.`);
    setName(""); setSourceId(""); setPostIdInput(""); void reload();
  };

  const act = async (c: Campaign, action: "activate" | "pause") => {
    const est = spendEstimate(c.dailyBudget, c.days);
    if (action === "activate") {
      const typed = window.prompt(`Activar “${c.name}” empieza a GASTAR en tu cuenta de Meta:\n\n• ${cur(c.dailyBudget)} por día\n• Hasta ${cur(est.total)} en ${est.basis}\n\nPara confirmar escribe el presupuesto diario (${c.dailyBudget}):`);
      if (typed === null) return;
      if (Number(typed.replace(",", ".")) !== c.dailyBudget) { setNotice("El monto no coincide. No se activó."); return; }
    } else if (!window.confirm(`¿Pausar “${c.name}”? Deja de gastar.`)) return;
    setBusy(true); setNotice("");
    const { ok, res } = await post({ id: c.id, action, acceptSpend: action === "activate", confirmDaily: c.dailyBudget });
    setBusy(false);
    setNotice(ok ? (action === "activate" ? "Listo: campaña activa. Meta la revisa (puede tardar hasta 24 h) y empieza a mostrarse." : "Listo: campaña en pausa.") : res?.error || "No se pudo.");
    void reload();
  };

  const okCampaigns = data?.campaigns.filter((c) => c.status !== "ERROR") ?? [];
  const active = okCampaigns.filter((c) => c.status === "ACTIVE");
  const dailyActive = active.reduce((s, c) => s + c.dailyBudget, 0);
  const uniqueCreatives = okCampaigns.filter((c) => !c.repeatedMedia).length;
  const ready = !!data?.configured && !data.accountError;
  const blank = !primaryText.trim() || !headline.trim();
  const tests = okCampaigns.filter((c) => c.purpose !== "SCALE" && c.metaAdId);
  const winnerIds = data?.winners ?? [];
  const rank = (c: Campaign) => { const i = winnerIds.indexOf(c.id); return i < 0 ? 999 : i; };
  const sortedTests = [...tests].sort((a, b) => rank(a) - rank(b));
  const resultText = (r: AdResult | null) => !r ? "—" : r.spend === 0 && r.conversations === 0 ? "sin datos aún" : `${cur(r.spend)} · ${r.conversations} chats${r.costPerConversation !== null ? ` · ${cur(r.costPerConversation)}/chat` : ""}`;

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🚀 META ADS" title="Subir campaña" text="Crea un anuncio de Facebook e Instagram que abre tu WhatsApp, desde aquí. Siempre se crea en pausa: no gasta nada hasta que tú lo actives.">
      <Kpi label="campañas creadas" value={data ? okCampaigns.length : "…"} />
      <Kpi label="creativos distintos" value={data ? uniqueCreatives : "…"} />
      <Kpi label="testeos ganadores" value={data ? winnerIds.length : "…"} />
      <Kpi label="activas ahora" value={active.length} />
      <Kpi label="gasto diario activo" value={currency ? cur(dailyActive) : "—"} tone={dailyActive > 0 ? "warn" : undefined} />
    </Hero>
    <Help>
      <p><b>1.</b> Elige una configuración guardada (o arma una nueva y guárdala). <b>2.</b> Sube tu video: el CRM revisa que no lo hayas usado antes. <b>3.</b> Si dejas vacío el título o el texto, la IA mira el video y el nombre de la campaña y los escribe. <b>4.</b> “Crear en pausa” lo sube a Meta sin gastar. <b>5.</b> “Activar” te pide escribir el presupuesto diario para confirmar el gasto.</p>
      <p><b>Filtro de videos:</b> reconoce el mismo video aunque lo hayas vuelto a exportar o comprimir. Si se repite, no deja crear la campaña salvo que marques “Usarlo igual”. Así tus anuncios tienen variedad y Meta no los cansa.</p>
      <p>La IA usa la ficha del producto de tu catálogo (si el nombre de la campaña lo menciona) y lo que ve en el video. No inventa precios, descuentos ni garantías.</p>
    </Help>
    <div className="sx-card" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
      <b>🗂 Cuenta publicitaria:</b>
      <select value={accountParam} onChange={(e) => chooseAccount(e.target.value)} style={{ minWidth: 260 }}>
        {(data?.accounts ?? []).map((a) => <option key={a.accountId} value={a.accountId}>{a.label}{a.niche ? ` · ${a.niche}` : ""} ({a.accountId.replace("act_", "")})</option>)}
      </select>
      {data?.selected && <small style={{ color: "#64748b" }}>{data.selected.pageName || data.selected.pageId ? `Página ${data.selected.pageName ?? data.selected.pageId}` : "⚠ sin página elegida"}</small>}
      <a className="sx-ghost" href="/cuentas-meta">＋ Agregar o separar cuentas</a>
    </div>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={/^(Listo|Subiendo|✨)/.test(notice) ? "sx-notice" : "sx-error"}>{notice}</p>}
    {data && !data.configured && <p className="sx-error">Falta configurar en EasyPanel → Environment: <b>{data.missing.join(", ")}</b>.</p>}
    {data?.accountError && <p className="sx-error">Meta: {data.accountError}</p>}
    {data?.resultsError && <p className="sx-error">Resultados de Meta: {data.resultsError}</p>}

    <div className="sx-grid">
      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2>⚙ Configuración de subida <small>Guarda tus maneras de subir campañas y reúsalas</small></h2>
        <div className="sx-form">
          <label>Usar configuración<select value={presetId} onChange={(e) => { const p = data?.presets.find((x) => x.id === e.target.value); if (p) applyPreset(p); else { setPresetId(""); setPresetName(""); setPresetDefault(false); } }}>
            <option value="">— Nueva / sin guardar —</option>
            {data?.presets.map((p) => <option key={p.id} value={p.id}>{p.isDefault ? "⭐ " : ""}{p.name} · {cur(p.dailyBudget)}/día{p.days ? ` · ${p.days} días` : ""}</option>)}
          </select></label>
          <label>Nombre para guardarla<input value={presetName} maxLength={60} placeholder="Perú 20 soles · 7 días" onChange={(e) => setPresetName(e.target.value)} /></label>
          <label className="wide">Indicaciones para la IA (opcional)<textarea value={aiNotes} maxLength={500} placeholder="Ej.: tono divertido, para papás que buscan regalo de Navidad, resalta el envío a todo el Perú" onChange={(e) => setAiNotes(e.target.value)} /></label>
          <label><span><input type="checkbox" checked={aiAuto} onChange={(e) => setAiAuto(e.target.checked)} /> Que la IA escriba lo que deje vacío (título y texto)</span></label>
          <label><span><input type="checkbox" checked={presetDefault} onChange={(e) => setPresetDefault(e.target.checked)} /> ⭐ Usarla por defecto al abrir</span></label>
        </div>
        <small style={{ color: "#64748b" }}>La configuración guarda: presupuesto, días, edad, sexo, lugares, tipo de anuncio y cómo trabaja la IA.</small>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="sx-ghost" disabled={busy} onClick={() => void savePreset()}>💾 Guardar configuración</button>
          {presetId && <button className="sx-ghost" style={{ color: "#991b1b" }} disabled={busy} onClick={() => void deletePreset()}>Borrar</button>}
        </div>
      </section>

      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <div ref={formTop} />
        <h2>Nueva campaña {data?.account && <small>Cuenta {data.account.name} · moneda {data.account.currency}</small>}</h2>
        <div className="sx-tabs" style={{ marginBottom: 12 }}>
          <button className={purpose === "TEST" ? "on" : ""} onClick={() => setPurpose("TEST")}>🧪 Testeo · video nuevo</button>
          <button className={purpose === "SCALE" ? "on" : ""} onClick={() => setPurpose("SCALE")}>📈 Escala · con Post ID</button>
        </div>
        <small style={{ display: "block", color: "#64748b", marginBottom: 8 }}>{purpose === "TEST"
          ? "Testeo: sube creativos nuevos con presupuesto chico para ver cuál trae chats más baratos."
          : "Escala: crea otra campaña con la MISMA publicación del ganador (Post ID). Conserva sus likes, comentarios y compartidos, que dan confianza."}</small>
        {purpose === "SCALE" ? <>
        <div className="sx-form">
          <label>Nombre de la campaña<input value={name} maxLength={120} placeholder="ESCALA · Perro robot" onChange={(e) => setName(e.target.value)} /></label>
          <label>Testeo ganador a escalar<select value={sourceId} onChange={(e) => { const c = data?.campaigns.find((x) => x.id === e.target.value); setSourceId(e.target.value); if (c) setName(`ESCALA · ${c.name.replace(/^ESCALA · /, "")}`); }}>
            <option value="">— Elegir (o pega un Post ID) —</option>
            {sortedTests.map((c) => <option key={c.id} value={c.id}>{winnerIds[0] === c.id ? "🏆 " : winnerIds.includes(c.id) ? "⭐ " : ""}{c.name} · {resultText(c.result)}</option>)}
          </select></label>
          <label className="wide">…o pega el Post ID de cualquier publicación de tu página<input value={postIdInput} placeholder="1350459564823624_123456789 o el enlace de la publicación" disabled={!!sourceId} onChange={(e) => setPostIdInput(e.target.value)} /></label>
        </div>
        <small style={{ color: "#64748b" }}>El Post ID lo ves en el Administrador de anuncios → anuncio → “Vista previa” → “Publicación de Facebook con comentarios”. Los testeos con 🏆 tienen el chat más barato (mín. 3 chats).</small>
        </> : <>
        <div className="sx-form">
          <label>Nombre de la campaña<input value={name} maxLength={120} placeholder="Perro robot · Navidad" onChange={(e) => setName(e.target.value)} /></label>
          <label>Tipo de anuncio<select value={mediaKind} onChange={(e) => { setMediaKind(e.target.value as "VIDEO" | "IMAGE"); clearFile(); }}><option value="VIDEO">Video (recomendado)</option><option value="IMAGE">Imagen</option></select></label>
          <label className="wide">{mediaKind === "VIDEO" ? `Video (MP4, vertical 9:16, máx. ${data?.limits.maxVideoMb ?? 200} MB)` : `Imagen (JPG o PNG, máx. ${data?.limits.maxImageMb ?? 8} MB)`}
            <input ref={fileInput} type="file" accept={mediaKind === "VIDEO" ? "video/mp4,video/quicktime,video/*" : "image/jpeg,image/png"} onChange={(e) => void pickFile(e.target.files?.[0] ?? null)} /></label>
          {preview && <div className="wide" style={{ display: "flex", justifyContent: "center" }}>
            {mediaKind === "VIDEO" ? <video src={preview} controls muted style={{ maxHeight: 320, borderRadius: 12 }} /> : <img src={preview} alt="Vista previa" style={{ maxHeight: 320, borderRadius: 12 }} />}</div>}
        </div>
        {analyzing && <p className="sx-notice">🔎 Revisando que este creativo no se haya usado antes…</p>}
        {file && analysis && !analyzing && !repeats.length && <p className="sx-notice">✅ Creativo nuevo: no se usó en ninguna campaña anterior.</p>}
        {repeats.length > 0 && <div className="sx-cost">
          <b>🔁 {repeats[0].kind === "IDENTICAL" ? "Este archivo ya se usó" : "Este video es casi igual a uno ya usado"}</b> — para dar variedad creativa, mejor usa otro.
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "8px 0" }}>{repeats.map((r) => <span key={r.id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            {r.thumb && <img src={r.thumb} alt="" style={{ width: 40, height: 56, objectFit: "cover", borderRadius: 6 }} />}
            <small><b>{r.name}</b><br />{date(r.createdAt)} · {r.kind === "IDENTICAL" ? "idéntico" : "muy parecido"}</small></span>)}</div>
          <label><input type="checkbox" checked={allowRepeat} onChange={(e) => setAllowRepeat(e.target.checked)} /> Usarlo igual (sé que se repite)</label>
        </div>}

        <h2 style={{ marginTop: 16 }}>Texto del anuncio <small>{aiAuto ? "Opcional: si lo dejas vacío, lo escribe la IA" : "La IA está apagada: escríbelo tú"}</small></h2>
        <div className="sx-form">
          <label>Título<input value={headline} maxLength={60} placeholder={aiAuto ? "Vacío = lo escribe la IA" : "Pídelo por WhatsApp"} onChange={(e) => setHeadline(e.target.value)} /></label>
          <label className="wide">Texto del anuncio<textarea value={primaryText} maxLength={1500} placeholder={aiAuto ? "Vacío = la IA mira el video y el nombre de la campaña y lo escribe" : "🤖🐶 ¡El perro robot que baila y gira 360°! …"} onChange={(e) => setPrimaryText(e.target.value)} /></label>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
          <button className="sx-ghost" disabled={busy || analyzing || !data?.aiReady || (!name.trim() && !analysis)} onClick={async () => { setBusy(true); await runAi(false); setBusy(false); }}>
            ✨ {headline || primaryText ? "Reescribir con IA" : "Escribir con IA ahora"}</button>
          {aiUsed && <small style={{ alignSelf: "center", color: "#64748b" }}>Escrito por la IA · puedes editarlo</small>}
        </div>

        </>}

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
          {purpose === "SCALE"
            ? <button className="sx-btn" disabled={busy || !ready || !name.trim() || (!sourceId && !postIdInput.trim())} onClick={() => void createScale()}>{busy ? "Trabajando…" : "📈 Crear escala en pausa"}</button>
            : <button className="sx-btn" disabled={busy || analyzing || !ready || !name.trim() || !file || (!aiAuto && !primaryText.trim()) || (repeats.length > 0 && !allowRepeat)} onClick={() => void create()}>
            {busy ? "Trabajando…" : blank && aiAuto ? "✨ Escribir con IA y crear en pausa" : "Crear en pausa"}</button>}
        </div>
      </section>

      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2>Campañas creadas desde el CRM</h2>
        {data?.campaigns.length ? <table className="sx-table"><thead><tr><th></th><th>Campaña</th><th>Resultados</th><th>Presupuesto</th><th>Público</th><th>Estado</th><th></th></tr></thead><tbody>
          {data.campaigns.map((c) => {
            const [label, tone] = STATUS[c.status] ?? [c.status, ""];
            return <tr key={c.id}>
              <td>{c.thumb ? <img src={c.thumb} alt="" style={{ width: 40, height: 56, objectFit: "cover", borderRadius: 6 }} /> : (c.mediaKind === "VIDEO" ? "🎬" : "🖼")}</td>
              <td><span className={`sx-badge ${c.purpose === "SCALE" ? "blue" : ""}`} style={{ marginRight: 6 }}>{c.purpose === "SCALE" ? "📈 escala" : "🧪 testeo"}</span>
                {winnerIds[0] === c.id && <span className="sx-badge" style={{ marginRight: 6 }}>🏆 ganador</span>}<b>{c.name}</b>{c.aiGenerated && <span className="sx-badge" style={{ marginLeft: 6 }}>✨ IA</span>}{c.repeatedMedia && <span className="sx-badge warn" style={{ marginLeft: 6 }}>🔁 repetido</span>}
                <br /><small style={{ color: "#64748b" }}>{date(c.createdAt)} · {c.mediaName}{c.createdBy ? ` · ${c.createdBy}` : ""}</small>
                {c.headline && <><br /><small><b>{c.headline}</b></small></>}
                {c.purpose === "SCALE" && <><br /><small style={{ color: "#64748b" }}>Post {c.postId}{c.sourceName ? ` · de “${c.sourceName}”` : ""}</small></>}
                {c.error && <><br /><small style={{ color: "#991b1b" }}>{c.error}</small></>}</td>
              <td><small>{resultText(c.result)}{c.result?.ctr != null && c.result.impressions > 0 ? <><br />CTR {c.result.ctr} %</> : null}</small></td>
              <td>{cur(c.dailyBudget)}/día<br /><small>{c.days ? `${c.days} días` : "sin fin"}</small></td>
              <td><small>{c.ageMin}–{c.ageMax} años · {c.gender === "ALL" ? "todos" : c.gender === "FEMALE" ? "mujeres" : "hombres"}<br />{c.locations.map((l) => l.name).join(", ")}</small></td>
              <td><span className={`sx-badge ${tone}`}>{label}</span></td>
              <td style={{ whiteSpace: "nowrap" }}>
                {c.status === "PAUSED" && c.metaAdId && <button className="sx-btn" disabled={busy} onClick={() => void act(c, "activate")}>Activar</button>}
                {c.status === "ACTIVE" && <button className="sx-ghost" disabled={busy} onClick={() => void act(c, "pause")}>Pausar</button>}
                {c.purpose !== "SCALE" && c.metaAdId && <button className="sx-ghost" style={{ marginLeft: 6 }} disabled={busy} onClick={() => startScale(c)}>📈 Escalar</button>}
                {c.metaCampaignId && data.adAccountId && <a className="sx-ghost" target="_blank" rel="noreferrer" style={{ marginLeft: 6 }}
                  href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${data.adAccountId}&selected_campaign_ids=${c.metaCampaignId}`}>Ver en Meta</a>}
              </td>
            </tr>;
          })}</tbody></table> : <p className="sx-empty">Todavía no creaste campañas desde el CRM.</p>}
      </section>
    </div>
  </section></main>;
}
