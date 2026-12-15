import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { canAccessConversation, getSession } from "@/lib/auth";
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
type Context = { params: Promise<{ conversationId: string; saleId: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";

async function setTag(conversationId: string, name: string, on: boolean) {
  if (on) {
    await db()`INSERT INTO tags (name, color) VALUES (${name}, '#396244') ON CONFLICT (name) DO NOTHING`;
    await db()`INSERT INTO conversation_tags (conversation_id, tag_id) SELECT ${conversationId}, id FROM tags WHERE name=${name} ON CONFLICT DO NOTHING`;
  } else await db()`DELETE FROM conversation_tags WHERE conversation_id=${conversationId} AND tag_id IN (SELECT id FROM tags WHERE name=${name})`;
}

export async function POST(request: Request, { params }: Context) {
  const { conversationId, saleId } = await params;
  if (!uuid.test(conversationId) || !uuid.test(saleId)) return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  const user = await getSession(request); if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (!await canAccessConversation(user, conversationId)) return NextResponse.json({ error: "No tienes acceso a esta conversación." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const action = body?.action;
  const [order] = await db()`SELECT id, status, customer_name AS "customerName", delivery_address AS "address", total_pen::text AS "totalPen",
      advance_pen::text AS "advancePen", advance_paid_at AS "advancePaidAt", shipped_at AS "shippedAt", arrived_at AS "arrivedAt"
    FROM sales_orders WHERE id=${saleId} AND conversation_id=${conversationId} AND payment_method='ADELANTO_YAPE' LIMIT 1`;
  if (!order) return NextResponse.json({ error: "No es un pedido de provincia." }, { status: 404 });
  if (order.status !== "PENDING") return NextResponse.json({ error: "Este pedido ya no está pendiente." }, { status: 409 });
  const agency = String(order.address ?? "").replace(/^Agencia Shalom\s*/i, "") || "de destino";
  const balancePen = (Number(order.totalPen) - Number(order.advancePen ?? 0)).toFixed(2);
  const base = { agency, customerName: String(order.customerName ?? ""), balancePen };

  if (action === "validate") {
    const today = limaDate();
    const dispatch = isIsoDate(body?.dispatchDate) && String(body.dispatchDate) >= today ? String(body.dispatchDate) : today;
    const done = await db()`UPDATE sales_orders SET advance_paid_at=now(), dispatch_date=${dispatch}::date, updated_at=now()
      WHERE id=${saleId} AND status='PENDING' AND advance_paid_at IS NULL RETURNING id`;
    if (!done.length) return NextResponse.json({ error: "El adelanto ya fue validado." }, { status: 409 });
    await db()`UPDATE conversations SET lead_level='WON', updated_at=now() WHERE id=${conversationId}`;
    await setTag(conversationId, "Adelanto pendiente", false);
    await setTag(conversationId, "Pago por validar", false);
    await setTag(conversationId, "Compró", true);
    await setTag(conversationId, "Por despachar", true);
    await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
      VALUES (${conversationId},'PROVINCE_VALIDATE',${JSON.stringify({ orderId: saleId, dispatchDate: dispatch })}::text::jsonb,${user.name})`;
    return NextResponse.json({ ok: true, dispatchDate: dispatch });
  }

  let text = "";
  if (action === "advance") {
    if (order.shippedAt) return NextResponse.json({ error: "Este pedido ya se envió." }, { status: 409 });
    const tracking = clean(body?.tracking, 40);
    if (!tracking) return NextResponse.json({ error: "Escribe el N.° de orden de Shalom." }, { status: 400 });
    text = provinceShippedMessage(base, tracking);
  } else if (action === "arrived") {
    if (!order.shippedAt || order.arrivedAt) return NextResponse.json({ error: "Primero valida el adelanto y envía el pedido." }, { status: 409 });
    const code = clean(body?.code, 40);
    if (!code) return NextResponse.json({ error: "Escribe el código de Shalom." }, { status: 400 });
    const payment = await loadProvincePayment();
    if (!payment) return NextResponse.json({ error: "Falta la regla del adelanto/Yape en la base del Vendedor IA." }, { status: 409 });
    text = provinceArrivedMessage(base, code, payment);
  } else if (action === "paid") {
    if (!order.arrivedAt) return NextResponse.json({ error: "Primero marca que el pedido llegó a la agencia." }, { status: 409 });
    const pin = clean(body?.pin, 4);
    if (!isPickupPin(pin)) return NextResponse.json({ error: "La clave debe tener 4 dígitos." }, { status: 400 });
    text = provincePickupMessage(base, pin);
  } else return NextResponse.json({ error: "Paso inválido." }, { status: 400 });

  const recipient = await getConversationRecipient(conversationId);
  if (!recipient) return NextResponse.json({ error: "No se encontró el contacto de esta conversación." }, { status: 404 });
  if (process.env.ONLY_FREE_MESSAGES !== "false" && body?.confirmCost !== true) {
    const cost = await checkFreeSend(conversationId, "service");
    if (!cost.free) return NextResponse.json({ error: cost.reason, costWarning: cost.reason }, { status: 409 });
  }
  let sent: Awaited<ReturnType<typeof sendYcloudText>>;
  try { sent = await sendYcloudText({ to: recipient, body: text }); }
  catch { return NextResponse.json({ error: "No se pudo enviar el mensaje por WhatsApp. No se guardó el paso." }, { status: 502 }); }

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
  return NextResponse.json({ ok: true });
}
