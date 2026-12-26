// Reglas puras de la sección TikTok (sin red ni base de datos; se prueban en tests/tiktok.test.mjs).
// La estructura copia la campaña "pestañas etiketa": Generación de clientes potenciales → Conversaciones por WhatsApp →
// un solo anuncio con varios videos + la foto (tarjeta de visualización) + botón "Comprar ahora".
export const TIKTOK_LIMITS = { maxVideos: 20, maxVideoMb: 500, maxCardMb: 2, cardWidth: 750, cardHeight: 421, maxMessage: 100, maxName: 100, maxDaily: 1000 };
export const PERU_LOCATION_ID = "3932488";
export const WHATSAPP_PROMOTION = "LEAD_GEN_CLICK_TO_SOCIAL_MEDIA_APP_MESSAGE";

export type TikTokDefaults = { dailyBudget: number; message: string; phone: string; templateName: string };
export const TIKTOK_DEFAULTS: TikTokDefaults = { dailyBudget: 20, message: "Envíos a Todo Lima y Provincia.", phone: "", templateName: "pestañas etiketa" };

type Raw = Record<string, unknown>;
const text = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
/** Celular peruano en 9 dígitos (acepta +51, espacios y guiones). Vacío si no es válido. */
export function peruPhone(value: unknown) {
  const digits = String(value ?? "").replace(/\D/g, "").replace(/^51(?=9\d{8}$)/, "");
  return /^9\d{8}$/.test(digits) ? digits : "";
}
/** TikTok no acepta emojis en los nombres de campaña y grupo. */
export const cleanName = (value: unknown) => text(String(value ?? "").replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, ""), TIKTOK_LIMITS.maxName);

export function parseDefaults(raw: Raw | null | undefined): { ok: true; value: TikTokDefaults } | { ok: false; error: string } {
  const r = { ...TIKTOK_DEFAULTS, ...(raw ?? {}) } as Raw;
  const dailyBudget = Math.round(Number(r.dailyBudget) * 100) / 100;
  if (!(dailyBudget > 0) || dailyBudget > TIKTOK_LIMITS.maxDaily) return { ok: false, error: `El presupuesto diario debe ser mayor que 0 y hasta ${TIKTOK_LIMITS.maxDaily}.` };
  const message = String(r.message ?? "").replace(/\s+/g, " ").trim();
  if (!message) return { ok: false, error: "Escribe el mensaje del anuncio." };
  if ([...message].length > TIKTOK_LIMITS.maxMessage) return { ok: false, error: `El mensaje puede tener hasta ${TIKTOK_LIMITS.maxMessage} letras.` };
  const typed = String(r.phone ?? "").trim(), phone = peruPhone(typed);
  if (typed && !phone) return { ok: false, error: "El WhatsApp debe ser un celular peruano de 9 dígitos." };
  return { ok: true, value: { dailyBudget, message, phone, templateName: text(r.templateName, 200) } };
}
export function parseNewCampaign(raw: Raw, defaults: TikTokDefaults) {
  const name = cleanName(raw.name);
  if (!name) return { ok: false as const, error: "Ponle un nombre a la campaña (sin emojis)." };
  const parsed = parseDefaults({ ...defaults, dailyBudget: raw.dailyBudget ?? defaults.dailyBudget, message: raw.message ?? defaults.message });
  return parsed.ok ? { ok: true as const, value: { ...parsed.value, name } } : { ok: false as const, error: parsed.error };
}

/** Tipo real y medida de la foto, leídos del propio archivo (no del nombre). */
export function imageSize(b: Uint8Array): { type: "image/jpeg" | "image/png"; width: number; height: number } | null {
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { type: "image/png", width: u16(18), height: u16(22) };
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 8 < b.length;) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: "image/jpeg", width: u16(i + 7), height: u16(i + 5) };
    i += 2 + u16(i + 2);
  }
  return null;
}
export function checkCard(bytes: Uint8Array): string | null {
  if (bytes.length > TIKTOK_LIMITS.maxCardMb * 1024 * 1024) return "La foto pesa más de 2 MB.";
  const size = imageSize(bytes);
  if (!size) return "La foto debe ser JPG o PNG.";
  if (size.width !== TIKTOK_LIMITS.cardWidth || size.height !== TIKTOK_LIMITS.cardHeight) return `La foto debe medir ${TIKTOK_LIMITS.cardWidth} × ${TIKTOK_LIMITS.cardHeight} px.`;
  return null;
}

export type Identity = { type: string; id: string; bcId?: string };
export type Template = { campaignId: string; campaignName: string; adgroup: Raw; identities: Identity[]; cta: string | null };
const normal = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Elige el grupo que sirve de modelo: el de la campaña con ese nombre o, si no está, el más reciente que abra WhatsApp. */
export function pickTemplate(adgroups: Raw[], name: string): Raw | null {
  const whatsapp = adgroups.filter((a) => a.promotion_type === WHATSAPP_PROMOTION && a.messaging_app_type === "WHATSAPP");
  return whatsapp.find((a) => name && normal(a.campaign_name) === normal(name))
    ?? [...whatsapp].sort((a, b) => String(b.create_time ?? "").localeCompare(String(a.create_time ?? "")))[0] ?? null;
}
export function templateIdentities(ads: Raw[]): Identity[] {
  const out: Identity[] = [];
  for (const ad of ads) for (const c of (Array.isArray(ad.creative_list) ? ad.creative_list : []) as Raw[]) {
    const i = (c.creative_info ?? {}) as Raw;
    if (i.identity_type && i.identity_id && !out.some((o) => o.id === i.identity_id))
      out.push({ type: String(i.identity_type), id: String(i.identity_id), ...(i.identity_authorized_bc_id ? { bcId: String(i.identity_authorized_bc_id) } : {}) });
  }
  return out;
}
/** Con qué cuenta sale el video. AUTH_CODE solo sirve para publicaciones ya hechas, no para videos nuevos. */
export function pickIdentity(fromTemplate: Identity[], available: Raw[]): Identity | null {
  const own = (t: unknown) => t === "TT_USER" || t === "BC_AUTH_TT";
  const as = (r: Raw): Identity => ({ type: String(r.identity_type), id: String(r.identity_id), ...(r.identity_authorized_bc_id ? { bcId: String(r.identity_authorized_bc_id) } : {}) });
  const same = fromTemplate.find((i) => own(i.type) && available.find((a) => a.identity_id === i.id)?.can_push_video !== false);
  if (same) return same;
  const found = available.find((a) => own(a.identity_type) && a.can_push_video === true) ?? available.find((a) => a.identity_type === "CUSTOMIZED_USER");
  return found ? as(found) : null;
}

const filled = (v: unknown) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length);
const prune = (o: Raw) => Object.fromEntries(Object.entries(o).filter(([, v]) => filled(v)));
export const utcStamp = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

export function campaignBody(advertiserId: string, name: string, requestId: string) {
  return { advertiser_id: advertiserId, request_id: requestId, operation_status: "DISABLE", objective_type: "LEAD_GENERATION", campaign_name: name, budget_optimize_on: false };
}
/** Grupo de anuncios: valores de "pestañas etiketa"; si se pudo leer el modelo, manda lo que tenga el modelo. */
export function adgroupBody(input: { advertiserId: string; campaignId: string; name: string; requestId: string; dailyBudget: number; phone: string }, template: Template | null, start: Date) {
  const t = template?.adgroup ?? {};
  const phone = input.phone ? { phone_region_code: "PE", phone_region_calling_code: String((t.phone_info as Raw | undefined)?.phone_region_calling_code ?? "+51"), phone_number: input.phone }
    : filled(t.phone_info) ? t.phone_info as Raw : null;
  if (!phone) throw new Error("Falta el número de WhatsApp: ponlo en “Valores por defecto”.");
  const samePhone = String((t.phone_info as Raw | undefined)?.phone_number ?? "") === String(phone.phone_number);
  const targeting = prune((t.targeting_spec ?? {}) as Raw);
  return prune({
    advertiser_id: input.advertiserId, campaign_id: input.campaignId, request_id: input.requestId, adgroup_name: `${input.name} · grupo`, operation_status: "DISABLE",
    promotion_type: WHATSAPP_PROMOTION, messaging_app_type: "WHATSAPP", phone_info: phone, message_event_set_id: samePhone ? t.message_event_set_id : undefined,
    optimization_goal: t.optimization_goal ?? "CONVERSATION", billing_event: t.billing_event ?? "OCPM", bid_type: "BID_TYPE_NO_BID",
    budget_mode: "BUDGET_MODE_DYNAMIC_DAILY_BUDGET", budget: input.dailyBudget, schedule_type: "SCHEDULE_FROM_NOW", schedule_start_time: utcStamp(start),
    placement_type: "PLACEMENT_TYPE_NORMAL", placements: ["PLACEMENT_TIKTOK"],
    targeting_optimization_mode: t.targeting_optimization_mode ?? "AUTOMATIC",
    suggestion_audience_enabled: t.suggestion_audience_enabled,
    targeting_spec: filled(targeting.location_ids) ? targeting
      : { location_ids: [PERU_LOCATION_ID], age_groups: ["AGE_18_24", "AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_100"] },
    comment_disabled: t.comment_disabled ?? false, share_disabled: t.share_disabled ?? true, video_download_disabled: t.video_download_disabled ?? true,
  });
}
/** Video del anuncio: subido desde el CRM (videoId + coverId) o una publicación ya hecha en tu cuenta de TikTok (itemId). */
export type AdVideo = { videoId?: string | null; coverId?: string | null; itemId?: string | null; identityId?: string | null; name: string };
/** Las publicaciones de tu cuenta solo se pueden usar con tu propia cuenta de TikTok (no con un nombre personalizado). */
export const canUsePosts = (identity: Identity | null) => !!identity && ["TT_USER", "BC_AUTH_TT", "AUTH_CODE"].includes(identity.type);
export function adBody(input: { advertiserId: string; adgroupId: string; name: string; message: string; cardId: string; cta?: string | null;
  identity: Identity; videos: AdVideo[] }) {
  const custom = input.identity.type === "CUSTOMIZED_USER";
  const who = { identity_type: input.identity.type, identity_id: input.identity.id, ...(input.identity.bcId ? { identity_authorized_bc_id: input.identity.bcId } : {}) };
  const posts = input.videos.filter((v) => v.itemId), uploads = input.videos.filter((v) => !v.itemId);
  if (posts.length && !canUsePosts(input.identity)) throw new Error("Para usar videos de tu cuenta, vincula tu cuenta de TikTok a la cuenta publicitaria en TikTok Ads Manager.");
  if (posts.some((v) => v.identityId && v.identityId !== input.identity.id)) throw new Error("Algunos videos elegidos son de otra cuenta de TikTok. Quítalos y vuelve a elegirlos.");
  if (!custom && uploads.length && input.identity.type === "AUTH_CODE") throw new Error("Con esta cuenta de TikTok solo se pueden usar videos ya publicados: quita los subidos.");
  return {
    advertiser_id: input.advertiserId, adgroup_id: input.adgroupId, ad_name: input.name, operation_status: "DISABLE",
    creative_list: input.videos.map((v) => ({ creative_info: v.itemId
      ? { ad_format: "SINGLE_VIDEO", tiktok_item_id: v.itemId, ...who }
      : { ad_format: "SINGLE_VIDEO", video_info: { video_id: v.videoId, file_name: v.name }, image_info: [{ web_uri: v.coverId }], ...(custom ? {} : who) } })),
    ad_text_list: [{ ad_text: input.message }],
    call_to_action_list: [{ call_to_action: input.cta || "SHOP_NOW" }],
    interactive_add_on_list: [{ card_id: input.cardId }],
    // Solo anuncio: los videos subidos desde el CRM no aparecen en el perfil. Las publicaciones elegidas ya están en tu perfil.
    ...(custom ? { ad_configuration: { identity_type: input.identity.type, identity_id: input.identity.id } } : uploads.length ? { ad_configuration: { dark_post_status: "ON" } } : {}),
  };
}

export type TikTokPost = { itemId: string; text: string; thumb: string | null; seconds: number | null; preview: string | null };
const httpsUrl = (v: unknown) => (/^https:\/\/[^\s"'<>]{4,1500}$/.test(String(v ?? "")) ? String(v) : null);
/** Publicaciones de tu cuenta de TikTok (respuesta de identity/video/get) en forma simple para elegirlas. */
export function toPosts(list: unknown): TikTokPost[] {
  return (Array.isArray(list) ? list : []).flatMap((raw) => {
    const p = (raw ?? {}) as Raw, info = (p.video_info ?? {}) as Raw;
    const itemId = String(p.item_id ?? "");
    if (!/^\d{5,30}$/.test(itemId)) return [];
    const seconds = Number(info.duration);
    return [{ itemId, text: text(p.text, 150), thumb: httpsUrl(info.poster_url ?? info.cover_url ?? p.thumbnail_url), seconds: seconds > 0 ? Math.round(seconds) : null, preview: httpsUrl(info.preview_url) }];
  });
}

/** Mensaje de TikTok entendible para el dueño. */
export function tiktokErrorText(payload: { code?: number; message?: string } | null, status: number) {
  const m = String(payload?.message ?? "").trim();
  if (/access token|access_token/i.test(m)) return `TikTok no aceptó el token: vuelve a generarlo y ponlo en TIKTOK_ACCESS_TOKEN. (${m})`;
  if (/permission|scope/i.test(m)) return `El token no tiene permiso para esto en tu cuenta de TikTok. (${m})`;
  if (/allowlist|whitelist/i.test(m)) return `TikTok debe habilitar esta función en tu cuenta: pídelo a su soporte. (${m})`;
  return m ? `TikTok: ${m}${payload?.code ? ` (código ${payload.code})` : ""}` : `TikTok no respondió bien (HTTP ${status}).`;
}

// ── Conectar TikTok desde el CRM (autorización de la cuenta publicitaria) ──
export const TIKTOK_AUTH_URL = "https://business-api.tiktok.com/portal/auth";
/** App ID (solo números) y Secret de la app de TikTok API for Business, revisados antes de guardarlos. */
export function parseApp(raw: Raw): { ok: true; appId: string; secret: string } | { ok: false; error: string } {
  const appId = String(raw.appId ?? "").replace(/\s/g, ""), secret = String(raw.secret ?? "").trim();
  if (!/^\d{8,25}$/.test(appId)) return { ok: false, error: "El App ID son solo números (lo ves en tu app de TikTok API for Business)." };
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(secret)) return { ok: false, error: "Ese Secret no parece válido. Cópialo completo desde tu app de TikTok." };
  return { ok: true, appId, secret };
}
export function authUrl(appId: string, state: string, redirectUri: string) {
  const q = new URLSearchParams({ app_id: appId, state, redirect_uri: redirectUri });
  return `${TIKTOK_AUTH_URL}?${q}`;
}
/** Cuenta publicitaria a usar: la que ya estaba elegida, la de EasyPanel o la primera que autorizaste. */
export function pickAdvertiser(ids: unknown, current?: string | null, preferred?: string | null) {
  const list = (Array.isArray(ids) ? ids : []).map(String).filter((v) => /^\d{5,30}$/.test(v));
  return [current, preferred].find((v) => v && list.includes(v)) ?? list[0] ?? null;
}
