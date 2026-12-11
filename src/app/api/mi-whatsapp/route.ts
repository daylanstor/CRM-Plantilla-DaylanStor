import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { canAccessConversation, getSession } from "@/lib/auth";

// Chats para atender desde el WhatsApp del celular (gratis):
// - "late": el cliente escribió hace 12 h o más (últimos 30 días), de cualquier origen.
// - "other": llegaron por fuera de los anuncios de Meta (TikTok, directo…) y escribieron hace menos de 12 h.
// Se ocultan los marcados como atendidos hasta que el cliente vuelva a escribir.
export async function GET(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const assignedUserId = user.role === "ADMIN" ? null : user.id;
  const rows = await db()`SELECT conversation.id::text AS id, COALESCE(contact.display_name, contact.whatsapp_phone) AS name,
      contact.whatsapp_phone AS phone, conversation.entry_source AS source, conversation.lead_level AS "leadLevel",
      conversation.interest_product AS product, conversation.last_inbound_at AS "lastInbound",
      (SELECT left(body, 140) FROM messages WHERE conversation_id=conversation.id AND direction='INBOUND' ORDER BY created_at DESC LIMIT 1) AS "lastMessage",
      CASE WHEN conversation.last_inbound_at <= now() - interval '12 hours' THEN 'late' ELSE 'other' END AS bucket
    FROM conversations conversation JOIN contacts contact ON contact.id=conversation.contact_id
    WHERE conversation.last_inbound_at > now() - interval '30 days'
      AND (conversation.last_inbound_at <= now() - interval '12 hours' OR conversation.entry_source <> 'META_AD')
      AND (conversation.handoff_done_at IS NULL OR conversation.handoff_done_at < conversation.last_inbound_at)
      AND conversation.lead_level NOT IN ('WON','LOST')
      AND (${assignedUserId}::uuid IS NULL OR conversation.assigned_user_id = ${assignedUserId}::uuid)
    ORDER BY conversation.last_inbound_at DESC LIMIT 300`;
  return NextResponse.json({ items: rows });
}

// "Ya lo atendí": oculta el chat de la lista hasta que el cliente vuelva a escribir.
export async function POST(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const id = typeof body?.conversationId === "string" ? body.conversationId : "";
  if (!/^[0-9a-f-]{36}$/i.test(id) || !await canAccessConversation(user, id)) return NextResponse.json({ error: "Conversación no válida." }, { status: 400 });
  await db()`UPDATE conversations SET handoff_done_at=now() WHERE id=${id}`;
  return NextResponse.json({ ok: true });
}
