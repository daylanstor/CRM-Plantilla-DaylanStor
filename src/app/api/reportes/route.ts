import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { addDays, isIsoDate, limaDate, limaStart } from "@/lib/lima-time";

// Reportes: orgánico contra anuncio, horarios (cuándo escriben y cuándo compran), productos más vendidos
// y por qué no compraron (motivo que la IA leyó en los chats perdidos). Solo lectura, solo administradores.
export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Solo administradores." }, { status: 403 });
  const params = request.nextUrl.searchParams;
  const today = limaDate();
  const to = isIsoDate(params.get("to")) ? params.get("to")! : today;
  const from = isIsoDate(params.get("from")) ? params.get("from")! : addDays(to, -29);
  if (from > to) return NextResponse.json({ error: "La fecha inicial debe ser anterior a la final." }, { status: 400 });
  const start = limaStart(from), end = limaStart(addDays(to, 1));

  const [origin, originDays, heat, salesHours, products, lost, lostLevel] = await Promise.all([
    db()`SELECT CASE WHEN c.entry_source='META_AD' THEN 'AD' ELSE 'ORGANIC' END AS origin, COUNT(*)::int AS chats,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM sales_orders o WHERE o.conversation_id=c.id AND o.status<>'CANCELLED'))::int AS buyers,
        COALESCE(SUM((SELECT SUM(o.total_pen) FROM sales_orders o WHERE o.conversation_id=c.id AND o.status<>'CANCELLED' AND o.created_at >= ${start}::timestamptz AND o.created_at < ${end}::timestamptz)),0)::float AS revenue
      FROM conversations c WHERE c.created_at >= ${start}::timestamptz AND c.created_at < ${end}::timestamptz GROUP BY 1`,
    db()`SELECT to_char(o.created_at AT TIME ZONE 'America/Lima','YYYY-MM-DD') AS date,
        COALESCE(SUM(o.total_pen) FILTER (WHERE c.entry_source='META_AD'),0)::float AS ad,
        COALESCE(SUM(o.total_pen) FILTER (WHERE c.entry_source<>'META_AD'),0)::float AS organic
      FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id
      WHERE o.status<>'CANCELLED' AND o.created_at >= ${start}::timestamptz AND o.created_at < ${end}::timestamptz GROUP BY 1 ORDER BY 1`,
    db()`SELECT EXTRACT(ISODOW FROM m.created_at AT TIME ZONE 'America/Lima')::int AS dow, EXTRACT(HOUR FROM m.created_at AT TIME ZONE 'America/Lima')::int AS hour, COUNT(*)::int AS count
      FROM messages m WHERE m.direction='INBOUND' AND m.created_at >= ${start}::timestamptz AND m.created_at < ${end}::timestamptz GROUP BY 1,2`,
    db()`SELECT EXTRACT(HOUR FROM o.created_at AT TIME ZONE 'America/Lima')::int AS hour, COUNT(*)::int AS count
      FROM sales_orders o WHERE o.status<>'CANCELLED' AND o.created_at >= ${start}::timestamptz AND o.created_at < ${end}::timestamptz GROUP BY 1`,
    db()`SELECT regexp_replace(item->>'name', ' · color .*$', '') AS product, SUM((item->>'quantity')::numeric)::int AS units,
        SUM((item->>'subtotalPen')::numeric)::float AS revenue, COUNT(DISTINCT o.id)::int AS orders
      FROM sales_orders o, jsonb_array_elements(o.items) item
      WHERE o.status<>'CANCELLED' AND o.created_at >= ${start}::timestamptz AND o.created_at < ${end}::timestamptz
      GROUP BY 1 ORDER BY revenue DESC NULLS LAST LIMIT 15`,
    db()`SELECT COALESCE(NULLIF(trim(s.reason),''),'Sin motivo') AS reason, COALESCE(c.display_name, c.whatsapp_phone) AS name, conv.id::text AS "conversationId"
      FROM conversations conv JOIN contacts c ON c.id=conv.contact_id JOIN conversation_summaries s ON s.conversation_id=conv.id
      WHERE conv.lead_level='LOST' AND s.updated_at >= ${start}::timestamptz AND s.updated_at < ${end}::timestamptz
      ORDER BY s.updated_at DESC LIMIT 60`,
    db()`SELECT conv.lead_level AS level, COUNT(*)::int AS count FROM conversations conv
      WHERE conv.created_at >= ${start}::timestamptz AND conv.created_at < ${end}::timestamptz GROUP BY 1`,
  ]);
  return NextResponse.json({ range: { from, to, today },
    origin: origin.map((r) => ({ origin: String(r.origin), chats: Number(r.chats), buyers: Number(r.buyers), revenue: Number(r.revenue) })),
    originDays: originDays.map((r) => ({ date: String(r.date), ad: Number(r.ad), organic: Number(r.organic) })),
    heat: heat.map((r) => ({ dow: Number(r.dow), hour: Number(r.hour), count: Number(r.count) })),
    salesHours: salesHours.map((r) => ({ hour: Number(r.hour), count: Number(r.count) })),
    products: products.map((r) => ({ product: String(r.product), units: Number(r.units), revenue: Number(r.revenue ?? 0), orders: Number(r.orders) })),
    lost: lost.map((r) => ({ reason: String(r.reason), name: String(r.name), conversationId: String(r.conversationId) })),
    levels: lostLevel.map((r) => ({ level: String(r.level), count: Number(r.count) })) });
}
