import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { metaAdSpend } from "@/lib/meta-ads";

// Panel principal (solo lectura): KPIs, embudo, ventas por período, horarios, top productos y rendimiento por anuncio.
// Fechas en hora de Lima (UTC-5, sin horario de verano). Rango: [desde 00:00, hasta+1 00:00).
const DAY = 86_400_000;
const isDate = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00-05:00`)));
const limaStart = (date: string) => new Date(`${date}T00:00:00-05:00`);
const limaDate = (time: number) => new Date(time - 5 * 3_600_000).toISOString().slice(0, 10);

type Sql = ReturnType<typeof db>;

async function kpis(sql: Sql, from: string, to: string, source: string) {
  const [row] = await sql`SELECT
    (SELECT COUNT(DISTINCT m.conversation_id) FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE m.created_at>=${from}::timestamptz AND m.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::int AS conversations,
    (SELECT COUNT(DISTINCT m.conversation_id) FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE m.direction='INBOUND' AND m.created_at>=${from}::timestamptz AND m.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::int AS incoming,
    (SELECT COUNT(DISTINCT i.conversation_id) FROM messages i JOIN conversations c ON c.id=i.conversation_id
      WHERE i.direction='INBOUND' AND i.created_at>=${from}::timestamptz AND i.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD'))
        AND EXISTS (SELECT 1 FROM messages o WHERE o.conversation_id=i.conversation_id AND o.direction='OUTBOUND' AND o.created_at>=i.created_at))::int AS answered,
    (SELECT COUNT(*) FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id
      WHERE o.status<>'CANCELLED' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::int AS orders,
    (SELECT COUNT(*) FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id
      WHERE o.status='PENDING' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::int AS "pendingOrders",
    (SELECT COUNT(DISTINCT o.conversation_id) FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id
      WHERE o.status<>'CANCELLED' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::int AS "withSale",
    (SELECT COALESCE(SUM(o.total_pen),0) FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id
      WHERE o.status<>'CANCELLED' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::float AS amount,
    (SELECT COALESCE(SUM((item->>'quantity')::int),0) FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id,
        jsonb_array_elements(o.items) item
      WHERE o.status<>'CANCELLED' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::int AS units`;
  return { ...row, conversionRate: Number(row.incoming) ? Number(row.withSale) / Number(row.incoming) : 0 };
}

export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "El panel principal está disponible solo para administradores." }, { status: 403 });
  const params = request.nextUrl.searchParams;
  const today = limaDate(Date.now());
  const toDate = isDate(params.get("to")) ? params.get("to")! : today;
  const fromDate = isDate(params.get("from")) ? params.get("from")! : limaDate(limaStart(toDate).getTime() - 29 * DAY);
  const fromTime = limaStart(fromDate).getTime();
  const toTime = limaStart(toDate).getTime() + DAY;
  if (fromTime >= toTime) return NextResponse.json({ error: "La fecha inicial debe ser anterior a la final." }, { status: 400 });
  if (toTime - fromTime > 400 * DAY) return NextResponse.json({ error: "Elige un rango de hasta 400 días." }, { status: 400 });
  const granularity = ["day", "week", "month"].includes(String(params.get("granularity"))) ? String(params.get("granularity")) : "day";
  const source = ["all", "meta", "other"].includes(String(params.get("source"))) ? String(params.get("source")) : "all";
  const compare = params.get("compare") === "1";
  const from = new Date(fromTime).toISOString();
  const to = new Date(toTime).toISOString();
  const sql = db();

  const [current, previous, series, heatActivity, heatSales, products, ads, spend] = await Promise.all([
    kpis(sql, from, to, source),
    compare ? kpis(sql, new Date(fromTime - (toTime - fromTime)).toISOString(), from, source) : Promise.resolve(null),
    sql`WITH buckets AS (
        SELECT generate_series(date_trunc(${granularity}, ${from}::timestamptz AT TIME ZONE 'America/Lima'),
          date_trunc(${granularity}, (${to}::timestamptz - interval '1 second') AT TIME ZONE 'America/Lima'),
          ('1 ' || ${granularity})::interval) AS bucket)
      SELECT to_char(bucket, 'YYYY-MM-DD') AS bucket,
        (SELECT COUNT(DISTINCT m.conversation_id) FROM messages m JOIN conversations c ON c.id=m.conversation_id
          WHERE m.direction='INBOUND' AND m.created_at>=${from}::timestamptz AND m.created_at<${to}::timestamptz
            AND date_trunc(${granularity}, m.created_at AT TIME ZONE 'America/Lima')=buckets.bucket
            AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::int AS clients,
        (SELECT COUNT(DISTINCT o.conversation_id) FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id
          WHERE o.status<>'CANCELLED' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
            AND date_trunc(${granularity}, o.created_at AT TIME ZONE 'America/Lima')=buckets.bucket
            AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::int AS "withSale",
        (SELECT COUNT(*) FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id
          WHERE o.status<>'CANCELLED' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
            AND date_trunc(${granularity}, o.created_at AT TIME ZONE 'America/Lima')=buckets.bucket
            AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::int AS orders,
        (SELECT COALESCE(SUM(o.total_pen),0) FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id
          WHERE o.status<>'CANCELLED' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
            AND date_trunc(${granularity}, o.created_at AT TIME ZONE 'America/Lima')=buckets.bucket
            AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD')))::float AS amount
      FROM buckets ORDER BY bucket`,
    sql`SELECT EXTRACT(ISODOW FROM m.created_at AT TIME ZONE 'America/Lima')::int AS day,
        (FLOOR(EXTRACT(HOUR FROM m.created_at AT TIME ZONE 'America/Lima') / 3) * 3)::int AS hour, COUNT(*)::int AS value
      FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE m.direction='INBOUND' AND m.created_at>=${from}::timestamptz AND m.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD'))
      GROUP BY 1, 2`,
    sql`SELECT EXTRACT(ISODOW FROM o.created_at AT TIME ZONE 'America/Lima')::int AS day,
        (FLOOR(EXTRACT(HOUR FROM o.created_at AT TIME ZONE 'America/Lima') / 3) * 3)::int AS hour, COUNT(*)::int AS value
      FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id
      WHERE o.status<>'CANCELLED' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD'))
      GROUP BY 1, 2`,
    sql`SELECT item->>'name' AS name, SUM((item->>'quantity')::int)::int AS units,
        COALESCE(SUM((item->>'subtotalPen')::numeric), 0)::float AS amount
      FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id, jsonb_array_elements(o.items) item
      WHERE o.status<>'CANCELLED' AND o.created_at>=${from}::timestamptz AND o.created_at<${to}::timestamptz
        AND (${source}='all' OR (${source}='meta')=(c.entry_source='META_AD'))
      GROUP BY 1 ORDER BY units DESC, amount DESC LIMIT 16`,
    source === "other" ? Promise.resolve([]) : sql`SELECT COALESCE(c.referral_source_id, '') AS "adId",
        MAX(c.referral_headline) AS headline, COUNT(*)::int AS conversations,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM sales_orders o WHERE o.conversation_id=c.id AND o.status<>'CANCELLED'))::int AS sales,
        COALESCE(SUM((SELECT SUM(o.total_pen) FROM sales_orders o WHERE o.conversation_id=c.id AND o.status<>'CANCELLED')), 0)::float AS amount
      FROM conversations c
      WHERE c.entry_source='META_AD' AND c.referral_at>=${from}::timestamptz AND c.referral_at<${to}::timestamptz
      GROUP BY 1 ORDER BY conversations DESC, sales DESC LIMIT 16`,
    metaAdSpend(fromDate, toDate),
  ]);

  const adRows = (ads as Array<Record<string, unknown>>).map((row) => {
    const adId = String(row.adId ?? "");
    const conversations = Number(row.conversations);
    const sales = Number(row.sales);
    return { adId, headline: row.headline ? String(row.headline) : null, conversations, sales, amount: Number(row.amount),
      rate: conversations ? sales / conversations : 0, spend: adId && spend.byAd[adId] !== undefined ? spend.byAd[adId] : null };
  });

  return NextResponse.json({
    range: { from: fromDate, to: toDate, granularity, source, today },
    kpis: current,
    previous,
    adSpend: { configured: spend.configured, total: spend.total, currency: spend.currency, error: spend.error ?? null },
    series,
    heatmap: { activity: heatActivity, sales: heatSales },
    products,
    ads: adRows,
  });
}
