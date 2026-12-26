// Conexión con TikTok (Marketing API v1.3, campañas Smart+). Todo se crea apagado (DISABLE): no gasta hasta activarlo en el CRM.
// Necesita TIKTOK_ACCESS_TOKEN y TIKTOK_ADVERTISER_ID. Opcional: TIKTOK_TEMPLATE_CAMPAIGN_ID (campaña que sirve de modelo).
import { createHash } from "node:crypto";
import { savedTikTokToken } from "@/lib/tiktok-auth";
import { adBody, adgroupBody, campaignBody, canUsePosts, pickIdentity, pickTemplate, templateIdentities, tiktokErrorText, toPosts, type AdVideo, type Identity, type Template, type TikTokDefaults } from "@/lib/tiktok-rules";

/** Token y cuenta: los de EasyPanel si están; si no, los que se guardaron al tocar "Conectar TikTok" en el CRM. */
export async function tiktokCredentials() {
  let token = (process.env.TIKTOK_ACCESS_TOKEN ?? "").trim(), advertiserId = (process.env.TIKTOK_ADVERTISER_ID ?? "").trim();
  if (!token) {
    const saved = await savedTikTokToken();
    if (saved) { token = saved.token; advertiserId = saved.advertiserId ?? advertiserId; }
  }
  const missing = [!token && "TIKTOK_ACCESS_TOKEN", !advertiserId && "TIKTOK_ADVERTISER_ID"].filter(Boolean) as string[];
  return missing.length ? { ok: false as const, missing } : { ok: true as const, token, advertiserId };
}
export type TikTokCreds = Extract<Awaited<ReturnType<typeof tiktokCredentials>>, { ok: true }>;
const BASE = "https://business-api.tiktok.com/open_api/v1.3/";

async function read(response: Response) {
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.code !== 0) throw new Error(tiktokErrorText(payload, response.status));
  return payload.data;
}
async function get(creds: TikTokCreds, path: string, params: Record<string, unknown>) {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) query.set(k, typeof v === "string" ? v : JSON.stringify(v));
  return read(await fetch(`${BASE}${path}?${query}`, { headers: { "Access-Token": creds.token }, cache: "no-store", signal: AbortSignal.timeout(30_000) }));
}
async function post(creds: TikTokCreds, path: string, body: unknown) {
  return read(await fetch(`${BASE}${path}`, { method: "POST", headers: { "Access-Token": creds.token, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) }));
}
async function upload(creds: TikTokCreds, path: string, fields: Record<string, string>, key: string, file: Blob, name: string, timeout: number) {
  const form = new FormData();
  form.set("advertiser_id", creds.advertiserId); form.set("upload_type", "UPLOAD_BY_FILE"); form.set("file_name", name);
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  form.set(key, file, name);
  return read(await fetch(`${BASE}${path}`, { method: "POST", headers: { "Access-Token": creds.token }, body: form, signal: AbortSignal.timeout(timeout) }));
}
/** TikTok no acepta dos archivos con el mismo nombre en la cuenta. */
function uniqueName(name: string, extension: string) {
  const base = name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "archivo";
  return `${base}_${Date.now()}${Math.floor(Math.random() * 1000)}.${extension}`;
}

export async function tiktokAccount(creds: TikTokCreds) {
  const info = (await get(creds, "advertiser/info/", { advertiser_ids: [creds.advertiserId] }))?.list?.[0];
  if (!info) throw new Error("El token no ve esa cuenta publicitaria de TikTok.");
  return { name: String(info.name ?? ""), currency: String(info.currency ?? "") };
}

/** Nombres de las cuentas publicitarias autorizadas, para elegir cuál usar. */
export async function tiktokAccountNames(token: string, ids: string[]) {
  if (!ids.length) return [] as { id: string; name: string }[];
  const list = (await get({ ok: true, token, advertiserId: ids[0] }, "advertiser/info/", { advertiser_ids: ids.slice(0, 50) }))?.list ?? [];
  return ids.map((id) => ({ id, name: String(list.find((a: { advertiser_id?: unknown }) => String(a.advertiser_id) === id)?.name ?? "") }));
}

let templateCache: { key: string; until: number; value: Template | null } | null = null;
/** Lee la campaña modelo para copiar WhatsApp, conjunto de eventos, público y cuenta de TikTok. */
export async function readTemplate(creds: TikTokCreds, templateName: string): Promise<Template | null> {
  const campaignId = (process.env.TIKTOK_TEMPLATE_CAMPAIGN_ID ?? "").trim();
  const key = `${creds.advertiserId}|${campaignId}|${templateName}`;
  if (templateCache?.key === key && templateCache.until > Date.now()) return templateCache.value;
  const list: Record<string, unknown>[] = [];
  for (let page = 1; page <= 5; page++) {
    const data = await get(creds, "smart_plus/adgroup/get/", { advertiser_id: creds.advertiserId, page, page_size: 100,
      filtering: campaignId ? { campaign_ids: [campaignId] } : { objective_type: "LEAD_GENERATION" } });
    list.push(...(data?.list ?? []));
    if (page >= Number(data?.page_info?.total_page ?? 1)) break;
  }
  const adgroup = pickTemplate(list, templateName);
  let value: Template | null = null;
  if (adgroup) {
    const ads = (await get(creds, "smart_plus/ad/get/", { advertiser_id: creds.advertiserId, page_size: 20, filtering: { adgroup_ids: [String(adgroup.adgroup_id)] } }))?.list ?? [];
    const cta = ads.flatMap((a: any) => a.call_to_action_list ?? []).map((c: any) => c?.call_to_action).find(Boolean) ?? null;
    value = { campaignId: String(adgroup.campaign_id ?? ""), campaignName: String(adgroup.campaign_name ?? ""), adgroup, identities: templateIdentities(ads), cta };
  }
  templateCache = { key, until: Date.now() + 10 * 60_000, value };
  return value;
}
async function chooseIdentity(creds: TikTokCreds, template: Template | null): Promise<Identity> {
  const available = (await get(creds, "identity/get/", { advertiser_id: creds.advertiserId, page_size: 100 }))?.identity_list ?? [];
  const identity = pickIdentity(template?.identities ?? [], available);
  if (!identity) throw new Error("Tu cuenta publicitaria no tiene una cuenta de TikTok vinculada que pueda usar videos nuevos. Vincúlala en TikTok Ads Manager.");
  return identity;
}

/** Videos ya publicados en tu cuenta de TikTok (la vinculada a la cuenta publicitaria), de 20 en 20. */
export async function listTikTokPosts(creds: TikTokCreds, templateName: string, cursor?: string) {
  const identity = await chooseIdentity(creds, await readTemplate(creds, templateName));
  if (!canUsePosts(identity)) throw new Error("Tu cuenta publicitaria sale con un nombre personalizado, no con tu cuenta de TikTok. Vincula tu cuenta de TikTok en TikTok Ads Manager para ver tus videos.");
  const data = await get(creds, "identity/video/get/", { advertiser_id: creds.advertiserId, identity_type: identity.type, identity_id: identity.id,
    ...(identity.bcId ? { identity_authorized_bc_id: identity.bcId } : {}), count: 20, ...(cursor ? { cursor } : {}) });
  return { identityId: identity.id, posts: toPosts(data?.video_list), cursor: data?.cursor != null ? String(data.cursor) : null, hasMore: !!data?.has_more };
}

/** Sube la foto y crea con ella la tarjeta de visualización. */
export async function uploadCard(creds: TikTokCreds, bytes: Uint8Array<ArrayBuffer>, type: string) {
  const data = await upload(creds, "file/image/ad/upload/", { image_signature: createHash("md5").update(bytes).digest("hex") }, "image_file",
    new Blob([bytes], { type }), uniqueName("tarjeta", type === "image/png" ? "png" : "jpg"), 120_000);
  const imageId = String(data?.image_id ?? "");
  if (!imageId) throw new Error("TikTok no devolvió la foto subida.");
  const card = await post(creds, "creative/portfolio/create/", { advertiser_id: creds.advertiserId, creative_portfolio_type: "CARD", portfolio_content: [{ card_type: "IMAGE", image_id: imageId }] });
  if (!card?.creative_portfolio_id) throw new Error("TikTok no creó la tarjeta con la foto.");
  return { imageId, cardId: String(card.creative_portfolio_id) };
}

/** Sube un video y espera su portada (máx. ~2 min). */
export async function uploadTikTokVideo(creds: TikTokCreds, file: File, bytes: ArrayBuffer) {
  const extension = /\.(mp4|mov|mpeg|avi)$/i.exec(file.name)?.[1].toLowerCase() ?? "mp4";
  const data = await upload(creds, "file/video/ad/upload/", { video_signature: createHash("md5").update(Buffer.from(bytes)).digest("hex") }, "video_file",
    file.type ? file : new Blob([bytes], { type: "video/mp4" }), uniqueName(file.name, extension), 600_000);
  const videoId = String((Array.isArray(data) ? data[0] : data)?.video_id ?? "");
  if (!videoId) throw new Error("TikTok no devolvió el video subido.");
  let coverUrl = "";
  for (let i = 0; i < 24 && !coverUrl; i++) {
    const info = await get(creds, "file/video/ad/info/", { advertiser_id: creds.advertiserId, video_ids: [videoId] }).catch(() => null);
    coverUrl = String(info?.list?.[0]?.video_cover_url ?? "");
    if (!coverUrl) await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  if (!coverUrl) throw new Error("TikTok sigue procesando el video. Vuelve a intentar en unos minutos.");
  const cover = await post(creds, "file/image/ad/upload/", { advertiser_id: creds.advertiserId, upload_type: "UPLOAD_BY_URL", image_url: coverUrl, file_name: uniqueName("portada", "jpg") });
  if (!cover?.image_id) throw new Error("TikTok no devolvió la portada del video.");
  return { videoId, coverId: String(cover.image_id) };
}

export type TikTokIds = { campaignId: string | null; adgroupId: string | null; adId: string | null };
/** Campaña → grupo → anuncio con todos los videos. Si se corta a la mitad, al reintentar continúa donde quedó. */
export async function buildCampaign(creds: TikTokCreds, input: { name: string; message: string; dailyBudget: number; requestId: string; cardId: string;
  videos: AdVideo[] }, defaults: TikTokDefaults, ids: TikTokIds, onStep: (ids: TikTokIds) => Promise<unknown>) {
  const template = await readTemplate(creds, defaults.templateName);
  const identity = await chooseIdentity(creds, template);
  // Se arma antes de crear nada: si falta el WhatsApp, no queda una campaña vacía en TikTok.
  const adgroup = adgroupBody({ advertiserId: creds.advertiserId, campaignId: "", name: input.name, requestId: `${input.requestId}2`, dailyBudget: input.dailyBudget, phone: defaults.phone }, template, new Date(Date.now() + 10 * 60_000));
  if (!ids.campaignId) {
    ids.campaignId = String((await post(creds, "smart_plus/campaign/create/", campaignBody(creds.advertiserId, input.name, `${input.requestId}1`)))?.campaign_id ?? "") || null;
    if (!ids.campaignId) throw new Error("TikTok no devolvió la campaña.");
    await onStep(ids);
  }
  if (!ids.adgroupId) {
    ids.adgroupId = String((await post(creds, "smart_plus/adgroup/create/", { ...adgroup, campaign_id: ids.campaignId }))?.adgroup_id ?? "") || null;
    if (!ids.adgroupId) throw new Error("TikTok no devolvió el grupo de anuncios.");
    await onStep(ids);
  } else {
    // Reintento: quizá el anuncio sí se creó y solo se perdió la respuesta.
    const found = (await get(creds, "smart_plus/ad/get/", { advertiser_id: creds.advertiserId, filtering: { adgroup_ids: [ids.adgroupId] } }))?.list?.[0]?.smart_plus_ad_id;
    if (found) { ids.adId = String(found); await onStep(ids); }
  }
  if (!ids.adId) {
    ids.adId = String((await post(creds, "smart_plus/ad/create/", adBody({ advertiserId: creds.advertiserId, adgroupId: ids.adgroupId, name: input.name, message: input.message, cardId: input.cardId, cta: template?.cta, identity, videos: input.videos })))?.smart_plus_ad_id ?? "") || null;
    if (!ids.adId) throw new Error("TikTok no devolvió el anuncio.");
    await onStep(ids);
  }
}

/** Activar deja la campaña para el final y pausar empieza por ella: si algo falla a la mitad, no gasta. */
export async function setTikTokStatus(creds: TikTokCreds, ids: { campaignId: string; adgroupId: string; adId: string }, active: boolean) {
  const base = { advertiser_id: creds.advertiserId, operation_status: active ? "ENABLE" : "DISABLE" };
  const steps = [
    () => post(creds, "smart_plus/campaign/status/update/", { ...base, campaign_ids: [ids.campaignId] }),
    () => post(creds, "smart_plus/adgroup/status/update/", { ...base, adgroup_ids: [ids.adgroupId] }),
    () => post(creds, "smart_plus/ad/status/update/", { ...base, smart_plus_ad_ids: [ids.adId] }),
  ];
  for (const step of active ? steps.reverse() : steps) await step();
}
