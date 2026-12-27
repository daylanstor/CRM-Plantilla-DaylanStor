import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { markWebhookFailed, markWebhookProcessed, persistBusinessAppMessage, persistInboundMessage, persistOutboundStatus, recordWhatsappPricing, registerWebhookEvent } from "@/lib/conversations";
import { isAiTestPhone, isExplicitTestPhone } from "@/lib/ai";
import { showYcloudTyping } from "@/lib/ycloud";
import { lineForSignature, listLines } from "@/lib/wa-lines";
import { linePhone } from "@/lib/wa-lines-rules";
import { checkFreeSend } from "@/lib/free-send";
import { notify } from "@/lib/push";
import { inboundName, inboundSender } from "@/lib/wa-recipient";
import { isForwarder, saveForward } from "@/lib/reparto-forward";

function validSignature(rawBody: string, header: string, secret: string) {
  const match = /t=(\d+),s=([a-f0-9]+)/i.exec(header);
  if (!match) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${match[1]}.${rawBody}`).digest("hex");
  return expected.length === match[2].length && crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(match[2], "hex"));
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  // Cada cuenta de YCloud firma con su propio secreto: se prueba el de cada número conectado.
  if (!(await listLines()).some((line) => line.webhookSecret)) return NextResponse.json({ error: "Webhook no configurado" }, { status: 503 });
  const signature = request.headers.get("ycloud-signature");
  const line = signature ? await lineForSignature((secret) => validSignature(rawBody, signature, secret)) : null;
  if (!line) return NextResponse.json({ error: "Firma inválida" }, { status: 401 });
  let eventId: string | undefined;
  try {
    const payload = JSON.parse(rawBody) as Record<string, any> & { id?: string; type?: string };
    if (!payload.id || !payload.type) return NextResponse.json({ error: "Evento inválido" }, { status: 400 });
    eventId = payload.id;
    const isNew = await registerWebhookEvent(payload.id, payload.type, payload);
    if (!isNew) return NextResponse.json({ ok: true, duplicate: true });
    if (payload.type === "whatsapp.inbound_message.received") {
      const message = payload.whatsappInboundMessage;
      // Clientes con @usuario llegan sin número: se usa su ID de usuario de WhatsApp (fromUserId).
      const sender = message ? inboundSender(message) : null;
      // Reenvíos para la Hoja de reparto desde tus números autorizados: se guardan como parada, sin chat ni IA.
      if (message?.id && sender && await isForwarder(sender)) await saveForward(sender, message);
      else if (message?.id && sender) {
        const media = ["image", "audio", "video", "document", "sticker"].includes(message.type) ? message[message.type] : null;
        // Ubicación de WhatsApp: se guarda como texto con enlace de Google Maps para el asesor y el motorizado.
        const location = message.type === "location" ? message.location : null;
        const locationUrl = location && Number.isFinite(Number(location.latitude)) && Number.isFinite(Number(location.longitude))
          ? `https://maps.google.com/?q=${Number(location.latitude)},${Number(location.longitude)}` : null;
        const text = message.type === "text" ? message.text?.body
          : locationUrl ? `📍 Ubicación: ${[location.name, location.address].filter(Boolean).join(" · ").slice(0, 200) || "compartida"} ${locationUrl}`
          : media?.caption || `[${message.type === "image" ? "Imagen recibida" : message.type === "audio" ? "Audio recibido" : `${message.type ?? "Archivo"} recibido`}]`;
        if (!text) throw new Error("El mensaje entrante no contiene contenido legible.");
        // Número del negocio al que escribió (para responder desde ese mismo número).
        const businessPhone = linePhone(message.to) || line.phone;
        const saved = await persistInboundMessage({ id: message.id, from: sender, name: inboundName(message.customerProfile), text, contentType: message.type ?? "unknown", mediaUrl: media?.link ?? null, referral: message.referral, to: businessPhone, sentAt: message.sendTime, payload }, isAiTestPhone(message.from),
          // La IA solo atiende chats que llegaron por un anuncio de Meta (el número de prueba explícito siempre, para probar).
          { requireAdSource: process.env.AI_ONLY_META_ADS !== "false" && !isExplicitTestPhone(sender) });
        // Aviso al celular: chat nuevo, o mensaje en un chat que atiende una persona (la IA no responde ahí).
        if (saved.inserted) {
          const preview = String(text).replace(/\s+/g, " ").trim();
          if (saved.created) notify("CHAT", { title: "💬 Chat nuevo · {cliente}", body: preview }, saved.conversationId);
          else if (["HUMAN", "PAUSED", "ESCALATED"].includes(saved.automationMode)) notify("MESSAGE", { title: "✉️ {cliente} te escribió", body: preview }, saved.conversationId);
        }
        // Si la IA va a responder, el cliente ve "escribiendo…" desde ya (no se espera: es solo visual).
        // Si la respuesta no saldría por tener costo, no se muestra "escribiendo…" para no crear expectativa.
        if (saved.aiWillReply) void (async () => {
          const cost = process.env.ONLY_FREE_MESSAGES === "false" ? { free: true } : await checkFreeSend(saved.conversationId, "service").catch(() => ({ free: false }));
          if (cost.free) await showYcloudTyping(message.id, businessPhone);
        })();
      }
    }
    // Mensajes que el negocio envía desde el celular (app WhatsApp Business): se muestran en el chat, sin activar la IA.
    if (payload.type === "whatsapp.smb.message.echoes") {
      const message = payload.whatsappMessage;
      const echoTo = typeof message?.to === "string" && message.to ? message.to : typeof message?.recipient === "string" ? message.recipient : null;
      if (message?.id && echoTo) {
        const media = ["image", "audio", "video", "document", "sticker"].includes(message.type) ? message[message.type] : null;
        const names: Record<string, string> = { image: "Imagen", audio: "Audio", video: "Video", document: "Documento", sticker: "Sticker" };
        const text = message.type === "text" ? message.text?.body : media?.caption || `[${names[message.type] ?? message.type ?? "Mensaje"} enviado desde el celular]`;
        if (text) await persistBusinessAppMessage({ id: message.id, to: echoTo, text, contentType: message.type ?? "text", sentAt: message.sendTime ?? message.createTime, payload });
      }
    }
    if (payload.type === "whatsapp.message.updated") {
      const message = payload.whatsappMessage;
      if (message?.id && ["accepted", "sent", "delivered", "read", "failed"].includes(message.status)) {
        await persistOutboundStatus({ id: message.id, status: message.status, error: message.errorMessage, payload });
        await recordWhatsappPricing(message);
      }
    }
    await markWebhookProcessed(payload.id);
    return NextResponse.json({ ok: true, queued: true });
  } catch (error) {
    if (eventId) await markWebhookFailed(eventId, error instanceof Error ? error.message : "Error desconocido").catch(() => {});
    console.error("[ycloud] No se pudo procesar el webhook", error instanceof Error ? error.message : "error desconocido");
    return NextResponse.json({ error: "No se pudo procesar el evento" }, { status: 500 });
  }
}
