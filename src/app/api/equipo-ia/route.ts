import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { adminOnly } from "@/lib/auth";
import { addDays, limaDate, limaStart } from "@/lib/lima-time";
import { listAccounts } from "@/lib/meta-accounts";
import { metaInsights } from "@/lib/meta-insights";

// Equipo IA: el plano de cómo trabaja el marketing del negocio (entradas → datos → cerebro → departamentos → resumen),
// con los números reales de la última semana. Solo lectura; cada bloque enlaza a la sección donde se actúa.
export async function GET(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const today = limaDate();
  const sinceDate = addDays(today, -6);
  const since = limaStart(sinceDate);
  const q = db();
  const todayStart = limaStart(today);
  const [counts, days, topAds, weekSales, content, extra, team, files] = await Promise.all([
    q`SELECT
        (SELECT COUNT(*)::int FROM conversations WHERE created_at >= ${since}::timestamptz) AS "newChats",
        (SELECT COUNT(*)::int FROM conversations WHERE referral_at >= ${since}::timestamptz) AS "adChats",
        (SELECT COUNT(*)::int FROM contacts) AS "contacts",
        (SELECT COUNT(*)::int FROM sales_orders WHERE status<>'CANCELLED') AS "ordersAll",
        (SELECT COUNT(*)::int FROM sales_orders WHERE status<>'CANCELLED' AND created_at >= ${since}::timestamptz) AS "ordersWeek",
        (SELECT COALESCE(SUM(total_pen),0)::float FROM sales_orders WHERE status<>'CANCELLED' AND created_at >= ${since}::timestamptz) AS "revenueWeek",
        (SELECT COUNT(*)::int FROM sales_orders WHERE status<>'CANCELLED' AND closed_by='AI' AND created_at >= ${since}::timestamptz) AS "aiOrdersWeek",
        (SELECT COUNT(*)::int FROM meta_campaigns) AS "crmCampaigns",
        (SELECT COUNT(*)::int FROM meta_campaigns WHERE status='PAUSED' AND meta_ad_id IS NOT NULL) AS "pausedCampaigns",
        (SELECT COUNT(*)::int FROM messages WHERE sender='AI' AND created_at >= ${since}::timestamptz) AS "aiMessages",
        (SELECT COUNT(DISTINCT conversation_id)::int FROM messages WHERE sender='AI' AND created_at >= ${since}::timestamptz) AS "aiChats",
        (SELECT COUNT(*)::int FROM conversations WHERE automation_mode<>'AI' AND last_inbound_at > COALESCE(last_outbound_at, to_timestamp(0)) AND last_inbound_at > now() - interval '3 days') AS "waitingHuman",
        (SELECT COUNT(*)::int FROM conversations WHERE lead_level IN ('HOT','PAYMENT_PENDING') AND last_inbound_at > now() - interval '7 days') AS "hotLeads",
        (SELECT COUNT(*)::int FROM conversations WHERE lead_level IN ('INTERESTED','POTENTIAL') AND last_inbound_at > now() - interval '7 days') AS "warmLeads",
        (SELECT COUNT(*)::int FROM follow_up_tasks WHERE status='OPEN') AS "openTasks",
        (SELECT COUNT(*)::int FROM follow_up_tasks WHERE status='OPEN' AND due_at < now()) AS "overdueTasks",
        (SELECT COUNT(*)::int FROM rompevistos_sends WHERE sent_at >= ${since}::timestamptz) AS "rompevistos",
        (SELECT COUNT(*)::int FROM broadcast_recipients WHERE status='SENT' AND sent_at >= ${since}::timestamptz) AS "broadcastSent",
        (SELECT COUNT(*)::int FROM sales_orders WHERE status='PENDING' AND shipped_at IS NULL) AS "toDeliver",
        (SELECT COUNT(*)::int FROM sales_orders WHERE status<>'CANCELLED' AND (shipped_at >= ${since}::timestamptz OR paid_at >= ${since}::timestamptz)) AS "delivered",
        (SELECT COUNT(*)::int FROM knowledge_entries WHERE status<>'APPROVED') AS "draftKnowledge",
        (SELECT COUNT(*)::int FROM sales_orders WHERE status='PENDING' AND payment_method='ADELANTO_YAPE' AND advance_proof_at IS NOT NULL AND advance_paid_at IS NULL) AS "proofsToCheck"`,
    q`SELECT to_char(day, 'YYYY-MM-DD') AS date,
        (SELECT COUNT(*)::int FROM conversations c WHERE c.created_at >= day AND c.created_at < day + interval '1 day') AS chats,
        (SELECT COUNT(*)::int FROM sales_orders s WHERE s.status<>'CANCELLED' AND s.created_at >= day AND s.created_at < day + interval '1 day') AS orders
      FROM generate_series(${since}::timestamptz, ${since}::timestamptz + interval '6 days', interval '1 day') AS day ORDER BY day`,
    q`SELECT c.referral_source_id AS "adId", MAX(c.referral_headline) AS headline, COUNT(DISTINCT c.id)::int AS chats,
        COUNT(DISTINCT s.id)::int AS orders, COALESCE(SUM(s.total_pen),0)::float AS revenue
      FROM conversations c LEFT JOIN sales_orders s ON s.conversation_id=c.id AND s.status<>'CANCELLED' AND s.created_at >= ${since}::timestamptz
      WHERE c.referral_at >= ${since}::timestamptz AND c.referral_source_id IS NOT NULL
      GROUP BY c.referral_source_id ORDER BY revenue DESC, chats DESC LIMIT 5`,
    q`SELECT COALESCE(ct.display_name, ct.whatsapp_phone) AS name, s.conversation_id::text AS "conversationId", s.total_pen::float AS amount,
        s.status, s.closed_by AS "closedBy", s.shipped_at AS "shippedAt", s.created_at AS "createdAt"
      FROM sales_orders s JOIN conversations c ON c.id=s.conversation_id JOIN contacts ct ON ct.id=c.contact_id
      WHERE s.status<>'CANCELLED' AND s.created_at >= ${since}::timestamptz ORDER BY s.total_pen DESC LIMIT 6`,
    q`SELECT COUNT(*) FILTER (WHERE category='PRODUCTO' AND status='APPROVED')::int AS products,
        COUNT(*) FILTER (WHERE category='PRODUCTO' AND status='APPROVED' AND video_url IS NOT NULL)::int AS "withVideo",
        COUNT(*) FILTER (WHERE category='PRODUCTO' AND status='APPROVED' AND media_url IS NOT NULL)::int AS "withPhoto"
      FROM knowledge_entries`,
    // Lo que corta el ciclo, velocidad de respuesta del vendedor IA y ventas de hoy.
    q`SELECT
        (SELECT COUNT(*)::int FROM sales_orders WHERE status<>'CANCELLED' AND total_pen >= 200 AND created_at >= ${since}::timestamptz) AS "bigSales",
        (SELECT COUNT(*)::int FROM conversation_summaries su JOIN conversations c ON c.id=su.conversation_id WHERE su.action='llamar' AND c.lead_level NOT IN ('WON','LOST')
          AND GREATEST(c.last_inbound_at, COALESCE(c.last_outbound_at, to_timestamp(0))) > now() - interval '14 days') AS "calls",
        (SELECT COUNT(*)::int FROM sales_orders WHERE status<>'CANCELLED' AND created_at >= ${todayStart}::timestamptz) AS "todayOrders",
        (SELECT COALESCE(SUM(total_pen),0)::float FROM sales_orders WHERE status<>'CANCELLED' AND created_at >= ${todayStart}::timestamptz) AS "todayRevenue",
        (SELECT COUNT(*)::int FROM messages WHERE sender='AI' AND created_at >= ${todayStart}::timestamptz) AS "aiToday",
        (SELECT COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY secs), 0)::float FROM (
          SELECT EXTRACT(EPOCH FROM m.created_at - (SELECT MAX(i.created_at) FROM messages i WHERE i.conversation_id=m.conversation_id AND i.sender='CUSTOMER' AND i.created_at <= m.created_at)) AS secs
          FROM messages m WHERE m.sender='AI' AND m.created_at >= now() - interval '2 days' ORDER BY m.created_at DESC LIMIT 300) t WHERE secs BETWEEN 0 AND 3600) AS "replySeconds"`,
    q`SELECT display_name AS name, role FROM users WHERE active ORDER BY role, display_name LIMIT 6`,
    // "Archivos": lo que el equipo de IA tiene guardado (fichas, campañas, cuentas).
    q`SELECT 'vendedor-ia' AS folder, title AS name, '/knowledge' AS href FROM (SELECT title FROM knowledge_entries WHERE status='APPROVED' ORDER BY updated_at DESC LIMIT 8) k
      UNION ALL SELECT 'campañas', name, '/campaigns' FROM (SELECT name FROM meta_campaigns ORDER BY created_at DESC LIMIT 5) m
      UNION ALL SELECT 'cuentas', label, '/cuentas-meta' FROM (SELECT label FROM meta_ad_accounts ORDER BY label LIMIT 5) a`,
  ]);

  // Presupuesto de anuncios: todas las cuentas del CRM (mismo token). Si Meta falla, el resto del panel sigue.
  let ads: { configured: boolean; spend: number; currency: string | null; weeklyBudget: number; activeCampaigns: number; conversations: number;
    split: { name: string; account: string; spend: number; conversations: number }[]; error?: string } = { configured: false, spend: 0, currency: null, weeklyBudget: 0, activeCampaigns: 0, conversations: 0, split: [] };
  try {
    const accounts = (await listAccounts()).slice(0, 5);
    const results = await Promise.all((accounts.length ? accounts.map((a) => a.accountId) : [null]).map((id) => metaInsights(sinceDate, today, id)));
    const labels = accounts.length ? accounts.map((a) => a.label) : ["Principal"];
    const split = new Map<string, { name: string; account: string; spend: number; conversations: number }>();
    results.forEach((r, i) => {
      if (!r.configured) return;
      ads.configured = true; ads.currency = ads.currency ?? r.currency;
      if (r.error) ads.error = r.error;
      ads.spend += r.account.spend; ads.conversations += r.account.conversations;
      for (const c of r.campaigns) if (c.status === "ACTIVE") { ads.activeCampaigns += 1; ads.weeklyBudget += (c.dailyBudget ?? 0) * 7; }
      for (const ad of r.ads) {
        const key = `${i}:${ad.campaignId}`;
        const row = split.get(key) ?? { name: ad.campaignName || "Campaña", account: labels[i] ?? "", spend: 0, conversations: 0 };
        row.spend += ad.spend; row.conversations += ad.conversations; split.set(key, row);
      }
    });
    ads.split = [...split.values()].filter((r) => r.spend > 0).sort((a, b) => b.spend - a.spend).slice(0, 8);
  } catch (error) {
    ads = { ...ads, error: error instanceof Error ? error.message.slice(0, 200) : "No se pudo leer Meta." };
  }

  return NextResponse.json({ since: sinceDate, today, counts: counts[0], extra: extra[0], team, files, days, topAds, weekSales, content: content[0], ads });
}
