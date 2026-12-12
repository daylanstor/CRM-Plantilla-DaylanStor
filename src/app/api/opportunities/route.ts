import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { classifyPending } from "@/lib/lead-stage";

// Embudo de Oportunidades (solo chats que llegaron por anuncios de Meta): cada chat con la etapa, el motivo y la acción que la IA leyó en su conversación.
export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const rows = await db()`
    SELECT conversation.id::text AS "conversationId", contact.id::text AS id,
      COALESCE(contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone, contact.city,
      conversation.lead_level AS "leadLevel", conversation.interest_product AS product,
      conversation.last_inbound_at AS "lastInboundAt", conversation.last_outbound_at AS "lastOutboundAt",
      conversation.automation_mode AS "automationMode",
      (SELECT direction FROM messages WHERE conversation_id = conversation.id ORDER BY created_at DESC LIMIT 1) = 'INBOUND' AS "waitingReply",
      summary.summary, summary.next_step AS "nextStep", summary.action, summary.reason, summary.updated_at AS "classifiedAt",
      COALESCE(tag_list.items, ARRAY[]::text[]) AS tags
    FROM conversations conversation
    JOIN contacts contact ON contact.id = conversation.contact_id
    LEFT JOIN conversation_summaries summary ON summary.conversation_id = conversation.id
    LEFT JOIN LATERAL (SELECT ARRAY_AGG(tag.name ORDER BY tag.name) AS items FROM conversation_tags ct
      JOIN tags tag ON tag.id = ct.tag_id WHERE ct.conversation_id = conversation.id) tag_list ON TRUE
    WHERE conversation.entry_source = 'META_AD'
      AND (${user.role} = 'ADMIN' OR conversation.assigned_user_id = ${user.id}::uuid)
    ORDER BY GREATEST(conversation.last_inbound_at, COALESCE(conversation.last_outbound_at, to_timestamp(0))) DESC NULLS LAST
    LIMIT 300`;
  const pending = await db()`SELECT COUNT(*)::int AS count FROM conversations conversation
    LEFT JOIN conversation_summaries summary ON summary.conversation_id = conversation.id
    WHERE conversation.entry_source = 'META_AD' AND GREATEST(conversation.last_inbound_at, COALESCE(conversation.last_outbound_at, to_timestamp(0))) > now() - interval '30 days'
      AND (SELECT COUNT(*) FROM messages WHERE conversation_id = conversation.id) >= 2
      AND (summary.conversation_id IS NULL OR summary.stage IS NULL
        OR (SELECT COUNT(*) FROM messages WHERE conversation_id = conversation.id) > summary.message_count)`;
  return NextResponse.json({ items: rows, pending: Number(pending[0]?.count ?? 0), canClassify: user.role === "ADMIN" });
}

// "Clasificar ahora": solo administradores; procesa unos pocos chats por clic.
export async function POST(request: NextRequest) {
  const user = await getSession(request);
  if (!user || user.role !== "ADMIN") return NextResponse.json({ error: "Solo administradores." }, { status: 403 });
  const done = await classifyPending(8);
  return NextResponse.json({ ok: true, done });
}
