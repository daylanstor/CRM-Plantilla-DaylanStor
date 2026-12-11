import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";

// Contadores del menú lateral (solo lectura). Mismas reglas que los filtros de la bandeja:
// "Necesita atención" = sin leer, por responder o derivada a asesor; "Ventas" = cliente listo, pago pendiente o ganado.
export async function GET(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const assignedUserId = user.role === "ADMIN" ? null : user.id;
  const [row] = await db()`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE conversation.inbox_state IN ('UNREAD','PENDING_REPLY')
        OR conversation.automation_mode = 'ESCALATED'
        OR EXISTS (SELECT 1 FROM messages message WHERE message.conversation_id = conversation.id
          AND message.direction = 'INBOUND'
          AND message.created_at > COALESCE(conversation.operator_last_seen_at, to_timestamp(0))))::int AS attention,
      COUNT(*) FILTER (WHERE conversation.lead_level IN ('HOT','PAYMENT_PENDING','WON'))::int AS sales,
      COUNT(*) FILTER (WHERE conversation.entry_source = 'META_AD')::int AS "metaAds"
    FROM conversations conversation
    WHERE (${assignedUserId}::uuid IS NULL OR conversation.assigned_user_id = ${assignedUserId}::uuid)`;
  const [orders] = await db()`
    SELECT COUNT(*)::int AS pending FROM sales_orders sale
    JOIN conversations conversation ON conversation.id = sale.conversation_id
    WHERE sale.status = 'PENDING'
      AND (${assignedUserId}::uuid IS NULL OR conversation.assigned_user_id = ${assignedUserId}::uuid)`;
  const [tasks] = await db()`
    SELECT COUNT(*)::int AS open FROM follow_up_tasks task
    JOIN conversations conversation ON conversation.id = task.conversation_id
    WHERE task.status = 'OPEN' AND task.due_at < now()
      AND (${assignedUserId}::uuid IS NULL OR conversation.assigned_user_id = ${assignedUserId}::uuid)`;
  // Mismas reglas que la lista "Atender en mi WhatsApp".
  const [handoff] = await db()`
    SELECT COUNT(*)::int AS total FROM conversations conversation
    WHERE conversation.last_inbound_at > now() - interval '30 days'
      AND conversation.entry_source <> 'META_AD'
      AND (conversation.handoff_done_at IS NULL OR conversation.handoff_done_at < conversation.last_inbound_at)
      AND conversation.lead_level NOT IN ('WON','LOST')
      AND (${assignedUserId}::uuid IS NULL OR conversation.assigned_user_id = ${assignedUserId}::uuid)`;
  return NextResponse.json({
    conversations: row?.total ?? 0,
    attention: row?.attention ?? 0,
    sales: row?.sales ?? 0,
    metaAds: row?.metaAds ?? 0,
    pendingOrders: orders?.pending ?? 0,
    overdueTasks: tasks?.open ?? 0,
    whatsappHandoff: handoff?.total ?? 0,
    userName: user.name,
    role: user.role,
  });
}
