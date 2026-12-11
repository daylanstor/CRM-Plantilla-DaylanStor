import { db } from "@/lib/database";
import { isAiTestPhone } from "@/lib/ai";
import { persistOutboundMessage } from "@/lib/conversations";
import { sendYcloudImage, sendYcloudText } from "@/lib/ycloud";
import { dueFollowupStep, isQuietHourLima, shortProductName } from "@/lib/followup-steps";

let lastRun = 0;

async function unsentImage(conversationId: string, images: string[]) {
  const appUrl = (process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
  for (const path of images.filter(Boolean)) {
    const used = await db()`SELECT 1 FROM messages WHERE conversation_id=${conversationId} AND sender='AI' AND content_type='image'
      AND media_url=${path} AND status IS DISTINCT FROM 'FAILED' LIMIT 1`;
    if (used.length) continue;
    try {
      const link = new URL(path, appUrl ? `${appUrl}/` : undefined);
      if (link.protocol === "https:") return { path, link: link.toString() };
    } catch { /* URL inválida: se prueba la siguiente. */ }
  }
  return null;
}

// Envía los seguimientos automáticos que tocan. Se revisa como máximo una vez por minuto.
export async function processFollowups() {
  if (Date.now() - lastRun < 60_000) return 0;
  lastRun = Date.now();
  if (process.env.AUTO_FOLLOWUP_ENABLED === "false" || isQuietHourLima()) return 0;
  // Candidatos: IA activa, el cliente escribió en las últimas 49 h, el último mensaje del chat es nuestro
  // (el cliente no respondió) y no hay una respuesta de IA en curso.
  const candidates = await db()`SELECT conversation.id::text AS id, contact.whatsapp_phone AS phone,
      conversation.last_inbound_at AS "lastInbound", conversation.interest_product AS product,
      (SELECT followup_images FROM knowledge_entries WHERE status='APPROVED' AND title=conversation.interest_product LIMIT 1) AS images,
      CASE WHEN conversation.followup_anchor = conversation.last_inbound_at THEN conversation.followup_step ELSE 0 END AS step
    FROM conversations conversation JOIN contacts contact ON contact.id=conversation.contact_id
    WHERE conversation.automation_mode='AI' AND conversation.lead_level NOT IN ('WON','LOST')
      AND conversation.last_inbound_at > now() - interval '49 hours'
      AND (SELECT direction FROM messages WHERE conversation_id=conversation.id ORDER BY created_at DESC LIMIT 1)='OUTBOUND'
      AND NOT EXISTS (SELECT 1 FROM ai_response_jobs job WHERE job.conversation_id=conversation.id AND job.status IN ('PENDING','PROCESSING'))
    ORDER BY conversation.last_inbound_at ASC LIMIT 25`;
  let sent = 0;
  for (const row of candidates) {
    if (!isAiTestPhone(String(row.phone))) continue;
    const lastInbound = new Date(row.lastInbound);
    const minutes = (Date.now() - lastInbound.getTime()) / 60_000;
    const next = dueFollowupStep(minutes, Number(row.step));
    if (!next) continue;
    // Se reserva el paso antes de enviar para que nunca salga dos veces.
    const claimed = await db()`UPDATE conversations SET followup_anchor=last_inbound_at, followup_step=${next.step}
      WHERE id=${row.id} AND last_inbound_at=${lastInbound.toISOString()}::timestamptz AND automation_mode='AI'
        AND (followup_anchor IS DISTINCT FROM last_inbound_at OR followup_step < ${next.step}) RETURNING id`;
    if (!claimed.length) continue;
    // Tipo 2 (promociones, 24-48 h): requiere plantillas aprobadas por Meta; hasta configurarlas no se envía.
    if (!next.text) continue;
    const body = next.text(shortProductName(row.product ? String(row.product) : null));
    try {
      // Pasos con imagen: la primera imagen de seguimiento que aún no se envió en este chat, con el mensaje como texto.
      const image = next.withImage ? await unsentImage(String(row.id), Array.isArray(row.images) ? row.images.map(String) : []) : null;
      if (image) {
        const message = await sendYcloudImage({ to: String(row.phone), link: image.link, caption: body });
        await persistOutboundMessage({ conversationId: String(row.id), ycloudMessageId: message.id, body, sender: "AI", contentType: "image", mediaUrl: image.path, payload: message.payload });
      } else {
        const message = await sendYcloudText({ to: String(row.phone), body });
        await persistOutboundMessage({ conversationId: String(row.id), ycloudMessageId: message.id, body, sender: "AI", payload: message.payload });
      }
      await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
        VALUES (${row.id},'AUTO_FOLLOWUP',${JSON.stringify({ step: next.step, afterMinutes: next.afterMinutes })}::jsonb,'Asistente IA')`;
      sent++;
    } catch (error) {
      console.error("[followup] No se pudo enviar:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido");
    }
  }
  return sent;
}
