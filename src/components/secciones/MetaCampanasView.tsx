"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import { spendEstimate, type AdResult, type Location } from "@/lib/meta-campaign-rules";
import { analyzeMedia, fileSha, type MediaAnalysis } from "@/lib/media-fingerprint";
import { formatMoney } from "@/lib/money";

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
  const cur = (n: number) => formatMoney(n, { currency: currency || null });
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

  const [listTab, setListTab] = useState("ALL");
  const presetSelected = data?.presets.find((p) => p.id === presetId);
  const resetPreset = () => { setPresetId(""); setPresetName(""); setPresetDefault(false); };
  const todo: string[] = purpose === "SCALE"
    ? [!name.trim() && "ponle nombre", !sourceId && !postIdInput.trim() && "elige un ganador o pega el Post ID"].filter(Boolean) as string[]
    : [!name.trim() && "ponle nombre", !file && `sube el ${mediaKind === "VIDEO" ? "video" : "la imagen"}`, analyzing && "espera la revisión del creativo",
      repeats.length > 0 && !allowRepeat && "elige otro creativo o marca “Usarlo igual”", !aiAuto && !primaryText.trim() && "escribe el texto o enciende la IA"].filter(Boolean) as string[];
  const listed = (data?.campaigns ?? []).filter((c) => listTab === "ALL" || (listTab === "TEST" ? c.purpose !== "SCALE" : listTab === "SCALE" ? c.purpose === "SCALE" : c.status === listTab));
  const genderText = gender === "ALL" ? "Todos" : gender === "FEMALE" ? "Mujeres" : "Hombres";

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🚀 META ADS" title="Subir campaña" text="Sigue los pasos de colores. Todo se crea en pausa: no gasta nada hasta que tú pulses Activar.">
      <Kpi label="campañas creadas" value={data ? okCampaigns.length : "…"} />
      <Kpi label="creativos distintos" value={data ? uniqueCreatives : "…"} />
      <Kpi label="testeos ganadores" value={data ? winnerIds.length : "…"} />
      <Kpi label="activas ahora" value={active.length} />
      <Kpi label="gasto diario activo" value={currency ? cur(dailyActive) : "—"} tone={dailyActive > 0 ? "warn" : undefined} />
    </Hero>

    <div className="sc-accounts">
      <b>🗂 Cuenta:</b>
      {(data?.accounts ?? []).map((a) => <button key={a.accountId} className={`sc-acc ${a.accountId === accountParam ? "on" : ""}`} onClick={() => chooseAccount(a.accountId)}>
        <b>{a.accountId === accountParam ? "✅ " : ""}{a.label}</b><small>{a.niche ? `🏷 ${a.niche} · ` : ""}{a.pageName || (a.pageId ? `página ${a.pageId}` : "⚠ sin página")}</small></button>)}
      <a className="sc-acc add" href="/cuentas-meta">＋ Agregar cuenta</a>
    </div>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={/^(Listo|Subiendo|✨|Creando|Escalando)/.test(notice) ? "sx-notice" : "sx-error"}>{notice}</p>}
    {data && !data.configured && <p className="sx-error">Falta configurar en EasyPanel → Environment: <b>{data.missing.join(", ")}</b>.</p>}
    {data?.accountError && <p className="sx-error">Meta: {data.accountError}</p>}
    {data?.resultsError && <p className="sx-error">Resultados de Meta: {data.resultsError}</p>}

    <div className="sc-flow">
      {/* 1. Tipo */}
      <div className="sc-step c1" ref={formTop}><span className="sc-num">1</span><div>
        <h3>¿Qué campaña vas a subir?</h3>
        <div className="sc-big">
          <button className={`sc-opt test ${purpose === "TEST" ? "on" : ""}`} onClick={() => setPurpose("TEST")}><b>🧪 Testeo · video nuevo</b><small>Pruebas un creativo nuevo con poco presupuesto para ver cuál trae chats más baratos.</small></button>
          <button className={`sc-opt scale ${purpose === "SCALE" ? "on" : ""}`} onClick={() => setPurpose("SCALE")}><b>📈 Escala · ganador (Post ID)</b><small>Más presupuesto a la MISMA publicación ganadora, con sus likes y comentarios.</small></button>
        </div>
        <span className="sc-label">Nombre de la campaña</span>
        <input className="sc-input" style={{ width: "100%" }} value={name} maxLength={120} placeholder={purpose === "SCALE" ? "ESCALA · Perro robot" : "Perro robot · Navidad"} onChange={(e) => setName(e.target.value)} />
      </div></div>

      {/* 2. Configuración guardada */}
      <div className="sc-step c2"><span className="sc-num">2</span><div>
        <h3>⚡ Configuración rápida <small style={{ fontWeight: 400, color: "#64748b" }}>(opcional)</small></h3>
        <span className="sc-hint">Toca una configuración guardada y se llenan solos el presupuesto, los días, el público y la IA.</span>
        <div className="sc-row">
          {data?.presets.map((p) => <button key={p.id} className={`sc-pill preset ${presetId === p.id ? "on" : ""}`} onClick={() => applyPreset(p)}>
            {p.isDefault ? "⭐ " : ""}{p.name} <small style={{ opacity: .75 }}>· {cur(p.dailyBudget)}/día</small></button>)}
          <button className={`sc-pill new ${!presetId ? "on" : ""}`} onClick={resetPreset}>＋ Nueva</button>
        </div>
        <div className="sc-row" style={{ marginTop: 10 }}>
          <input className="sc-input" value={presetName} maxLength={60} placeholder="Nombre para guardar esta configuración (ej.: Perú 20 soles · 7 días)" onChange={(e) => setPresetName(e.target.value)} />
          <label className="sc-pill" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={presetDefault} onChange={(e) => setPresetDefault(e.target.checked)} />⭐ Por defecto</label>
          <button className="cm-btn edit" disabled={busy} onClick={() => void savePreset()}>💾 {presetSelected ? "Actualizar" : "Guardar"}</button>
          {presetSelected && <button className="cm-btn del" disabled={busy} onClick={() => void deletePreset()}>🗑 Borrar</button>}
        </div>
      </div></div>

      {/* 3. Creativo */}
      <div className="sc-step c3"><span className="sc-num">3</span><div>
        {purpose === "SCALE" ? <>
          <h3>🏆 Elige el testeo ganador</h3>
          <span className="sc-hint">Ordenados del chat más barato al más caro (🏆 = el mejor, mínimo 3 chats).</span>
          {sortedTests.length ? <div className="sc-wins">{sortedTests.map((c) => <button key={c.id} className={`sc-win ${sourceId === c.id ? "on" : ""} ${winnerIds[0] === c.id ? "top" : ""}`}
            onClick={() => { setSourceId(sourceId === c.id ? "" : c.id); setPostIdInput(""); if (sourceId !== c.id) setName(`ESCALA · ${c.name.replace(/^ESCALA · /, "")}`); }}>
            {c.thumb ? <img src={c.thumb} alt="" /> : <span style={{ fontSize: 26 }}>🎬</span>}
            <span><b>{winnerIds[0] === c.id ? "🏆 " : winnerIds.includes(c.id) ? "⭐ " : ""}{c.name}</b><small>{resultText(c.result)}</small></span></button>)}</div>
            : <p className="sx-empty">Aún no hay testeos con anuncio en esta cuenta.</p>}
          <span className="sc-label">…o pega el Post ID de cualquier publicación de tu página</span>
          <input className="sc-input" style={{ width: "100%" }} value={postIdInput} placeholder="1350459564823624_123456789 o el enlace de la publicación" disabled={!!sourceId} onChange={(e) => setPostIdInput(e.target.value)} />
          <span className="sc-hint" style={{ marginTop: 6 }}>Lo ves en el Administrador de anuncios → anuncio → Vista previa → “Publicación de Facebook con comentarios”.</span>
        </> : <>
          <h3>🎬 Sube tu creativo</h3>
          <div className="sc-row" style={{ marginBottom: 10 }}>
            <button className={`sc-pill ${mediaKind === "VIDEO" ? "on" : ""}`} onClick={() => { if (mediaKind !== "VIDEO") { setMediaKind("VIDEO"); clearFile(); } }}>🎬 Video (recomendado)</button>
            <button className={`sc-pill ${mediaKind === "IMAGE" ? "on" : ""}`} onClick={() => { if (mediaKind !== "IMAGE") { setMediaKind("IMAGE"); clearFile(); } }}>🖼 Imagen</button>
          </div>
          {!file ? <label className="sc-drop">
            <span style={{ fontSize: 30 }}>{mediaKind === "VIDEO" ? "📤" : "🖼"}</span>
            <b>Toca aquí para elegir {mediaKind === "VIDEO" ? "el video" : "la imagen"}</b>
            <small>{mediaKind === "VIDEO" ? `MP4 vertical 9:16 · máx. ${data?.limits.maxVideoMb ?? 200} MB` : `JPG o PNG · máx. ${data?.limits.maxImageMb ?? 8} MB`} · el CRM revisa que no lo hayas usado antes</small>
            <input ref={fileInput} type="file" accept={mediaKind === "VIDEO" ? "video/mp4,video/quicktime,video/*" : "image/jpeg,image/png"} onChange={(e) => void pickFile(e.target.files?.[0] ?? null)} />
          </label> : <div className="sc-media">
            {preview && (mediaKind === "VIDEO" ? <video src={preview} controls muted /> : <img src={preview} alt="Vista previa" />)}
            <div style={{ flex: 1, minWidth: 220, display: "grid", gap: 8 }}>
              <div><b>{file.name}</b><br /><small style={{ color: "#64748b" }}>{(file.size / 1048576).toFixed(1)} MB{analysis?.duration ? ` · ${Math.round(analysis.duration)} s` : ""}</small></div>
              {analyzing && <div className="sc-check wait">🔎 Revisando que no se haya usado antes…</div>}
              {analysis && !analyzing && !repeats.length && <div className="sc-check ok">✅ Creativo nuevo: no se usó en ninguna campaña.</div>}
              {repeats.length > 0 && <div className="sc-check bad">
                🔁 {repeats[0].kind === "IDENTICAL" ? "Este archivo ya se usó" : "Es casi igual a uno ya usado"}. Mejor usa otro para dar variedad.
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "8px 0" }}>{repeats.map((r) => <span key={r.id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  {r.thumb && <img src={r.thumb} alt="" style={{ width: 34, height: 48, objectFit: "cover", borderRadius: 6 }} />}
                  <small><b>{r.name}</b><br />{date(r.createdAt)} · {r.kind === "IDENTICAL" ? "idéntico" : "muy parecido"}</small></span>)}</div>
                <label style={{ fontWeight: 700 }}><input type="checkbox" checked={allowRepeat} onChange={(e) => setAllowRepeat(e.target.checked)} /> Usarlo igual (sé que se repite)</label>
              </div>}
              <button className="cm-btn del" onClick={clearFile}>🔄 Cambiar archivo</button>
            </div>
          </div>}
        </>}
      </div></div>

      {/* 4. Textos (solo testeo) */}
      {purpose === "TEST" && <div className="sc-step c4"><span className="sc-num">4</span><div>
        <h3>✍️ Título y texto del anuncio</h3>
        <div className="sc-ai">
          <button className={`sc-switch ${aiAuto ? "on" : ""}`} style={{ border: 0, background: "none", font: "inherit" }} onClick={() => setAiAuto(!aiAuto)}><i />{aiAuto ? "✨ La IA escribe lo que dejes vacío" : "La IA está apagada: escríbelo tú"}</button>
          <button className="cm-btn ai" disabled={busy || analyzing || !data?.aiReady || (!name.trim() && !analysis)} onClick={async () => { setBusy(true); await runAi(false); setBusy(false); }}>
            ✨ {headline || primaryText ? "Reescribir con IA" : "Escribir con IA ahora"}</button>
          {aiUsed && <span className="cm-tag ai">Escrito por la IA · puedes editarlo</span>}
        </div>
        <details><summary style={{ cursor: "pointer", fontSize: 13, color: "#6d28d9", fontWeight: 700 }}>💡 Indicaciones para la IA (opcional)</summary>
          <label className="sc-field"><textarea value={aiNotes} maxLength={500} placeholder="Ej.: tono divertido, para papás que buscan regalo de Navidad, resalta el envío a todo el Perú" onChange={(e) => setAiNotes(e.target.value)} /></label></details>
        <label className="sc-field">Título<input value={headline} maxLength={60} placeholder={aiAuto ? "Vacío = lo escribe la IA" : "Pídelo por WhatsApp"} onChange={(e) => setHeadline(e.target.value)} /></label>
        <label className="sc-field">Texto del anuncio<textarea value={primaryText} maxLength={1500} placeholder={aiAuto ? "Vacío = la IA mira el video y el nombre de la campaña y lo escribe" : "🤖🐶 ¡El perro robot que baila y gira 360°! …"} onChange={(e) => setPrimaryText(e.target.value)} /></label>
      </div></div>}

      {/* 5. Presupuesto y público */}
      <div className="sc-step c5"><span className="sc-num">{purpose === "TEST" ? 5 : 4}</span><div>
        <h3>💰 Presupuesto y público</h3>
        <span className="sc-label">Presupuesto por día</span>
        <div className="sc-row">
          {[10, 20, 30, 50, 100].map((n) => <button key={n} className={`sc-pill money ${Number(dailyBudget) === n ? "on" : ""}`} onClick={() => setDailyBudget(String(n))}>{cur(n)}</button>)}
          <input className="sc-mini" type="number" min={data?.limits.minDaily ?? 3} max={data?.limits.maxDaily ?? 500} value={dailyBudget} onChange={(e) => setDailyBudget(e.target.value)} title="Otro monto" />
        </div>
        <span className="sc-label">Duración</span>
        <div className="sc-row">
          {["3", "5", "7", "14", "30"].map((d) => <button key={d} className={`sc-pill ${days === d ? "on" : ""}`} onClick={() => setDays(d)}>{d} días</button>)}
          <button className={`sc-pill ${!days ? "on" : ""}`} onClick={() => setDays("")}>♾ Sin fin</button>
        </div>
        <span className="sc-label">Edad</span>
        <div className="sc-row">
          {[[18, 65], [25, 55], [25, 45], [30, 60]].map(([a, b]) => <button key={`${a}-${b}`} className={`sc-pill ${Number(ageMin) === a && Number(ageMax) === b ? "on" : ""}`} onClick={() => { setAgeMin(String(a)); setAgeMax(String(b)); }}>{a}–{b}{b === 65 ? "+" : ""}</button>)}
          <input className="sc-mini" type="number" min={18} max={65} value={ageMin} onChange={(e) => setAgeMin(e.target.value)} title="Edad mínima" />
          <span>a</span>
          <input className="sc-mini" type="number" min={18} max={65} value={ageMax} onChange={(e) => setAgeMax(e.target.value)} title="Edad máxima" />
        </div>
        <span className="sc-label">Sexo</span>
        <div className="sc-row">{[["ALL", "👥 Todos"], ["FEMALE", "👩 Mujeres"], ["MALE", "👨 Hombres"]].map(([k, l]) => <button key={k} className={`sc-pill ${gender === k ? "on" : ""}`} onClick={() => setGender(k)}>{l}</button>)}</div>
        <span className="sc-label">Lugares <small style={{ textTransform: "none", fontWeight: 400 }}>(toca 📍 para quitar)</small></span>
        <div className="sc-row">
          {locations.map((l) => <button key={l.key} className="sc-pill place" onClick={() => removePlace(l.key)} title="Quitar">📍 {l.name} ✕</button>)}
        </div>
        <div className="sc-row" style={{ marginTop: 8 }}>
          <input className="sc-input" value={placeQuery} placeholder="Buscar región o ciudad: Lima, Arequipa, Trujillo…" disabled={!ready}
            onChange={(e) => setPlaceQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void searchPlaces(); } }} />
          <button className="cm-btn find" disabled={!ready} onClick={() => void searchPlaces()}>🔎 Buscar</button>
        </div>
        {places.length > 0 && <div className="sc-row" style={{ marginTop: 8 }}>{places.map((p) => <button key={p.key} className="sc-pill add" onClick={() => addPlace(p)}>＋ {p.name} <small>({p.type === "city" ? "ciudad" : "región"})</small></button>)}</div>}
      </div></div>

      {/* 6. Resumen y crear */}
      <div className="sc-step c6"><span className="sc-num">{purpose === "TEST" ? 6 : 5}</span><div>
        <h3>✅ Revisa y crea</h3>
        <div className="sc-summary">
          <div><small>Tipo</small><b>{purpose === "SCALE" ? "📈 Escala" : "🧪 Testeo"}</b></div>
          <div className="money"><small>Por día</small><b>{currency ? cur(Number(dailyBudget) || 0) : dailyBudget}</b></div>
          <div className="money"><small>Gasto máximo</small><b>{currency ? cur(estimate.total) : estimate.total}</b><br /><small style={{ textTransform: "none" }}>en {estimate.basis}</small></div>
          <div><small>Público</small><b>{ageMin}–{ageMax} · {genderText}</b><br /><small style={{ textTransform: "none" }}>{locations.map((l) => l.name).join(", ")}</small></div>
        </div>
        {notice && <p className={/^(Listo|Subiendo|✨|Creando|Escalando)/.test(notice) ? "sx-notice" : "sx-error"}>{notice}</p>}
        {purpose === "SCALE"
          ? <button className="cm-btn go sc-create" disabled={busy || !ready || todo.length > 0} onClick={() => void createScale()}>{busy ? "Trabajando…" : "📈 Crear escala en pausa"}</button>
          : <button className="cm-btn go sc-create" disabled={busy || !ready || todo.length > 0} onClick={() => void create()}>
            {busy ? "Trabajando…" : blank && aiAuto ? "✨ Escribir con IA y crear en pausa" : "🚀 Crear en pausa"}</button>}
        {todo.length > 0 && <div className="sc-missing">Falta: {todo.join(" · ")}.</div>}
        <span className="sc-hint" style={{ marginTop: 8, marginBottom: 0 }}>⏸ Se crea en pausa: no gasta hasta que pulses “▶ Activar” abajo y confirmes el monto.</span>
      </div></div>
    </div>

    <Help>
      <p><b>Filtro de videos:</b> reconoce el mismo video aunque lo hayas vuelto a exportar o comprimir. Si se repite, no deja crear salvo que marques “Usarlo igual”.</p>
      <p><b>IA:</b> usa la ficha del producto de tu catálogo (si el nombre de la campaña lo menciona) y lo que ve en el video. No inventa precios, descuentos ni garantías.</p>
      <p><b>Activar</b> te pide escribir el presupuesto diario para confirmar el gasto.</p>
    </Help>

    <section className="sx-card">
      <h2>📋 Campañas creadas desde el CRM</h2>
      <div className="sc-tabs cm-filters">
        {[["ALL", `Todas (${data?.campaigns.length ?? 0})`], ["TEST", "🧪 Testeos"], ["SCALE", "📈 Escalas"], ["ACTIVE", "▶ Activas"], ["PAUSED", "⏸ En pausa"]].map(([k, l]) =>
          <button key={k} className={listTab === k ? "on" : ""} onClick={() => setListTab(k)}>{l}</button>)}
      </div>
      {listed.length ? listed.map((c) => {
        const [label] = STATUS[c.status] ?? [c.status];
        const r = c.result;
        return <article key={c.id} className={`sc-camp ${c.purpose === "SCALE" ? "scale" : ""} ${c.status === "ERROR" ? "err" : ""}`}>
          {c.thumb ? <img className="thumb" src={c.thumb} alt="" /> : <span className="thumb">{c.mediaKind === "VIDEO" ? "🎬" : c.purpose === "SCALE" ? "📈" : "🖼"}</span>}
          <div>
            <h4>{c.name}
              <span className={`cm-tag ${c.status === "ACTIVE" ? "on" : c.status === "PAUSED" ? "paused" : c.status === "ERROR" ? "bad" : "manage"}`}>{c.status === "ACTIVE" ? "▶ " : c.status === "PAUSED" ? "⏸ " : ""}{label}</span>
              <span className={`cm-tag ${c.purpose === "SCALE" ? "scale" : "test"}`}>{c.purpose === "SCALE" ? "📈 escala" : "🧪 testeo"}</span>
              {winnerIds[0] === c.id && <span className="cm-tag main">🏆 ganador</span>}
              {c.aiGenerated && <span className="cm-tag ai">✨ IA</span>}
              {c.repeatedMedia && <span className="cm-tag warn">🔁 repetido</span>}
            </h4>
            <div className="sc-meta">{date(c.createdAt)} · {cur(c.dailyBudget)}/día · {c.days ? `${c.days} días` : "sin fin"} · {c.ageMin}–{c.ageMax} años · {c.gender === "ALL" ? "todos" : c.gender === "FEMALE" ? "mujeres" : "hombres"} · {c.locations.map((l) => l.name).join(", ")}</div>
            {c.headline && <div className="sc-meta"><b style={{ color: "#334155" }}>{c.headline}</b></div>}
            {c.purpose === "SCALE" && <div className="sc-meta">Post {c.postId}{c.sourceName ? ` · de “${c.sourceName}”` : ""}</div>}
            {c.error && <div className="cm-error" style={{ margin: "8px 0 0" }}>{c.error}</div>}
            {r && (r.spend > 0 || r.conversations > 0) ? <div className="cm-metrics">
              <div className="cm-metric spend"><small>💸 Gasto</small><b>{cur(r.spend)}</b></div>
              <div className="cm-metric chats"><small>💬 Chats</small><b>{r.conversations}</b></div>
              <div className="cm-metric cost"><small>🎯 Costo/chat</small><b>{r.costPerConversation !== null ? cur(r.costPerConversation) : "—"}</b></div>
              <div className="cm-metric ctr"><small>👆 CTR</small><b>{r.ctr != null && r.impressions > 0 ? `${r.ctr} %` : "—"}</b></div>
            </div> : c.metaAdId && <div className="sc-meta">📊 Sin resultados aún.</div>}
            <div className="cm-actions">
              {c.status === "PAUSED" && c.metaAdId && <button className="cm-btn go" disabled={busy} onClick={() => void act(c, "activate")}>▶ Activar</button>}
              {c.status === "ACTIVE" && <button className="cm-btn pause" disabled={busy} onClick={() => void act(c, "pause")}>⏸ Pausar</button>}
              {c.purpose !== "SCALE" && c.metaAdId && <button className="cm-btn scale" disabled={busy} onClick={() => startScale(c)}>📈 Escalar</button>}
              {c.metaCampaignId && data?.adAccountId && <a className="cm-btn meta" target="_blank" rel="noreferrer"
                href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${data.adAccountId}&selected_campaign_ids=${c.metaCampaignId}`}>📘 Ver en Meta</a>}
            </div>
          </div>
        </article>;
      }) : <p className="sx-empty">{data?.campaigns.length ? "No hay campañas en este filtro." : "Todavía no creaste campañas desde el CRM."}</p>}
    </section>
  </section></main>;
}
