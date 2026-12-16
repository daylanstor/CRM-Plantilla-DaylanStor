// Cuentas publicitarias del CRM: varias cuentas propias (una por nicho) y portafolios de alumnos para supervisar.
// Todas usan el mismo token (usuario del sistema). Una cuenta de alumno se ve cuando el alumno comparte su cuenta
// con tu portafolio como socio y tú la asignas al usuario del sistema. Modo READ = solo mirar resultados.
import { db } from "@/lib/database";
import { adResult, type AdResult } from "@/lib/meta-campaign-rules";
import { campaignCredentials, graph, normalizeAccountId, type Creds } from "@/lib/meta-campaigns";

export type AdAccount = { id: string; accountId: string; label: string; niche: string | null; pageId: string | null; pageName: string | null;
  owner: "MINE" | "STUDENT"; studentName: string | null; mode: "MANAGE" | "READ"; isMain: boolean; active: boolean; currency: string | null; businessName: string | null; notes: string | null };

const select = () => db()`SELECT id::text AS id, account_id AS "accountId", label, niche, page_id AS "pageId", page_name AS "pageName", owner, student_name AS "studentName",
  mode, is_main AS "isMain", active, currency, business_name AS "businessName", notes FROM meta_ad_accounts ORDER BY is_main DESC, owner, niche NULLS LAST, label`;

/** Lista de cuentas. La principal (variables de EasyPanel) se agrega sola la primera vez. */
export async function listAccounts(): Promise<AdAccount[]> {
  const main = (process.env.META_AD_ACCOUNT_ID ?? "").trim();
  if (main) {
    await db()`INSERT INTO meta_ad_accounts (account_id, label, page_id, is_main, owner, mode) VALUES (${normalizeAccountId(main)}, 'Principal', ${process.env.META_PAGE_ID?.trim() || null}, true, 'MINE', 'MANAGE')
      ON CONFLICT (account_id) DO UPDATE SET is_main = true`.catch(() => null);
  }
  return (await select()) as unknown as AdAccount[];
}

/** Cuenta elegida (o la principal si no se eligió ninguna) con sus credenciales. */
export async function resolveAccount(accountId?: string | null) {
  const accounts = await listAccounts();
  const wanted = accountId ? normalizeAccountId(accountId) : null;
  const account = (wanted ? accounts.find((a) => a.accountId === wanted) : accounts.find((a) => a.isMain)) ?? null;
  if (wanted && !account) return { account: null, creds: null, error: "Esa cuenta no está agregada en el CRM." };
  const creds = campaignCredentials(account ? { accountId: account.accountId, pageId: account.pageId } : null);
  return { account, creds, error: null as string | null };
}
export const mainAccountId = () => { const m = (process.env.META_AD_ACCOUNT_ID ?? "").trim(); return m ? normalizeAccountId(m) : ""; };

/** Cuentas publicitarias y páginas que el token puede ver (propias y compartidas por alumnos). */
export async function discover(creds: Creds) {
  const [accounts, pages] = await Promise.all([
    graph(creds, "me/adaccounts", "GET", { fields: "account_id,name,currency,account_status,business{id,name}", limit: "200" }),
    graph(creds, "me/accounts", "GET", { fields: "id,name", limit: "200" }).catch(() => ({ data: [] })),
  ]);
  return {
    accounts: (accounts.data ?? []).map((a: any) => ({ accountId: `act_${a.account_id}`, name: String(a.name ?? ""), currency: a.currency ? String(a.currency) : null,
      status: Number(a.account_status ?? 0), businessName: a.business?.name ? String(a.business.name) : null })),
    pages: (pages.data ?? []).map((p: any) => ({ id: String(p.id), name: String(p.name ?? "") })),
  };
}

/** Comprueba que el token pueda ver la cuenta antes de agregarla. */
export async function checkAccount(creds: Creds, accountId: string) {
  const info = await graph(creds, normalizeAccountId(accountId), "GET", { fields: "name,currency,account_status,business{name}" });
  return { name: String(info.name ?? ""), currency: info.currency ? String(info.currency) : null, status: Number(info.account_status ?? 0), businessName: info.business?.name ? String(info.business.name) : null };
}

export type AccountSummary = { accountId: string; error: string | null; total: AdResult | null;
  campaigns: { id: string; name: string; status: string; dailyBudget: number | null; result: AdResult }[] };
const summaryCache = new Map<string, { until: number; value: AccountSummary }>();

/** Supervisión: resultados de la cuenta y de sus campañas en el período (últimos 7 o 30 días). Caché 5 min. */
export async function accountSummary(creds: Creds, accountId: string, period: "last_7d" | "last_30d" | "today"): Promise<AccountSummary> {
  const act = normalizeAccountId(accountId);
  const key = `${act}:${period}`;
  const hit = summaryCache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  let value: AccountSummary;
  try {
    const [total, campaigns] = await Promise.all([
      graph(creds, `${act}/insights`, "GET", { date_preset: period, fields: "spend,impressions,inline_link_clicks,actions" }),
      graph(creds, `${act}/campaigns`, "GET", { limit: "50", fields: `name,effective_status,daily_budget,insights.date_preset(${period}){spend,impressions,inline_link_clicks,actions}` }),
    ]);
    value = { accountId: act, error: null, total: adResult(total.data?.[0] ?? {}),
      campaigns: (campaigns.data ?? []).map((c: any) => ({ id: String(c.id), name: String(c.name ?? ""), status: String(c.effective_status ?? ""),
        dailyBudget: c.daily_budget ? Number(c.daily_budget) / 100 : null, result: adResult(c.insights?.data?.[0] ?? {}) }))
        .filter((c: { status: string; result: AdResult }) => c.status === "ACTIVE" || c.result.spend > 0)
        .sort((a: { result: AdResult }, b: { result: AdResult }) => b.result.spend - a.result.spend).slice(0, 8) };
  } catch (e) {
    value = { accountId: act, error: e instanceof Error ? e.message : "Sin acceso a esta cuenta.", total: null, campaigns: [] };
  }
  summaryCache.set(key, { until: Date.now() + 5 * 60_000, value });
  return value;
}
