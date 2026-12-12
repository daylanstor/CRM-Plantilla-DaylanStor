import { db } from "@/lib/database";
import { buildSummary, STAGES } from "@/lib/conversation-summary";

// Aplica la etapa que la IA leyó en la conversación, respetando lo que decidió el asesor
// y sin bajar a un cliente que ya compró (salvo que la IA lo vea perdido, que se ignora también).
export async function applyStage(conversationId: string, stage: string | null) {
  if (!stage || !STAGES.includes(stage)) return false;
  const rows = await db()`UPDATE conversations SET lead_level=${stage}, updated_at=now()
    WHERE id=${conversationId} AND lead_level <> ${stage} AND lead_level <> 'WON'
      AND (lead_level_manual_at IS NULL OR lead_level_manual_at < (SELECT MAX(created_at) FROM messages WHERE conversation_id=${conversationId}))
    RETURNING id`;
  if (rows.length) await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
    VALUES (${conversationId},'LEAD_STAGE_AI',${JSON.stringify({ stage })}::jsonb,'Asistente IA')`;
  return rows.length > 0;
}

export async function classifyConversation(conversationId: string) {
  const result = await buildSummary(conversationId, true);
  await applyStage(conversationId, result.summary?.stage ?? null);
  return result;
}

// Solo chats de anuncios de Meta, con mensajes nuevos desde su última clasificación, tranquilos hace 3 minutos y activos en los últimos 30 días.
async function pendingConversations(limit: number) {
  return db()`SELECT conversation.id::text AS id FROM conversations conversation
    LEFT JOIN conversation_summaries summary ON summary.conversation_id = conversation.id
    WHERE conversation.entry_source = 'META_AD' AND GREATEST(conversation.last_inbound_at, COALESCE(conversation.last_outbound_at, to_timestamp(0))) > now() - interval '30 days'
      AND (SELECT COUNT(*) FROM messages WHERE conversation_id = conversation.id) >= 2
      AND (SELECT MAX(created_at) FROM messages WHERE conversation_id = conversation.id) < now() - interval '3 minutes'
      AND (summary.conversation_id IS NULL OR summary.stage IS NULL
        OR (SELECT COUNT(*) FROM messages WHERE conversation_id = conversation.id) > summary.message_count)
    ORDER BY GREATEST(conversation.last_inbound_at, COALESCE(conversation.last_outbound_at, to_timestamp(0))) DESC
    LIMIT ${limit}`;
}

let lastRun = 0;
// Se revisa como máximo una vez por minuto y clasifica pocos chats por vez para no gastar de golpe.
export async function processLeadStages(limit = 3) {
  if (process.env.LEAD_STAGE_AI === "false") return 0;
  if (Date.now() - lastRun < 60_000) return 0;
  lastRun = Date.now();
  return classifyPending(limit);
}

export async function classifyPending(limit: number) {
  let done = 0;
  for (const row of await pendingConversations(limit)) {
    try { await classifyConversation(String(row.id)); done++; }
    catch (error) { console.error("[etapa] No se pudo clasificar:", error instanceof Error ? error.message.slice(0, 160) : "error"); }
  }
  return done;
}
