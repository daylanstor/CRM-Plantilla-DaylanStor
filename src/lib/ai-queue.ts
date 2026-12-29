import { db } from "@/lib/database";
import { createGeminiReply, isAiTestPhone } from "@/lib/ai";
import { persistAiUsage, persistOutboundMessage, recordAgentMilestones } from "@/lib/conversations";
import { keepYcloudTyping, sendYcloudImage, sendYcloudText, sendYcloudVideo } from "@/lib/ycloud";
import { asksToResend } from "@/lib/product-intent";
import { checkFreeSend } from "@/lib/free-send";
import { escalationFollowup } from "@/lib/escalation-followup";
import { isCancellation, mentionsMedia, pickClosing } from "@/lib/reply-guards";
import { agencyOfferStep, offerForNewOrder } from "@/lib/agency-offer";
import { forgetMediaId } from "@/lib/ycloud";
import { isFreshCommercialIntent, isIndependentQuestion } from "@/lib/agent-context";
import { attachLocationToLimaOrder, registerProvincePaymentProof, tryRegisterLimaOrder } from "@/lib/lima-order";
import { notifyPaymentProof } from "@/lib/telegram";
import { nextShowcase } from "@/lib/showcase";
import { flowMedia } from "@/lib/seller-flow";
import { notify } from "@/lib/push";
import { promosAllowed } from "@/lib/followup-steps";

export const UNSUPPORTED_TEXT = "(El cliente escribió desde WhatsApp con un mensaje que no se puede leer. Salúdalo y preséntale lo que vendemos.)";

type ClaimedJob = { conversationId: string; generation: number; handledThrough: string };

async function claimJob(): Promise<ClaimedJob | null> {
  return db().begin(async (tx) => {
    const rows = await tx`SELECT conversation_id AS "conversationId", generation, handled_through AS "handledThrough"
      FROM ai_response_jobs WHERE
      (status='PENDING' AND due_at <= now()) OR
      (status='PROCESSING' AND claimed_at < now() - interval '2 minutes')
      ORDER BY due_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!rows.length) return null;
    const job = rows[0];
    await tx`UPDATE ai_response_jobs SET status='PROCESSING', claimed_at=now(), attempts=attempts+1, updated_at=now()
      WHERE conversation_id=${job.conversationId}`;
    return { conversationId: String(job.conversationId), generation: Number(job.generation), handledThrough: new Date(job.handledThrough).toISOString() };
  });
}

async function stillCurrent(job: ClaimedJob) {
  const rows = await db()`SELECT job.generation, job.status, conversation.automation_mode AS mode,
    contact.whatsapp_phone AS phone, conversation.business_phone AS "businessPhone" FROM ai_response_jobs job
    JOIN conversations conversation ON conversation.id=job.conversation_id
    JOIN contacts contact ON contact.id=conversation.contact_id WHERE job.conversation_id=${job.conversationId}`;
  return rows[0] && Number(rows[0].generation) === job.generation && rows[0].status === "PROCESSING" &&
    ["AI", "ESCALATED"].includes(String(rows[0].mode)) && isAiTestPhone(String(rows[0].phone))
      ? { phone: String(rows[0].phone), mode: String(rows[0].mode), businessPhone: rows[0].businessPhone ? String(rows[0].businessPhone) : null } : null;
}

// Espera (como máximo maxMs) a que WhatsApp confirme la entrega o el fallo de un mensaje enviado.
async function waitForDelivery(ycloudId: string, maxMs: number) {
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    const rows = await db()`SELECT status FROM messages WHERE ycloud_message_id=${ycloudId} LIMIT 1`;
    const status = String(rows[0]?.status ?? "");
    if (["DELIVERED", "READ", "FAILED"].includes(status)) return status;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return "TIMEOUT";
}

/** Separa la última pregunta del mensaje (desde el inicio de su oración) para mandarla después de la foto. */
export function splitLastQuestion(message: string): { text: string; question: string } | null {
  const q = message.lastIndexOf("¿");
  if (q < 0 || !message.slice(q).includes("?")) return null;
  const before = message.slice(0, q);
  const stops = [...before.matchAll(/[.!?…\n]|\p{Extended_Pictographic}/gu)];
  const cut = stops.length ? (stops[stops.length - 1].index ?? 0) + stops[stops.length - 1][0].length : 0;
  const text = message.slice(0, cut).trim(), question = message.slice(cut).trim();
  return text.length > 20 && question.length > 3 ? { text, question } : null;
}

async function finish(job: ClaimedJob, lastInbound: Date) {
  await db()`UPDATE ai_response_jobs SET status='IDLE', claimed_at=NULL, handled_through=${lastInbound.toISOString()},
    last_error=NULL, updated_at=now() WHERE conversation_id=${job.conversationId} AND generation=${job.generation} AND status='PROCESSING'`;
}

async function handoffToAdvisor(job: ClaimedJob, lastInbound: Date, reason: "COMPLAINT" | "UNANSWERED" | "AUDIO_UNCLEAR" | "PROCESSING_ERROR" | "ORDER_CANCEL") {
  const notes = {
    ORDER_CANCEL: "El cliente quiere cancelar su pedido: confirmar con él y anular el pedido en el CRM.",
    COMPLAINT: "Reclamo del cliente: revisar la conversación y responder por este chat.",
    UNANSWERED: "Consulta sin información aprobada: un asesor debe confirmar y responder por este chat.",
    AUDIO_UNCLEAR: "Audio no comprendido tras un nuevo intento: revisar y contactar al cliente.",
    PROCESSING_ERROR: "La IA no pudo procesar el mensaje tras varios intentos: revisar y responder al cliente.",
  };
  const ok = await db().begin(async (tx) => {
    const updated = await tx`UPDATE conversations SET automation_mode='ESCALATED', inbox_state='PENDING_REPLY', updated_at=now()
      WHERE id=${job.conversationId} AND automation_mode='AI' RETURNING id`;
    if (!updated.length) return false;
    await tx`UPDATE ai_response_jobs SET generation=generation+1, status='IDLE', claimed_at=NULL,
      handled_through=GREATEST(handled_through,${lastInbound.toISOString()}::timestamptz), updated_at=now()
      WHERE conversation_id=${job.conversationId} AND generation=${job.generation}`;
    await tx`INSERT INTO follow_up_tasks(conversation_id,due_at,priority,note)
      VALUES (${job.conversationId},now(),'HIGH',${notes[reason]})`;
    await tx`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
      VALUES (${job.conversationId},'AI_HANDOFF',${JSON.stringify({ reason })}::jsonb,'Asistente IA')`;
    return true;
  });
  if (ok) notify("ADVISOR", { title: "🙋 {cliente} necesita un asesor", body: notes[reason] }, job.conversationId);
  return ok;
}

export async function processNextAiJob() {
  const job = await claimJob();
  if (!job) return false;
  let sentAny = false;
  let handledAt: Date | null = null;
  let imageError: string | null = null;
  let stopTyping: (() => void) | null = null;
  try {
    const current = await stillCurrent(job);
    if (!current) { await finish(job, new Date(job.handledThrough)); return true; }
    const phone = current.phone;
    const inbound = await db()`SELECT id::text AS id, ycloud_message_id AS "ycloudId", body, content_type AS "contentType", media_url AS "mediaUrl",
      provider_payload AS "providerPayload", created_at AS "createdAt" FROM messages
      WHERE conversation_id=${job.conversationId} AND direction='INBOUND' AND created_at > ${job.handledThrough}::timestamptz
      ORDER BY created_at ASC, id ASC LIMIT 21`;
    if (!inbound.length) { await finish(job, new Date(job.handledThrough)); return true; }
    const hasMore = inbound.length > 20;
    if (hasMore) inbound.pop();
    const latest = inbound[inbound.length - 1];
    const lastInbound = new Date(latest.createdAt);
    handledAt = lastInbound;
    // Solo se responde si el envío es gratis; si tendría costo, el chat queda pendiente para un asesor.
    if (process.env.ONLY_FREE_MESSAGES !== "false") {
      const cost = await checkFreeSend(job.conversationId, "service");
      if (!cost.free) {
        await finish(job, lastInbound);
        await db()`UPDATE conversations SET inbox_state='PENDING_REPLY', updated_at=now() WHERE id=${job.conversationId}`;
        await db()`UPDATE ai_response_jobs SET last_error=${`No enviado: ${cost.reason}`.slice(0, 300)} WHERE conversation_id=${job.conversationId}`;
        await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
          VALUES (${job.conversationId},'AI_SKIPPED_COST',${JSON.stringify({ reason: cost.reason })}::jsonb,'Asistente IA')`;
        return true;
      }
    }
    // "Escribiendo…" en el WhatsApp del cliente hasta que salga la respuesta.
    if (latest.ycloudId) stopTyping = keepYcloudTyping(String(latest.ycloudId), current.businessPhone);
    // Un mensaje "no soportado" (p. ej. botones de anuncios nuevos) no trae texto: se trata como un saludo.
    const batch = inbound.map((item) => String(item.contentType) === "unsupported" ? UNSUPPORTED_TEXT : String(item.body ?? "")).join("\n");
    const catalogTitles = current.mode === "ESCALATED" ? await db()`SELECT title FROM knowledge_entries WHERE status='APPROVED' AND category='PRODUCTO'` : [];
    const hasIncomingMedia = inbound.some((item) => ["audio", "image"].includes(String(item.contentType)));
    const newCommercialTopic = current.mode === "ESCALATED" &&
      (hasIncomingMedia || isFreshCommercialIntent(batch, catalogTitles.map((item) => String(item.title))) || isIndependentQuestion(batch));
    if (current.mode === "ESCALATED" && !newCommercialTopic) {
      const previous = await db()`SELECT body FROM messages WHERE conversation_id=${job.conversationId}
        AND sender='AI' AND content_type='text' ORDER BY created_at DESC LIMIT 10`;
      const previousReply = String(previous[0]?.body ?? "");
      const complaint = previous.some((item) => /reclamo/i.test(String(item.body ?? "")));
      const body = escalationFollowup(batch, previous.some((item) => /número de pedido/i.test(String(item.body ?? ""))), previousReply, complaint);
      if (body && (await stillCurrent(job))?.mode === "ESCALATED") {
        const sent = await sendYcloudText({ to: phone, body });
        sentAny = true;
        await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body, sender: "AI", payload: sent.payload });
      }
      await finish(job, lastInbound);
      if (hasMore) await db()`UPDATE ai_response_jobs SET status='PENDING', due_at=now()+interval '2 seconds', updated_at=now()
        WHERE conversation_id=${job.conversationId} AND generation=${job.generation} AND status='IDLE'`;
      return true;
    }
    // El cliente se echa para atrás ("no voy a poder comprarlo"): se responde con amabilidad y, si tenía pedido abierto,
    // se pasa al asesor para anularlo (la IA no anula pedidos sola). No se le insiste ni se le pregunta el color.
    if (current.mode === "AI" && isCancellation(batch)) {
      const open = await db()`SELECT id FROM sales_orders WHERE conversation_id=${job.conversationId} AND status='PENDING' LIMIT 1`;
      const body = open.length
        ? "Entendido, no te preocupes 💛 Ya le aviso al asesor para anular tu pedido. ¡Gracias por avisarnos! Si más adelante te animas, aquí estaremos 😊"
        : "¡No te preocupes! 💛 Gracias por tu tiempo. Si más adelante te animas, aquí estaré para ayudarte 😊";
      if (await stillCurrent(job)) {
        const sent = await sendYcloudText({ to: phone, body });
        sentAny = true;
        await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body, sender: "AI", payload: sent.payload });
      }
      if (open.length) {
        await db()`INSERT INTO tags (name, color) VALUES ('Quiere cancelar', '#c0392b') ON CONFLICT (name) DO NOTHING`;
        await db()`INSERT INTO conversation_tags (conversation_id, tag_id) SELECT ${job.conversationId}, id FROM tags WHERE name='Quiere cancelar' ON CONFLICT DO NOTHING`;
        if (!await handoffToAdvisor(job, lastInbound, "ORDER_CANCEL")) await finish(job, lastInbound);
      } else await finish(job, lastInbound);
      return true;
    }
    // Provincia: apenas el cliente dice su ciudad (o deja el adelanto sin agencia exacta), se le muestran las agencias Shalom
    // de ahí para que elija con un número. La elección queda en el pedido.
    if (current.mode === "AI" && !inbound.some((item) => ["image", "audio", "location"].includes(String(item.contentType)))) {
      let body: string | null = null;
      try {
        const recentAi = await db()`SELECT body FROM messages WHERE conversation_id=${job.conversationId} AND sender='AI' AND content_type='text' ORDER BY created_at DESC LIMIT 2`;
        body = await agencyOfferStep(job.conversationId, batch, recentAi.map((m) => String(m.body ?? "")).join(" "));
      } catch (error) { console.error("[agency-offer]", error instanceof Error ? error.message.slice(0, 200) : "error"); }
      if (body) {
        if (await stillCurrent(job)) {
          const sent = await sendYcloudText({ to: phone, body });
          sentAny = true;
          await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body, sender: "AI", payload: sent.payload });
        }
        await finish(job, lastInbound);
        return true;
      }
    }
    // Ubicación compartida después de un pedido de Lima: se guarda para el motorizado y se agradece.
    const locationMessage = [...inbound].reverse().find((item) => String(item.contentType) === "location");
    const locationUrl = String(locationMessage?.body ?? "").match(/https:\/\/maps\.google\.com\/\?q=[-\d.,]+/)?.[0];
    if (current.mode === "AI" && locationUrl && await attachLocationToLimaOrder(job.conversationId, locationUrl)) {
      if (await stillCurrent(job)) {
        const body = "¡Gracias! 📍 Ya registramos tu ubicación para el motorizado 🛵 Te llamará cuando esté en ruta, entre las 11:00 a. m. y las 6:00 p. m. 💛";
        const sent = await sendYcloudText({ to: phone, body });
        sentAny = true;
        await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body, sender: "AI", payload: sent.payload });
      }
      await finish(job, lastInbound);
      return true;
    }
    // Captura de pago de un pedido de provincia: se marca para que el asesor la valide y se agradece (sin confirmar el pago).
    if (current.mode === "AI" && inbound.some((item) => String(item.contentType) === "image")) {
      let thanks: string | null = null;
      try { thanks = await registerProvincePaymentProof(job.conversationId); if (thanks) { void notifyPaymentProof(job.conversationId); notify("PAYMENT", { title: "💸 Comprobante de pago · {cliente}", body: "Mandó su captura del Yape: revísala y confírmala.", url: "/pedidos" }, job.conversationId); } }
      catch (error) { console.error("[province-order] No se pudo registrar la captura:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido"); }
      if (thanks) {
        if (await stillCurrent(job)) {
          const sent = await sendYcloudText({ to: phone, body: thanks });
          sentAny = true;
          await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body: thanks, sender: "AI", payload: sent.payload });
        }
        await finish(job, lastInbound);
        return true;
      }
    }
    // Pedido de Lima contra entrega o de provincia por Shalom: si ya están los datos y el cliente confirmó, se registra y se envía el voucher.
    if (current.mode === "AI" && !hasIncomingMedia) {
      let order: Awaited<ReturnType<typeof tryRegisterLimaOrder>> = null;
      try { order = await tryRegisterLimaOrder({ conversationId: job.conversationId, batch }); }
      catch (error) { console.error("[lima-order] No se pudo revisar el pedido:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido"); }
      if (order) {
        await persistAiUsage({ conversationId: job.conversationId, model: order.model, inputTokens: order.inputTokens, outputTokens: order.outputTokens });
        if (await stillCurrent(job)) {
          const sent = await sendYcloudText({ to: phone, body: order.voucher });
          sentAny = true;
          await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body: order.voucher, sender: "AI", payload: sent.payload });
          // Provincia sin agencia exacta: justo después del resumen se le muestran las agencias para que elija.
          const offer = await offerForNewOrder(job.conversationId).catch(() => null);
          if (offer && await stillCurrent(job)) {
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const more = await sendYcloudText({ to: phone, body: offer });
            await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: more.id, body: offer, sender: "AI", payload: more.payload });
          }
        }
        await finish(job, lastInbound);
        return true;
      }
    }
    const media = inbound.filter((item) => ["audio", "image"].includes(String(item.contentType))).slice(-2)
      .map((item) => ({ id: String(item.id), url: String(item.mediaUrl ?? ""), type: String(item.contentType), mimeType: String(item.providerPayload?.whatsappInboundMessage?.[item.contentType]?.mime_type ?? "") }));
    // "¿Esto tienes?" puede llegar después de la foto, en un lote distinto.
    if (!media.some((item) => item.type === "image") && /\b(esto tienes|tienen esto|esta foto|esta imagen|este producto)\b/i.test(batch)) {
      const previousImage = await db()`SELECT media_url AS "mediaUrl", provider_payload AS "providerPayload" FROM messages
        WHERE conversation_id=${job.conversationId} AND direction='INBOUND' AND content_type='image'
          AND created_at > now()-interval '10 minutes' ORDER BY created_at DESC LIMIT 1`;
      if (previousImage[0]) media.push({ id: "", url: String(previousImage[0].mediaUrl ?? ""), type: "image",
        mimeType: String(previousImage[0].providerPayload?.whatsappInboundMessage?.image?.mime_type ?? "") });
    }
    const priorAi = await db()`SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id=${job.conversationId} AND sender='AI'`;
    const reply = await createGeminiReply({ customerMessage: batch, conversationId: job.conversationId,
      media, firstReply: Number(priorAi[0].count) === 0, serviceCaseOpen: current.mode === "ESCALATED" });
    if (reply.usedModel) await persistAiUsage({ conversationId: job.conversationId, model: reply.model, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens });
    if (!await stillCurrent(job)) return true;
    if (reply.interestProduct || reply.purchaseIntent) await recordAgentMilestones({ conversationId: job.conversationId,
      sourceMessageId: String(latest.id), interestProduct: reply.interestProduct, purchaseIntent: reply.purchaseIntent });
    if (reply.handoffReason) {
      if (current.mode === "AI" && !await handoffToAdvisor(job, lastInbound, reply.handoffReason)) return true;
      const body = reply.messages.join(" ").trim();
      const sent = await sendYcloudText({ to: phone, body });
      sentAny = true;
      await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body, sender: "AI", payload: sent.payload });
      if (current.mode === "ESCALATED") await finish(job, lastInbound);
      return true;
    }
    if (reply.imageRequested || reply.videoRequested) {
      if (!await stillCurrent(job)) return true;
      // Mismo flujo para foto o video del producto: texto, archivo y pregunta de cierre.
      const isVideo = Boolean(reply.videoRequested);
      const isColors = !isVideo && Boolean(reply.colorsRequested);
      const kind = isVideo ? "video" : "image";
      const label = isVideo ? "Video" : isColors ? "Colores" : "Imagen";
      const column = isVideo ? "video_url" : isColors ? "colors_url" : "media_url";
      const sendMedia = isVideo ? sendYcloudVideo : sendYcloudImage;
      const products = reply.productTitle ? await db()`SELECT ${db()(column)} AS "mediaUrl" FROM knowledge_entries
        WHERE status='APPROVED' AND title=${reply.productTitle} AND ${db()(column)} IS NOT NULL LIMIT 1` : [];
      const mediaUrl = String(products[0]?.mediaUrl ?? "");
      // Cada foto o video se envía una sola vez por conversación, salvo que el cliente pida que se reenvíe.
      // Cuenta como enviado solo si WhatsApp confirmó la entrega (o se mandó hace segundos y aún no hay respuesta).
      // Así nunca se dice "te la compartí más arriba" de una foto que no llegó.
      const alreadySent = mediaUrl ? await db()`SELECT status FROM messages WHERE conversation_id=${job.conversationId}
        AND sender='AI' AND content_type=${kind} AND media_url=${mediaUrl}
        AND (status IN ('DELIVERED','READ') OR (status IS DISTINCT FROM 'FAILED' AND created_at > now() - interval '90 seconds'))
        ORDER BY created_at DESC LIMIT 1` : [];
      const sendImage = !alreadySent.length || asksToResend(batch);
      const confirmedBefore = ["DELIVERED", "READ"].includes(String(alreadySent[0]?.status ?? ""));
      // El recordatorio "más arriba" solo cuando el cliente habla de la foto o el video, no en cada respuesta.
      const skippedRepeat = Boolean(mediaUrl) && !sendImage && confirmedBefore && mentionsMedia(batch);
      // Si los colores ya se enviaron, no se anuncian de nuevo: solo va la pregunta de cierre.
      let detail = isColors && !sendImage ? "" : reply.messages.join(" ").trim();
      // Otras tiendas (no juguetes, p. ej. el jabón): la pregunta de la IA (sobre la piel, el dolor) va DESPUÉS de la foto,
      // en lugar del cierre genérico. Juguetes queda exactamente como estaba.
      const [chatRow] = await db()`SELECT niche FROM conversations WHERE id=${job.conversationId}`;
      const otherStore = !promosAllowed(chatRow?.niche ? String(chatRow.niche) : null);
      let ownQuestion = "";
      if (otherStore && detail) {
        const split = splitLastQuestion(detail);
        if (split) { detail = split.text; ownQuestion = split.question; }
      }
      if (detail && await stillCurrent(job)) {
        const sent = await sendYcloudText({ to: phone, body: detail });
        sentAny = true;
        await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body: detail, sender: "AI", payload: sent.payload });
      }
      if (sendImage) await new Promise((resolve) => setTimeout(resolve, 1200));
      if (sendImage && !mediaUrl) imageError = isVideo ? "No se encontró un video aprobado para el producto solicitado." : "No se encontró una imagen aprobada para el producto solicitado.";
      else if (sendImage && await stillCurrent(job)) {
          let outbound: Awaited<ReturnType<typeof sendYcloudImage>> | null = null;
          try {
            const appUrl = (process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
            const link = new URL(mediaUrl, appUrl ? `${appUrl}/` : undefined);
            if (link.protocol !== "https:") throw new Error(`${label} requiere una URL pública HTTPS.`);
            if (mediaUrl.startsWith("/")) {
              const check = await fetch(link, { method: "HEAD", signal: AbortSignal.timeout(8000) });
              if (!check.ok || !check.headers.get("content-type")?.startsWith(`${kind}/`))
                throw new Error(`${label} pública no disponible (HTTP ${check.status}).`);
            }
            outbound = await sendMedia({ to: phone, link: link.toString(), caption: isColors ? `Colores disponibles · ${reply.productTitle}` : reply.productTitle ?? undefined });
          } catch (error) {
            imageError = error instanceof Error ? error.message : "No se pudo enviar la imagen.";
          }
          if (outbound) {
            sentAny = true;
            await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: outbound.id,
              body: `${label} de ${reply.productTitle}`, sender: "AI", contentType: kind, mediaUrl, payload: outbound.payload });
            // La foto o el video tardan más que el texto en entregarse: se espera su entrega antes de seguir para que el cliente la reciba en orden.
            let imageStatus = await waitForDelivery(outbound.id, isVideo ? 45000 : 25000);
            if (imageStatus === "FAILED" && await stillCurrent(job)) {
              // Si falló, se reintenta una vez por el otro camino (enlace) y se renueva la copia subida a WhatsApp.
              const retryLink = new URL(mediaUrl, `${(process.env.APP_BASE_URL ?? "").replace(/\/$/, "")}/`).toString();
              await forgetMediaId(retryLink);
              try {
                const retry = await sendMedia({ to: phone, link: retryLink, byLink: true, caption: reply.productTitle ?? undefined });
                await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: retry.id,
                  body: `${label} de ${reply.productTitle}`, sender: "AI", contentType: kind, mediaUrl, payload: retry.payload });
                imageStatus = await waitForDelivery(retry.id, 20000);
              } catch { /* Se informa abajo con el cierre de error. */ }
              if (imageStatus === "FAILED") imageError = `WhatsApp no pudo descargar ${isVideo ? "el video" : "la imagen"} (reintentado una vez).`;
            }
          }
      }
      // Cierre suave y sin repetir la misma pregunta de cantidad/distrito.
      const recentAi = await db()`SELECT body FROM messages WHERE conversation_id=${job.conversationId}
        AND sender='AI' AND content_type='text' ORDER BY created_at DESC LIMIT 8`;
      // Solo se ofrecen "otros productos" si de verdad hay más de uno aprobado.
      const approvedProducts = await db()`SELECT COUNT(*)::int AS count FROM knowledge_entries WHERE status='APPROVED' AND category='PRODUCTO'`;
      const askedQuantity =recentAi.some((item) => /cu[aá]ntos|en qu[eé] distrito/i.test(String(item.body ?? "")));
      // Si el archivo ya estaba en el chat, se le recuerda al cliente en vez de reenviarlo.
      const reminder = skippedRepeat && !imageError
        ? `${isVideo ? "El video te lo compartí" : isColors ? "La imagen de colores te la compartí" : "La foto te la compartí"} más arriba en el chat 👆 ` : "";
      const closing = otherStore && !imageError && !isColors
        ? reminder + (ownQuestion || (reply.purchaseIntent ? "¡Perfecto! 💛 ¿Qué promo te llevas y en qué distrito o ciudad estás? 📦" : "Cuéntame un poquito 😊 ¿qué es lo que más te gustaría mejorar de tu piel?"))
        : reminder + (imageError
        ? `No pude adjuntar ${isVideo ? "el video" : "la imagen"} ahora 🙏 ¿Quieres que un asesor te ayude?`
        : reply.purchaseIntent
          ? isColors ? "¿Qué color te gustaría? 😊 Y cuéntame si eres de Lima o de provincia para coordinar la entrega 📦"
          : (askedQuantity ? "¿Quieres que un asesor te confirme disponibilidad y entrega? 😊" : "¡Perfecto! 💛 Para avanzar, cuéntame: ¿cuántos quieres y en qué distrito te encuentras? Un asesor confirmará disponibilidad, pago y entrega 📦")
          : isColors ? "¿Qué color te gusta más? 😊 Si te animas, te ayudo con tu pedido 💛"
          : pickClosing([
            Number(approvedProducts[0]?.count ?? 0) > 1
              ? "¿Qué te parece? 😊 Si quieres, te cuento de otros productos o te ayudo con tu pedido cuando gustes 💛"
              : "¿Qué te parece? 😊 Si te animas, te ayudo con tu pedido cuando gustes 💛",
            "¿Te gustaría pedirlo? 😊 Cuéntame en qué distrito o ciudad estás y lo coordinamos 🛵",
            "¿Tienes alguna otra duda? 😊 Con gusto te ayudo 💛",
            "Si te animas, te ayudo a hacer tu pedido ahora mismo 😊 ¿Eres de Lima o de provincia?",
          ], recentAi.map((item) => String(item.body ?? ""))));
      if (await stillCurrent(job)) {
        if (sendImage) await new Promise((resolve) => setTimeout(resolve, 1200));
        const sent = await sendYcloudText({ to: phone, body: closing });
        sentAny = true;
        await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body: closing, sender: "AI", payload: sent.payload });
      }
    } else {
      const previous = await db()`SELECT body, created_at AS "createdAt" FROM messages WHERE conversation_id=${job.conversationId} AND sender='AI'
        AND content_type='text' ORDER BY created_at DESC LIMIT 1`;
      let candidate = reply.messages.join(" ").trim();
      // Otras tiendas (jabón): la pregunta va después de la foto o el video de la presentación, no tapada por ellos.
      const [nicheRow] = await db()`SELECT niche FROM conversations WHERE id=${job.conversationId}`;
      const split = !promosAllowed(nicheRow?.niche ? String(nicheRow.niche) : null) ? splitLastQuestion(candidate) : null;
      const fullCandidate = candidate;
      if (split) candidate = split.text;
      const previousAt = new Date(previous[0]?.createdAt ?? 0);
      const repeatedRecently = [candidate, fullCandidate].includes(String(previous[0]?.body ?? "").trim()) && Date.now() - previousAt.getTime() < 5 * 60_000;
      if (candidate && previousAt < lastInbound && !repeatedRecently && await stillCurrent(job)) {
        const sent = await sendYcloudText({ to: phone, body: candidate });
        sentAny = true;
        await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body: candidate, sender: "AI", payload: sent.payload });
        // Presentación visual: en los primeros mensajes la explicación va acompañada de una foto o el video del producto.
        try { await sendShowcase(job, phone, reply, batch, Number(priorAi[0].count)); }
        catch (error) { console.error("[showcase] No se pudo adjuntar:", error instanceof Error ? error.message.slice(0, 200) : "error"); }
        if (split && await stillCurrent(job)) {
          const q = await sendYcloudText({ to: phone, body: split.question });
          await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: q.id, body: split.question, sender: "AI", payload: q.payload });
        }
      }
    }
    await finish(job, lastInbound);
    if (hasMore) await db()`UPDATE ai_response_jobs SET status='PENDING', due_at=now()+interval '2 seconds', updated_at=now()
      WHERE conversation_id=${job.conversationId} AND generation=${job.generation} AND status='IDLE'`;
    if (imageError) await db()`UPDATE ai_response_jobs SET last_error=${imageError.slice(0, 300)}
      WHERE conversation_id=${job.conversationId} AND generation=${job.generation}`;
    if (sentAny) await db()`UPDATE ai_response_jobs SET handled_through=GREATEST(handled_through,${lastInbound.toISOString()}::timestamptz)
      WHERE conversation_id=${job.conversationId} AND generation>${job.generation}`;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Error desconocido";
    const handledIso = handledAt?.toISOString() ?? job.handledThrough;
    const failedJob = await db()`UPDATE ai_response_jobs SET status=CASE WHEN ${sentAny} OR attempts >= 3 THEN 'IDLE' ELSE 'PENDING' END,
      due_at=now()+interval '30 seconds', claimed_at=NULL,
      handled_through=CASE WHEN ${sentAny} THEN GREATEST(handled_through,${handledIso}::timestamptz) ELSE handled_through END,
      last_error=${reason.slice(0, 300)}, updated_at=now()
      WHERE conversation_id=${job.conversationId} AND generation=${job.generation} AND status='PROCESSING'
      RETURNING attempts`;
    if (sentAny && handledAt) await db()`UPDATE ai_response_jobs SET handled_through=GREATEST(handled_through,${handledAt.toISOString()}::timestamptz)
      WHERE conversation_id=${job.conversationId} AND generation>${job.generation}`;
    console.error("[ai-job] Falló la respuesta:", reason.slice(0, 300));
    if (!sentAny && Number(failedJob[0]?.attempts ?? 0) >= 3 && await handoffToAdvisor(job, new Date(handledIso), "PROCESSING_ERROR")) {
      try {
        const rows = await db()`SELECT contact.whatsapp_phone AS phone FROM conversations conversation
          JOIN contacts contact ON contact.id=conversation.contact_id WHERE conversation.id=${job.conversationId}`;
        const fallbackPhone = String(rows[0]?.phone ?? "");
        if (isAiTestPhone(fallbackPhone) && (process.env.ONLY_FREE_MESSAGES === "false" || (await checkFreeSend(job.conversationId, "service")).free)) {
          const body = "No pude procesar tu consulta con seguridad. He señalado este chat para que un asesor te responda. ¿Puedes dejarme algún detalle adicional?";
          const sent = await sendYcloudText({ to: fallbackPhone, body });
          await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body, sender: "AI", payload: sent.payload });
        }
      } catch (handoffError) {
        console.error("[ai-job] No se pudo notificar la derivación:", handoffError instanceof Error ? handoffError.message.slice(0, 200) : "error desconocido");
      }
    }
  } finally {
    stopTyping?.();
  }
  return true;
}

async function sendShowcase(job: ClaimedJob, phone: string, reply: { interestProduct?: string | null; purchaseIntent: boolean }, batch: string, priorAiCount: number) {
  if (process.env.AI_SHOWCASE_ENABLED === "false") return;
  const [memories, sentMedia] = await Promise.all([
    db()`SELECT kind, subject FROM contact_memories WHERE contact_id=(SELECT contact_id FROM conversations WHERE id=${job.conversationId})
      AND kind IN ('PRODUCT_INTEREST','PURCHASE_INTENT') ORDER BY last_seen_at DESC LIMIT 4`,
    db()`SELECT media_url AS "mediaUrl" FROM messages WHERE conversation_id=${job.conversationId} AND sender='AI'
      AND content_type IN ('image','video') AND media_url IS NOT NULL
      AND (status IN ('DELIVERED','READ') OR (status IS DISTINCT FROM 'FAILED' AND created_at > now() - interval '90 seconds'))`,
  ]);
  const title = reply.interestProduct || String(memories.find((m) => m.kind === "PRODUCT_INTEREST")?.subject ?? "");
  if (!title) return;
  const rows = await db()`SELECT media_url AS "mediaUrl", video_url AS "videoUrl", colors_url AS "colorsUrl", followup_images AS "followupImages", niche
    FROM knowledge_entries WHERE status='APPROVED' AND category='PRODUCTO' AND title=${title} LIMIT 1`;
  const sentUrls = sentMedia.map((m) => String(m.mediaUrl));
  // Si el flujo publicado de este producto tiene bloques con foto/video, ellos deciden qué se envía; si no, la presentación de siempre.
  let planned: Awaited<ReturnType<typeof flowMedia>> = null;
  if (rows[0]) {
    const recent = await db()`SELECT direction, body FROM messages WHERE conversation_id=${job.conversationId} AND content_type='text' AND body IS NOT NULL ORDER BY created_at DESC LIMIT 10`;
    const transcript = recent.reverse().map((m) => `${m.direction === "INBOUND" ? "Cliente" : "Vendedor"}: ${String(m.body).slice(0, 300)}`).join("\n");
    planned = await flowMedia(rows[0].niche ? String(rows[0].niche) : null, transcript, { mediaUrl: rows[0].mediaUrl, videoUrl: rows[0].videoUrl, colorsUrl: rows[0].colorsUrl, followupImages: rows[0].followupImages }, sentUrls);
  }
  const item = planned ? planned.item : nextShowcase({ product: rows[0] ? { mediaUrl: rows[0].mediaUrl, videoUrl: rows[0].videoUrl, colorsUrl: rows[0].colorsUrl, followupImages: rows[0].followupImages } : null,
    sentUrls, customerText: batch, aiMessagesSoFar: priorAiCount,
    purchaseStage: reply.purchaseIntent || memories.some((m) => m.kind === "PURCHASE_INTENT") });
  if (!item || !await stillCurrent(job)) return;
  const appUrl = (process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
  const link = new URL(item.url, appUrl ? `${appUrl}/` : undefined);
  if (link.protocol !== "https:") return;
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const send = (byLink: boolean) => item.kind === "video" ? sendYcloudVideo({ to: phone, link: link.toString(), byLink }) : sendYcloudImage({ to: phone, link: link.toString(), byLink });
  const body = `${item.kind === "video" ? "Video" : "Imagen"} de ${title}`;
  const sent = await send(false);
  await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: sent.id, body, sender: "AI", contentType: item.kind, mediaUrl: item.url, payload: sent.payload });
  // Si WhatsApp no pudo entregarla, se reintenta una vez por enlace (antes quedaba sin foto y sin aviso).
  if (await waitForDelivery(sent.id, item.kind === "video" ? 45000 : 25000) === "FAILED" && await stillCurrent(job)) {
    await forgetMediaId(link.toString());
    const retry = await send(true);
    await persistOutboundMessage({ conversationId: job.conversationId, ycloudMessageId: retry.id, body, sender: "AI", contentType: item.kind, mediaUrl: item.url, payload: retry.payload });
  }
}
