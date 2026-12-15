import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { agencyById, agencyLabel, checkMassRow, isPackage, matchAgency, ORIGIN_AGENCIES, originName, searchAgencies } from "@/lib/shalom/agencias";

// Envíos Shalom: pedidos de provincia, agencia reconocida o por confirmar, y datos para el Excel masivo. Solo ADMIN.
async function guard(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { error: NextResponse.json({ error: "Sesión requerida." }, { status: 401 }) };
  if (user.role !== "ADMIN") return { error: NextResponse.json({ error: "Solo administradores." }, { status: 403 }) };
  return { user };
}
const brief = (a: { id: number; nombre: string; dir: string }) => ({ id: a.id, label: agencyLabel(a as never), name: a.nombre, address: a.dir });

export async function GET(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const q = request.nextUrl.searchParams.get("q");
  if (q !== null) return NextResponse.json({ agencies: searchAgencies(q, 12).map(brief) });

  const [settings, rows] = await Promise.all([
    db()`SELECT origin_agency_id AS "originAgencyId", package, tracking_enabled AS "trackingEnabled" FROM shalom_settings WHERE id = 1`,
    db()`SELECT o.id::text AS id, o.conversation_id::text AS "conversationId", o.customer_name AS "customerName", o.customer_document AS document,
        ct.whatsapp_phone AS phone, o.delivery_city AS city, o.delivery_address AS address, o.shalom_agency_id AS "agencyId", o.shalom_agency_sure AS sure,
        o.total_pen::float AS total, o.advance_pen::float AS advance, o.advance_paid_at AS "advancePaidAt", o.advance_proof_at AS "proofAt", o.shipped_at AS "shippedAt", to_char(o.dispatch_date, 'YYYY-MM-DD') AS "dispatchDate",
        o.arrived_at AS "arrivedAt", o.shipping_tracking AS tracking, o.shalom_excel_at AS "excelAt", o.created_at AS "createdAt",
        o.shalom_status AS "shalomStatus", o.shalom_status_text AS "shalomStatusText", o.shalom_delayed AS "shalomDelayed", o.shalom_checked_at AS "shalomCheckedAt",
        COALESCE((SELECT SUM((i->>'quantity')::numeric) FROM jsonb_array_elements(o.items) i), 1)::int AS quantity
      FROM sales_orders o JOIN conversations c ON c.id = o.conversation_id JOIN contacts ct ON ct.id = c.contact_id
      WHERE o.payment_method = 'ADELANTO_YAPE' AND o.status = 'PENDING'
      ORDER BY o.created_at DESC LIMIT 300`,
  ]);
  const orders = rows.map((o) => {
    const agency = agencyById(o.agencyId);
    const match = !o.sure ? matchAgency(String(o.address ?? "").replace(/^Agencia Shalom\s*/i, ""), o.city ? String(o.city) : null) : null;
    const check = checkMassRow({ customer: String(o.customerName ?? ""), document: o.document, phone: o.phone, agencyId: o.sure ? o.agencyId : null, quantity: o.quantity });
    return { ...o, agency: agency ? brief(agency) : null, suggestions: (match ? (match.agency ? [match.agency, ...match.suggestions] : match.suggestions) : []).slice(0, 6).map(brief),
      massReady: check.ok, massReasons: check.ok ? [] : check.reasons };
  });
  const s = settings[0] ?? { originAgencyId: null, package: "PAQUETE S", trackingEnabled: false };
  return NextResponse.json({
    settings: { ...s, originLabel: originName(s.originAgencyId) },
    origins: ORIGIN_AGENCIES.map((a) => ({ id: a.id, label: agencyLabel(a) })).sort((a, b) => a.label.localeCompare(b.label)),
    orders,
  });
}

export async function PUT(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const body = await request.json().catch(() => null);
  const origin = body?.originAgencyId === null ? null : Number(body?.originAgencyId);
  if (origin !== null && !originName(origin)) return NextResponse.json({ error: "Elige una agencia de origen de la lista." }, { status: 400 });
  if (!isPackage(body?.package)) return NextResponse.json({ error: "Tipo de paquete no válido." }, { status: 400 });
  await db()`UPDATE shalom_settings SET origin_agency_id = ${origin}, package = ${body.package},
    tracking_enabled = ${Boolean(body?.trackingEnabled)}, updated_at = now() WHERE id = 1`;
  return NextResponse.json({ ok: true });
}

// Elegir la agencia de un pedido (cuando la IA no la reconoció sin dudas).
export async function POST(request: NextRequest) {
  const { user, error } = await guard(request); if (error) return error;
  const body = await request.json().catch(() => null);
  const orderId = String(body?.orderId ?? "");
  const agency = agencyById(Number(body?.agencyId));
  if (!/^[0-9a-f-]{36}$/i.test(orderId) || !agency || agency.recibe === false) return NextResponse.json({ error: "Elige una agencia que reciba envíos." }, { status: 400 });
  const rows = await db()`UPDATE sales_orders SET shalom_agency_id = ${agency.id}, shalom_agency_sure = true,
      delivery_address = ${`Agencia Shalom ${agencyLabel(agency)}`}, updated_at = now()
    WHERE id = ${orderId} AND status = 'PENDING' AND payment_method = 'ADELANTO_YAPE' RETURNING conversation_id::text AS "conversationId"`;
  if (!rows.length) return NextResponse.json({ error: "El pedido ya cambió. Actualiza la página." }, { status: 409 });
  await db()`INSERT INTO crm_audit_log (conversation_id, action, details, actor_name)
    VALUES (${rows[0].conversationId}, 'SHALOM_AGENCY', ${JSON.stringify({ orderId, agencyId: agency.id })}::text::jsonb, ${user!.name})`;
  return NextResponse.json({ ok: true, label: agencyLabel(agency) });
}
