import { db } from "@/lib/database";

// WhatsApp a veces no alcanza a descargar la foto o el video desde nuestro servidor ("did not respond back in time").
// Por eso los archivos se suben una vez a YCloud y se envían por id (válido 30 días; se renueva a los 25).
// Si la subida falla, se envía por enlace como antes.
const MEDIA_LIMIT = { image: 5 * 1024 * 1024, video: 16 * 1024 * 1024 };
async function mediaRef(link: string, kind: "image" | "video"): Promise<{ id: string } | { link: string }> {
  try {
    const cached = await db()`SELECT media_id AS "mediaId" FROM whatsapp_media_cache WHERE url=${link} AND uploaded_at > now() - interval '25 days' LIMIT 1`;
    if (cached[0]?.mediaId) return { id: String(cached[0].mediaId) };
    const apiKey = process.env.YCLOUD_API_KEY;
    const from = process.env.YCLOUD_WHATSAPP_NUMBER;
    if (!apiKey || !from) return { link };
    const file = await fetch(link, { signal: AbortSignal.timeout(20000) });
    const mimeType = (file.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!file.ok || !mimeType.startsWith(`${kind}/`)) return { link };
    const bytes = await file.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MEDIA_LIMIT[kind]) return { link };
    const form = new FormData();
    form.set("file", new Blob([bytes], { type: mimeType }), link.split("/").pop() || kind);
    const upload = await fetch(`https://api.ycloud.com/v2/whatsapp/media/${encodeURIComponent(`+${from.replace(/\D/g, "")}`)}/upload`,
      { method: "POST", headers: { "X-API-Key": apiKey }, body: form, signal: AbortSignal.timeout(30000) });
    const payload = await upload.json().catch(() => ({})) as { id?: unknown };
    if (!upload.ok || typeof payload.id !== "string" || !payload.id) {
      console.error("[ycloud-media] No se pudo subir", kind, `HTTP ${upload.status}`);
      return { link };
    }
    await db()`INSERT INTO whatsapp_media_cache(url, media_id) VALUES (${link}, ${payload.id})
      ON CONFLICT (url) DO UPDATE SET media_id=EXCLUDED.media_id, uploaded_at=now()`;
    return { id: payload.id };
  } catch (error) {
    console.error("[ycloud-media] Subida fallida:", error instanceof Error ? error.message.slice(0, 160) : "error");
    return { link };
  }
}

/** Si WhatsApp no pudo entregar un archivo enviado por id, se olvida el id para volver a subirlo. */
export async function forgetMediaId(link: string) { await db()`DELETE FROM whatsapp_media_cache WHERE url=${link}`.catch(() => {}); }

export async function sendYcloudText(input: { to: string; body: string }) {
  const apiKey = process.env.YCLOUD_API_KEY;
  const from = process.env.YCLOUD_WHATSAPP_NUMBER;
  if (!apiKey || !from) throw new Error("Faltan las credenciales de YCloud.");
  const response = await fetch("https://api.ycloud.com/v2/whatsapp/messages", { method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey }, body: JSON.stringify({ from, to: `+${input.to.replace(/^\+/, "")}`, type: "text", text: { body: input.body, preview_url: true } }) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("YCloud rechazó el envío.");
  const id = typeof payload.id === "string" ? payload.id : typeof payload.whatsappMessage?.id === "string" ? payload.whatsappMessage.id : null;
  if (!id) throw new Error("YCloud no devolvió un identificador del mensaje.");
  return { id, payload };
}

// Plantilla aprobada por Meta con imagen en la cabecera y variables en el cuerpo (necesaria fuera de la ventana de 24 h).
export async function sendYcloudTemplate(input: { to: string; name: string; language: string; imageLink?: string; bodyParams?: string[] }) {
  const apiKey = process.env.YCLOUD_API_KEY;
  const from = process.env.YCLOUD_WHATSAPP_NUMBER;
  if (!apiKey || !from) throw new Error("Faltan las credenciales de YCloud.");
  const components = [
    ...(input.imageLink ? [{ type: "header", parameters: [{ type: "image", image: { link: input.imageLink } }] }] : []),
    ...(input.bodyParams?.length ? [{ type: "body", parameters: input.bodyParams.map((text) => ({ type: "text", text })) }] : []),
  ];
  const response = await fetch("https://api.ycloud.com/v2/whatsapp/messages", { method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify({ from, to: `+${input.to.replace(/^\+/, "")}`, type: "template", template: { name: input.name, language: { code: input.language }, components } }),
    signal: AbortSignal.timeout(20000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`YCloud rechazó la plantilla ${input.name} (HTTP ${response.status}, código ${String(payload?.error?.code ?? "desconocido")}).`);
  const id = typeof payload.id === "string" ? payload.id : typeof payload.whatsappMessage?.id === "string" ? payload.whatsappMessage.id : null;
  if (!id) throw new Error("YCloud no devolvió un identificador de la plantilla.");
  return { id, payload };
}

// ¿Meta ya aprobó la plantilla? Se consulta a YCloud y se guarda en memoria (aprobada: 6 h; otro estado: 15 min).
const templateStatusCache = new Map<string, { approved: boolean; until: number }>();
let cachedWabaId: string | null = null;

async function ycloudWabaId(apiKey: string) {
  if (process.env.YCLOUD_WABA_ID) return process.env.YCLOUD_WABA_ID;
  if (cachedWabaId) return cachedWabaId;
  const response = await fetch("https://api.ycloud.com/v2/whatsapp/phoneNumbers?limit=100", { headers: { "X-API-Key": apiKey }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) return null;
  const payload = await response.json().catch(() => ({}));
  const items: Array<{ phoneNumber?: string; wabaId?: string }> = Array.isArray(payload?.items) ? payload.items : [];
  const from = (process.env.YCLOUD_WHATSAPP_NUMBER ?? "").replace(/\D/g, "");
  const match = items.find((item) => String(item.phoneNumber ?? "").replace(/\D/g, "") === from) ?? items[0];
  cachedWabaId = typeof match?.wabaId === "string" ? match.wabaId : null;
  return cachedWabaId;
}

export async function isYcloudTemplateApproved(name: string, language: string) {
  const apiKey = process.env.YCLOUD_API_KEY;
  if (!apiKey) return false;
  const key = `${name}/${language}`;
  const cached = templateStatusCache.get(key);
  if (cached && cached.until > Date.now()) return cached.approved;
  let approved = false;
  try {
    const wabaId = await ycloudWabaId(apiKey);
    if (wabaId) {
      const response = await fetch(`https://api.ycloud.com/v2/whatsapp/templates/${encodeURIComponent(wabaId)}/${encodeURIComponent(name)}/${encodeURIComponent(language)}`,
        { headers: { "X-API-Key": apiKey }, signal: AbortSignal.timeout(10000) });
      const payload = response.ok ? await response.json().catch(() => ({})) : {};
      approved = payload?.status === "APPROVED";
    }
  } catch { /* Sin respuesta: se trata como no aprobada y se vuelve a consultar más tarde. */ }
  templateStatusCache.set(key, { approved, until: Date.now() + (approved ? 6 * 3_600_000 : 15 * 60_000) });
  return approved;
}

// Marca el mensaje como leído y muestra "escribiendo…" al cliente. WhatsApp lo quita al responder o a los 25 s.
// Es solo visual: si falla, no debe frenar la respuesta.
export async function showYcloudTyping(inboundMessageId: string) {
  const apiKey = process.env.YCLOUD_API_KEY;
  if (!apiKey || !inboundMessageId) return false;
  try {
    const response = await fetch(`https://api.ycloud.com/v2/whatsapp/inboundMessages/${encodeURIComponent(inboundMessageId)}/typing`,
      { method: "POST", headers: { "X-API-Key": apiKey }, signal: AbortSignal.timeout(8000) });
    return response.ok;
  } catch {
    return false;
  }
}

// Mantiene "escribiendo…" visible mientras la IA prepara y envía la respuesta (se renueva antes de los 25 s).
export function keepYcloudTyping(inboundMessageId: string) {
  void showYcloudTyping(inboundMessageId);
  const timer = setInterval(() => void showYcloudTyping(inboundMessageId), 20000);
  return () => clearInterval(timer);
}

export async function sendYcloudImage(input: { to: string; link: string; caption?: string; byLink?: boolean }) {
  const apiKey = process.env.YCLOUD_API_KEY;
  const from = process.env.YCLOUD_WHATSAPP_NUMBER;
  if (!apiKey || !from) throw new Error("Faltan las credenciales de YCloud.");
  const ref = input.byLink ? { link: input.link } : await mediaRef(input.link, "image");
  const response = await fetch("https://api.ycloud.com/v2/whatsapp/messages", { method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey }, body: JSON.stringify({ from, to: `+${input.to.replace(/^\+/, "")}`, type: "image", image: { ...ref, ...(input.caption ? { caption: input.caption } : {}) } }), signal: AbortSignal.timeout(20000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`YCloud rechazó la imagen (HTTP ${response.status}, código ${String(payload?.error?.code ?? "desconocido")}).`);
  const id = typeof payload.id === "string" ? payload.id : typeof payload.whatsappMessage?.id === "string" ? payload.whatsappMessage.id : null;
  if (!id) throw new Error("YCloud no devolvió un identificador de imagen.");
  return { id, payload };
}

export async function sendYcloudVideo(input: { to: string; link: string; caption?: string; byLink?: boolean }) {
  const apiKey = process.env.YCLOUD_API_KEY;
  const from = process.env.YCLOUD_WHATSAPP_NUMBER;
  if (!apiKey || !from) throw new Error("Faltan las credenciales de YCloud.");
  const ref = input.byLink ? { link: input.link } : await mediaRef(input.link, "video");
  const response = await fetch("https://api.ycloud.com/v2/whatsapp/messages", { method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey }, body: JSON.stringify({ from, to: `+${input.to.replace(/^\+/, "")}`, type: "video", video: { ...ref, ...(input.caption ? { caption: input.caption } : {}) } }), signal: AbortSignal.timeout(20000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`YCloud rechazó el video (HTTP ${response.status}, código ${String(payload?.error?.code ?? "desconocido")}).`);
  const id = typeof payload.id === "string" ? payload.id : typeof payload.whatsappMessage?.id === "string" ? payload.whatsappMessage.id : null;
  if (!id) throw new Error("YCloud no devolvió un identificador de video.");
  return { id, payload };
}
