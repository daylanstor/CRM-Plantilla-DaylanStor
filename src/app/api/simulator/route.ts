import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { createGeminiReply, type SandboxHistory } from "@/lib/ai";
import { asksToResend } from "@/lib/product-intent";
import { extractLimaOrder, loadProvincePayment } from "@/lib/lima-order";
import { limaVoucher, mayContainOrderData, provinceVoucher } from "@/lib/lima-order-rules";
import { nextShowcase } from "@/lib/showcase";
import { flowMedia } from "@/lib/seller-flow";
import { promosAllowed } from "@/lib/followup-steps";
import { splitLastQuestion } from "@/lib/ai-queue";
import { detectStage } from "@/lib/seller-flow";

// Chat de prueba (Probar IA): el dueño escribe como cliente y la IA responde con las mismas reglas,
// productos y fotos que en WhatsApp. No envía nada por WhatsApp ni guarda mensajes, pedidos ni etiquetas.
export const maxDuration = 60;
type SimMessage = { role: "client" | "ai" | "note"; text: string; kind?: "text" | "image" | "video"; mediaUrl?: string | null };
type Memory = { kind: string; subject: string };

const SANDBOX_ID = "00000000-0000-0000-0000-000000000000";
const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

export async function POST(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const text = clean(body?.text, 1500);
  if (!text) return NextResponse.json({ error: "Escribe un mensaje." }, { status: 400 });
  const history: SimMessage[] = (Array.isArray(body?.messages) ? body.messages : []).slice(-40)
    .filter((m: SimMessage) => m && (m.role === "client" || m.role === "ai"))
    .map((m: SimMessage) => ({ role: m.role, text: clean(m.text, 1500), kind: m.kind === "image" || m.kind === "video" ? m.kind : "text", mediaUrl: clean(m.mediaUrl, 400) || null }));
  const memories: Memory[] = (Array.isArray(body?.memories) ? body.memories : []).slice(0, 8)
    .map((m: Memory) => ({ kind: clean(m?.kind, 40), subject: clean(m?.subject, 200) })).filter((m: Memory) => m.kind && m.subject);
  const orderDone = body?.orderDone === true;
  const out: SimMessage[] = [];
  let tokens = 0;
  // Solo si la prueba se abre desde «Flujo del vendedor»: marca en qué etapa va la IA. No cambia lo que responde.
  const trackStage = body?.trackStage === true;
  const stageOf = async () => {
    if (!trackStage) return {};
    const lines = [...history.map((m) => ({ role: m.role, text: m.text })), { role: "client", text }, ...out.filter((m) => m.role === "ai" && m.text).map((m) => ({ role: m.role, text: m.text }))];
    const transcript = lines.slice(-14).map((m) => `${m.role === "client" ? "Cliente" : "Vendedor"}: ${m.text.slice(0, 300)}`).join("\n");
    const flowNiche = clean(body?.flowNiche, 80);
    return flowNiche ? { stage: await detectStage(transcript, flowNiche) } : {};
  };

  try {
    // 1) Pedido de Lima: mismo extractor que en WhatsApp, pero sin guardar el pedido.
    const hasIntent = memories.some((m) => m.kind === "PRODUCT_INTEREST" || m.kind === "PURCHASE_INTENT");
    if (!orderDone && hasIntent && process.env.AI_LIMA_ORDERS_ENABLED !== "false" && mayContainOrderData(text)) {
      const catalog = await db()`SELECT title, content FROM knowledge_entries WHERE status='APPROVED' AND category='PRODUCTO' ORDER BY title LIMIT 50`;
      const chat = [...history, { role: "client", text }].slice(-30).map((m) => `${m.role === "client" ? "Cliente" : "Tienda"}: ${m.text.slice(0, 400)}`).join("\n");
      const payment = await loadProvincePayment();
      const extracted = await extractLimaOrder(chat, catalog.map((p) => ({ title: String(p.title), content: String(p.content) })), payment);
      tokens += (extracted?.inputTokens ?? 0) + (extracted?.outputTokens ?? 0);
      if (extracted?.order) {
        out.push({ role: "ai", text: limaVoucher(extracted.order, extracted.raw?.hasLocation !== true) });
        out.push({ role: "note", text: `En WhatsApp aquí se registraría el pedido: ${extracted.order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} · S/ ${extracted.order.totalPen} contra entrega · ${extracted.order.deliveryDay} · ${extracted.order.district}. Además se pone la etiqueta "Compró". En esta prueba no se guarda nada.` });
        return NextResponse.json({ messages: out, memories, orderDone: true, tokens, ...(await stageOf()) });
      }
      if (extracted?.province && payment) {
        const p = extracted.province;
        out.push({ role: "ai", text: provinceVoucher(p, payment) });
        out.push({ role: "note", text: `En WhatsApp aquí se registraría el pedido de provincia: ${p.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} · total S/ ${p.totalPen} · adelanto S/ ${p.advancePen} · Shalom ${p.agency}, con la etiqueta "Adelanto pendiente". Abajo puedes simular el pago ficticio y los pasos del asesor.` });
        return NextResponse.json({ messages: out, memories, orderDone: true, province: { order: p, payment, stage: "advance" }, tokens, ...(await stageOf()) });
      }
    }

    // 2) Respuesta normal de la IA con el historial de la prueba.
    const sandbox: SandboxHistory = {
      history: history.map((m) => ({ direction: m.role === "client" ? "INBOUND" : "OUTBOUND", sender: m.role === "ai" ? "AI" : null,
        body: m.kind === "text" ? m.text : `${m.kind === "video" ? "Video" : "Imagen"} de ${m.text}`, contentType: m.kind ?? "text" })),
      memories, orderDone,
    };
    const reply = await createGeminiReply({ customerMessage: text, conversationId: SANDBOX_ID, firstReply: !history.some((m) => m.role === "ai"), sandbox });
    tokens += reply.inputTokens + reply.outputTokens;
    const nextMemories = [...memories];
    const remember = (kind: string, subject: string) => { if (!nextMemories.some((m) => m.kind === kind && m.subject === subject)) nextMemories.unshift({ kind, subject }); };
    if (reply.interestProduct) remember("PRODUCT_INTEREST", reply.interestProduct);
    if (reply.purchaseIntent) remember("PURCHASE_INTENT", reply.productTitle || reply.interestProduct || "compra");

    if (reply.handoffReason) {
      out.push({ role: "ai", text: reply.messages.join(" ").trim() });
      out.push({ role: "note", text: `En WhatsApp este chat pasaría a un asesor (${reply.handoffReason === "COMPLAINT" ? "reclamo" : reply.handoffReason === "AUDIO_UNCLEAR" ? "audio no claro" : "pregunta sin respuesta en la base"}).` });
    } else if (reply.imageRequested || reply.videoRequested) {
      const isVideo = Boolean(reply.videoRequested);
      const isColors = !isVideo && Boolean(reply.colorsRequested);
      const column = isVideo ? "video_url" : isColors ? "colors_url" : "media_url";
      const rows = reply.productTitle ? await db()`SELECT ${db()(column)} AS "mediaUrl" FROM knowledge_entries
        WHERE status='APPROVED' AND title=${reply.productTitle} AND ${db()(column)} IS NOT NULL LIMIT 1` : [];
      const mediaUrl = String(rows[0]?.mediaUrl ?? "");
      const kind = isVideo ? "video" : "image";
      const already = Boolean(mediaUrl) && history.some((m) => m.role === "ai" && m.kind === kind && m.mediaUrl === mediaUrl);
      const send = !already || asksToResend(text);
      let detail = isColors && !send ? "" : reply.messages.join(" ").trim();
      // Igual que en WhatsApp: en otras tiendas (jabón) la pregunta de la IA va después de la foto.
      const nicheRow = reply.productTitle ? await db()`SELECT niche FROM knowledge_entries WHERE status='APPROVED' AND title=${reply.productTitle} LIMIT 1` : [];
      const otherStore = !promosAllowed(nicheRow[0]?.niche ? String(nicheRow[0].niche) : null);
      let ownQuestion = "";
      if (otherStore && detail) { const split = splitLastQuestion(detail); if (split) { detail = split.text; ownQuestion = split.question; } }
      if (detail) out.push({ role: "ai", text: detail });
      if (send && mediaUrl) out.push({ role: "ai", kind, mediaUrl, text: isColors ? `Colores disponibles · ${reply.productTitle}` : reply.productTitle ?? "" });
      const approved = await db()`SELECT COUNT(*)::int AS count FROM knowledge_entries WHERE status='APPROVED' AND category='PRODUCTO'`;
      const askedQuantity = history.some((m) => m.role === "ai" && /cu[aá]ntos|en qu[eé] distrito/i.test(m.text));
      const reminder = mediaUrl && !send ? `${isVideo ? "El video te lo compartí" : isColors ? "La imagen de colores te la compartí" : "La foto te la compartí"} más arriba en el chat 👆 ` : "";
      const closing = otherStore && !(send && !mediaUrl) && !isColors
        ? reminder + (ownQuestion || (reply.purchaseIntent ? "¡Perfecto! 💛 ¿Qué promo te llevas y en qué distrito o ciudad estás? 📦" : "Cuéntame un poquito 😊 ¿qué es lo que más te gustaría mejorar de tu piel?"))
        : reminder + (send && !mediaUrl
        ? `No pude adjuntar ${isVideo ? "el video" : "la imagen"} ahora 🙏 ¿Quieres que un asesor te ayude?`
        : reply.purchaseIntent
          ? isColors ? "¿Qué color te gustaría? 😊 Y cuéntame si eres de Lima o de provincia para coordinar la entrega 📦"
          : (askedQuantity ? "¿Quieres que un asesor te confirme disponibilidad y entrega? 😊" : "¡Perfecto! 💛 Para avanzar, cuéntame: ¿cuántos quieres y en qué distrito te encuentras? Un asesor confirmará disponibilidad, pago y entrega 📦")
          : isColors ? "¿Qué color te gusta más? 😊 Si te animas, te ayudo con tu pedido 💛"
          : Number(approved[0]?.count ?? 0) > 1
            ? "¿Qué te parece? 😊 Si quieres, te cuento de otros productos o te ayudo con tu pedido cuando gustes 💛"
            : "¿Qué te parece? 😊 Si te animas, te ayudo con tu pedido cuando gustes 💛");
      out.push({ role: "ai", text: closing });
    } else {
      let candidate = reply.messages.join(" ").trim();
      const showTitle = reply.interestProduct || nextMemories.find((m) => m.kind === "PRODUCT_INTEREST")?.subject || "";
      const titleNiche = showTitle ? await db()`SELECT niche FROM knowledge_entries WHERE status='APPROVED' AND title=${showTitle} LIMIT 1` : [];
      const split = !promosAllowed(titleNiche[0]?.niche ? String(titleNiche[0].niche) : null) ? splitLastQuestion(candidate) : null;
      if (split) candidate = split.text;
      if (candidate) out.push({ role: "ai", text: candidate });
      // Presentación visual: igual que en WhatsApp, la explicación va con una foto o el video en los primeros mensajes.
      const title = reply.interestProduct || nextMemories.find((m) => m.kind === "PRODUCT_INTEREST")?.subject || "";
      if (candidate && title && process.env.AI_SHOWCASE_ENABLED !== "false") {
        const rows = await db()`SELECT media_url AS "mediaUrl", video_url AS "videoUrl", colors_url AS "colorsUrl", followup_images AS "followupImages", niche
          FROM knowledge_entries WHERE status='APPROVED' AND category='PRODUCTO' AND title=${title} LIMIT 1`;
        const sentUrls = history.filter((m) => m.role === "ai" && m.mediaUrl).map((m) => String(m.mediaUrl));
        // Si el flujo publicado de este producto tiene bloques con foto/video, ellos deciden qué se envía; si no, la presentación de siempre.
        const planned = rows[0] ? await flowMedia(rows[0].niche ? String(rows[0].niche) : null,
          [...history.slice(-8).map((m) => `${m.role === "client" ? "Cliente" : "Vendedor"}: ${m.text.slice(0, 300)}`), `Cliente: ${text.slice(0, 300)}`, `Vendedor: ${candidate.slice(0, 300)}`].join("\n"),
          { mediaUrl: rows[0].mediaUrl, videoUrl: rows[0].videoUrl, colorsUrl: rows[0].colorsUrl, followupImages: rows[0].followupImages }, sentUrls) : null;
        const item = planned ? planned.item : nextShowcase({ product: rows[0] ? { mediaUrl: rows[0].mediaUrl, videoUrl: rows[0].videoUrl, colorsUrl: rows[0].colorsUrl, followupImages: rows[0].followupImages } : null,
          sentUrls, customerText: text,
          aiMessagesSoFar: history.filter((m) => m.role === "ai").length, purchaseStage: memories.some((m) => m.kind === "PURCHASE_INTENT") || reply.purchaseIntent });
        if (item) out.push({ role: "ai", kind: item.kind, mediaUrl: item.url, text: "" });
      }
      if (split) out.push({ role: "ai", text: split.question });
    }
    if (!out.length) out.push({ role: "note", text: "La IA no respondió a este mensaje (en WhatsApp tampoco enviaría nada)." });
    return NextResponse.json({ messages: out, memories: nextMemories.slice(0, 8), orderDone, tokens, ...(await stageOf()) });
  } catch (error) {
    console.error("[simulator]", error instanceof Error ? error.message.slice(0, 200) : "error");
    return NextResponse.json({ error: error instanceof Error ? error.message.slice(0, 200) : "No se pudo generar la respuesta." }, { status: 500 });
  }
}
