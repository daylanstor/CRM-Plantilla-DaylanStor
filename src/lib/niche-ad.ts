// Nicho del anuncio de Meta del que llegó el cliente: anuncio → cuenta publicitaria → nicho de esa cuenta (Cuentas publicitarias).
import { db } from "@/lib/database";
import { campaignCredentials, graph } from "@/lib/meta-campaigns";

const cache = new Map<string, string | null>();
export async function nicheOfAd(adId: string): Promise<string | null> {
  if (!/^\d{5,30}$/.test(adId)) return null;
  if (cache.has(adId)) return cache.get(adId) ?? null;
  let account: string | null = (await db()`SELECT ad_account_id AS a FROM meta_campaigns WHERE meta_ad_id=${adId} AND ad_account_id IS NOT NULL LIMIT 1`)[0]?.a ?? null;
  if (!account) {
    const creds = campaignCredentials();
    if (creds.ok) {
      try { const ad = await graph(creds, adId, "GET", { fields: "account_id" }); account = ad?.account_id ? `act_${ad.account_id}` : null; }
      catch { account = null; }
    }
  }
  const niche = account ? ((await db()`SELECT niche FROM meta_ad_accounts WHERE account_id=${account} AND active`)[0]?.niche ?? null) : null;
  cache.set(adId, niche ? String(niche) : null);
  return niche ? String(niche) : null;
}
