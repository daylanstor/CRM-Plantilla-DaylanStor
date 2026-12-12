import { db } from "@/lib/database";
import { geminiJson, list, text } from "@/lib/gemini";

export type ConversationSummary = { summary: string; keyPoints: string[]; nextStep: string; interest: string; messageCount: number; updatedAt: string; stage: string | null; action: string | null; reason: string | null };

export const STAGES = ["NEW", "INTERESTED", "POTENTIAL", "HOT", "PAYMENT_PENDING", "WON", "LOST"];
export const ACTIONS = ["llamar", "escribir", "esperar", "cerrado"];

const INTEREST = ["alto", "medio", "bajo", "sin_dato"];
// Cuántos mensajes nuevos hacen que el resumen se considere desactualizado.
export const STALE_AFTER = 3;

async function currentCount(conversationId: string) {
  const rows = await db()`SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = ${conversationId}`;
  return Number(rows[0]?.count ?? 0);
}

export async function readSummary(conversationId: string) {
  const [rows, count] = await Promise.all([
    db()`SELECT summary, key_points AS "keyPoints", next_step AS "nextStep", interest, message_count AS "messageCount", updated_at AS "updatedAt",
      stage, action, reason FROM conversation_summaries WHERE conversation_id = ${conversationId}`,
    currentCount(conversationId),
  ]);
  const row = rows[0];
  const keyPoints = Array.isArray(row?.keyPoints) ? row.keyPoints.map(String) : [];
  const summary: ConversationSummary | null = row ? { summary: String(row.summary), keyPoints, nextStep: String(row.nextStep ?? ""), interest: String(row.interest ?? "sin_dato"), messageCount: Number(row.messageCount), updatedAt: String(row.updatedAt), stage: row.stage ? String(row.stage) : null, action: row.action ? String(row.action) : null, reason: row.reason ? String(row.reason) : null } : null;
  return { summary, totalMessages: count, stale: summary ? count - summary.messageCount >= STALE_AFTER : count >= 2 };
}

export async function buildSummary(conversationId: string, force = false) {
  const existing = await readSummary(conversationId);
  if (!force && existing.summary && !existing.stale) return existing;
  const rows = await db()`SELECT direction, sender, body FROM (
      SELECT direction, sender, body, created_at FROM messages WHERE conversation_id = ${conversationId} AND body IS NOT NULL AND body <> ''
      ORDER BY created_at DESC LIMIT 80) recent ORDER BY created_at ASC`;
  const lines = rows
    .filter((row) => !/^\[(?:Audio|Imagen|Video|Archivo|Documento) recibido\]$/i.test(String(row.body)))
    .map((row) => `${row.direction === "INBOUND" ? "Cliente" : row.sender === "AI" ? "Asistente IA" : "Asesor"}: ${String(row.body).replace(/\s+/g, " ").slice(0, 400)}`);
  if (lines.length < 2) return existing;
  const conversation = lines.join("\n").slice(-12000);
  const prompt = `Eres un asistente que resume conversaciones de ventas por WhatsApp para que un asesor entienda rápido, sin leer todo el historial.
Usa SOLO lo que dice la conversación; no inventes datos. Responde en español.
Devuelve JSON válido con este formato exacto:
{"resumen":"máximo 3 frases claras sobre qué quiere el cliente y en qué punto está","puntos":["hasta 5 datos clave: producto de interés, cantidad, zona o distrito, objeciones, datos de entrega o pago, estado del pedido"],"siguiente_paso":"una acción concreta para el asesor","interes":"alto|medio|bajo|sin_dato","etapa":"NEW|INTERESTED|POTENTIAL|HOT|PAYMENT_PENDING|WON|LOST","accion":"llamar|escribir|esperar|cerrado","motivo":"una frase corta que explique la etapa"}

ETAPAS (elige la que mejor describe dónde está el cliente AHORA):
- NEW: solo saludó o aún no dijo qué busca.
- INTERESTED: preguntó por un producto o el precio.
- POTENTIAL: pidió detalles (colores, medidas, envío, formas de pago) y está evaluando.
- HOT: quiere comprar: eligió color o cantidad, dio datos de entrega o preguntó cómo pagar.
- PAYMENT_PENDING: el pedido quedó acordado y falta el pago, el adelanto o la entrega contra entrega.
- WON: compró, pagó o recibió su pedido.
- LOST: dijo que no le interesa, que ya compró en otro lado, o pidió que no le escriban.
ACCIÓN para el asesor:
- llamar: cliente caliente o con pedido pendiente que dejó de responder, o pidió que lo llamen.
- escribir: hay una pregunta del cliente sin responder o conviene un seguimiento por WhatsApp.
- esperar: el último paso lo tiene el cliente y no ha pasado mucho tiempo, o el pedido ya está en camino.
- cerrado: compra terminada o cliente perdido; no hace falta hacer nada.

CONVERSACIÓN:
${conversation}`;
  const { data, model } = await geminiJson(prompt, { maxOutputTokens: 900, conversationId });
  const summary = text(data.resumen, 600);
  if (!summary) throw new Error("La IA no devolvió un resumen.");
  const interest = INTEREST.includes(String(data.interes)) ? String(data.interes) : "sin_dato";
  const count = await currentCount(conversationId);
  const stage = STAGES.includes(String(data.etapa)) ? String(data.etapa) : null;
  const action = ACTIONS.includes(String(data.accion)) ? String(data.accion) : null;
  await db()`INSERT INTO conversation_summaries (conversation_id, summary, key_points, next_step, interest, message_count, model, stage, action, reason, updated_at)
    VALUES (${conversationId}, ${summary}, ${JSON.stringify(list(data.puntos, 5, 200))}::text::jsonb, ${text(data.siguiente_paso, 300)}, ${interest}, ${count}, ${model},
      ${stage}, ${action}, ${text(data.motivo, 200) || null}, now())
    ON CONFLICT (conversation_id) DO UPDATE SET summary = EXCLUDED.summary, key_points = EXCLUDED.key_points, next_step = EXCLUDED.next_step,
      interest = EXCLUDED.interest, message_count = EXCLUDED.message_count, model = EXCLUDED.model,
      stage = EXCLUDED.stage, action = EXCLUDED.action, reason = EXCLUDED.reason, updated_at = now()`;
  return readSummary(conversationId);
}
