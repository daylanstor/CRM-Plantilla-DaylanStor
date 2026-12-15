import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";

// Todos los pendientes (para que Por cobrar no pierda ninguno) y lo demás de los últimos 180 días.
// Lista de pedidos para Pedidos y Por cobrar. Se crean desde el chat; el envío de Lima se mueve en /api/orders/[id]/delivery.
export async function GET(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const assignedUserId = user.role === "ADMIN" ? null : user.id;
  const orders = await db()`
    SELECT sale.id::text AS id, sale.items, sale.total_pen::text AS "totalPen", sale.status,
      sale.closed_by AS "closedBy", sale.paid_at AS "paidAt", sale.created_at AS "createdAt",
      sale.delivery_district AS district, sale.delivery_address AS address, sale.delivery_reference AS reference,
      sale.delivery_day AS "deliveryDay", sale.delivery_location_url AS "locationUrl", sale.payment_method AS "paymentMethod",
      sale.delivery_city AS city, sale.customer_name AS "customerName", sale.version,
      sale.advance_pen::text AS "advancePen", sale.advance_paid_at AS "advancePaidAt", sale.advance_proof_at AS "proofAt", sale.shipped_at AS "shippedAt",
      sale.arrived_at AS "arrivedAt", sale.shipping_tracking AS tracking, sale.shipping_code AS "shippingCode",
      sale.delivery_attempts AS "deliveryAttempts", sale.delivery_note AS "deliveryNote", sale.delivery_failed_at AS "deliveryFailedAt",
      conversation.id::text AS "conversationId",
      COALESCE(contact.display_name, contact.whatsapp_phone) AS contact,
      '+' || contact.whatsapp_phone AS phone
    FROM sales_orders sale
    JOIN conversations conversation ON conversation.id = sale.conversation_id
    JOIN contacts contact ON contact.id = conversation.contact_id
    WHERE (${assignedUserId}::uuid IS NULL OR conversation.assigned_user_id = ${assignedUserId}::uuid)
      AND (sale.status = 'PENDING' OR sale.created_at > now() - interval '180 days')
    ORDER BY sale.created_at DESC
    LIMIT 2000`;
  return NextResponse.json({ orders });
}
