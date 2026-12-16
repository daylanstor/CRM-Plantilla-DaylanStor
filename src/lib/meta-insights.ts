// Métricas completas de Meta Ads (solo lectura) para la sección "Métricas Meta".
// Usa META_ADS_ACCESS_TOKEN (permiso ads_read) y META_AD_ACCOUNT_ID. Nunca escribe en Meta.

export type AdRow = {
  campaignId: string; campaignName: string; adsetId: string; adsetName: string; adId: string; adName: string;
  spend: number; impressions: number; reach: number; clicks: number; linkClicks: number; conversations: number;
};
export type DayRow = { date: string; spend: number; impressions: number; conversations: number };
export type CampaignInfo = { id: string; name: string; status: string; objective: string | null; dailyBudget: number | null; lifetimeBudget: number | null };
export type MetaInsights = {
  configured: boolean; error?: string; currency: string | null; timezone: string | null;
  account: { spend: number; impressions: number; reach: number; frequency: number; clicks: number; linkClicks: number; conversations: number };
  ads: AdRow[]; days: DayRow[]; campaigns: CampaignInfo[];
};

const MESSAGING = ["onsite_conversion.messaging_conversation_started_7d"];
const cache = new Map<string, { until: number; value: MetaInsights }>();
const num = (value: unknown) => { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0; };
const actionCount = (actions: unknown) => Array.isArray(actions)
  ? actions.filter((item) => MESSAGING.includes(String(item?.action_type))).reduce((sum, item) => sum + num(item?.value), 0) : 0;

function credentials() {
  const token = process.env.META_ADS_ACCESS_TOKEN;
  const raw = (process.env.META_AD_ACCOUNT_ID ?? "").trim();
  if (!token || !raw) return null;
  return { token, account: raw.startsWith("act_") ? raw : `act_${raw.replace(/\D/g, "")}`, version: process.env.META_GRAPH_VERSION || "v21.0" };
}

async function graphAll(path: string, params: Record<string, string>, token: string, version: string) {
  const rows: any[] = [];
  let url: string | null = `https://graph.facebook.com/${version}/${path}?` + new URLSearchParams({ ...params, access_token: token }).toString();
  for (let page = 0; url && page < 20; page++) {
    const response: Response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = String(payload?.error?.code ?? "desconocido");
      const hint = code === "190" ? " El token venció o no es válido." : code === "200" || code === "10" ? " Falta el permiso ads_read o acceso a la cuenta." : "";
      throw new Error(`Meta respondió HTTP ${response.status} (código ${code}).${hint}`);
    }
    rows.push(...(Array.isArray(payload?.data) ? payload.data : []));
    url = typeof payload?.paging?.next === "string" ? payload.paging.next : null;
  }
  return rows;
}

export async function metaInsights(since: string, until: string, accountId?: string | null): Promise<MetaInsights> {
  const empty: MetaInsights = { configured: false, currency: null, timezone: null, account: { spend: 0, impressions: 0, reach: 0, frequency: 0, clicks: 0, linkClicks: 0, conversations: 0 }, ads: [], days: [], campaigns: [] };
  const base = credentials();
  if (!base) return empty;
  // Otra cuenta agregada en el CRM (mismo token del usuario del sistema).
  const creds = accountId ? { ...base, account: accountId.startsWith("act_") ? accountId : `act_${accountId.replace(/\D/g, "")}` } : base;
  const key = `${creds.account}:${since}:${until}`;
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const { token, account, version } = creds;
  const timeRange = JSON.stringify({ since, until });
  try {
    const [info, accountRows, adRows, dayRows, campaignRows] = await Promise.all([
      fetch(`https://graph.facebook.com/${version}/${account}?` + new URLSearchParams({ fields: "currency,timezone_name", access_token: token }), { signal: AbortSignal.timeout(15000) })
        .then((response) => response.json()).catch(() => ({})),
      graphAll(`${account}/insights`, { level: "account", fields: "spend,impressions,reach,frequency,clicks,inline_link_clicks,actions", time_range: timeRange }, token, version),
      graphAll(`${account}/insights`, { level: "ad", limit: "500", time_range: timeRange,
        fields: "campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,clicks,inline_link_clicks,actions" }, token, version),
      graphAll(`${account}/insights`, { level: "account", time_increment: "1", fields: "spend,impressions,actions", time_range: timeRange, limit: "100" }, token, version),
      graphAll(`${account}/campaigns`, { fields: "id,name,effective_status,objective,daily_budget,lifetime_budget", limit: "200" }, token, version),
    ]);
    const a = accountRows[0] ?? {};
    const value: MetaInsights = {
      configured: true, currency: info?.currency ? String(info.currency) : null, timezone: info?.timezone_name ? String(info.timezone_name) : null,
      account: { spend: num(a.spend), impressions: num(a.impressions), reach: num(a.reach), frequency: num(a.frequency),
        clicks: num(a.clicks), linkClicks: num(a.inline_link_clicks), conversations: actionCount(a.actions) },
      ads: adRows.map((row) => ({ campaignId: String(row.campaign_id ?? ""), campaignName: String(row.campaign_name ?? ""),
        adsetId: String(row.adset_id ?? ""), adsetName: String(row.adset_name ?? ""), adId: String(row.ad_id ?? ""), adName: String(row.ad_name ?? ""),
        spend: num(row.spend), impressions: num(row.impressions), reach: num(row.reach), clicks: num(row.clicks),
        linkClicks: num(row.inline_link_clicks), conversations: actionCount(row.actions) })),
      days: dayRows.map((row) => ({ date: String(row.date_start ?? ""), spend: num(row.spend), impressions: num(row.impressions), conversations: actionCount(row.actions) })),
      // Los presupuestos llegan en céntimos de la moneda de la cuenta.
      campaigns: campaignRows.map((row) => ({ id: String(row.id), name: String(row.name ?? ""), status: String(row.effective_status ?? ""),
        objective: row.objective ? String(row.objective) : null,
        dailyBudget: row.daily_budget ? num(row.daily_budget) / 100 : null, lifetimeBudget: row.lifetime_budget ? num(row.lifetime_budget) / 100 : null })),
    };
    cache.set(key, { until: Date.now() + 5 * 60_000, value });
    return value;
  } catch (error) {
    const value = { ...empty, configured: true, error: error instanceof Error ? error.message.slice(0, 220) : "No se pudo leer Meta Ads." };
    cache.set(key, { until: Date.now() + 60_000, value });
    return value;
  }
}
