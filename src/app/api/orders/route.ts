import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";

// Lista de pedidos para la página Pedidos (solo lectura). Los pedidos se crean y cambian desde el chat.
export async function GET(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const assignedUserId = user.role === "ADMIN" ? null : user.id;
  const orders = await db()`
    SELECT sale.id::text AS id, sale.items, sale.total_pen::text AS "totalPen", sale.status,
      sale.closed_by AS "closedBy", sale.paid_at AS "paidAt", sale.created_at AS "createdAt",
      sale.delivery_district AS district, sale.delivery_address AS address, sale.delivery_reference AS reference,
      sale.delivery_day AS "deliveryDay", sale.delivery_location_url AS "locationUrl", sale.payment_method AS "paymentMethod",
      conversation.id::text AS "conversationId",
      COALESCE(contact.display_name, contact.whatsapp_phone) AS contact,
      '+' || contact.whatsapp_phone AS phone
    FROM sales_orders sale
    JOIN conversations conversation ON conversation.id = sale.conversation_id
    JOIN contacts contact ON contact.id = conversation.contact_id
    WHERE (${assignedUserId}::uuid IS NULL OR conversation.assigned_user_id = ${assignedUserId}::uuid)
    ORDER BY sale.created_at DESC
    LIMIT 500`;
  return NextResponse.json({ orders });
}
