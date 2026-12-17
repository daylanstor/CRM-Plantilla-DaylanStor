import { randomUUID } from "node:crypto";
import { notify } from "@/lib/push";
import { db } from "@/lib/database";
import { generateContent } from "@/lib/ai-provider";
import { DELIVERY_ZONES } from "@/lib/brand";
import { agencyById, agencyLabel, matchAgency } from "@/lib/shalom/agencias";
import { limaVoucher, mayContainOrderData, provincePaymentFromRules, provinceProofReceived, provinceVoucher, validateLimaOrder, validateProvinceOrder,
  type ExtractedOrder, type ProvinceOrder, type ProvincePayment, type ValidOrder } from "@/lib/lima-order-rules";

// Pedidos de Lima contra entrega: cuando el cliente de Lima dio su dirección y confirmó el día de entrega,
// la IA registra la compra (pedido PENDIENTE de pago contra entrega), pone la etiqueta "Compró",
// marca el chat como ganado y responde con un voucher.
// Provincia (Shalom): con nombre, DNI y agencia de destino se registra el pedido con adelanto por Yape pendiente
// y se envía el voucher con lo que debe yapear. El asesor valida pagos y envía guía, código y clave desde el CRM.

const limaToday = () => new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

function responseText(payload: any) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  return Array.isArray(parts) ? parts.filter((p: any) => p && p.thought !== true && typeof p.text === "string").map((p: any) => p.text).join("").trim() : "";
}
function parseJson(value: string): unknown {
  const clean = value.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try { return JSON.parse(clean); } catch { const match = clean.match(/\{[\s\S]*\}/); if (match) { try { return JSON.parse(match[0]); } catch { /* sin JSON */ } } }
  return null;
}

export type LimaOrderResult = { voucher: string; orderId: string; inputTokens: number; outputTokens: number; model: string } | null;

export async function tryRegisterLimaOrder(input: { conversationId: string; batch: string }): Promise<LimaOrderResult> {
  if (process.env.AI_LIMA_ORDERS_ENABLED === "false") return null;
  const model = process.env.GOOGLE_AI_MODEL;
  if (!model || !mayContainOrderData(input.batch)) return null;
  // Solo una vez por chat: si ya hay un pedido activo, no se registra otro automáticamente.
  const [existing, intent, catalog, history] = await Promise.all([
    db()`SELECT 1 FROM sales_orders WHERE conversation_id=${input.conversationId} AND status<>'CANCELLED' LIMIT 1`,
    db()`SELECT 1 FROM contact_memories WHERE contact_id=(SELECT contact_id FROM conversations WHERE id=${input.conversationId})
      AND kind IN ('PRODUCT_INTEREST','PURCHASE_INTENT') LIMIT 1`,
    db()`SELECT title, content FROM knowledge_entries WHERE status='APPROVED' AND category='PRODUCTO' ORDER BY title LIMIT 50`,
    db()`SELECT direction, sender, body FROM messages WHERE conversation_id=${input.conversationId} ORDER BY created_at DESC LIMIT 30`,
  ]);
  if (existing.length || !intent.length || !catalog.length) return null;
  const chat = [...history].reverse().map((m) => `${m.direction === "INBOUND" ? "Cliente" : m.sender === "HUMAN" ? "Asesor" : "Tienda"}: ${String(m.body ?? "").slice(0, 400)}`).join("\n");
  const payment = await loadProvincePayment();
  const extracted = await extractLimaOrder(chat, catalog.map((p) => ({ title: String(p.title), content: String(p.content) })), payment);
  if (!extracted) return null;
  const { order, province, raw, inputTokens, outputTokens } = extracted;
  if (order) {
    const orderId = await saveLimaOrder(input.conversationId, order);
    if (!orderId) return null;
    notify("ORDER", { title: "🛒 Pedido nuevo · {cliente}", body: `Lima · S/ ${Number(order.totalPen).toFixed(2)} · ${order.district ?? ""} · contra entrega`, url: "/pedidos" }, input.conversationId);
    return { voucher: limaVoucher(order, raw?.hasLocation !== true), orderId, inputTokens, outputTokens, model };
  }
  if (province && payment) {
    const orderId = await saveProvinceOrder(input.conversationId, province);
    if (!orderId) return null;
    notify("ORDER", { title: "🛒 Pedido nuevo · {cliente}", body: `Provincia · S/ ${Number(province.totalPen).toFixed(2)} · ${province.city ?? ""} · adelanto por Yape`, url: "/pedidos" }, input.conversationId);
    return { voucher: provinceVoucher(province, payment), orderId, inputTokens, outputTokens, model };
  }
  return null;
}

// Lee la conversación con la IA y devuelve el pedido validado (o null si aún no está confirmado). No guarda nada.
export async function extractLimaOrder(chat: string, catalog: Array<{ title: string; content: string }>, payment: ProvincePayment | null = null): Promise<{ order: ValidOrder | null; province: ProvinceOrder | null; raw: ExtractedOrder | null; inputTokens: number; outputTokens: number; model: string } | null> {
  const model = process.env.GOOGLE_AI_MODEL;
  if (!model || !catalog.length) return null;
  const today = limaToday();
  const weekday = WEEKDAYS[new Date(`${today}T12:00:00Z`).getUTCDay()];
  const products = catalog.map((p) => `- ${p.title}\n${String(p.content).split("\n").filter((line) => /color|rosado|blanco|plomo|negro|azul|rojo|gris|precio|promo|S\//i.test(line)).slice(0, 10).join("\n")}`).join("\n");
  const prompt = `Analiza esta conversación de WhatsApp de una tienda en Perú y extrae el pedido del cliente. Hoy es ${weekday} ${today} (hora de Lima).
Devuelve SOLO JSON con este formato:
{"confirmed":false,"freeShipping":false,"shippingType":null,"city":null,"district":null,"address":null,"reference":null,"deliveryDate":null,"deliveryDayText":null,"customerName":null,"customerDocument":null,"shalomAgency":null,"hasLocation":false,"items":[{"product":"título exacto del catálogo","color":null,"quantity":1}]}
Reglas:
- shippingType: "LIMA" si el cliente está en Lima o Callao; "PROVINCIA" si está en otra ciudad del Perú (envío por agencia Shalom).
- confirmed=true SOLO si el cliente aceptó claramente hacer el pedido Y:
  · en Lima: ya quedó acordado el día de entrega (por ejemplo "sí, para mañana", "confirmo para el sábado");
  · en provincia: ya dio su nombre completo, su DNI y la ciudad o agencia Shalom de destino.
  Si solo pregunta precios, colores o envíos, confirmed=false.
- customerName: nombre y apellido de quien recibe, como lo escribió. customerDocument: su DNI (8 dígitos).
- shalomAgency: la agencia Shalom de destino tal como la dijo (por ejemplo "Arequipa - Av. Ejército"); si solo dijo la ciudad, pon la ciudad.
- city: la ciudad o región que dijo el cliente ("Lima", "Callao", "Arequipa"...). district: el distrito exacto que dijo el cliente.
- address: la dirección tal como la dio el cliente (calle, número, mz/lote, urbanización). reference: referencia si la dio.
- deliveryDate: la fecha que pidió el cliente, en formato YYYY-MM-DD calculada desde hoy: "mañana" = el día siguiente; "de aquí 5 días" / "dentro de 5 días" = hoy + 5; "el sábado" = el próximo sábado; "el 22" = el 22 de este mes (o del siguiente si ya pasó). En Lima es el día de entrega; en provincia, el día en que quiere que se lo envíen ("tráelo el 22 que estaré aquí"). Solo cuenta la fecha que pidió el CLIENTE (no la que dijo la Tienda). OJO: cuándo va a PAGAR o yapear ("mañana te yapeo", "en la noche te pago") NO es una fecha de entrega ni de envío. Si no pidió fecha de entrega/envío, null. deliveryDayText: cómo lo dijo el cliente.
- items: productos que el cliente pidió, con el título EXACTO del catálogo, el color que eligió y la cantidad (1 si no dijo otra).
- freeShipping: true SOLO si la Tienda o el Asesor le ofreció claramente el envío GRATIS a este cliente en la conversación (por ejemplo "te lo dejo con envío GRATIS"); si no, false.
- items: si pidió una promo ("promo de 2", "la de 3"), quantity es esa cantidad.
- hasLocation: true si el cliente ya compartió su ubicación de WhatsApp (mensaje con 📍 Ubicación).
- No inventes nada: si un dato no lo dijo el cliente, pon null.

CATÁLOGO:
${products}

CONVERSACIÓN:
${chat}`;
  const response = await generateContent(model, [{ text: prompt }], { temperature: 0, maxOutputTokens: 600, json: true });
  const inputTokens = Number(response.payload?.usageMetadata?.promptTokenCount ?? 0);
  const outputTokens = Number(response.payload?.usageMetadata?.candidatesTokenCount ?? 0);
  if (!response.ok) return null;
  const raw = parseJson(responseText(response.payload)) as ExtractedOrder | null;
  const province = raw?.shippingType === "PROVINCIA" ? validateProvinceOrder(raw, catalog, payment, today) : null;
  const order = province ? null : validateLimaOrder(raw, catalog, today, DELIVERY_ZONES.notCovered);
  console.info("[lima-order]", JSON.stringify({ confirmed: raw?.confirmed ?? null, type: raw?.shippingType ?? null, valid: Boolean(order || province) }));
  return { order, province, raw, inputTokens, outputTokens, model };
}

async function saveLimaOrder(conversationId: string, order: ValidOrder) {
  return db().begin(async (tx) => {
    // Bloqueo por chat para no duplicar el pedido si llegan dos lotes a la vez.
    await tx`SELECT id FROM conversations WHERE id=${conversationId} FOR UPDATE`;
    const again = await tx`SELECT 1 FROM sales_orders WHERE conversation_id=${conversationId} AND status<>'CANCELLED' LIMIT 1`;
    if (again.length) return null;
    const items = order.items.map(({ name, quantity, unitPricePen, subtotalPen }) => ({ name, quantity, unitPricePen, subtotalPen }));
    // El envío pagado va como línea aparte, para que la suma de líneas cuadre con el total.
    if (Number(order.shippingPen) > 0) items.push({ name: "Envío Lima", quantity: 1, unitPricePen: order.shippingPen, subtotalPen: order.shippingPen });
    const [row] = await tx`INSERT INTO sales_orders (conversation_id, request_id, items, total_pen, status, closed_by,
        delivery_city, delivery_district, delivery_address, delivery_reference, delivery_day, delivery_date, payment_method, customer_name)
      VALUES (${conversationId}, ${randomUUID()}, ${JSON.stringify(items)}::text::jsonb, ${order.totalPen}, 'PENDING', 'AI',
        'Lima', ${order.district}, ${order.address}, ${order.reference}, ${order.deliveryDay}, ${order.deliveryDate}, 'CONTRA_ENTREGA', ${order.customerName})
      RETURNING id::text AS id`;
    await tx`UPDATE conversations SET lead_level='WON', updated_at=now() WHERE id=${conversationId}`;
    await tx`INSERT INTO tags (name, color) VALUES ('Compró', '#396244') ON CONFLICT (name) DO NOTHING`;
    await tx`INSERT INTO conversation_tags (conversation_id, tag_id) SELECT ${conversationId}, id FROM tags WHERE name='Compró' ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
      VALUES (${conversationId},'AI_ORDER_LIMA',${JSON.stringify({ orderId: row.id, totalPen: order.totalPen, district: order.district, deliveryDay: order.deliveryDay })}::text::jsonb,'Asistente IA')`;
    return String(row.id);
  });
}

// Si el cliente comparte su ubicación después del voucher, se guarda en el pedido para el motorizado.
export async function attachLocationToLimaOrder(conversationId: string, locationUrl: string) {
  const updated = await db()`UPDATE sales_orders SET delivery_location_url=${locationUrl}, updated_at=now()
    WHERE id=(SELECT id FROM sales_orders WHERE conversation_id=${conversationId} AND status='PENDING' AND payment_method='CONTRA_ENTREGA'
      ORDER BY created_at DESC LIMIT 1) RETURNING id`;
  return updated.length > 0;
}

// Monto del adelanto y Yape, tomados de las reglas aprobadas (Medios de pago / Cobertura de entrega).
export async function loadProvincePayment(): Promise<ProvincePayment | null> {
  const rows = await db()`SELECT content FROM knowledge_entries WHERE status='APPROVED' AND category<>'PRODUCTO'
    AND (content ILIKE '%adelanto%' OR content ILIKE '%yape%') ORDER BY title LIMIT 10`;
  return provincePaymentFromRules(rows.map((row) => String(row.content)));
}

async function saveProvinceOrder(conversationId: string, order: ProvinceOrder) {
  return db().begin(async (tx) => {
    await tx`SELECT id FROM conversations WHERE id=${conversationId} FOR UPDATE`;
    const again = await tx`SELECT 1 FROM sales_orders WHERE conversation_id=${conversationId} AND status<>'CANCELLED' LIMIT 1`;
    if (again.length) return null;
    const items = order.items.map(({ name, quantity, unitPricePen, subtotalPen }) => ({ name, quantity, unitPricePen, subtotalPen }));
    // Agencia de la lista oficial de Shalom: si se reconoce sin dudas, el pedido y el voucher usan su nombre real;
    // si no, queda "por confirmar" en Envíos Shalom con sugerencias para el asesor.
    // Si el cliente eligió su agencia de la lista que le mostró la IA, esa manda.
    const [chosen] = await tx`SELECT chosen_id AS id FROM shalom_agency_offers WHERE conversation_id=${conversationId} AND chosen_id IS NOT NULL`;
    const chosenAgency = chosen ? agencyById(Number(chosen.id)) : null;
    const match = chosenAgency ? { agency: chosenAgency, sure: true, suggestions: [] } : matchAgency(order.agency, order.city);
    if (match.sure && match.agency) order.agency = agencyLabel(match.agency);
    const [row] = await tx`INSERT INTO sales_orders (conversation_id, request_id, items, total_pen, status, closed_by,
        delivery_city, delivery_address, payment_method, customer_name, customer_document, advance_pen, shalom_agency_id, shalom_agency_sure,
        dispatch_date, delivery_day)
      VALUES (${conversationId}, ${randomUUID()}, ${JSON.stringify(items)}::text::jsonb, ${order.totalPen}, 'PENDING', 'AI',
        ${order.city}, ${`Agencia Shalom ${order.agency}`}, 'ADELANTO_YAPE', ${order.customerName}, ${order.customerDocument}, ${order.advancePen},
        ${match.agency?.id ?? null}, ${match.sure}, ${order.shipDate ?? null}::date, ${order.shipDay ? `Envío ${order.shipDay}` : null})
      RETURNING id::text AS id`;
    await tx`INSERT INTO tags (name, color) VALUES ('Adelanto pendiente', '#b7791f') ON CONFLICT (name) DO NOTHING`;
    await tx`INSERT INTO conversation_tags (conversation_id, tag_id) SELECT ${conversationId}, id FROM tags WHERE name='Adelanto pendiente' ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
      VALUES (${conversationId},'AI_ORDER_PROVINCE',${JSON.stringify({ orderId: row.id, totalPen: order.totalPen, city: order.city, advancePen: order.advancePen })}::text::jsonb,'Asistente IA')`;
    return String(row.id);
  });
}

// El cliente de provincia mandó una foto mientras su pedido espera un pago (adelanto o saldo):
// se toma como captura de pago, se marca "Pago por validar" y la IA agradece sin confirmar el pago.
export async function registerProvincePaymentProof(conversationId: string): Promise<string | null> {
  const updated = await db()`UPDATE sales_orders SET advance_proof_at=now(), updated_at=now()
    WHERE id=(SELECT id FROM sales_orders WHERE conversation_id=${conversationId} AND status='PENDING' AND payment_method='ADELANTO_YAPE'
      AND (advance_paid_at IS NULL OR arrived_at IS NOT NULL) ORDER BY created_at DESC LIMIT 1) RETURNING id::text AS id`;
  if (!updated.length) return null;
  await db()`INSERT INTO tags (name, color) VALUES ('Pago por validar', '#a05d02') ON CONFLICT (name) DO NOTHING`;
  await db()`INSERT INTO conversation_tags (conversation_id, tag_id) SELECT ${conversationId}, id FROM tags WHERE name='Pago por validar' ON CONFLICT DO NOTHING`;
  return provinceProofReceived;
}
