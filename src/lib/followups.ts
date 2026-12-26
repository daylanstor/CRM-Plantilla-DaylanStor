import { db } from "@/lib/database";
import { isAiTestPhone, isExplicitTestPhone } from "@/lib/ai";
import { FREE_ENTRY_DAYS } from "@/lib/whatsapp-pricing";
import { checkFreeSend } from "@/lib/free-send";
import { persistOutboundMessage } from "@/lib/conversations";
import { isYcloudTemplateApproved, sendYcloudImage, sendYcloudTemplate, sendYcloudText } from "@/lib/ycloud";
import { seenRompevistosActive } from "@/lib/rompevistos";
import { dueFollowupStep, isQuietHourLima, promoText, shortProductName } from "@/lib/followup-steps";

let lastRun = 0;

// Primera imagen aún no enviada en el chat (con conversationId null no se revisa: sirve para repetir una si ya se usaron todas).
async function unsentImage(conversationId: string | null, images: string[]) {
  const appUrl = (process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
  for (const path of images.filter(Boolean)) {
    const used = conversationId === null ? [] : await db()`SELECT 1 FROM messages WHERE conversation_id=${conversationId} AND sender='AI' AND content_type='image'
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
  // Los rompevistos "Cliente dejó en visto" reemplazan este seguimiento fijo mientras estén activos.
  if (await seenRompevistosActive()) return 0;
  // Candidatos: IA activa, el cliente escribió en las últimas 49 h, el último mensaje del chat es nuestro
  // (el cliente no respondió) y no hay una respuesta de IA en curso.
  const candidates = await db()`SELECT conversation.id::text AS id, contact.whatsapp_phone AS phone,
      conversation.last_inbound_at AS "lastInbound", conversation.interest_product AS product,
      (SELECT followup_images FROM knowledge_entries WHERE status='APPROVED' AND title=conversation.interest_product LIMIT 1) AS images,
      conversation.entry_source AS source, conversation.referral_at AS "referralAt",
      COALESCE((SELECT niche FROM knowledge_entries WHERE status='APPROVED' AND title=conversation.interest_product LIMIT 1), conversation.niche) AS niche,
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
    // Público: solo clientes que llegaron por un anuncio de Meta y siguen dentro de su ventana de 7 días
    // (ahí las plantillas son gratis). El número de prueba explícito se incluye para poder probar.
    const referralAt = row.referralAt ? new Date(row.referralAt).getTime() : 0;
    const fromAd = String(row.source) === "META_AD" && Date.now() - referralAt < FREE_ENTRY_DAYS * 86_400_000;
    if (!fromAd && !isExplicitTestPhone(String(row.phone))) continue;
    const lastInbound = new Date(row.lastInbound);
    const minutes = (Date.now() - lastInbound.getTime()) / 60_000;
    const niche = row.niche ? String(row.niche) : null;
    const next = dueFollowupStep(minutes, Number(row.step), niche);
    if (!next) continue;
    // Promociones: solo salen si Meta ya aprobó esa plantilla (se consulta a YCloud) y no se apagaron con
    // FOLLOWUP_PROMOS_ENABLED=false. Si aún no está aprobada, se salta sin consumir el paso.
    if (next.template && (process.env.FOLLOWUP_PROMOS_ENABLED === "false"
      || !(await isYcloudTemplateApproved(next.template, process.env.FOLLOWUP_TEMPLATE_LANGUAGE || "es", String(row.phone))))) continue;
    // Solo si es gratis (ventana de anuncio o dentro de las 24 h con mensajes gratis disponibles); si no, se espera.
    if (process.env.ONLY_FREE_MESSAGES !== "false" && !(await checkFreeSend(String(row.id), next.template ? "template" : "service")).free) continue;
    // Se reserva el paso antes de enviar para que nunca salga dos veces.
    const claimed = await db()`UPDATE conversations SET followup_anchor=last_inbound_at, followup_step=${next.step}
      WHERE id=${row.id} AND last_inbound_at=${lastInbound.toISOString()}::timestamptz AND automation_mode='AI'
        AND (followup_anchor IS DISTINCT FROM last_inbound_at OR followup_step < ${next.step}) RETURNING id`;
    if (!claimed.length) continue;
    const product = shortProductName(row.product ? String(row.product) : null);
    const images = Array.isArray(row.images) ? row.images.map(String).filter(Boolean) : [];
    if (next.template) {
      // Tipo 2 (promociones): plantilla aprobada por Meta.
      try {
        const image = await unsentImage(String(row.id), images) ?? await unsentImage(null, images.slice(0, 1));
        const message = await sendYcloudTemplate({ to: String(row.phone), name: next.template, language: process.env.FOLLOWUP_TEMPLATE_LANGUAGE || "es",
          imageLink: image?.link, bodyParams: [product] });
        const body = promoText(next.template, product);
        await persistOutboundMessage({ conversationId: String(row.id), ycloudMessageId: message.id, body, sender: "AI",
          contentType: image ? "image" : "text", mediaUrl: image?.path ?? null, payload: message.payload });
        await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
          VALUES (${row.id},'AUTO_FOLLOWUP',${JSON.stringify({ step: next.step, afterMinutes: next.afterMinutes, template: next.template })}::jsonb,'Asistente IA')`;
        sent++;
      } catch (error) {
        console.error("[followup] No se pudo enviar la promoción:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido");
      }
      continue;
    }
    if (!next.text) continue;
    const body = next.text(product, niche);
    try {
      // Pasos con imagen: la primera imagen de seguimiento que aún no se envió en este chat, con el mensaje como texto.
      const image = next.withImage ? await unsentImage(String(row.id), images) : null;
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
