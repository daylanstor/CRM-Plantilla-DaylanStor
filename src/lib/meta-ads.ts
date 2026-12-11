// Gasto de Meta Ads (solo lectura) para el Panel principal.
// Se activa con META_ADS_ACCESS_TOKEN (token con permiso ads_read) y META_AD_ACCOUNT_ID (act_XXXX o solo el número).
// Si falta alguno, el panel muestra la inversión en S/ 0.00 con un aviso para conectarlo.

type SpendResult = { configured: boolean; total: number; byAd: Record<string, number>; currency: string | null; error?: string };
const cache = new Map<string, { until: number; value: SpendResult }>();

export function metaAdsConfigured() {
  return Boolean(process.env.META_ADS_ACCESS_TOKEN && process.env.META_AD_ACCOUNT_ID);
}

export async function metaAdSpend(since: string, until: string): Promise<SpendResult> {
  const token = process.env.META_ADS_ACCESS_TOKEN;
  const rawAccount = (process.env.META_AD_ACCOUNT_ID ?? "").trim();
  if (!token || !rawAccount) return { configured: false, total: 0, byAd: {}, currency: null };
  const account = rawAccount.startsWith("act_") ? rawAccount : `act_${rawAccount.replace(/\D/g, "")}`;
  const key = `${account}:${since}:${until}`;
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const version = process.env.META_GRAPH_VERSION || "v21.0";
  const byAd: Record<string, number> = {};
  let total = 0;
  let currency: string | null = null;
  try {
    let url: string | null = `https://graph.facebook.com/${version}/${account}/insights?` + new URLSearchParams({
      level: "ad", fields: "ad_id,spend,account_currency", limit: "500",
      time_range: JSON.stringify({ since, until }), access_token: token,
    }).toString();
    for (let page = 0; url && page < 10; page++) {
      const response: Response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`Meta respondió HTTP ${response.status} (código ${String(payload?.error?.code ?? "desconocido")}).`);
      for (const row of Array.isArray(payload?.data) ? payload.data : []) {
        const spend = Number(row.spend ?? 0);
        if (!Number.isFinite(spend)) continue;
        total += spend;
        if (row.ad_id) byAd[String(row.ad_id)] = (byAd[String(row.ad_id)] ?? 0) + spend;
        if (!currency && row.account_currency) currency = String(row.account_currency);
      }
      url = typeof payload?.paging?.next === "string" ? payload.paging.next : null;
    }
    const value = { configured: true, total, byAd, currency };
    cache.set(key, { until: Date.now() + 10 * 60_000, value });
    return value;
  } catch (error) {
    const value = { configured: true, total: 0, byAd: {}, currency: null, error: error instanceof Error ? error.message.slice(0, 160) : "No se pudo leer Meta Ads." };
    cache.set(key, { until: Date.now() + 2 * 60_000, value });
    return value;
  }
}
