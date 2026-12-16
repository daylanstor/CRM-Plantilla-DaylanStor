// "Subir campaña": crea en Meta una campaña de mensajes a WhatsApp (campaña → conjunto → creativo → anuncio).
// TODO se crea en PAUSA: no gasta nada hasta que el administrador la activa en el CRM confirmando el presupuesto.
// Necesita META_ADS_ACCESS_TOKEN con permiso ads_management, META_AD_ACCOUNT_ID y META_PAGE_ID (la página con el WhatsApp conectado).
import { adResult, driveDownloadUrl, driveFolderVideos, MARKETERO_CREATIVE_FEATURES, marketeroPlacements, marketeroTargeting, metaErrorText, targetingSpec, toMinorUnits, welcomeMessageSpec, type AdResult, type CampaignInput, type Location } from "@/lib/meta-campaign-rules";

export const normalizeAccountId = (raw: string) => { const t = raw.trim(); return t.startsWith("act_") ? t : `act_${t.replace(/\D/g, "")}`; };

/** Credenciales. Sin cuenta elegida usa la principal (META_AD_ACCOUNT_ID / META_PAGE_ID). Con cuenta elegida usa la de "Cuentas publicitarias".
 *  El token es siempre el mismo (usuario del sistema): ve las cuentas propias y las que un alumno compartió como socio. */
export function campaignCredentials(override?: { accountId: string; pageId: string | null } | null) {
  const token = process.env.META_ADS_ACCESS_TOKEN;
  const raw = (override?.accountId ?? process.env.META_AD_ACCOUNT_ID ?? "").trim();
  const pageId = (override ? override.pageId ?? "" : process.env.META_PAGE_ID ?? "").trim();
  const missing = [!token && "META_ADS_ACCESS_TOKEN", !raw && "META_AD_ACCOUNT_ID", !override && !pageId && "META_PAGE_ID"].filter(Boolean) as string[];
  if (missing.length) return { ok: false as const, missing };
  return { ok: true as const, token: token!, pageId, account: normalizeAccountId(raw), version: process.env.META_GRAPH_VERSION || "v21.0" };
}
export type Creds = Extract<ReturnType<typeof campaignCredentials>, { ok: true }>;

export async function graph(creds: Creds, path: string, method: "GET" | "POST", params: Record<string, unknown> = {}, host = "graph.facebook.com") {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) body.set(k, typeof v === "string" ? v : JSON.stringify(v));
  body.set("access_token", creds.token);
  const url = `https://${host}/${creds.version}/${path}`;
  const response = method === "GET" ? await fetch(`${url}?${body}`, { signal: AbortSignal.timeout(30000) })
    : await fetch(url, { method: "POST", body, signal: AbortSignal.timeout(60000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.error) throw new Error(metaErrorText(payload, response.status));
  return payload;
}

export async function accountInfo(creds: Creds) {
  const info = await graph(creds, creds.account, "GET", { fields: "currency,timezone_name,name,account_status" });
  return { currency: String(info.currency ?? ""), timezone: String(info.timezone_name ?? ""), name: String(info.name ?? ""), status: Number(info.account_status ?? 0) };
}

/** Busca regiones o ciudades de Perú para el público. */
export async function searchLocations(creds: Creds, q: string): Promise<Location[]> {
  const payload = await graph(creds, "search", "GET", { type: "adgeolocation", q, country_code: "PE", location_types: ["region", "city"], limit: "10" });
  return (payload.data ?? []).map((row: any) => ({ key: String(row.key), type: row.type === "city" ? "city" : "region",
    name: [row.name, row.type === "city" ? row.region : null].filter(Boolean).join(", ") }));
}

async function uploadImage(creds: Creds, file: File) {
  const form = new FormData();
  form.set("filename", new Blob([await file.arrayBuffer()], { type: file.type }), file.name || "anuncio.jpg");
  form.set("access_token", creds.token);
  const response = await fetch(`https://graph.facebook.com/${creds.version}/${creds.account}/adimages`, { method: "POST", body: form, signal: AbortSignal.timeout(120000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.error) throw new Error(metaErrorText(payload, response.status));
  const first = Object.values(payload.images ?? {})[0] as { hash?: string } | undefined;
  if (!first?.hash) throw new Error("Meta no devolvió la imagen subida.");
  return first.hash;
}

async function uploadVideo(creds: Creds, file: File) {
  const form = new FormData();
  form.set("source", new Blob([await file.arrayBuffer()], { type: file.type || "video/mp4" }), file.name || "anuncio.mp4");
  form.set("name", file.name || "Anuncio CRM");
  form.set("access_token", creds.token);
  const response = await fetch(`https://graph-video.facebook.com/${creds.version}/${creds.account}/advideos`, { method: "POST", body: form, signal: AbortSignal.timeout(600000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.error || !payload?.id) throw new Error(metaErrorText(payload, response.status));
  return String(payload.id);
}

/** Espera a que Meta procese el video (máx. ~2 min) y devuelve su miniatura. */
async function videoThumbnail(creds: Creds, videoId: string) {
  for (let i = 0; i < 24; i++) {
    const v = await graph(creds, videoId, "GET", { fields: "status,picture" }).catch(() => null);
    const state = v?.status?.video_status;
    if (state === "error") throw new Error("Meta no pudo procesar el video. Prueba con un MP4 (H.264) más liviano.");
    if (state === "ready") {
      const thumbs = await graph(creds, `${videoId}/thumbnails`, "GET", { fields: "uri,is_preferred" }).catch(() => null);
      const list: any[] = thumbs?.data ?? [];
      const uri = (list.find((t) => t.is_preferred) ?? list[0])?.uri ?? v?.picture;
      if (uri) return String(uri);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw new Error("El video sigue procesándose en Meta. Intenta de nuevo en unos minutos.");
}

export type CreatedIds = { campaignId?: string; adsetId?: string; creativeId?: string; adId?: string; videoId?: string; imageHash?: string };

/** Crea todo en pausa. Si algo falla, devuelve lo que alcanzó a crear (también en pausa, no gasta) y el error. */
export async function createPausedCampaign(creds: Creds, input: CampaignInput, file: File, onStep: (ids: CreatedIds) => Promise<void>) {
  const ids: CreatedIds = {};
  try {
    if (input.mediaKind === "IMAGE") ids.imageHash = await uploadImage(creds, file);
    else ids.videoId = await uploadVideo(creds, file);
    await onStep(ids);
    const thumbnail = ids.videoId ? await videoThumbnail(creds, ids.videoId) : null;

    // Presupuesto a nivel campaña (CBO): un solo número que controla todo el gasto diario.
    ids.campaignId = String((await graph(creds, `${creds.account}/campaigns`, "POST", {
      name: input.name, objective: "OUTCOME_ENGAGEMENT", status: "PAUSED", special_ad_categories: [], buying_type: "AUCTION",
      daily_budget: String(toMinorUnits(input.dailyBudget)), bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    })).id);
    await onStep(ids);

    const start = new Date(Date.now() + 10 * 60_000);
    const end = input.days ? new Date(start.getTime() + input.days * 86_400_000) : null;
    ids.adsetId = String((await graph(creds, `${creds.account}/adsets`, "POST", {
      name: `${input.name} · público`, campaign_id: ids.campaignId, status: "PAUSED",
      optimization_goal: "CONVERSATIONS", billing_event: "IMPRESSIONS", destination_type: "WHATSAPP",
      promoted_object: { page_id: creds.pageId }, targeting: targetingSpec(input),
      start_time: start.toISOString(), ...(end ? { end_time: end.toISOString() } : {}),
    })).id);
    await onStep(ids);

    const cta = { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP", link: "https://api.whatsapp.com/send" } };
    const story = ids.videoId
      ? { page_id: creds.pageId, video_data: { video_id: ids.videoId, image_url: thumbnail, message: input.primaryText, ...(input.headline ? { title: input.headline } : {}), call_to_action: cta } }
      : { page_id: creds.pageId, link_data: { image_hash: ids.imageHash, link: "https://api.whatsapp.com/send", message: input.primaryText, ...(input.headline ? { name: input.headline } : {}), call_to_action: cta } };
    ids.creativeId = String((await graph(creds, `${creds.account}/adcreatives`, "POST", { name: `${input.name} · creativo`, object_story_spec: story })).id);
    await onStep(ids);

    ids.adId = String((await graph(creds, `${creds.account}/ads`, "POST", { name: `${input.name} · anuncio`, adset_id: ids.adsetId, creative: { creative_id: ids.creativeId }, status: "PAUSED" })).id);
    await onStep(ids);
    return { ids, error: null as string | null };
  } catch (error) {
    return { ids, error: error instanceof Error ? error.message : "No se pudo crear en Meta." };
  }
}

/** Activa o pausa campaña, conjunto y anuncio juntos. */
export async function setCampaignStatus(creds: Creds, ids: Required<Pick<CreatedIds, "campaignId" | "adsetId" | "adId">>, status: "ACTIVE" | "PAUSED") {
  for (const id of status === "ACTIVE" ? [ids.adId, ids.adsetId, ids.campaignId] : [ids.campaignId, ids.adsetId, ids.adId]) await graph(creds, id, "POST", { status });
}

/** Post ID (publicación) del anuncio: con él se escala sin perder likes, comentarios ni compartidos. */
export async function adPostId(creds: Creds, adId: string) {
  const ad = await graph(creds, adId, "GET", { fields: "creative{effective_object_story_id,object_story_id}" });
  const id = ad?.creative?.effective_object_story_id || ad?.creative?.object_story_id;
  if (!id) throw new Error("Meta todavía no generó la publicación de ese anuncio. Prueba en unos minutos (o pega el Post ID).");
  return String(id);
}

/** Campaña de ESCALA: misma estructura, pero el anuncio usa la publicación existente (object_story_id). Todo en pausa. */
export async function createScaleCampaign(creds: Creds, input: CampaignInput, postId: string, onStep: (ids: CreatedIds) => Promise<void>) {
  const ids: CreatedIds = {};
  try {
    const post = await graph(creds, postId, "GET", { fields: "id" }).catch(() => null);
    if (!post?.id) throw new Error("No encontré esa publicación (Post ID) en tu página. Revisa que sea de la página JocaVi.");
    ids.campaignId = String((await graph(creds, `${creds.account}/campaigns`, "POST", {
      name: input.name, objective: "OUTCOME_ENGAGEMENT", status: "PAUSED", special_ad_categories: [], buying_type: "AUCTION",
      daily_budget: String(toMinorUnits(input.dailyBudget)), bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    })).id);
    await onStep(ids);
    const start = new Date(Date.now() + 10 * 60_000);
    const end = input.days ? new Date(start.getTime() + input.days * 86_400_000) : null;
    ids.adsetId = String((await graph(creds, `${creds.account}/adsets`, "POST", {
      name: `${input.name} · público`, campaign_id: ids.campaignId, status: "PAUSED",
      optimization_goal: "CONVERSATIONS", billing_event: "IMPRESSIONS", destination_type: "WHATSAPP",
      promoted_object: { page_id: creds.pageId }, targeting: targetingSpec(input),
      start_time: start.toISOString(), ...(end ? { end_time: end.toISOString() } : {}),
    })).id);
    await onStep(ids);
    ids.creativeId = String((await graph(creds, `${creds.account}/adcreatives`, "POST", { name: `${input.name} · post ${postId}`, object_story_id: postId })).id);
    await onStep(ids);
    ids.adId = String((await graph(creds, `${creds.account}/ads`, "POST", { name: `${input.name} · anuncio`, adset_id: ids.adsetId, creative: { creative_id: ids.creativeId }, status: "PAUSED" })).id);
    await onStep(ids);
    return { ids, error: null as string | null };
  } catch (error) {
    return { ids, error: error instanceof Error ? error.message : "No se pudo crear en Meta." };
  }
}

const resultCache = new Map<string, { until: number; value: Record<string, AdResult> }>();
/** Resultados de cada anuncio desde que empezó (gasto, conversaciones, costo por conversación). Caché 5 min. */
export async function adsResults(creds: Creds, adIds: string[]): Promise<Record<string, AdResult>> {
  const ids = [...new Set(adIds.filter(Boolean))].slice(0, 50);
  if (!ids.length) return {};
  const key = ids.join(",");
  const hit = resultCache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const payload = await graph(creds, "", "GET", { ids: key, fields: "insights.date_preset(maximum){spend,impressions,inline_link_clicks,actions}" });
  const value: Record<string, AdResult> = {};
  for (const id of ids) value[id] = adResult(payload?.[id]?.insights?.data?.[0] ?? {});
  resultCache.set(key, { until: Date.now() + 5 * 60_000, value });
  return value;
}

// ── Campaña del marketero (1-1-4) ─────────────────────────────────────────
export type MarketeroShell = { campaignId?: string; adsetId?: string; goal?: string };

/** Campaña de Ventas (presupuesto de campaña) + 1 conjunto de mensajes a WhatsApp. Todo en pausa.
 *  Intenta "maximizar compras por mensajes"; si Meta no lo acepta en esta cuenta, usa "conversaciones" y lo avisa. */
export async function createMarketeroShell(creds: Creds, input: CampaignInput, onStep: (shell: MarketeroShell) => Promise<void>) {
  const shell: MarketeroShell = {};
  try {
    shell.campaignId = String((await graph(creds, `${creds.account}/campaigns`, "POST", {
      name: input.name, objective: "OUTCOME_SALES", status: "PAUSED", special_ad_categories: [], buying_type: "AUCTION",
      daily_budget: String(toMinorUnits(input.dailyBudget)), bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    })).id);
    await onStep(shell);
    const start = new Date(Date.now() + 10 * 60_000);
    const end = input.days ? new Date(start.getTime() + input.days * 86_400_000) : null;
    const base = {
      name: "Nuevo conjunto de anuncios de Ventas", campaign_id: shell.campaignId, status: "PAUSED", billing_event: "IMPRESSIONS", destination_type: "WHATSAPP",
      promoted_object: { page_id: creds.pageId }, start_time: start.toISOString(), ...(end ? { end_time: end.toISOString() } : {}),
    };
    // De lo más parecido al marketero a lo más simple: si Meta rechaza el objetivo de compras o alguna ubicación, se prueba la siguiente.
    const manual = { ...targetingSpec(input), ...marketeroPlacements() }, auto = { ...targetingSpec(input), publisher_platforms: ["facebook"] }; // reintento: solo Facebook, ubicaciones automáticas
    // 1.º: copia exacta de la campaña que funciona (compras por mensajes, Advantage+, FB+IG, clic 7 días).
    const exact = { optimization_goal: "MESSAGING_PURCHASE_CONVERSION", targeting: { ...marketeroTargeting(input), ...marketeroPlacements() },
      attribution_spec: [{ event_type: "CLICK_THROUGH", window_days: 7 }] };
    const attempts: Array<[string, Record<string, unknown>]> = [
      ["MESSAGING_PURCHASE_CONVERSION", exact],
      ["MESSAGING_PURCHASE_CONVERSION·MANUAL", { optimization_goal: "MESSAGING_PURCHASE_CONVERSION", targeting: manual }],
      ["CONVERSATIONS", { optimization_goal: "CONVERSATIONS", targeting: manual }],
      ["CONVERSATIONS·AUTO", { optimization_goal: "CONVERSATIONS", targeting: auto }],
    ];
    const errors: string[] = [];
    // Estrategia del ciclo de vida: “Obtener conversiones de todos los públicos” (ad_set_goal type 0 = BROAD), como el marketero.
    // Si Meta no acepta el campo en este conjunto, se intenta sin él.
    for (const lifecycle of [{ ad_set_goal: { type: 0 } }, {}]) {
      for (const [goal, params] of attempts) {
        try { shell.adsetId = String((await graph(creds, `${creds.account}/adsets`, "POST", { ...base, ...lifecycle, ...params })).id); shell.goal = goal; break; }
        catch (e) { errors.push(`${goal}${"ad_set_goal" in lifecycle ? "" : " sin ciclo de vida"}: ${e instanceof Error ? e.message : "error"}`); }
      }
      if (shell.adsetId) break;
    }
    if (!shell.adsetId) throw new Error(`Meta no aceptó el conjunto de anuncios. ${errors.join(" | ")}`);
    await onStep(shell);
    return { shell, error: null as string | null };
  } catch (error) {
    return { shell, error: error instanceof Error ? error.message : "No se pudo crear en Meta." };
  }
}

/** Un anuncio (video) dentro del conjunto del marketero: bienvenida + mensaje predefinido, sin mejoras Advantage+ ni multianunciante. En pausa. */
export async function addMarketeroAd(creds: Creds, adsetId: string, input: CampaignInput & { welcome: string; prefill: string; adName: string }, file: File,
  onStep: (ids: CreatedIds) => Promise<void>) {
  const ids: CreatedIds = {};
  try {
    ids.videoId = await uploadVideo(creds, file);
    await onStep(ids);
    const thumbnail = await videoThumbnail(creds, ids.videoId);
    const cta = { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP", link: "https://api.whatsapp.com/send" } };
    const igUser = await pageInstagramId(creds);
    const videoData = { video_id: ids.videoId, image_url: thumbnail, message: input.primaryText, ...(input.headline ? { title: input.headline } : {}), call_to_action: cta };
    const welcome = welcomeMessageSpec(input.welcome, input.prefill);
    const optOut = { degrees_of_freedom_spec: { creative_features_spec: { standard_enhancements: { enroll_status: "OPT_OUT" } } }, contextual_multi_ads: { enroll_status: "OPT_OUT" } };
    const exact = { degrees_of_freedom_spec: { creative_features_spec: MARKETERO_CREATIVE_FEATURES }, contextual_multi_ads: { enroll_status: "OPT_OUT" } };
    // 1.º copia exacta de la campaña que funciona; si Meta rechaza alguna opción en esta cuenta, se intenta sin ella.
    const attempts: Array<Record<string, unknown>> = [
      { object_story_spec: { page_id: creds.pageId, ...(igUser ? { instagram_user_id: igUser } : {}), video_data: { ...videoData, page_welcome_message: JSON.stringify(welcome) } }, ...exact },
      { object_story_spec: { page_id: creds.pageId, video_data: { ...videoData, page_welcome_message: JSON.stringify(welcome) } }, ...exact },
      { object_story_spec: { page_id: creds.pageId, video_data: { ...videoData, page_welcome_message: welcome } }, ...optOut },
      { object_story_spec: { page_id: creds.pageId, video_data: { ...videoData, page_welcome_message: welcome } }, contextual_multi_ads: optOut.contextual_multi_ads },
      { object_story_spec: { page_id: creds.pageId, video_data: { ...videoData, page_welcome_message: welcome } } },
      { object_story_spec: { page_id: creds.pageId, video_data: videoData } },
    ];
    let lastError: unknown = null;
    for (const params of attempts) {
      try { ids.creativeId = String((await graph(creds, `${creds.account}/adcreatives`, "POST", { name: `${input.adName} · creativo`, ...params })).id); break; }
      catch (error) { lastError = error; }
    }
    if (!ids.creativeId) throw lastError instanceof Error ? lastError : new Error("Meta no aceptó el creativo.");
    await onStep(ids);
    ids.adId = String((await graph(creds, `${creds.account}/ads`, "POST", { name: input.adName, adset_id: adsetId, creative: { creative_id: ids.creativeId }, status: "PAUSED" })).id);
    await onStep(ids);
    return { ids, error: null as string | null };
  } catch (error) {
    return { ids, error: error instanceof Error ? error.message : "No se pudo crear el anuncio." };
  }
}

/** La cuenta de Instagram de la página (para que el anuncio salga con el usuario de IG). Si no se puede leer, se usa la página. */
async function pageInstagramId(creds: Creds): Promise<string | null> {
  try {
    const p = await graph(creds, String(creds.pageId), "GET", { fields: "instagram_business_account,connected_instagram_account" });
    return String(p.instagram_business_account?.id ?? p.connected_instagram_account?.id ?? "") || null;
  } catch { return null; }
}

/** Pone “Obtener conversiones de todos los públicos” (ciclo de vida BROAD) en un conjunto ya creado. */
export async function setBroadLifecycle(creds: Creds, adsetId: string) {
  await graph(creds, adsetId, "POST", { ad_set_goal: { type: 0 } });
}

/** Activa o pausa una campaña del marketero completa (todos sus anuncios, el conjunto y la campaña). */
export async function setGroupStatus(creds: Creds, campaignId: string, adsetId: string, adIds: string[], status: "ACTIVE" | "PAUSED") {
  const order = status === "ACTIVE" ? [...adIds, adsetId, campaignId] : [campaignId, adsetId, ...adIds];
  for (const id of order) await graph(creds, id, "POST", { status });
}

// ── Google Drive (videos compartidos con "cualquiera con el enlace") ──
const DRIVE_MAX = 200 * 1024 * 1024;
export async function driveFolderList(folderId: string) {
  const res = await fetch(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("No pude abrir la carpeta de Drive. Compártela como “Cualquier persona con el enlace”.");
  return driveFolderVideos(await res.text()).slice(0, 20);
}
export async function driveDownload(fileId: string, name: string): Promise<File> {
  const res = await fetch(driveDownloadUrl(fileId), { redirect: "follow", signal: AbortSignal.timeout(240000) });
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!res.ok || !type.startsWith("video/")) throw new Error(`No pude descargar “${name}” de Drive. Compártelo como “Cualquier persona con el enlace”.`);
  if (Number(res.headers.get("content-length") ?? 0) > DRIVE_MAX) throw new Error(`“${name}” pesa más de 200 MB.`);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > DRIVE_MAX) throw new Error(`“${name}” pesa más de 200 MB.`);
  return new File([bytes], name.endsWith(".mp4") || name.includes(".") ? name : `${name}.mp4`, { type });
}
