import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { addDays, limaDate, limaStart } from "@/lib/lima-time";

// Mi día: lo que hay que hacer hoy, juntando pedidos, cobros, chats y seguimientos. Solo lectura.
// Un asesor ve solo sus chats; el administrador ve todo.
export async function GET(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const mine = user.role === "ADMIN" ? null : user.id;
  const today = limaDate();
  const start = limaStart(today), yesterday = limaStart(addDays(today, -1)), tomorrow = limaStart(addDays(today, 1));
  const [sales, toShip, atAgency, advance, hot, tasks, calls, closing] = await Promise.all([
    db()`SELECT COUNT(*) FILTER (WHERE sale.created_at >= ${start}::timestamptz)::int AS "todayOrders",
        COALESCE(SUM(sale.total_pen) FILTER (WHERE sale.created_at >= ${start}::timestamptz),0)::float AS "todayRevenue",
        COUNT(*) FILTER (WHERE sale.created_at < ${start}::timestamptz)::int AS "yesterdayOrders",
        COALESCE(SUM(sale.total_pen) FILTER (WHERE sale.created_at < ${start}::timestamptz),0)::float AS "yesterdayRevenue"
      FROM sales_orders sale JOIN conversations conversation ON conversation.id=sale.conversation_id
      WHERE sale.status<>'CANCELLED' AND sale.created_at >= ${yesterday}::timestamptz AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)`,
    db()`SELECT COALESCE(contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone, conversation.id::text AS "conversationId", sale.total_pen::float AS amount, to_char(COALESCE(sale.delivery_date, sale.dispatch_date), 'YYYY-MM-DD') AS "deliveryDate", sale.delivery_day AS "deliveryDay",
        CASE WHEN sale.payment_method='ADELANTO_YAPE' THEN 'Shalom · ' || COALESCE(sale.delivery_city,'provincia') ELSE sale.delivery_district END AS district
      FROM sales_orders sale JOIN conversations conversation ON conversation.id=sale.conversation_id JOIN contacts contact ON contact.id=conversation.contact_id
      WHERE sale.status='PENDING' AND sale.shipped_at IS NULL
        AND ((sale.payment_method='CONTRA_ENTREGA' AND (sale.delivery_date IS NULL OR sale.delivery_date <= ${today}::date))
          OR (sale.payment_method='ADELANTO_YAPE' AND sale.advance_paid_at IS NOT NULL AND (sale.dispatch_date IS NULL OR sale.dispatch_date <= ${today}::date))) AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)
      ORDER BY COALESCE(sale.delivery_date, sale.dispatch_date) NULLS LAST, sale.created_at LIMIT 20`,
    db()`SELECT COALESCE(contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone, conversation.id::text AS "conversationId", (sale.total_pen - COALESCE(sale.advance_pen,0))::float AS amount, sale.arrived_at AS since
      FROM sales_orders sale JOIN conversations conversation ON conversation.id=sale.conversation_id JOIN contacts contact ON contact.id=conversation.contact_id
      WHERE sale.status='PENDING' AND sale.payment_method='ADELANTO_YAPE' AND sale.arrived_at IS NOT NULL AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)
      ORDER BY sale.arrived_at LIMIT 20`,
    db()`SELECT COALESCE(contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone, conversation.id::text AS "conversationId", COALESCE(sale.advance_pen, sale.total_pen)::float AS amount, sale.created_at AS since,
        CASE WHEN sale.advance_proof_at IS NOT NULL THEN 'captura' END AS note
      FROM sales_orders sale JOIN conversations conversation ON conversation.id=sale.conversation_id JOIN contacts contact ON contact.id=conversation.contact_id
      WHERE sale.status='PENDING' AND sale.payment_method='ADELANTO_YAPE' AND sale.advance_paid_at IS NULL AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)
      ORDER BY sale.created_at LIMIT 20`,
    db()`SELECT COALESCE(contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone, conversation.id::text AS "conversationId", conversation.lead_level AS level, conversation.last_inbound_at AS since
      FROM conversations conversation JOIN contacts contact ON contact.id=conversation.contact_id
      WHERE conversation.lead_level IN ('HOT','PAYMENT_PENDING') AND conversation.last_inbound_at > now() - interval '7 days'
        AND conversation.last_inbound_at > COALESCE(conversation.last_outbound_at, to_timestamp(0)) AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)
      ORDER BY conversation.last_inbound_at LIMIT 20`,
    db()`SELECT COALESCE(contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone, conversation.id::text AS "conversationId", task.note, task.due_at AS since
      FROM follow_up_tasks task JOIN conversations conversation ON conversation.id=task.conversation_id JOIN contacts contact ON contact.id=conversation.contact_id
      WHERE task.status='OPEN' AND task.due_at < ${tomorrow}::timestamptz AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)
      ORDER BY task.due_at LIMIT 20`,
    db()`SELECT COALESCE(contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone, conversation.id::text AS "conversationId", summary.reason AS note, conversation.lead_level AS level
      FROM conversations conversation JOIN contacts contact ON contact.id=conversation.contact_id
      JOIN conversation_summaries summary ON summary.conversation_id=conversation.id
      WHERE summary.action='llamar' AND conversation.lead_level NOT IN ('WON','LOST')
        AND GREATEST(conversation.last_inbound_at, COALESCE(conversation.last_outbound_at, to_timestamp(0))) > now() - interval '14 days' AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)
      ORDER BY conversation.last_inbound_at DESC NULLS LAST LIMIT 20`,
    db()`SELECT COALESCE(contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone, conversation.id::text AS "conversationId", conversation.last_inbound_at AS since
      FROM conversations conversation JOIN contacts contact ON contact.id=conversation.contact_id
      WHERE conversation.last_inbound_at BETWEEN now() - interval '24 hours' AND now() - interval '20 hours'
        AND conversation.lead_level NOT IN ('WON','LOST') AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)
      ORDER BY conversation.last_inbound_at LIMIT 20`,
  ]);
  const list = (rows: readonly Record<string, unknown>[]) => rows.map((row) => ({ ...row, amount: row.amount == null ? null : Number(row.amount) }));
  return NextResponse.json({ today, name: user.name, sales: sales[0], toShip: list(toShip), atAgency: list(atAgency), advance: list(advance),
    hot: list(hot), tasks: list(tasks), calls: list(calls), closing: list(closing) });
}
