import { randomUUID } from "node:crypto";
import { db } from "@/lib/database";
import { generateContent } from "@/lib/ai-provider";
import { DELIVERY_ZONES } from "@/lib/brand";
import { limaVoucher, mayContainOrderData, validateLimaOrder, type ExtractedOrder, type ValidOrder } from "@/lib/lima-order-rules";

// Pedidos de Lima contra entrega: cuando el cliente de Lima dio su dirección y confirmó el día de entrega,
// la IA registra la compra (pedido PENDIENTE de pago contra entrega), pone la etiqueta "Compró",
// marca el chat como ganado y responde con un voucher. En provincia no aplica (adelanto por Yape).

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
  const extracted = await extractLimaOrder(chat, catalog.map((p) => ({ title: String(p.title), content: String(p.content) })));
  if (!extracted) return null;
  const { order, raw, inputTokens, outputTokens } = extracted;
  if (!order) return null;
  const orderId = await saveLimaOrder(input.conversationId, order);
  if (!orderId) return null;
  return { voucher: limaVoucher(order, raw?.hasLocation !== true), orderId, inputTokens, outputTokens, model };
}

// Lee la conversación con la IA y devuelve el pedido validado (o null si aún no está confirmado). No guarda nada.
export async function extractLimaOrder(chat: string, catalog: Array<{ title: string; content: string }>): Promise<{ order: ValidOrder | null; raw: ExtractedOrder | null; inputTokens: number; outputTokens: number; model: string } | null> {
  const model = process.env.GOOGLE_AI_MODEL;
  if (!model || !catalog.length) return null;
  const today = limaToday();
  const weekday = WEEKDAYS[new Date(`${today}T12:00:00Z`).getUTCDay()];
  const products = catalog.map((p) => `- ${p.title}\n${String(p.content).split("\n").filter((line) => /color|rosado|blanco|plomo|negro|azul|rojo|gris|precio/i.test(line)).slice(0, 8).join("\n")}`).join("\n");
  const prompt = `Analiza esta conversación de WhatsApp de una tienda en Perú y extrae el pedido del cliente. Hoy es ${weekday} ${today} (hora de Lima).
Devuelve SOLO JSON con este formato:
{"confirmed":false,"city":null,"district":null,"address":null,"reference":null,"deliveryDate":null,"deliveryDayText":null,"customerName":null,"hasLocation":false,"items":[{"product":"título exacto del catálogo","color":null,"quantity":1}]}
Reglas:
- confirmed=true SOLO si el cliente aceptó claramente hacer el pedido Y ya quedó acordado el día de entrega (por ejemplo dijo "sí, para mañana", "confirmo para el sábado" o respondió que sí a la confirmación del pedido). Si solo pregunta precios, colores o envíos, confirmed=false.
- city: la ciudad o región que dijo el cliente ("Lima", "Callao", "Arequipa"...). district: el distrito exacto que dijo el cliente.
- address: la dirección tal como la dio el cliente (calle, número, mz/lote, urbanización). reference: referencia si la dio.
- deliveryDate: la fecha de entrega acordada en formato YYYY-MM-DD calculada desde hoy ("mañana" = el día siguiente). deliveryDayText: cómo lo dijo el cliente.
- items: productos que el cliente pidió, con el título EXACTO del catálogo, el color que eligió y la cantidad (1 si no dijo otra).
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
  const order = validateLimaOrder(raw, catalog, today, DELIVERY_ZONES.notCovered);
  console.info("[lima-order]", JSON.stringify({ confirmed: raw?.confirmed ?? null, valid: Boolean(order) }));
  return { order, raw, inputTokens, outputTokens, model };
}

async function saveLimaOrder(conversationId: string, order: ValidOrder) {
  return db().begin(async (tx) => {
    // Bloqueo por chat para no duplicar el pedido si llegan dos lotes a la vez.
    await tx`SELECT id FROM conversations WHERE id=${conversationId} FOR UPDATE`;
    const again = await tx`SELECT 1 FROM sales_orders WHERE conversation_id=${conversationId} AND status<>'CANCELLED' LIMIT 1`;
    if (again.length) return null;
    const items = order.items.map(({ name, quantity, unitPricePen, subtotalPen }) => ({ name, quantity, unitPricePen, subtotalPen }));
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
