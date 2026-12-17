// Reglas puras de "Subir campaña" (anuncios de Meta que abren WhatsApp). Sin acceso a red ni base de datos.

export const CAMPAIGN_LIMITS = { minDaily: 3, maxDaily: 500, maxDays: 90, minAge: 18, maxAge: 65, maxText: 1500, maxTitle: 60, maxVideoMb: 200, maxImageMb: 8 };
export type Gender = "ALL" | "MALE" | "FEMALE";
export type Location = { key: string; name: string; type: "country" | "region" | "city" };
export type CampaignInput = {
  name: string; dailyBudget: number; days: number | null; ageMin: number; ageMax: number; gender: Gender;
  locations: Location[]; primaryText: string; headline: string; mediaKind: "VIDEO" | "IMAGE";
};

const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+$/g, "").slice(0, max);

/** Valida el formulario. Devuelve los datos limpios o la lista de problemas en español. */
export function parseCampaign(raw: Record<string, unknown>): { ok: true; value: CampaignInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const name = clean(raw.name, 120).trim();
  if (!name) errors.push("Ponle un nombre a la campaña.");
  const dailyBudget = Math.round(Number(raw.dailyBudget) * 100) / 100;
  if (!Number.isFinite(dailyBudget) || dailyBudget < CAMPAIGN_LIMITS.minDaily || dailyBudget > CAMPAIGN_LIMITS.maxDaily)
    errors.push(`El presupuesto diario va de ${CAMPAIGN_LIMITS.minDaily} a ${CAMPAIGN_LIMITS.maxDaily}.`);
  const daysRaw = raw.days === "" || raw.days == null ? null : Math.round(Number(raw.days));
  const days = daysRaw === null || daysRaw === 0 ? null : daysRaw;
  if (days !== null && (!Number.isFinite(days) || days < 1 || days > CAMPAIGN_LIMITS.maxDays)) errors.push(`La duración va de 1 a ${CAMPAIGN_LIMITS.maxDays} días (vacío = sin fecha de fin).`);
  const ageMin = Math.round(Number(raw.ageMin ?? 18)), ageMax = Math.round(Number(raw.ageMax ?? 65));
  if (!(ageMin >= CAMPAIGN_LIMITS.minAge && ageMax <= CAMPAIGN_LIMITS.maxAge && ageMin <= ageMax)) errors.push("Edad entre 18 y 65, y la mínima no puede ser mayor que la máxima.");
  const gender: Gender = raw.gender === "MALE" || raw.gender === "FEMALE" ? raw.gender : "ALL";
  let locations: Location[] = [];
  try { locations = (Array.isArray(raw.locations) ? raw.locations : JSON.parse(String(raw.locations || "[]"))) as Location[]; } catch { errors.push("Ubicaciones no válidas."); }
  locations = locations.filter((l) => l && typeof l.key === "string" && ["country", "region", "city"].includes(l.type)).slice(0, 25);
  if (!locations.length) locations = [{ key: "PE", name: "Todo Perú", type: "country" }];
  const primaryText = clean(raw.primaryText, CAMPAIGN_LIMITS.maxText).trim();
  if (!primaryText) errors.push("Escribe el texto del anuncio.");
  const headline = clean(raw.headline, CAMPAIGN_LIMITS.maxTitle).trim();
  const mediaKind = raw.mediaKind === "IMAGE" ? "IMAGE" : "VIDEO";
  return errors.length ? { ok: false, errors } : { ok: true, value: { name, dailyBudget, days, ageMin, ageMax, gender, locations, primaryText, headline, mediaKind } };
}

/** Público para Meta (targeting). Respeta la edad, el sexo y los lugares elegidos. */
export function targetingSpec(input: Pick<CampaignInput, "ageMin" | "ageMax" | "gender" | "locations">) {
  const geo: Record<string, unknown> = {};
  const countries = input.locations.filter((l) => l.type === "country").map((l) => l.key);
  const regions = input.locations.filter((l) => l.type === "region").map((l) => ({ key: l.key }));
  const cities = input.locations.filter((l) => l.type === "city").map((l) => ({ key: l.key }));
  if (countries.length) geo.countries = countries;
  if (regions.length) geo.regions = regions;
  if (cities.length) geo.cities = cities;
  return {
    geo_locations: geo, age_min: input.ageMin, age_max: input.ageMax,
    ...(input.gender === "MALE" ? { genders: [1] } : input.gender === "FEMALE" ? { genders: [2] } : {}),
    targeting_automation: { advantage_audience: 0 },
  };
}

/** Meta pide el presupuesto en la unidad mínima de la moneda (céntimos). */
export const toMinorUnits = (amount: number) => Math.round(amount * 100);

/** Gasto máximo esperado: diario × días (o 30 días si no tiene fin, como referencia). */
export function spendEstimate(dailyBudget: number, days: number | null) {
  return { total: Math.round(dailyBudget * (days ?? 30) * 100) / 100, basis: days ? `${days} días` : "30 días (sin fecha de fin, sigue hasta que la pauses)" };
}

/** Convierte un error de la Graph API en un mensaje útil. */
export function metaErrorText(payload: any, status: number) {
  const e = payload?.error ?? {};
  const code = String(e.code ?? "");
  const hint = code === "190" ? " El token venció o no es válido."
    : code === "200" || code === "10" || code === "294" ? " Al token le falta el permiso ads_management o acceso a la cuenta/página."
    : code === "100" && /page/i.test(String(e.message)) ? " Revisa META_PAGE_ID y que la página tenga tu WhatsApp conectado." : "";
  const user = e.error_user_msg || e.error_user_title || e.message || `HTTP ${status}`;
  return `${String(user).slice(0, 300)}${hint}`;
}

// ── Filtro de videos repetidos ─────────────────────────────────────────────
// Huella = varias "dHash" de 64 bits (16 hex), una por fotograma (15 %, 40 %, 65 %, 90 % del video).
// Detecta el mismo video aunque se haya vuelto a exportar o comprimir (cambia el archivo pero no la imagen).
export const SIMILAR_MAX_DISTANCE = 10;

export function hamming(a: string, b: string) {
  if (!/^[0-9a-f]{16}$/.test(a) || !/^[0-9a-f]{16}$/.test(b)) return 64;
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`), n = 0;
  while (x) { n += Number(x & BigInt(1)); x >>= BigInt(1); }
  return n;
}
export const parseFingerprint = (value: unknown) => String(value ?? "").toLowerCase().split(",").map((s) => s.trim()).filter((s) => /^[0-9a-f]{16}$/.test(s)).slice(0, 8);

/** Distancia promedio entre dos huellas (0 = idénticas, 64 = nada que ver). Fotogramas casi negros/planos no cuentan. */
export function fingerprintDistance(a: string[], b: string[]) {
  const useful = a.filter((h) => h !== "0000000000000000" && h !== "ffffffffffffffff");
  if (!useful.length || !b.length) return 64;
  const each = useful.map((h) => Math.min(...b.map((o) => hamming(h, o))));
  return each.reduce((s, d) => s + d, 0) / each.length;
}

export type MediaMatch = { kind: "IDENTICAL" | "SIMILAR"; distance: number };
export function compareMedia(sha: string | null, fingerprint: string[], other: { sha: string | null; fingerprint: string[] }): MediaMatch | null {
  if (sha && other.sha && sha === other.sha) return { kind: "IDENTICAL", distance: 0 };
  const distance = fingerprintDistance(fingerprint, other.fingerprint);
  return distance <= SIMILAR_MAX_DISTANCE ? { kind: "SIMILAR", distance: Math.round(distance * 10) / 10 } : null;
}

// ── Configuraciones guardadas ("maneras de subir") ─────────────────────────
export type CampaignPreset = { name: string; dailyBudget: number; days: number | null; ageMin: number; ageMax: number; gender: Gender;
  locations: Location[]; mediaKind: "VIDEO" | "IMAGE"; aiAuto: boolean; aiNotes: string; isDefault: boolean; purpose: "TEST" | "SCALE" };
export function parsePreset(raw: Record<string, unknown>): { ok: true; value: CampaignPreset } | { ok: false; errors: string[] } {
  const name = String(raw.presetName ?? "").trim().slice(0, 60);
  const base = parseCampaign({ ...raw, name: name || "x", primaryText: "x" });
  if (!base.ok) return base;
  if (!name) return { ok: false, errors: ["Ponle un nombre a la configuración."] };
  const v = base.value;
  return { ok: true, value: { name, dailyBudget: v.dailyBudget, days: v.days, ageMin: v.ageMin, ageMax: v.ageMax, gender: v.gender, locations: v.locations,
    mediaKind: v.mediaKind, aiAuto: raw.aiAuto !== false && raw.aiAuto !== "false", aiNotes: String(raw.aiNotes ?? "").trim().slice(0, 500), isDefault: raw.isDefault === true || raw.isDefault === "true", purpose: raw.purpose === "SCALE" ? "SCALE" : "TEST" } };
}

// ── Textos con IA ──────────────────────────────────────────────────────────
export function adCopyPrompt(input: { campaignName: string; mediaKind: "VIDEO" | "IMAGE"; products: { title: string; content: string }[]; notes: string; avoid: string[] }) {
  return [
    "Eres redactor de anuncios de Facebook e Instagram para una tienda en Perú. El anuncio lleva un botón para escribir por WhatsApp.",
    `Te paso ${input.mediaKind === "VIDEO" ? "fotogramas del video" : "la imagen"} del anuncio y el nombre de la campaña. Mira bien qué se ve (producto, colores, qué hace, para quién es).`,
    `Nombre de la campaña: ${input.campaignName || "(sin nombre)"}`,
    input.products.length ? `Datos REALES del producto (usa solo estos datos):\n${input.products.map((p) => `- ${p.title}: ${p.content.slice(0, 1200)}`).join("\n")}` : "No hay ficha del producto: describe solo lo que se ve.",
    input.notes ? `Indicaciones del dueño: ${input.notes}` : "",
    input.avoid.length ? `Para dar variedad, NO repitas ni imites estos textos ya usados:\n${input.avoid.map((t) => `- ${t.slice(0, 200)}`).join("\n")}` : "",
    "Reglas: español de Perú, cercano y claro. NO inventes precios, descuentos, stock, garantías, materiales, resultados ni testimonios: solo lo que está en los datos o se ve. Si hay precio en los datos, puedes usarlo tal cual.",
    "Devuelve SOLO JSON: {\"headline\": \"título de máx. 40 caracteres\", \"primaryText\": \"texto de 2 a 5 líneas cortas, máx. 450 caracteres, con 2-4 emojis y que termine invitando a escribir por WhatsApp\"}",
  ].filter(Boolean).join("\n\n");
}

// ── Testeo y escala ────────────────────────────────────────────────────────
export type Purpose = "TEST" | "SCALE";
export const parsePurpose = (value: unknown): Purpose => (value === "SCALE" ? "SCALE" : "TEST");

/** Post ID de Meta: "IDPAGINA_IDPOST" o solo el número del post (se le antepone la página). */
export function parsePostId(value: unknown, pageId: string) {
  const raw = String(value ?? "").trim().replace(/\s+/g, "");
  const fromUrl = raw.match(/(?:posts|videos|reel)\/(\d{6,})/)?.[1] ?? raw.match(/story_fbid=(\d{6,})/)?.[1];
  const v = fromUrl ?? raw;
  if (/^\d{6,}_\d{6,}$/.test(v)) return v;
  if (/^\d{6,}$/.test(v)) return `${pageId}_${v}`;
  return null;
}

export type AdResult = { spend: number; impressions: number; clicks: number; conversations: number; costPerConversation: number | null; ctr: number | null };
const MESSAGING = ["onsite_conversion.messaging_conversation_started_7d"];
export function adResult(row: any): AdResult {
  const num = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };
  const spend = num(row?.spend), impressions = num(row?.impressions), clicks = num(row?.inline_link_clicks ?? row?.clicks);
  const conversations = Array.isArray(row?.actions) ? row.actions.filter((a: any) => MESSAGING.includes(String(a?.action_type))).reduce((s: number, a: any) => s + num(a?.value), 0) : 0;
  return { spend, impressions, clicks, conversations, costPerConversation: conversations ? Math.round((spend / conversations) * 100) / 100 : null, ctr: impressions ? Math.round((clicks / impressions) * 10000) / 100 : null };
}

/** ¿Cuál testeo rinde mejor? Menor costo por conversación, con un mínimo de conversaciones para no premiar la suerte. */
export function bestTests<T extends { id: string; result: AdResult | null }>(rows: T[], minConversations = 3) {
  return rows.filter((r) => r.result && r.result.conversations >= minConversations && r.result.costPerConversation !== null)
    .sort((a, b) => a.result!.costPerConversation! - b.result!.costPerConversation!).map((r) => r.id);
}

// ── Campaña del marketero (estructura 1-1-4) ────────────────────────────────
// 1 campaña de Ventas con presupuesto de campaña (Advantage+) → 1 conjunto (mensajes a WhatsApp, compras por mensajes)
// → hasta 4 anuncios (un video cada uno). Si hay más videos, se crean más campañas iguales con el resto.
export const MARKETERO = { adsPerCampaign: 4, maxVideos: 20, maxWelcome: 300, maxPrefill: 80, defaultWelcome: "¡Hola! ¿Cómo podemos ayudarte?" };

/** Reparte los videos en campañas de hasta 4: 6 videos → [4, 2]. */
export function splitIntoCampaigns<T>(items: T[], perCampaign = MARKETERO.adsPerCampaign): T[][] {
  const groups: T[][] = [];
  for (let i = 0; i < items.length; i += perCampaign) groups.push(items.slice(i, i + perCampaign));
  return groups;
}
/** Nombre de cada campaña: si hay una sola, el nombre tal cual; si hay varias, "Nombre 1", "Nombre 2"… */
export const groupName = (name: string, index: number, total: number) => (total > 1 ? `${name} ${index + 1}` : name);

/** Ubicaciones del marketero: SOLO Facebook (feed, stories, reels, búsqueda, marketplace y videos). Sin Instagram, Audience Network, Messenger ni Threads. */
/** Ubicaciones copiadas de la campaña del marketero que funciona (javon toshelli, cuenta Daylanstor): Facebook + Instagram, solo celular, sin “Explorar”. */
export function marketeroPlacements() {
  return {
    publisher_platforms: ["facebook", "instagram"],
    facebook_positions: ["feed", "marketplace", "story", "search", "facebook_reels", "profile_feed", "notification"],
    instagram_positions: ["stream", "story", "reels", "profile_feed"],
    device_platforms: ["mobile"],
  };
}

/** Público como la campaña que funciona: público Advantage+ (Meta amplía edad y sexo), personas que viven o estuvieron hace poco en la zona. */
export function marketeroTargeting(input: Pick<CampaignInput, "ageMin" | "ageMax" | "gender" | "locations">) {
  const base = targetingSpec(input);
  return {
    ...base,
    geo_locations: { ...(base.geo_locations as Record<string, unknown>), location_types: ["home", "recent"] },
    targeting_automation: { advantage_audience: 1, individual_setting: { age: 1, gender: 1 } },
  };
}

/** Mejoras del creativo como la campaña que funciona: sin Advantage+ ni recortes de video; solo mejoras estándar y comentarios. */
export const MARKETERO_CREATIVE_FEATURES = {
  ads_with_benefits: { enroll_status: "OPT_OUT" }, advantage_plus_creative: { enroll_status: "OPT_OUT" }, enhance_cta: { enroll_status: "OPT_OUT" },
  inline_comment: { enroll_status: "OPT_IN" }, pac_relaxation: { enroll_status: "OPT_OUT" }, product_browsing: { enroll_status: "OPT_OUT" },
  standard_enhancements: { enroll_status: "OPT_IN" }, text_optimizations: { enroll_status: "OPT_OUT" }, video_auto_crop: { enroll_status: "OPT_OUT" },
  video_filtering: { enroll_status: "OPT_OUT" }, video_uncrop: { enroll_status: "OPT_OUT" },
};

/** Mensaje de bienvenida de WhatsApp + mensaje que el cliente ya tiene escrito al abrir el chat. */
export function welcomeMessageSpec(welcome: string, prefill: string) {
  return {
    type: "VISUAL_EDITOR", version: 2, landing_screen_type: "welcome_message", media_type: "text",
    text_format: { customer_action_type: "autofill_message", message: { text: welcome, autofill_message: { content: prefill } } },
    image_format: { customer_action_type: "quick_replies", message: { attachment: { type: "template", payload: { template_type: "generic", elements: [{ title: "", buttons: [], image_hash: "" }] } },
      quick_replies: [{ title: "Quiero obtener más información.", content_type: "text", response_type: null }], text: welcome } },
    video_format: { customer_action_type: "quick_replies", message: { attachment: { type: "video", payload: { attachment_id: "" } },
      quick_replies: [{ title: "Quiero obtener más información.", content_type: "text", response_type: null }], text: welcome } },
    user_edit: true, surface: "visual_editor_new", autofill_message_edited: true, performance_booster_enabled: false,
  };
}
export function parseMessages(raw: Record<string, unknown>, campaignName: string) {
  const welcome = String(raw.welcome ?? "").trim().slice(0, MARKETERO.maxWelcome) || MARKETERO.defaultWelcome;
  const prefill = (String(raw.prefill ?? "").trim() || `Hola, quiero más información de ${campaignName}`).slice(0, MARKETERO.maxPrefill);
  return { welcome, prefill };
}

/** Enlaces de Google Drive: archivo ("/file/d/ID", "open?id=ID", "uc?id=ID") o carpeta ("/folders/ID"). */
export function parseDriveLink(url: string): { kind: "file" | "folder"; id: string } | null {
  const t = url.trim();
  if (!/^https:\/\/(drive|docs)\.google\.com\//.test(t)) return null;
  const folder = t.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (folder) return { kind: "folder", id: folder[1] };
  const file = t.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) ?? t.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  return file ? { kind: "file", id: file[1] } : null;
}
export const driveDownloadUrl = (id: string) => `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
/** Videos de una carpeta pública de Drive (vista embebida). */
export function driveFolderVideos(html: string): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  const re = /href="https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})\/[^"]*"[\s\S]*?class="flip-entry-title">([^<]+)</g;
  for (let m = re.exec(html); m; m = re.exec(html)) if (!seen.has(m[1])) seen.set(m[1], m[2].trim());
  return [...seen].map(([id, name]) => ({ id, name })).filter((f) => /\.(mp4|mov|m4v|webm)$/i.test(f.name));
}

// ── Variedad creativa (campaña del marketero) ───────────────────────────────
// Mide si los videos de la tanda se parecen entre sí (huella visual) y si usan ángulos distintos (IA),
// para saber si hay que grabar más con otros ángulos. Meta reparte mejor el presupuesto cuando los creativos son distintos.
export const ANGLES: Record<string, string> = {
  PROBLEMA: "Problema → solución", DEMO: "Demostración de uso", TESTIMONIO: "Testimonio / reseña (UGC)", ANTES_DESPUES: "Antes y después",
  UNBOXING: "Unboxing / producto en mano", BENEFICIOS: "Beneficios / ingredientes", RUTINA: "Rutina / estilo de vida", HUMOR: "Humor / tendencia", OFERTA: "Oferta / precio",
};
export function anglePrompt(counts: number[], productName: string) {
  return [
    "Eres estratega de anuncios de video para Facebook e Instagram (Perú). Te paso fotogramas de varios videos de anuncio, en orden.",
    counts.map((c, i) => `Video ${i + 1}: ${c} fotograma(s)`).join(" · "),
    productName ? `Campaña: ${productName}` : "",
    `Para cada video di su ÁNGULO principal (uno de: ${Object.keys(ANGLES).join(", ")}), su gancho (qué pasa en los primeros segundos, máx. 12 palabras)`,
    "y cómo se ve (persona, lugar, formato; máx. 12 palabras). Describe solo lo que se ve, sin inventar.",
    'Responde SOLO JSON: {"videos":[{"angle":"DEMO","hook":"…","look":"…"}]} con un elemento por video, en el mismo orden.',
  ].filter(Boolean).join("\n");
}
export function parseAngles(raw: unknown, n: number): { angle: string; hook: string; look: string }[] {
  const list = Array.isArray((raw as { videos?: unknown })?.videos) ? (raw as { videos: Record<string, unknown>[] }).videos : [];
  return Array.from({ length: n }, (_, i) => {
    const v = list[i] ?? {};
    const angle = String(v.angle ?? "").toUpperCase().replace(/[^A-Z_]/g, "");
    return { angle: ANGLES[angle] ? angle : "DEMO", hook: String(v.hook ?? "").slice(0, 120), look: String(v.look ?? "").slice(0, 120) };
  });
}
export type VarietyItem = { name: string; fingerprint: string[]; angle?: string | null };
export function batchVariety(items: VarietyItem[]) {
  const n = items.length;
  const similar: { a: number; b: number; distance: number }[] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!items[i].fingerprint.length || !items[j].fingerprint.length) continue;
    const d = Math.min(fingerprintDistance(items[i].fingerprint, items[j].fingerprint), fingerprintDistance(items[j].fingerprint, items[i].fingerprint));
    if (d <= SIMILAR_MAX_DISTANCE) similar.push({ a: i, b: j, distance: Math.round(d * 10) / 10 });
  }
  const twins = new Set(similar.map((p) => p.b));
  const withAngle = items.filter((i) => i.angle);
  const groups = new Map<string, number[]>();
  items.forEach((it, i) => { if (it.angle) groups.set(it.angle, [...(groups.get(it.angle) ?? []), i]); });
  const distinctAngles = groups.size;
  const visual = n ? (n - twins.size) / n : 0;
  const angular = withAngle.length ? distinctAngles / withAngle.length : 1;
  const score = n ? Math.round(100 * visual * angular) : 0;
  const repeatedAngles = [...groups].filter(([, idx]) => idx.length > 1).map(([angle, idx]) => ({ angle, label: ANGLES[angle] ?? angle, videos: idx }));
  const missing = Object.keys(ANGLES).filter((a) => !groups.has(a));
  const needMore = Math.max(0, Math.min(4, n) - (n - twins.size - repeatedAngles.reduce((s, g) => s + g.videos.length - 1, 0)));
  const verdict = n < 2 ? "Sube al menos 2 videos para medir la variedad." : score >= 80 ? "✅ Buena variedad: los videos se ven distintos y usan ángulos diferentes."
    : score >= 50 ? "🟡 Variedad media: hay videos parecidos o con el mismo ángulo." : "🔴 Poca variedad: Meta los verá casi iguales. Graba otros ángulos.";
  return { score, verdict, similar, repeatedAngles, distinctAngles, needMore, suggestions: missing.slice(0, 3).map((a) => ANGLES[a]) };
}

// ── Redactor de anuncios: 3 versiones con ángulos distintos para un producto ──
export type AdVariant = { angle: string; headline: string; primaryText: string; prefill: string };
export function adVariantsPrompt(input: { product: { title: string; content: string }; guides: { title: string; content: string }[]; notes: string; avoid: string[]; angles: string[] }) {
  return [
    "Eres redactor de anuncios de Facebook e Instagram para una tienda en Perú. El anuncio lleva un botón para escribir por WhatsApp.",
    `Escribe 3 versiones DISTINTAS del anuncio del producto, una por cada ángulo: ${input.angles.map((a, i) => `${i + 1}) ${a}`).join(" · ")}.`,
    `Datos REALES del producto (usa solo estos datos):\n- ${input.product.title}: ${input.product.content.slice(0, 2500)}`,
    input.guides.length ? `Cómo vende esta tienda (respétalo):\n${input.guides.map((g) => `- ${g.title}: ${g.content.slice(0, 1500)}`).join("\n")}` : "",
    input.notes ? `Indicaciones del dueño: ${input.notes}` : "",
    input.avoid.length ? `NO repitas ni imites estos textos ya usados:\n${input.avoid.map((t) => `- ${t.slice(0, 160)}`).join("\n")}` : "",
    "Reglas: español de Perú, cercano y claro. Primera línea = gancho que detiene el scroll. NO inventes precios, descuentos, stock, garantías, materiales, resultados, testimonios ni plazos: usa solo lo que está en los datos (si hay precios o promos ahí, cópialos tal cual). Nada de promesas médicas ni \"cura\"; usa \"ayuda a\" o \"mejora la apariencia\". Nunca digas \"mitad de precio\" si no es exacto.",
    "Devuelve SOLO JSON: {\"variants\": [{\"angle\": \"nombre corto del ángulo\", \"headline\": \"título de máx. 40 caracteres\", \"primaryText\": \"texto de 3 a 6 líneas cortas, máx. 500 caracteres, con 2-4 emojis, que termine invitando a escribir por WhatsApp\", \"prefill\": \"mensaje que el cliente ya tiene escrito al abrir WhatsApp, máx. 70 caracteres\"}]}",
  ].filter(Boolean).join("\n\n");
}
export const DEFAULT_AD_ANGLES = ["Dolor: el problema que resuelve", "Oferta: precio y promos de la ficha", "Deseo: cómo se ve o se siente el resultado"];
export function parseAdVariants(data: unknown, productTitle: string): AdVariant[] {
  // La IA a veces devuelve la lista sola o con otro nombre ("versiones", "ads"): se acepta la primera lista que venga.
  const obj = data && typeof data === "object" ? data as Record<string, unknown> : {};
  const raw: unknown[] = Array.isArray(data) ? data : Array.isArray(obj.variants) ? obj.variants as unknown[]
    : (Object.values(obj).find((v) => Array.isArray(v)) as unknown[] | undefined) ?? (obj.primaryText ? [obj] : []);
  const clip = (v: unknown, max: number) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);
  return raw.map((v) => v as Record<string, unknown>).map((v) => ({
    angle: clip(v.angle, 40) || "Versión",
    headline: clip(v.headline ?? v.title ?? v.titulo, CAMPAIGN_LIMITS.maxTitle),
    primaryText: clip(v.primaryText ?? v.primary_text ?? v.text ?? v.texto, CAMPAIGN_LIMITS.maxText),
    prefill: clip(v.prefill, MARKETERO.maxPrefill) || `Hola, quiero más información de ${productTitle}`.slice(0, MARKETERO.maxPrefill),
  })).filter((v) => v.primaryText.length >= 20).slice(0, 3);
}
