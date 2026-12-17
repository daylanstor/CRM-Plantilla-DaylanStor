import { db } from "@/lib/database";
import { isAiTestPhone, isExplicitTestPhone } from "@/lib/ai";
import { FREE_ENTRY_DAYS } from "@/lib/whatsapp-pricing";
import { checkFreeSend } from "@/lib/free-send";
import { persistOutboundMessage } from "@/lib/conversations";
import { sendYcloudImage, sendYcloudText, sendYcloudVideo } from "@/lib/ycloud";
import { isQuietHourLima, shortProductName } from "@/lib/followup-steps";
import { fillRompevisto, isRvMediaUrl, isVideoUrl, rvSendMode, withVideoLink } from "@/lib/rompevistos-rules";

// Foto propia → imagen; video propio de hasta 16 MB → video en el chat; más pesado → enlace dentro del texto.
async function sendModeFor(media: string): Promise<"image" | "video" | "link"> {
  if (!isRvMediaUrl(media)) return isVideoUrl(media) ? "video" : "image";
  const id = media.slice("/rv-media/".length, "/rv-media/".length + 36);
  const [row] = await db()`SELECT kind, size_bytes AS size FROM rompevistos_media WHERE id=${id}`;
  if (!row) return isVideoUrl(media) ? "video" : "image";
  return rvSendMode(row.kind === "video" ? "video" : "image", Number(row.size));
}

// Envía los rompevistos activos que tocan. Solo mensajes libres dentro de la ventana de 24 h de WhatsApp
// (fuera de ella Meta exige plantillas aprobadas), con las mismas reglas de costo y público que el seguimiento automático.
let lastRun = 0;
const FREE_WINDOW = "23 hours 30 minutes";

export async function processRompevistos() {
  if (Date.now() - lastRun < 60_000) return 0;
  lastRun = Date.now();
  if (process.env.ROMPEVISTOS_ENABLED === "false" || isQuietHourLima()) return 0;
  const active = await db()`SELECT id::text AS id, trigger, delay_minutes AS "delayMinutes", stage, schedule_hour AS "scheduleHour",
      coverage, tag, product, message, media_url AS "mediaUrl" FROM rompevistos WHERE active AND length(trim(message)) > 2 ORDER BY delay_minutes, position`;
  if (!active.length) return 0;
  const limaHour = (new Date().getUTCHours() + 19) % 24;
  const limaDay = new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);
  const appUrl = (process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
  let sent = 0;

  for (const rv of active) {
    if (rv.trigger === "SCHEDULED" && limaHour !== Number(rv.scheduleHour)) continue;
    const delay = Number(rv.delayMinutes);
    // Candidatos y "momento" (anchor) según el activador. Todos dentro de la ventana gratuita de 24 h.
    const rows = await db()`
      WITH last_order AS (
        SELECT DISTINCT ON (conversation_id) conversation_id, payment_method, status, created_at, advance_paid_at, arrived_at
        FROM sales_orders WHERE status <> 'CANCELLED' ORDER BY conversation_id, created_at DESC)
      SELECT conversation.id::text AS id, contact.whatsapp_phone AS phone, contact.display_name AS name,
        conversation.interest_product AS "interestProduct", conversation.entry_source AS source, conversation.referral_at AS "referralAt",
        CASE ${rv.trigger}::text
          WHEN 'SEEN' THEN conversation.last_inbound_at::text
          WHEN 'SCHEDULED' THEN ${limaDay}
          ELSE (CASE ${rv.stage}::text
            WHEN 'ORDER_LIMA' THEN last_order.created_at WHEN 'ORDER_ADVANCE' THEN last_order.created_at
            WHEN 'ORDER_AGENCY' THEN last_order.arrived_at ELSE conversation.lead_level_since END)::text
        END AS anchor
      FROM conversations conversation
      JOIN contacts contact ON contact.id = conversation.contact_id
      LEFT JOIN last_order ON last_order.conversation_id = conversation.id
      WHERE conversation.automation_mode = 'AI'
        AND conversation.last_inbound_at > now() - ${FREE_WINDOW}::interval
        AND NOT EXISTS (SELECT 1 FROM ai_response_jobs job WHERE job.conversation_id = conversation.id AND job.status IN ('PENDING','PROCESSING'))
        AND (${rv.trigger}::text <> 'SEEN' OR (
          (SELECT direction FROM messages WHERE conversation_id = conversation.id ORDER BY created_at DESC LIMIT 1) = 'OUTBOUND'
          AND conversation.lead_level NOT IN ('WON','LOST')
          AND conversation.last_inbound_at <= now() - make_interval(mins => ${delay})))
        AND (${rv.trigger}::text <> 'STAGE' OR (CASE ${rv.stage}::text
          WHEN 'ORDER_LIMA' THEN last_order.status = 'PENDING' AND last_order.payment_method = 'CONTRA_ENTREGA' AND last_order.created_at <= now() - make_interval(mins => ${delay})
          WHEN 'ORDER_ADVANCE' THEN last_order.status = 'PENDING' AND last_order.payment_method = 'ADELANTO_YAPE' AND last_order.advance_paid_at IS NULL AND last_order.created_at <= now() - make_interval(mins => ${delay})
          WHEN 'ORDER_AGENCY' THEN last_order.status = 'PENDING' AND last_order.arrived_at IS NOT NULL AND last_order.arrived_at <= now() - make_interval(mins => ${delay})
          ELSE conversation.lead_level::text = ${rv.stage}::text AND conversation.lead_level_since <= now() - make_interval(mins => ${delay}) END))
        AND (${rv.coverage}::text = 'ALL'
          OR (${rv.coverage}::text = 'LIMA' AND last_order.payment_method = 'CONTRA_ENTREGA')
          OR (${rv.coverage}::text = 'PROVINCIA' AND last_order.payment_method = 'ADELANTO_YAPE'))
        AND (${rv.tag}::text IS NULL OR EXISTS (SELECT 1 FROM conversation_tags ct JOIN tags t ON t.id = ct.tag_id
          WHERE ct.conversation_id = conversation.id AND t.name = ${rv.tag}))
        AND (${rv.product}::text IS NULL OR conversation.interest_product = ${rv.product})
      ORDER BY conversation.last_inbound_at ASC LIMIT 25`;
    for (const row of rows) {
      if (!row.anchor || !isAiTestPhone(String(row.phone))) continue;
      const referralAt = row.referralAt ? new Date(row.referralAt).getTime() : 0;
      const fromAd = String(row.source) === "META_AD" && Date.now() - referralAt < FREE_ENTRY_DAYS * 86_400_000;
      if (!fromAd && !isExplicitTestPhone(String(row.phone))) continue;
      if (process.env.ONLY_FREE_MESSAGES !== "false" && !(await checkFreeSend(String(row.id), "service")).free) continue;
      // Se reserva el envío antes de mandarlo: nunca sale dos veces para el mismo momento.
      const claimed = await db()`INSERT INTO rompevistos_sends (rompevisto_id, conversation_id, anchor)
        VALUES (${rv.id}, ${row.id}, ${String(row.anchor)}) ON CONFLICT DO NOTHING RETURNING id`;
      if (!claimed.length) continue;
      const body = fillRompevisto(String(rv.message), { nombre: row.name ? String(row.name) : null, producto: shortProductName(row.interestProduct ? String(row.interestProduct) : null) });
      try {
        const media = rv.mediaUrl ? String(rv.mediaUrl) : "";
        const link = media ? new URL(media, appUrl ? `${appUrl}/` : undefined).toString() : "";
        const mode = link.startsWith("https://") ? await sendModeFor(media) : null;
        if (mode === "link") {
          const text = withVideoLink(body, link);
          const message = await sendYcloudText({ to: String(row.phone), body: text });
          await persistOutboundMessage({ conversationId: String(row.id), ycloudMessageId: message.id, body: text, sender: "AI", payload: message.payload });
        } else if (mode) {
          const video = mode === "video";
          const message = video ? await sendYcloudVideo({ to: String(row.phone), link, caption: body }) : await sendYcloudImage({ to: String(row.phone), link, caption: body });
          await persistOutboundMessage({ conversationId: String(row.id), ycloudMessageId: message.id, body, sender: "AI", contentType: video ? "video" : "image", mediaUrl: media, payload: message.payload });
        } else {
          const message = await sendYcloudText({ to: String(row.phone), body });
          await persistOutboundMessage({ conversationId: String(row.id), ycloudMessageId: message.id, body, sender: "AI", payload: message.payload });
        }
        await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
          VALUES (${row.id},'ROMPEVISTOS',${JSON.stringify({ rompevistoId: rv.id })}::text::jsonb,'Asistente IA')`;
        sent++;
      } catch (error) {
        console.error("[rompevistos] No se pudo enviar:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido");
      }
    }
  }
  return sent;
}

// Si hay un rompevistos "Cliente dejó en visto" activo, el seguimiento automático fijo se pausa para no escribir dos veces.
export async function seenRompevistosActive() {
  const rows = await db()`SELECT 1 FROM rompevistos WHERE active AND trigger='SEEN' LIMIT 1`;
  return rows.length > 0;
}
