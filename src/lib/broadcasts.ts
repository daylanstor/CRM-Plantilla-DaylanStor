import { db } from "@/lib/database";
import { decideFreeSend } from "@/lib/whatsapp-pricing";
import { checkFreeSend } from "@/lib/free-send";
import { persistOutboundMessage } from "@/lib/conversations";
import { lineForRecipient } from "@/lib/wa-lines";
import { isYcloudTemplateApproved, sendYcloudImage, sendYcloudTemplate, sendYcloudText, sendYcloudVideo } from "@/lib/ycloud";
import { isQuietHourLima, shortProductName } from "@/lib/followup-steps";
import { fillRompevisto, isVideoUrl } from "@/lib/rompevistos-rules";
import { MAX_RECIPIENTS, OPT_OUT_TAG, type Audience } from "@/lib/broadcast-rules";

export type AudienceRow = { id: string; phone: string; name: string | null; interestProduct: string | null; free: boolean };

// Contactos que cumplen el público (un chat por número: el más reciente). Marca cuáles saldrían gratis.
export async function audienceRows(a: Audience, kind: "service" | "template"): Promise<AudienceRow[]> {
  const levels = a.levels.join(",");
  const rows = await db()`
    WITH last_order AS (
      SELECT DISTINCT ON (conversation_id) conversation_id, payment_method
      FROM sales_orders WHERE status <> 'CANCELLED' ORDER BY conversation_id, created_at DESC)
    SELECT c.id::text AS id, ct.whatsapp_phone AS phone, ct.display_name AS name, c.interest_product AS "interestProduct",
      c.entry_source AS "entrySource", c.referral_at AS "referralAt", c.free_entry_expires_at AS "freeEntryExpiresAt",
      c.last_inbound_at AS "lastInboundAt"
    FROM conversations c
    JOIN contacts ct ON ct.id = c.contact_id
    LEFT JOIN last_order lo ON lo.conversation_id = c.id
    WHERE ct.whatsapp_phone IS NOT NULL AND length(ct.whatsapp_phone) >= 8
      AND c.last_inbound_at > now() - make_interval(days => ${a.activeDays})
      AND c.id = (SELECT c2.id FROM conversations c2 WHERE c2.contact_id = c.contact_id ORDER BY c2.last_inbound_at DESC NULLS LAST LIMIT 1)
      AND (${levels} = '' OR c.lead_level::text = ANY(string_to_array(${levels}, ',')))
      AND (${a.bought} = 'ANY' OR (${a.bought} = 'YES') = EXISTS (SELECT 1 FROM sales_orders o WHERE o.conversation_id = c.id AND o.status <> 'CANCELLED'))
      AND (${a.coverage} = 'ALL'
        OR (${a.coverage} = 'LIMA' AND lo.payment_method = 'CONTRA_ENTREGA')
        OR (${a.coverage} = 'PROVINCIA' AND lo.payment_method = 'ADELANTO_YAPE'))
      AND (${a.tag}::text IS NULL OR EXISTS (SELECT 1 FROM conversation_tags x JOIN tags t ON t.id = x.tag_id WHERE x.conversation_id = c.id AND t.name = ${a.tag}))
      AND (${a.product}::text IS NULL OR c.interest_product = ${a.product})
      AND NOT EXISTS (SELECT 1 FROM conversation_tags x JOIN tags t ON t.id = x.tag_id WHERE x.conversation_id = c.id AND t.name = ${OPT_OUT_TAG})
      AND (${a.skipRecentDays} = 0 OR NOT EXISTS (SELECT 1 FROM broadcast_recipients br WHERE br.conversation_id = c.id
        AND br.status = 'SENT' AND br.sent_at > now() - make_interval(days => ${a.skipRecentDays})))
    ORDER BY c.last_inbound_at DESC
    LIMIT ${MAX_RECIPIENTS + 1}`;
  const used = await freeServiceUsed();
  const toDate = (value: unknown) => value ? new Date(value as string) : null;
  const now = new Date();
  return rows.map((r) => ({
    id: String(r.id), phone: String(r.phone), name: r.name ? String(r.name) : null,
    interestProduct: r.interestProduct ? String(r.interestProduct) : null,
    free: decideFreeSend({ kind, now, entrySource: r.entrySource ? String(r.entrySource) : null, referralAt: toDate(r.referralAt),
      freeEntryExpiresAt: toDate(r.freeEntryExpiresAt), lastInboundAt: toDate(r.lastInboundAt), freeServiceUsed: used }).free,
  }));
}

async function freeServiceUsed() {
  const businessPhone = String(process.env.YCLOUD_WHATSAPP_NUMBER ?? "").replace(/\D/g, "");
  const used = await db()`SELECT COUNT(*)::int AS count FROM whatsapp_message_pricing
    WHERE business_phone=${businessPhone} AND pricing_type='free_customer_service' AND pricing_category='service'
      AND delivered_at >= (date_trunc('month', now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima')`;
  return Number(used[0]?.count ?? 0);
}

// Precio real que Meta cobró por las últimas plantillas de marketing (si ya hubo alguna). No se inventa.
export async function lastMarketingPrice() {
  const rows = await db()`SELECT avg(amount)::float AS price, max(currency) AS currency, count(*)::int AS n FROM (
    SELECT amount, currency FROM whatsapp_message_pricing WHERE pricing_category = 'marketing' AND amount > 0
    ORDER BY delivered_at DESC LIMIT 50) last`;
  const n = Number(rows[0]?.n ?? 0);
  return n ? { priceUsd: Math.round(Number(rows[0].price) * 10000) / 10000, currency: String(rows[0].currency ?? "USD"), basedOn: n } : null;
}

// Envía de a poco (20 por minuto) las difusiones en curso. Respeta el horario de descanso y, en las gratis, la ventana de 24 h.
let lastRun = 0;
export async function processBroadcasts() {
  if (Date.now() - lastRun < 60_000) return 0;
  lastRun = Date.now();
  if (process.env.BROADCASTS_ENABLED === "false" || isQuietHourLima()) return 0;
  const picked = await db()`
    UPDATE broadcast_recipients r SET status = 'SENDING'
    FROM (SELECT r2.broadcast_id, r2.conversation_id FROM broadcast_recipients r2 JOIN broadcasts b ON b.id = r2.broadcast_id
      WHERE b.status = 'SENDING' AND r2.status = 'PENDING' ORDER BY b.created_at LIMIT 20 FOR UPDATE OF r2 SKIP LOCKED) pick
    WHERE r.broadcast_id = pick.broadcast_id AND r.conversation_id = pick.conversation_id
    RETURNING r.broadcast_id::text AS "broadcastId", r.conversation_id::text AS "conversationId"`;
  if (!picked.length) { await finishBroadcasts(); return 0; }
  const appUrl = (process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
  const absolute = (url: string | null) => url ? new URL(url, appUrl ? `${appUrl}/` : undefined).toString() : "";
  const cache = new Map<string, any>();
  const approved = new Map<string, boolean>();
  let sent = 0;

  for (const item of picked) {
    const broadcastId = String(item.broadcastId), conversationId = String(item.conversationId);
    const mark = (status: string, reason: string | null) => db()`UPDATE broadcast_recipients SET status = ${status}, reason = ${reason},
      sent_at = CASE WHEN ${status} = 'SENT' THEN now() ELSE sent_at END WHERE broadcast_id = ${broadcastId} AND conversation_id = ${conversationId}`;
    try {
      if (!cache.has(broadcastId)) {
        const b = await db()`SELECT id::text AS id, name, mode, message, media_url AS "mediaUrl", template_name AS "templateName",
          template_language AS "templateLanguage", template_image AS "templateImage", template_param AS "templateParam", status
          FROM broadcasts WHERE id = ${broadcastId}`;
        cache.set(broadcastId, b[0] ?? null);
      }
      const b = cache.get(broadcastId);
      if (!b || b.status !== "SENDING") { await mark("PENDING", null); continue; }
      const contact = await db()`SELECT ct.whatsapp_phone AS phone, ct.display_name AS name, c.interest_product AS "interestProduct"
        FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE c.id = ${conversationId}`;
      if (!contact[0]) { await mark("SKIPPED", "El chat ya no existe."); continue; }
      const phone = String(contact[0].phone);
      const name = contact[0].name ? String(contact[0].name).split(/\s+/)[0] : null;
      const product = contact[0].interestProduct ? String(contact[0].interestProduct) : null;

      if (b.mode === "FREE") {
        const check = await checkFreeSend(conversationId, "service");
        if (!check.free) { await mark("SKIPPED", check.reason); continue; }
        const body = fillRompevisto(String(b.message), { nombre: name, producto: shortProductName(product) });
        const link = absolute(b.mediaUrl);
        if (link.startsWith("https://")) {
          const video = isVideoUrl(String(b.mediaUrl));
          const message = video ? await sendYcloudVideo({ to: phone, link, caption: body }) : await sendYcloudImage({ to: phone, link, caption: body });
          await persistOutboundMessage({ conversationId, ycloudMessageId: message.id, body, sender: "HUMAN", contentType: video ? "video" : "image", mediaUrl: String(b.mediaUrl), payload: message.payload });
        } else {
          const message = await sendYcloudText({ to: phone, body });
          await persistOutboundMessage({ conversationId, ycloudMessageId: message.id, body, sender: "HUMAN", payload: message.payload });
        }
      } else {
        const line = await lineForRecipient(phone);
        const key = `${line?.phone ?? ""}/${b.templateName}/${b.templateLanguage}`;
        if (!approved.has(key)) approved.set(key, await isYcloudTemplateApproved(String(b.templateName), String(b.templateLanguage), phone));
        if (!approved.get(key)) { await mark("FAILED", "Meta no tiene aprobada la plantilla."); continue; }
        const param = b.templateParam === "NOMBRE" ? (name || "cliente") : b.templateParam === "PRODUCTO" ? (product || "nuestros productos") : null;
        const message = await sendYcloudTemplate({ to: phone, name: String(b.templateName), language: String(b.templateLanguage),
          imageLink: absolute(b.templateImage) || undefined, bodyParams: param ? [param] : undefined });
        const body = b.message ? fillRompevisto(String(b.message), { nombre: name, producto: product }) : `[Plantilla ${b.templateName}]`;
        await persistOutboundMessage({ conversationId, ycloudMessageId: message.id, body, sender: "HUMAN",
          contentType: b.templateImage ? "image" : "text", mediaUrl: b.templateImage ? String(b.templateImage) : null, payload: message.payload });
      }
      await mark("SENT", null);
      await db()`INSERT INTO crm_audit_log(conversation_id, action, details, actor_name)
        VALUES (${conversationId}, 'BROADCAST', ${JSON.stringify({ broadcastId, name: b.name })}::text::jsonb, 'Difusión')`;
      sent++;
    } catch (error) {
      await mark("FAILED", error instanceof Error ? error.message.slice(0, 200) : "Error desconocido").catch(() => undefined);
    }
  }
  await finishBroadcasts();
  return sent;
}

async function finishBroadcasts() {
  await db()`UPDATE broadcasts b SET status = 'DONE', finished_at = now() WHERE b.status = 'SENDING'
    AND NOT EXISTS (SELECT 1 FROM broadcast_recipients r WHERE r.broadcast_id = b.id AND r.status IN ('PENDING','SENDING'))`;
}
