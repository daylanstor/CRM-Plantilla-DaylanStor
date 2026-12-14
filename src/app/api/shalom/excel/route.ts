import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { checkMassRow, originName } from "@/lib/shalom/agencias";
import { massExcel } from "@/lib/shalom/excel-masivo";
import { limaDate } from "@/lib/lima-time";

// Descarga el Excel de carga masiva de Shalom Pro con los pedidos elegidos. Solo entran filas completas.
export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Solo administradores." }, { status: 403 });
  const ids = (request.nextUrl.searchParams.get("ids") ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 300);
  if (!ids.length) return NextResponse.json({ error: "Elige al menos un pedido." }, { status: 400 });
  const settings = (await db()`SELECT origin_agency_id AS "originAgencyId", package FROM shalom_settings WHERE id = 1`)[0];
  const origin = originName(settings?.originAgencyId);
  if (!origin) return NextResponse.json({ error: "Primero elige tu agencia de origen (desde dónde despachas)." }, { status: 400 });
  const rows = await db()`SELECT o.id::text AS id, o.customer_name AS "customerName", o.customer_document AS document, ct.whatsapp_phone AS phone,
      CASE WHEN o.shalom_agency_sure THEN o.shalom_agency_id END AS "agencyId",
      COALESCE((SELECT SUM((i->>'quantity')::numeric) FROM jsonb_array_elements(o.items) i), 1)::int AS quantity
    FROM sales_orders o JOIN conversations c ON c.id = o.conversation_id JOIN contacts ct ON ct.id = c.contact_id
    WHERE o.id = ANY(string_to_array(${ids.join(",")}, ',')::uuid[]) AND o.status = 'PENDING' AND o.payment_method = 'ADELANTO_YAPE'
    ORDER BY o.created_at`;
  const lines = [];
  const used: string[] = [];
  for (const r of rows) {
    const check = checkMassRow({ customer: String(r.customerName ?? ""), document: r.document, phone: r.phone, agencyId: r.agencyId, quantity: r.quantity });
    if (!check.ok) continue;
    // Una unidad = un paquete; varias unidades van en el mismo paquete (CANTIDAD = bultos).
    lines.push({ document: check.document, phone: check.phone, origin, destination: check.destination, pkg: String(settings.package), quantity: 1 });
    used.push(String(r.id));
  }
  if (!lines.length) return NextResponse.json({ error: "Ninguno de los pedidos elegidos está completo para la carga masiva." }, { status: 400 });
  await db()`UPDATE sales_orders SET shalom_excel_at = now() WHERE id = ANY(string_to_array(${used.join(",")}, ',')::uuid[])`;
  const bytes = massExcel(lines);
  return new NextResponse(Buffer.from(bytes), { headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="shalom-masivo-${limaDate()}.xlsx"`,
    "Cache-Control": "no-store",
  } });
}
