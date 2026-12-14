import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { metaInsights } from "@/lib/meta-insights";

// Métricas de Meta Ads cruzadas con lo que pasó en el CRM (chats, pedidos y ventas por anuncio). Solo lectura.
const DAY = 86_400_000;
const isDate = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00-05:00`)));
const limaDate = (time: number) => new Date(time - 5 * 3_600_000).toISOString().slice(0, 10);

export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Solo administradores." }, { status: 403 });
  const params = request.nextUrl.searchParams;
  const today = limaDate(Date.now());
  const to = isDate(params.get("to")) ? params.get("to")! : today;
  const from = isDate(params.get("from")) ? params.get("from")! : limaDate(Date.parse(`${to}T00:00:00-05:00`) - 6 * DAY);
  if (from > to) return NextResponse.json({ error: "La fecha inicial debe ser anterior a la final." }, { status: 400 });
  const start = `${from}T00:00:00-05:00`;
  const end = new Date(Date.parse(`${to}T00:00:00-05:00`) + DAY).toISOString();
  const [meta, crmByAd, crmDays] = await Promise.all([
    metaInsights(from, to),
    db()`SELECT COALESCE(c.referral_source_id, '') AS "adId", MAX(c.referral_headline) AS headline, COUNT(*)::int AS chats,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM sales_orders o WHERE o.conversation_id=c.id AND o.status<>'CANCELLED'))::int AS orders,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM sales_orders o WHERE o.conversation_id=c.id AND o.status='PAID'))::int AS paid,
        COALESCE(SUM((SELECT SUM(o.total_pen) FROM sales_orders o WHERE o.conversation_id=c.id AND o.status<>'CANCELLED')), 0)::float AS revenue
      FROM conversations c
      WHERE c.entry_source='META_AD' AND c.referral_at >= ${start}::timestamptz AND c.referral_at < ${end}::timestamptz
      GROUP BY 1`,
    db()`SELECT to_char(c.referral_at AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS date, COUNT(*)::int AS chats,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM sales_orders o WHERE o.conversation_id=c.id AND o.status<>'CANCELLED'))::int AS orders
      FROM conversations c
      WHERE c.entry_source='META_AD' AND c.referral_at >= ${start}::timestamptz AND c.referral_at < ${end}::timestamptz
      GROUP BY 1 ORDER BY 1`,
  ]);
  const crm = crmByAd.map((row) => ({ adId: String(row.adId), headline: row.headline ? String(row.headline) : null,
    chats: Number(row.chats), orders: Number(row.orders), paid: Number(row.paid), revenue: Number(row.revenue) }));
  return NextResponse.json({ range: { from, to, today }, meta, crm,
    crmDays: crmDays.map((row) => ({ date: String(row.date), chats: Number(row.chats), orders: Number(row.orders) })) });
}
