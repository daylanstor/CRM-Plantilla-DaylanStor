import { db } from "@/lib/database";
import type { SessionUser } from "@/lib/auth";
import { getConversationRecipient, persistOutboundMessage } from "@/lib/conversations";
import { sendYcloudText } from "@/lib/ycloud";
import { checkFreeSend } from "@/lib/free-send";
import { loadProvincePayment } from "@/lib/lima-order";
import { isIsoDate, limaDate } from "@/lib/lima-time";
import { isPickupPin, provinceArrivedMessage, provincePickupMessage, provinceShippedMessage } from "@/lib/lima-order-rules";

// Pasos del asesor en un pedido de provincia (Shalom). Cada paso guarda el dato y envía al cliente su mensaje:
//  validate → adelanto validado, SIN mensaje: el pedido pasa a "por despachar" con su fecha de despacho
//  advance → enviado: voucher de envío (N.° de orden); si el adelanto no se validó antes, también lo valida   arrived → llegó a la agencia + código Shalom
//  paid    → saldo validado + clave de retiro de 4 dígitos (pedido Pagado)
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";

async function setTag(conversationId: string, name: string, on: boolean) {
  if (on) {
    await db()`INSERT INTO tags (name, color) VALUES (${name}, '#396244') ON CONFLICT (name) DO NOTHING`;
    await db()`INSERT INTO conversation_tags (conversation_id, tag_id) SELECT ${conversationId}, id FROM tags WHERE name=${name} ON CONFLICT DO NOTHING`;
  } else await db()`DELETE FROM conversation_tags WHERE conversation_id=${conversationId} AND tag_id IN (SELECT id FROM tags WHERE name=${name})`;
}

export type StepResult = { status: number; body: { ok?: true; error?: string; costWarning?: string; dispatchDate?: string } };
const reply = (status: number, payload: StepResult["body"]): StepResult => ({ status, body: payload });

/** Ejecuta un paso de provincia como `user` (ya verificado con acceso a la conversación). Lo usan el CRM y Telegram. */
export async function runProvinceStep(user: Pick<SessionUser, "name">, conversationId: string, saleId: string, body: Record<string, unknown> | null): Promise<StepResult> {
  if (!uuid.test(conversationId) || !uuid.test(saleId)) return reply(400, { error: "Pedido inválido." });
  const action = body?.action;
  const [order] = await db()`SELECT id, status, customer_name AS "customerName", delivery_address AS "address", total_pen::text AS "totalPen",
      advance_pen::text AS "advancePen", advance_paid_at AS "advancePaidAt", shipped_at AS "shippedAt", arrived_at AS "arrivedAt"
    FROM sales_orders WHERE id=${saleId} AND conversation_id=${conversationId} AND payment_method='ADELANTO_YAPE' LIMIT 1`;
  if (!order) return reply(404, { error: "No es un pedido de provincia." });
  if (order.status !== "PENDING") return reply(409, { error: "Este pedido ya no está pendiente." });
  const agency = String(order.address ?? "").replace(/^Agencia Shalom\s*/i, "") || "de destino";
  const balancePen = (Number(order.totalPen) - Number(order.advancePen ?? 0)).toFixed(2);
  const base = { agency, customerName: String(order.customerName ?? ""), balancePen };

  if (action === "validate") {
    const today = limaDate();
    // Fecha de envío: la que elija el asesor; si no, la que pidió el cliente (si aún no pasó); si no, hoy.
    const explicit = isIsoDate(body?.dispatchDate as string) && String(body?.dispatchDate) >= today ? String(body?.dispatchDate) : null;
    const done = await db()`UPDATE sales_orders SET advance_paid_at=now(),
        dispatch_date=COALESCE(${explicit}::date, GREATEST(COALESCE(dispatch_date, ${today}::date), ${today}::date)), updated_at=now()
      WHERE id=${saleId} AND status='PENDING' AND advance_paid_at IS NULL RETURNING to_char(dispatch_date,'YYYY-MM-DD') AS dispatch`;
    if (!done.length) return reply(409, { error: "El adelanto ya fue validado." });
    const dispatch = String(done[0].dispatch ?? today);
    await db()`UPDATE conversations SET lead_level='WON', updated_at=now() WHERE id=${conversationId}`;
    await setTag(conversationId, "Adelanto pendiente", false);
    await setTag(conversationId, "Pago por validar", false);
    await setTag(conversationId, "Compró", true);
    await setTag(conversationId, "Por despachar", true);
    await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
      VALUES (${conversationId},'PROVINCE_VALIDATE',${JSON.stringify({ orderId: saleId, dispatchDate: dispatch })}::text::jsonb,${user.name})`;
    return reply(200, { ok: true, dispatchDate: dispatch });
  }

  let text = "";
  if (action === "advance") {
    if (order.shippedAt) return reply(409, { error: "Este pedido ya se envió." });
    const tracking = clean(body?.tracking, 40);
    if (!tracking) return reply(400, { error: "Escribe el N.° de orden de Shalom." });
    text = provinceShippedMessage(base, tracking);
  } else if (action === "arrived") {
    if (!order.shippedAt || order.arrivedAt) return reply(409, { error: "Primero valida el adelanto y envía el pedido." });
    const code = clean(body?.code, 40);
    if (!code) return reply(400, { error: "Escribe el código de Shalom." });
    const payment = await loadProvincePayment();
    if (!payment) return reply(409, { error: "Falta la regla del adelanto/Yape en la base del Vendedor IA." });
    text = provinceArrivedMessage(base, code, payment);
  } else if (action === "paid") {
    if (!order.arrivedAt) return reply(409, { error: "Primero marca que el pedido llegó a la agencia." });
    const pin = clean(body?.pin, 4);
    if (!isPickupPin(pin)) return reply(400, { error: "La clave debe tener 4 dígitos." });
    text = provincePickupMessage(base, pin);
  } else return reply(400, { error: "Paso inválido." });

  const recipient = await getConversationRecipient(conversationId);
  if (!recipient) return reply(404, { error: "No se encontró el contacto de esta conversación." });
  if (process.env.ONLY_FREE_MESSAGES !== "false" && body?.confirmCost !== true) {
    const cost = await checkFreeSend(conversationId, "service");
    if (!cost.free) return reply(409, { error: cost.reason, costWarning: cost.reason });
  }
  let sent: Awaited<ReturnType<typeof sendYcloudText>>;
  try { sent = await sendYcloudText({ to: recipient, body: text }); }
  catch { return reply(502, { error: "No se pudo enviar el mensaje por WhatsApp. No se guardó el paso." }); }

  if (action === "advance") {
    await db()`UPDATE sales_orders SET advance_paid_at=COALESCE(advance_paid_at, now()), shipped_at=now(), shipping_tracking=${clean(body?.tracking, 40)}, updated_at=now() WHERE id=${saleId}`;
    await db()`UPDATE conversations SET lead_level='WON', updated_at=now() WHERE id=${conversationId}`;
    await setTag(conversationId, "Adelanto pendiente", false);
    await setTag(conversationId, "Compró", true);
    await setTag(conversationId, "Por despachar", false);
  } else if (action === "arrived") {
    await db()`UPDATE sales_orders SET arrived_at=now(), shipping_code=${clean(body?.code, 40)}, updated_at=now() WHERE id=${saleId}`;
  } else {
    await db()`UPDATE sales_orders SET status='PAID', paid_at=now(), pickup_code=${clean(body?.pin, 4)}, pickup_code_sent_at=now(), version=version+1, updated_at=now() WHERE id=${saleId}`;
  }
  await setTag(conversationId, "Pago por validar", false);
  await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
    VALUES (${conversationId},${`PROVINCE_${String(action).toUpperCase()}`},${JSON.stringify({ orderId: saleId })}::text::jsonb,${user.name})`;
  await persistOutboundMessage({ conversationId, ycloudMessageId: sent.id, body: text, sender: "HUMAN", payload: sent.payload });
  return reply(200, { ok: true });
}


/** El mensaje exacto que recibiría el cliente en el paso `advance` (guía) o `paid` (clave), para revisarlo antes de enviar. */
export async function previewProvinceMessage(saleId: string, action: "advance" | "paid", value: string): Promise<{ text: string; customerName: string } | { error: string }> {
  if (!uuid.test(saleId)) return { error: "Pedido inválido." };
  const [order] = await db()`SELECT customer_name AS "customerName", delivery_address AS "address", total_pen::text AS "totalPen", advance_pen::text AS "advancePen"
    FROM sales_orders WHERE id=${saleId} AND payment_method='ADELANTO_YAPE' LIMIT 1`;
  if (!order) return { error: "No es un pedido de provincia." };
  const base = { agency: String(order.address ?? "").replace(/^Agencia Shalom\s*/i, "") || "de destino", customerName: String(order.customerName ?? ""),
    balancePen: (Number(order.totalPen) - Number(order.advancePen ?? 0)).toFixed(2) };
  if (action === "advance") {
    const tracking = clean(value, 40);
    if (!tracking) return { error: "Escribe el N.° de orden de Shalom." };
    return { text: provinceShippedMessage(base, tracking), customerName: base.customerName };
  }
  const pin = clean(value, 4);
  if (!isPickupPin(pin)) return { error: "La clave debe tener 4 dígitos." };
  return { text: provincePickupMessage(base, pin), customerName: base.customerName };
}

/** "No llegó el Yape": quita la marca de captura por validar (el pedido vuelve a esperar el pago). No escribe al cliente. */
export async function markProofNotReceived(user: Pick<SessionUser, "name">, saleId: string): Promise<StepResult> {
  if (!uuid.test(saleId)) return reply(400, { error: "Pedido inválido." });
  const rows = await db()`UPDATE sales_orders SET advance_proof_at=NULL, updated_at=now()
    WHERE id=${saleId} AND status='PENDING' AND payment_method='ADELANTO_YAPE' RETURNING conversation_id::text AS "conversationId"`;
  const conversationId = rows[0]?.conversationId as string | undefined;
  if (!conversationId) return reply(409, { error: "Este pedido ya no está pendiente." });
  await setTag(conversationId, "Pago por validar", false);
  await setTag(conversationId, "Pago no recibido", true);
  await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
    VALUES (${conversationId},'PROVINCE_PROOF_REJECTED',${JSON.stringify({ orderId: saleId })}::text::jsonb,${user.name})`;
  return reply(200, { ok: true });
}
