"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import { ANGLES, batchVariety, groupName, MARKETERO, spendEstimate, splitIntoCampaigns, type AdResult, type Location } from "@/lib/meta-campaign-rules";
import { analyzeMedia, fileSha, type MediaAnalysis } from "@/lib/media-fingerprint";
import { formatMoney } from "@/lib/money";
import { sendForm, sendJson } from "@/lib/api-client";

// Subir campaña a Meta: anuncio que abre WhatsApp. Se crea en pausa; activarla pide confirmar el presupuesto.
// Filtro de videos repetidos, configuraciones guardadas y título/texto con IA cuando se dejan vacíos.
type Campaign = { id: string; name: string; dailyBudget: number; currency: string | null; days: number | null; ageMin: number; ageMax: number; gender: string;
  locations: Location[]; primaryText: string; headline: string | null; mediaKind: string; mediaName: string | null; thumb: string | null; status: string; error: string | null;
  aiGenerated: boolean; repeatedMedia: boolean; purpose: "TEST" | "SCALE"; postId: string | null; sourceName: string | null; result: AdResult | null; metaCampaignId: string | null; metaAdId: string | null; groupId: string | null; structure: string | null; groupName: string | null; groupGoal: string | null; createdBy: string | null; createdAt: string; activatedAt: string | null };
type Preset = { id: string; name: string; dailyBudget: number; days: number | null; ageMin: number; ageMax: number; gender: string; locations: Location[];
  mediaKind: "VIDEO" | "IMAGE"; aiAuto: boolean; aiNotes: string; isDefault: boolean; purpose: "TEST" | "SCALE" };
type Repeat = { id: string; name: string; createdAt: string; status: string; thumb: string | null; kind: "IDENTICAL" | "SIMILAR"; distance: number };
type AccountOpt = { accountId: string; label: string; niche: string | null; pageId: string | null; pageName: string | null; mode: string };
type Data = { accounts: AccountOpt[]; selected: AccountOpt | null; configured: boolean; missing: string[]; account: { currency: string; timezone: string; name: string; status: number } | null; accountError: string | null;
  adAccountId: string | null; limits: { minDaily: number; maxDaily: number; maxDays: number; maxVideoMb: number; maxImageMb: number }; campaigns: Campaign[];
  presets: Preset[]; failedGroups?: { id: string; name: string; error: string | null; createdAt: string; metaCampaignId: string | null }[]; aiReady: boolean; winners: string[]; resultsError: string | null };
const STATUS: Record<string, [string, string]> = { CREATING: ["creando…", "blue"], PAUSED: ["en pausa · no gasta", "warn"], ACTIVE: ["activa · gastando", ""], ERROR: ["con error", "bad"] };
const date = (iso: string) => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
const PERU: Location = { key: "PE", name: "Todo Perú", type: "country" };
type MkItem = { key: string; name: string; file?: File; driveId?: string; analysis?: MediaAnalysis | null; repeated?: boolean; angle?: string; hook?: string; look?: string; state: "ready" | "checking" | "uploading" | "ok" | "error"; error?: string; groupId?: string };
const MK_SETTINGS = ["🎯 Objetivo: Ventas · presupuesto de campaña (Advantage+)", "💬 Conversión: mensajes a WhatsApp · ciclo de vida: todos los públicos",
  "📱 Facebook + Instagram · feed, stories, reels, búsqueda, marketplace (solo celular, sin Explorar)", "🎬 Una sola imagen o video · sin mejoras Advantage+ · sin multianunciante",
  "👋 Bienvenida y mensaje predefinido de WhatsApp"];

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
  const [purpose, setPurpose] = useState<"TEST" | "SCALE" | "MARKETERO">("TEST");
  // Campaña del marketero (1-1-4): varios videos, 4 por campaña.
  const [mkItems, setMkItems] = useState<MkItem[]>([]);
  const [welcome, setWelcome] = useState(MARKETERO.defaultWelcome);
  const [prefill, setPrefill] = useState("");
  const [driveLinks, setDriveLinks] = useState("");
  const [mkAllowRepeat, setMkAllowRepeat] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [tried, setTried] = useState(false); // tras pulsar Crear, los campos que faltan se marcan en rojo
  const mkInput = useRef<HTMLInputElement>(null);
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
  // Texto elegido en el Redactor de anuncios: se carga una sola vez en el formulario (título, texto y mensaje de WhatsApp).
  useEffect(() => {
    const raw = localStorage.getItem("redactor-usar");
    if (!raw) return;
    localStorage.removeItem("redactor-usar");
    try {
      const v = JSON.parse(raw) as { name?: string; headline?: string; primaryText?: string; prefill?: string };
      if (v.name) setName(String(v.name).slice(0, 120));
      if (v.headline) setHeadline(String(v.headline));
      if (v.primaryText) setPrimaryText(String(v.primaryText));
      if (v.prefill) setPrefill(String(v.prefill));
      setAiUsed(true);
      setNotice("✍ Texto del Redactor cargado. Revisa, sube tu video y crea la campaña (nace en pausa).");
    } catch { /* texto dañado: se ignora */ }
  }, []);
  const fileInput = useRef<HTMLInputElement>(null);
  const defaultApplied = useRef(false);

  const currency = data?.account?.currency || "";
  const cur = (n: number) => formatMoney(n, { currency: currency || null });
  const estimate = useMemo(() => spendEstimate(Number(dailyBudget) || 0, days ? Number(days) : null), [dailyBudget, days]);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const post = async (body: Record<string, unknown>) => {
    const r = await sendJson("/api/meta-campanas", { accountId: accountParam, ...body }, { fallback: "No se pudo completar." });
    return { ok: r.ok, res: r.ok ? r.data : { ...r.data, error: r.error } };
  };

  // ── Configuraciones guardadas ──
  const applyPreset = (p: Preset) => {
    setPresetId(p.id); setPresetName(p.name); setPresetDefault(p.isDefault); setPurpose(p.purpose === "SCALE" ? "SCALE" : purpose === "MARKETERO" ? "MARKETERO" : "TEST");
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
    const { ok, res } = await post({ action: "savePreset", presetName: n, purpose: purpose === "SCALE" ? "SCALE" : "TEST", dailyBudget, days, ageMin, ageMax, gender, locations, mediaKind, aiAuto, aiNotes, isDefault: presetDefault });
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
    const frames = purpose === "MARKETERO" ? mkItems.find((i) => i.analysis)?.analysis?.frames ?? [] : analysis?.frames ?? [];
    const { ok, res } = await post({ action: "ai", name, mediaKind: purpose === "MARKETERO" ? "VIDEO" : mediaKind, notes: aiNotes, frames });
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
    const r = await sendForm("/api/meta-campanas", form, { fallback: "No se pudo crear. Revisa tu conexión." });
    setBusy(false);
    if (r.status === 409 && r.data?.repeats) { setRepeats(r.data.repeats); setNotice(r.error ?? ""); return; }
    if (!r.ok) { setNotice(r.error ?? ""); void reload(); return; }
    setNotice("Listo: campaña creada en Meta en pausa. Revísala y actívala cuando quieras.");
    setName(""); clearFile(); setPrimaryText(""); setHeadline(""); setAiUsed(false); void reload();
  };

  // ── Campaña del marketero (1-1-4) ──
  const addMkFiles = async (files: FileList | File[] | null) => {
    const videos = Array.from(files ?? []).filter((f) => f.type.startsWith("video/"));
    if (!videos.length) { setNotice("Arrastra videos (MP4). Las imágenes no entran en la campaña del marketero."); return; }
    const room = MARKETERO.maxVideos - mkItems.length;
    const fresh: MkItem[] = videos.slice(0, room).map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.name, file: f, state: "checking" }));
    if (videos.length > room) setNotice(`Máximo ${MARKETERO.maxVideos} videos a la vez.`);
    setMkItems((prev) => [...prev, ...fresh]);
    for (const item of fresh) {
      try {
        const [a, s] = await Promise.all([analyzeMedia(item.file!), fileSha(item.file!)]);
        const { res } = await post({ action: "check", sha: s, fingerprint: a.fingerprint.join(",") });
        setMkItems((prev) => prev.map((x) => x.key === item.key ? { ...x, analysis: a, repeated: (res?.repeats ?? []).length > 0, state: "ready" } : x));
      } catch { setMkItems((prev) => prev.map((x) => x.key === item.key ? { ...x, state: "ready" } : x)); }
    }
  };
  const addDrive = async () => {
    if (!driveLinks.trim()) return;
    setBusy(true); setNotice("Buscando los videos en tu Drive…");
    const { ok, res } = await post({ action: "driveList", links: driveLinks });
    setBusy(false);
    if (!ok) { setNotice(res?.error || "No se pudo leer Drive."); return; }
    const items: MkItem[] = (res.items as { id: string; name: string }[]).slice(0, MARKETERO.maxVideos - mkItems.length)
      .map((d) => ({ key: `drive-${d.id}`, name: d.name, driveId: d.id, state: "ready" }));
    setMkItems((prev) => [...prev, ...items.filter((i) => !prev.some((p) => p.key === i.key))]);
    setDriveLinks("");
    setNotice(items.length ? `Listo: ${items.length} video(s) de Drive agregados.${res.errors?.length ? ` ${res.errors.join(" ")}` : ""}` : (res.errors ?? []).join(" ") || "No encontré videos en ese enlace.");
  };
  const moveMk = (key: string, dir: -1 | 1) => setMkItems((prev) => {
    const i = prev.findIndex((x) => x.key === key), j = i + dir;
    if (i < 0 || j < 0 || j >= prev.length) return prev;
    const next = [...prev]; [next[i], next[j]] = [next[j], next[i]]; return next;
  });
  const mkGroups = splitIntoCampaigns(mkItems);
  // Variedad creativa: parecido visual entre los videos (gratis, al instante) + ángulo de cada uno (IA, al pulsar).
  const variety = useMemo(() => batchVariety(mkItems.filter((i) => i.state !== "ok").map((i) => ({ name: i.name, fingerprint: i.analysis?.fingerprint ?? [], angle: i.angle ?? null }))), [mkItems]);
  const pendingMk = mkItems.filter((i) => i.state !== "ok");
  const twinKeys = new Set(variety.similar.map((p) => pendingMk[p.b]?.key));
  const measureAngles = async () => {
    const list = pendingMk.filter((i) => i.analysis?.frames.length);
    if (list.length < 2) { setNotice("Para medir los ángulos sube al menos 2 videos desde tu computadora (los de Drive aún no se pueden mirar)."); return; }
    setBusy(true); setNotice("✨ La IA está mirando los ángulos de tus videos…");
    const pick = (f: string[]) => [f[0], f[Math.floor(f.length / 2)], f[f.length - 1]].filter(Boolean);
    const { ok, res } = await post({ action: "angles", name, videos: list.map((i) => ({ frames: pick(i.analysis!.frames) })) });
    setBusy(false);
    if (!ok) { setNotice(res?.error || "La IA no respondió."); return; }
    const byKey = new Map(list.map((i, idx) => [i.key, res.angles[idx]]));
    setMkItems((prev) => prev.map((x) => byKey.has(x.key) ? { ...x, ...byKey.get(x.key) } : x));
    setNotice("Listo: ángulos medidos. Mira el panel de variedad creativa.");
  };
  const createMarketero = async () => {
    const pending = mkItems.filter((i) => i.state !== "ok");
    if (!pending.length) { setNotice("Agrega los videos."); return; }
    if (pending.some((i) => i.repeated || twinKeys.has(i.key)) && !mkAllowRepeat) { setNotice("Hay videos que ya usaste o que se parecen mucho entre sí (🔁). Quítalos o marca “Usar aunque se repitan”."); return; }
    let texts = { headline, primaryText };
    if (!primaryText.trim() || (!headline.trim() && aiAuto)) {
      if (!aiAuto) { setNotice("Escribe el texto del anuncio o activa la IA."); return; }
      setBusy(true); const generated = await runAi(true); setBusy(false);
      if (!generated) return;
      texts = generated;
    }
    const groups = splitIntoCampaigns(pending);
    const plan = groups.map((g, i) => `• ${groupName(name, i, groups.length)}: ${g.length} video(s)`).join("\n");
    if (!window.confirm(`Se va a crear en Meta EN PAUSA (no gasta nada):\n\n${plan}\n\nCada campaña: ${cur(Number(dailyBudget) || 0)} por día · Ventas · mensajes a WhatsApp.\nMensaje predefinido: “${prefill || `Hola, quiero más información de ${name}`}”\n\n¿Continuar?`)) return;
    setBusy(true);
    let okCount = 0, failCount = 0;
    const errors: string[] = [];
    for (const [gi, group] of groups.entries()) {
      const gName = groupName(name, gi, groups.length);
      setNotice(`Creando “${gName}” (${gi + 1} de ${groups.length})…`);
      // Reintento: si esta tanda ya tiene su campaña creada en Meta (falló solo la subida), se reusa en vez de crear otra.
      const reuse = group.every((g) => g.groupId && g.groupId === group[0].groupId) ? group[0].groupId : null;
      const start = reuse ? { ok: true, res: { groupId: reuse } } : await post({ action: "mkStart", name: gName, primaryText: texts.primaryText, headline: texts.headline, dailyBudget, days, ageMin, ageMax, gender, locations, welcome, prefill });
      if (!start.ok) {
        const msg = `${gName}: ${start.res?.error || "No se pudo crear la campaña."}`;
        errors.push(msg); failCount += group.length;
        setMkItems((prev) => prev.map((x) => group.some((g) => g.key === x.key) ? { ...x, state: "error", error: "No se creó la campaña (mira el error arriba)." } : x));
        continue;
      }
      for (const [ai, item] of group.entries()) {
        setMkItems((prev) => prev.map((x) => x.key === item.key ? { ...x, state: "uploading", error: undefined, groupId: start.res.groupId } : x));
        setNotice(`Subiendo video ${ai + 1} de ${group.length} de “${gName}”… puede tardar 1 a 3 minutos por video, no cierres esta página.`);
        const form = new FormData();
        form.set("action", "mkAd"); form.set("accountId", accountParam); form.set("groupId", start.res.groupId); form.set("adName", `video ${ai + 1}`);
        form.set("allowRepeat", String(mkAllowRepeat)); form.set("aiGenerated", String(aiUsed));
        form.set("fingerprint", item.analysis?.fingerprint.join(",") ?? ""); form.set("thumb", item.analysis?.thumb ?? "");
        if (item.file) form.set("media", item.file); else { form.set("driveId", item.driveId ?? ""); form.set("driveName", item.name); }
        const r = await sendForm("/api/meta-campanas", form, { fallback: "No se pudo subir. Revisa tu conexión." });
        if (r.ok) okCount++; else { failCount++; errors.push(`${item.name}: ${r.error ?? "Error"}`); }
        setMkItems((prev) => prev.map((x) => x.key === item.key ? { ...x, state: r.ok ? "ok" : "error", error: r.ok ? undefined : r.error ?? "Error" } : x));
      }
    }
    setBusy(false);
    setNotice(failCount ? `⚠ Fallaron ${failCount} de ${okCount + failCount} anuncio(s)${okCount ? ` (se crearon ${okCount} en pausa)` : ""}. Motivo: ${errors.slice(0, 2).join(" — ")}` : `Listo: ${okCount} anuncio(s) en ${groups.length} campaña(s), todo en pausa. Actívalas cuando quieras.`);
    if (!failCount) { setName(""); setMkItems([]); setPrimaryText(""); setHeadline(""); setAiUsed(false); }
    void reload();
  };

  // ── Limpiar campañas que fallaron (CRM + campañas vacías en Meta) ──
  const cleanFailed = async (only?: string) => {
    const n = only ? 1 : (data?.failedGroups?.length ?? 0) + (data?.campaigns.filter((c) => c.status === "ERROR" && !c.metaAdId).length ?? 0);
    if (!window.confirm(`¿Eliminar ${only ? "esta campaña fallida" : `las ${n} campañas fallidas`}?\n\nSe borran del CRM y, en Meta, se eliminan sus campañas vacías (nunca tuvieron anuncios ni gastaron). No toca campañas con anuncios ni activas.`)) return;
    setBusy(true);
    const { ok, res } = await post({ action: "cleanFailed", ...(only ? { only } : {}) });
    setBusy(false);
    setNotice(ok ? `Listo: se eliminaron ${res.removed} del CRM y ${res.metaDeleted} campaña(s) vacías en Meta.${res.metaErrors?.length ? ` ⚠ Meta no dejó borrar algunas: ${res.metaErrors[0]}` : ""}` : res?.error || "No se pudo eliminar.");
    void reload();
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
    if (c.groupId) {
      const n = data?.campaigns.filter((x) => x.groupId === c.groupId && x.status !== "ERROR").length ?? 0;
      if (action === "activate") {
        const typed = window.prompt(`Activar la campaña del marketero “${c.groupName}” (${n} anuncios) empieza a GASTAR:\n\n• ${cur(c.dailyBudget)} por día (para toda la campaña)\n• Hasta ${cur(est.total)} en ${est.basis}\n\nPara confirmar escribe el presupuesto diario (${c.dailyBudget}):`, "");
        if (typed === null) return;
        if (Number(typed.replace(",", ".")) !== c.dailyBudget) { setNotice("El monto no coincide. No se activó."); return; }
      } else if (!window.confirm(`¿Pausar toda la campaña “${c.groupName}” (${n} anuncios)? Deja de gastar.`)) return;
      setBusy(true); setNotice("");
      const { ok, res } = await post({ id: c.id, action, acceptSpend: action === "activate", confirmDaily: c.dailyBudget });
      setBusy(false);
      setNotice(ok ? (action === "activate" ? "Listo: campaña del marketero activa con todos sus anuncios. Meta la revisa (hasta 24 h)." : "Listo: campaña en pausa.") : res?.error || "No se pudo.");
      void reload();
      return;
    }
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
  // Las campañas del marketero tienen un solo presupuesto para sus 4 anuncios: se cuenta una vez.
  const dailyActive = active.filter((c, i, a) => !c.groupId || a.findIndex((x) => x.groupId === c.groupId) === i).reduce((s, c) => s + c.dailyBudget, 0);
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
  const todo: string[] = purpose === "MARKETERO"
    ? [!name.trim() && "ponle nombre", !mkItems.filter((i) => i.state !== "ok").length && "agrega los videos", mkItems.some((i) => i.state === "checking") && "espera la revisión de los videos",
      mkItems.some((i) => i.repeated && i.state !== "ok") && !mkAllowRepeat && "quita los videos repetidos o marca “Usar aunque se repitan”", !aiAuto && !primaryText.trim() && "escribe el texto o enciende la IA"].filter(Boolean) as string[]
    : purpose === "SCALE"
    ? [!name.trim() && "ponle nombre", !sourceId && !postIdInput.trim() && "elige un ganador o pega el Post ID"].filter(Boolean) as string[]
    : [!name.trim() && "ponle nombre", !file && `sube el ${mediaKind === "VIDEO" ? "video" : "la imagen"}`, analyzing && "espera la revisión del creativo",
      repeats.length > 0 && !allowRepeat && "elige otro creativo o marca “Usarlo igual”", !aiAuto && !primaryText.trim() && "escribe el texto o enciende la IA"].filter(Boolean) as string[];
  const listed = (data?.campaigns ?? []).filter((c) => listTab === "ALL" || (listTab === "TEST" ? c.purpose !== "SCALE" && !c.groupId : listTab === "SCALE" ? c.purpose === "SCALE" : listTab === "MK" ? !!c.groupId : c.status === listTab));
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
    {notice && <p className={/^(Listo|Subiendo|✨|Creando|Escalando|Buscando)/.test(notice) ? "sx-notice" : "sx-error"}>{notice}</p>}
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
          <button className={`sc-opt mk ${purpose === "MARKETERO" ? "on" : ""}`} onClick={() => setPurpose("MARKETERO")}><b>🎯 Campaña del marketero · 1-1-4</b><small>1 campaña de Ventas → 1 conjunto → 4 videos. Si subes más, el resto va a otra campaña igual. Arrastra los videos o pega tu Drive.</small></button>
        </div>
        <span className="sc-label">Nombre de la campaña</span>
        <input className={`sc-input ${tried && !name.trim() ? "sc-bad" : ""}`} style={{ width: "100%" }} value={name} maxLength={120} placeholder={purpose === "SCALE" ? "ESCALA · Perro robot" : purpose === "MARKETERO" ? "javon toshelli" : "Perro robot · Navidad"} onChange={(e) => setName(e.target.value)} />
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
        {purpose === "MARKETERO" ? <>
          <h3>🎬 Tus videos <small style={{ fontWeight: 400, color: "#64748b" }}>({mkItems.length} · 4 por campaña)</small></h3>
          <label className={`sc-drop ${dragOver ? "over" : ""} ${tried && !pendingMk.length ? "sc-bad" : ""}`} onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); void addMkFiles(e.dataTransfer.files); }}>
            <span style={{ fontSize: 30 }}>📥</span>
            <b>Arrastra aquí tus videos o toca para elegirlos</b>
            <small>Varios a la vez · MP4 vertical 9:16 · máx. {data?.limits.maxVideoMb ?? 200} MB cada uno · el CRM revisa que no los hayas usado antes</small>
            <input ref={mkInput} type="file" multiple accept="video/mp4,video/quicktime,video/*" onChange={(e) => { void addMkFiles(e.target.files); if (mkInput.current) mkInput.current.value = ""; }} />
          </label>
          <span className="sc-label">…o pega enlaces de Google Drive (un video o una carpeta compartida)</span>
          <div className="sc-row">
            <textarea className="sc-input" style={{ flex: 1, minHeight: 44 }} value={driveLinks} placeholder="https://drive.google.com/drive/folders/…  (compártela como “Cualquier persona con el enlace”)" onChange={(e) => setDriveLinks(e.target.value)} />
            <button className="cm-btn find" disabled={busy || !driveLinks.trim()} onClick={() => void addDrive()}>📂 Agregar de Drive</button>
          </div>
          {mkGroups.map((g, gi) => <div key={gi} className="sc-mkgroup">
            <b>📁 {groupName(name || "Campaña", gi, mkGroups.length)} <small>· 1 conjunto · {g.length} anuncio(s)</small></b>
            {g.map((item, ii) => <div key={item.key} className={`sc-mkitem ${item.state}`}>
              {item.analysis?.thumb ? <img src={item.analysis.thumb} alt="" /> : <span className="ph">{item.driveId ? "📂" : "🎬"}</span>}
              <span className="nm"><b>video {ii + 1}</b><small>{item.name}{item.file ? ` · ${(item.file.size / 1048576).toFixed(1)} MB` : " · Drive"}</small>
                {item.state === "checking" && <small>🔎 revisando…</small>}
                {item.repeated && item.state !== "ok" && <small className="bad">🔁 ya se usó antes</small>}
                {twinKeys.has(item.key) && item.state !== "ok" && <small className="bad">👯 casi igual a otro video de esta tanda</small>}
                {item.angle && <small>🎯 {ANGLES[item.angle] ?? item.angle}{item.hook ? ` · “${item.hook}”` : ""}</small>}
                {item.state === "uploading" && <small>⏳ subiendo a Meta…</small>}
                {item.state === "ok" && <small className="ok">✅ creado en pausa</small>}
                {item.state === "error" && <small className="bad">⚠ {item.error}</small>}</span>
              <span className="ops">
                <button title="Subir" disabled={busy} onClick={() => moveMk(item.key, -1)}>▲</button>
                <button title="Bajar" disabled={busy} onClick={() => moveMk(item.key, 1)}>▼</button>
                <button title="Quitar" disabled={busy} onClick={() => setMkItems((prev) => prev.filter((x) => x.key !== item.key))}>✕</button>
              </span>
            </div>)}
          </div>)}
          {pendingMk.length >= 2 && <div className={`sc-variety ${variety.score >= 80 ? "ok" : variety.score >= 50 ? "mid" : "bad"}`}>
            <div className="hd"><b>🎨 Variedad creativa</b><span className="score">{variety.score}/100</span>
              <button className="cm-btn ai" disabled={busy || mkItems.some((i) => i.state === "checking")} onClick={() => void measureAngles()}>✨ {pendingMk.some((i) => i.angle) ? "Volver a medir ángulos" : "Medir ángulos con IA"}</button></div>
            <div className="bar"><i style={{ width: `${variety.score}%` }} /></div>
            <p>{variety.verdict}{!pendingMk.some((i) => i.angle) ? " (Por ahora solo se midió el parecido visual; pulsa “Medir ángulos con IA”.)" : ""}</p>
            {variety.similar.map((p) => <p key={`${p.a}-${p.b}`}>👯 <b>{pendingMk[p.a]?.name}</b> y <b>{pendingMk[p.b]?.name}</b> se ven casi iguales.</p>)}
            {variety.repeatedAngles.map((g) => <p key={g.angle}>🔁 Mismo ángulo “{g.label}”: {g.videos.map((i) => pendingMk[i]?.name).join(", ")}.</p>)}
            {pendingMk.some((i) => i.angle) && variety.needMore > 0 && <p><b>📹 Te faltan {variety.needMore} video(s) con ángulos nuevos.</b> Prueba: {variety.suggestions.join(" · ")}.</p>}
            {pendingMk.some((i) => i.angle) && variety.needMore === 0 && <p>💡 Para la próxima tanda prueba también: {variety.suggestions.join(" · ")}.</p>}
          </div>}
          {mkItems.some((i) => i.repeated || twinKeys.has(i.key)) && <label style={{ fontWeight: 700, display: "block", marginTop: 8 }}><input type="checkbox" checked={mkAllowRepeat} onChange={(e) => setMkAllowRepeat(e.target.checked)} /> Usar aunque se repitan</label>}
        </> : purpose === "SCALE" ? <>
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
      {purpose !== "SCALE" && <div className="sc-step c4"><span className="sc-num">4</span><div>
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
              {purpose === "MARKETERO" && <>
          <span className="sc-label">💬 WhatsApp: mensaje de bienvenida</span>
          <input className="sc-input" style={{ width: "100%" }} value={welcome} maxLength={MARKETERO.maxWelcome} onChange={(e) => setWelcome(e.target.value)} />
          <span className="sc-label">💬 Mensaje predefinido (lo que el cliente ya tiene escrito al abrir el chat) · {prefill.length}/{MARKETERO.maxPrefill}</span>
          <input className="sc-input" style={{ width: "100%" }} value={prefill} maxLength={MARKETERO.maxPrefill} placeholder={`Hola, quiero más información de ${name || "tu producto"}`} onChange={(e) => setPrefill(e.target.value)} />
          <span className="sc-hint">Pon el nombre del producto: así la IA del CRM sabe de qué producto le escriben.</span>
        </>}
</div></div>}

      {/* 5. Presupuesto y público */}
      <div className="sc-step c5"><span className="sc-num">{purpose !== "SCALE" ? 5 : 4}</span><div>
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
      <div className="sc-step c6"><span className="sc-num">{purpose !== "SCALE" ? 6 : 5}</span><div>
        <h3>✅ Revisa y crea</h3>
        <div className="sc-summary">
          <div><small>Tipo</small><b>{purpose === "SCALE" ? "📈 Escala" : purpose === "MARKETERO" ? "🎯 Marketero 1-1-4" : "🧪 Testeo"}</b>
            {purpose === "MARKETERO" && <><br /><small style={{ textTransform: "none" }}>{mkGroups.length ? `${mkGroups.length} campaña(s): ${mkGroups.map((g) => g.length).join(" + ")} videos` : "sin videos"}</small></>}</div>
          <div className="money"><small>Por día</small><b>{currency ? cur(Number(dailyBudget) || 0) : dailyBudget}</b></div>
          <div className="money"><small>Gasto máximo</small><b>{currency ? cur(estimate.total) : estimate.total}</b><br /><small style={{ textTransform: "none" }}>en {estimate.basis}</small></div>
          <div><small>Público</small><b>{ageMin}–{ageMax} · {genderText}</b><br /><small style={{ textTransform: "none" }}>{locations.map((l) => l.name).join(", ")}</small></div>
        </div>
        {notice && <p className={/^(Listo|Subiendo|✨|Creando|Escalando|Buscando)/.test(notice) ? "sx-notice" : "sx-error"}>{notice}</p>}
        {purpose === "MARKETERO" && <ul className="sc-mkset">{MK_SETTINGS.map((t) => <li key={t}>{t}</li>)}</ul>}
        {purpose === "MARKETERO"
          ? <button className="cm-btn go sc-create" disabled={busy || !ready} onClick={() => { setTried(true); if (todo.length) { setNotice(`⚠ Falta: ${todo.join(" · ")}.`); return; } void createMarketero(); }}>{busy ? "Trabajando…" : mkItems.some((i) => i.state === "error" && i.groupId) ? "🔁 Reintentar los videos que fallaron" : `🎯 Crear ${mkGroups.length > 1 ? `${mkGroups.length} campañas` : "campaña"} en pausa`}</button>
          : purpose === "SCALE"
          ? <button className="cm-btn go sc-create" disabled={busy || !ready || todo.length > 0} onClick={() => void createScale()}>{busy ? "Trabajando…" : "📈 Crear escala en pausa"}</button>
          : <button className="cm-btn go sc-create" disabled={busy || !ready || todo.length > 0} onClick={() => void create()}>
            {busy ? "Trabajando…" : blank && aiAuto ? "✨ Escribir con IA y crear en pausa" : "🚀 Crear en pausa"}</button>}
        {todo.length > 0 && <div className="sc-missing" style={{ color: "#b91c1c", fontWeight: 700 }}>⚠ Falta: {todo.join(" · ")}.</div>}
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
        {[["ALL", `Todas (${data?.campaigns.length ?? 0})`], ["TEST", "🧪 Testeos"], ["MK", "🎯 Marketero"], ["SCALE", "📈 Escalas"], ["ACTIVE", "▶ Activas"], ["PAUSED", "⏸ En pausa"]].map(([k, l]) =>
          <button key={k} className={listTab === k ? "on" : ""} onClick={() => setListTab(k)}>{l}</button>)}
      </div>
      {((data?.failedGroups?.length ?? 0) > 0 || data?.campaigns.some((c) => c.status === "ERROR" && !c.metaAdId)) &&
        <div className="sc-row" style={{ margin: "6px 0 10px" }}><button className="cm-btn del" disabled={busy} onClick={() => void cleanFailed()}>🗑 Eliminar todas las fallidas</button>
          <span className="sc-hint" style={{ margin: 0 }}>Borra del CRM y las campañas vacías en Meta. No toca las que tienen anuncios.</span></div>}
      {(data?.failedGroups ?? []).map((g) => <article key={g.id} className="sc-camp err"><span className="thumb">⚠</span><div>
        <h4>{g.name} <span className="cm-tag bad">{g.error ? "no se creó" : "sin anuncios"}</span><span className="cm-tag mk">🎯 marketero</span></h4>
        <div className="sc-meta">{date(g.createdAt)}{g.metaCampaignId ? " · quedó una campaña vacía en pausa en Meta (no gasta)" : ""}</div>
        <div className="cm-error" style={{ margin: "8px 0 0" }}>{g.error || "Se creó la campaña y el conjunto, pero no subió ningún video. Reintenta desde arriba o elimínala."}</div>
        <div className="cm-actions"><button className="cm-btn del" disabled={busy} onClick={() => void cleanFailed(g.id)}>🗑 Eliminar</button></div></div></article>)}
      {listed.length ? listed.map((c) => {
        const [label] = STATUS[c.status] ?? [c.status];
        const r = c.result;
        return <article key={c.id} className={`sc-camp ${c.purpose === "SCALE" ? "scale" : ""} ${c.status === "ERROR" ? "err" : ""}`}>
          {c.thumb ? <img className="thumb" src={c.thumb} alt="" /> : <span className="thumb">{c.mediaKind === "VIDEO" ? "🎬" : c.purpose === "SCALE" ? "📈" : "🖼"}</span>}
          <div>
            <h4>{c.name}
              <span className={`cm-tag ${c.status === "ACTIVE" ? "on" : c.status === "PAUSED" ? "paused" : c.status === "ERROR" ? "bad" : "manage"}`}>{c.status === "ACTIVE" ? "▶ " : c.status === "PAUSED" ? "⏸ " : ""}{label}</span>
              <span className={`cm-tag ${c.purpose === "SCALE" ? "scale" : "test"}`}>{c.purpose === "SCALE" ? "📈 escala" : "🧪 testeo"}</span>
              {c.groupId && <span className="cm-tag mk">🎯 {c.groupName}</span>}
              {winnerIds[0] === c.id && <span className="cm-tag main">🏆 ganador</span>}
              {c.aiGenerated && <span className="cm-tag ai">✨ IA</span>}
              {c.repeatedMedia && <span className="cm-tag warn">🔁 repetido</span>}
            </h4>
            <div className="sc-meta">{date(c.createdAt)} · {cur(c.dailyBudget)}/día · {c.days ? `${c.days} días` : "sin fin"} · {c.ageMin}–{c.ageMax} años · {c.gender === "ALL" ? "todos" : c.gender === "FEMALE" ? "mujeres" : "hombres"} · {c.locations.map((l) => l.name).join(", ")}</div>
            {c.headline && <div className="sc-meta"><b style={{ color: "#334155" }}>{c.headline}</b></div>}
            {c.purpose === "SCALE" && <div className="sc-meta">Post {c.postId}{c.sourceName ? ` · de “${c.sourceName}”` : ""}</div>}
            {c.groupGoal === "CONVERSATIONS" && <div className="sc-meta">ℹ️ Meta no permitió “compras por mensajes” en esta cuenta: optimiza por conversaciones.</div>}
            {c.error && <div className="cm-error" style={{ margin: "8px 0 0" }}>{c.error}</div>}
            {r && (r.spend > 0 || r.conversations > 0) ? <div className="cm-metrics">
              <div className="cm-metric spend"><small>💸 Gasto</small><b>{cur(r.spend)}</b></div>
              <div className="cm-metric chats"><small>💬 Chats</small><b>{r.conversations}</b></div>
              <div className="cm-metric cost"><small>🎯 Costo/chat</small><b>{r.costPerConversation !== null ? cur(r.costPerConversation) : "—"}</b></div>
              <div className="cm-metric ctr"><small>👆 CTR</small><b>{r.ctr != null && r.impressions > 0 ? `${r.ctr} %` : "—"}</b></div>
            </div> : c.metaAdId && <div className="sc-meta">📊 Sin resultados aún.</div>}
            <div className="cm-actions">
              {c.status === "ERROR" && !c.metaAdId && <button className="cm-btn del" disabled={busy} onClick={() => void cleanFailed(c.groupId ?? c.id)}>🗑 Eliminar</button>}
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
