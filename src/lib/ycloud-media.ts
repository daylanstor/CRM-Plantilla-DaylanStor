// Descarga segura de una foto o audio que mandó un cliente por WhatsApp (YCloud). Solo api.ycloud.com, máx. 16 MB.
import { db } from "@/lib/database";
import { fetchYcloudMedia, listLines } from "@/lib/wa-lines";

const MAX_BYTES = 16 * 1024 * 1024;
export type InboundMedia = { bytes: ArrayBuffer; mimeType: string; contentType: string; conversationId: string };

export async function downloadInboundMedia(messageId: string): Promise<InboundMedia | { error: string; status: number }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(messageId)) return { error: "Archivo inválido.", status: 400 };
  const rows = await db()`SELECT media_url AS "mediaUrl", content_type AS "contentType", conversation_id::text AS "conversationId"
    FROM messages WHERE id=${messageId} AND direction='INBOUND' AND content_type IN ('image','audio') LIMIT 1`;
  const record = rows[0];
  if (!record?.mediaUrl) return { error: "Archivo no encontrado.", status: 404 };
  if (!(await listLines()).length) return { error: "Medios no configurados.", status: 503 };
  try {
    const url = new URL(String(record.mediaUrl));
    if (url.protocol !== "https:" || url.hostname !== "api.ycloud.com" || !url.pathname.startsWith("/v2/whatsapp/media/download/"))
      return { error: "Origen de archivo no permitido.", status: 400 };
    const remote = await fetchYcloudMedia(url, String(record.conversationId));
    if (!remote) return { error: "No se pudo cargar el archivo de YCloud.", status: 502 };
    const mimeType = (remote.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const allowed = record.contentType === "image" ? /^image\/(jpeg|png|webp|gif)$/ : /^audio\/(mpeg|mp3|ogg|opus|aac|mp4|webm|amr|wav|x-wav|3gpp)$/;
    if (!remote.ok || !allowed.test(mimeType)) return { error: "No se pudo cargar el archivo de YCloud.", status: 502 };
    if (Number(remote.headers.get("content-length") ?? 0) > MAX_BYTES) return { error: "Archivo demasiado grande.", status: 413 };
    const bytes = await remote.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) return { error: "Archivo demasiado grande.", status: 413 };
    return { bytes, mimeType, contentType: String(record.contentType), conversationId: String(record.conversationId) };
  } catch { return { error: "No se pudo cargar el archivo.", status: 502 }; }
}
