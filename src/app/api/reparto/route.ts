import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { isIsoDate, limaDate } from "@/lib/lima-time";

// Hoja de reparto de Lima: pedidos contra entrega pendientes de un día, agrupados por distrito, para imprimir o mandar al motorizado.
// Sin día = todos los pendientes sin fecha o atrasados hasta hoy. Solo lectura.
export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  // Administrador y motorizado ven todas las entregas; el asesor, solo las de sus chats.
  const mine = user.role === "ADMIN" || user.role === "COURIER" ? null : user.id;
  const today = limaDate();
  const date = isIsoDate(request.nextUrl.searchParams.get("date")) ? request.nextUrl.searchParams.get("date")! : today;
  const rows = await db()`
    SELECT sale.id::text AS id, sale.conversation_id::text AS "conversationId", sale.items, sale.total_pen::float AS total,
      COALESCE(sale.customer_name, contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone,
      sale.delivery_district AS district, sale.delivery_address AS address, sale.delivery_reference AS reference,
      sale.delivery_location_url AS "locationUrl", sale.delivery_day AS "deliveryDay", to_char(sale.delivery_date,'YYYY-MM-DD') AS "deliveryDate",
      sale.shipped_at AS "shippedAt", sale.delivery_attempts AS attempts, sale.delivery_note AS "lastNote"
    FROM sales_orders sale
    JOIN conversations conversation ON conversation.id = sale.conversation_id
    JOIN contacts contact ON contact.id = conversation.contact_id
    WHERE sale.status='PENDING' AND sale.payment_method='CONTRA_ENTREGA'
      AND (sale.delivery_date = ${date}::date OR (${date} = ${today} AND (sale.delivery_date IS NULL OR sale.delivery_date < ${today}::date)))
      AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)
    ORDER BY sale.delivery_district NULLS LAST, sale.created_at`;
  // Clave pública de MapTiler (estilo parecido a Google Maps). Es de navegador: se limita por dominio en MapTiler.
  const mapKey = /^[A-Za-z0-9]{10,64}$/.test(process.env.MAPTILER_KEY ?? "") ? process.env.MAPTILER_KEY! : null;
  return NextResponse.json({ date, today, role: user.role, name: user.name, mapKey, orders: rows.map((r) => ({ ...r, total: Number(r.total) })) });
}
