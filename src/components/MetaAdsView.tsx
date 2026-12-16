"use client";
import { Fragment, useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { formatMoney } from "@/lib/money";

type AdRow = { campaignId: string; campaignName: string; adsetId: string; adsetName: string; adId: string; adName: string; spend: number; impressions: number; reach: number; clicks: number; linkClicks: number; conversations: number };
type Crm = { adId: string; headline: string | null; chats: number; orders: number; paid: number; revenue: number };
type Data = {
  range: { from: string; to: string; today: string };
  meta: { configured: boolean; error?: string; currency: string | null; timezone: string | null;
    account: { spend: number; impressions: number; reach: number; frequency: number; clicks: number; linkClicks: number; conversations: number };
    ads: AdRow[]; days: Array<{ date: string; spend: number; impressions: number; conversations: number }>;
    campaigns: Array<{ id: string; name: string; status: string; objective: string | null; dailyBudget: number | null; lifetimeBudget: number | null }> };
  crm: Crm[]; crmDays: Array<{ date: string; chats: number; orders: number }>;
  accounts?: Array<{ accountId: string; label: string; niche: string | null; isMain: boolean }>; cuenta?: string | null;
};
type Totals = { spend: number; impressions: number; clicks: number; linkClicks: number; conversations: number; chats: number; orders: number; paid: number; revenue: number };

const DAY = 86_400_000;
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const int = (value: number) => Math.round(value).toLocaleString("es-PE");
const pct = (value: number) => `${(value * 100).toFixed(2)}%`;
const statusName: Record<string, string> = { ACTIVE: "Activa", PAUSED: "Pausada", CAMPAIGN_PAUSED: "Pausada", ARCHIVED: "Archivada", DELETED: "Eliminada", IN_PROCESS: "En revisión", WITH_ISSUES: "Con problemas" };
const blank = (): Totals => ({ spend: 0, impressions: 0, clicks: 0, linkClicks: 0, conversations: 0, chats: 0, orders: 0, paid: 0, revenue: 0 });

export default function MetaAdsView() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [cuenta, setCuenta] = useState<string | null>(null);
  const load = async (next?: { from: string; to: string }, acc: string | null = cuenta) => {
    setLoading(true); setError(null);
    const q = new URLSearchParams();
    if (next) { q.set("from", next.from); q.set("to", next.to); }
    if (acc) q.set("cuenta", acc);
    const query = q.toString() ? `?${q}` : "";
    const response = await fetch(`/api/meta-ads${query}`, { cache: "no-store" });
    const payload = await response.json().catch(() => null);
    setLoading(false);
    if (!response.ok) { setError(payload?.error ?? "No se pudo cargar."); return; }
    setData(payload); setRange({ from: payload.range.from, to: payload.range.to });
    if (payload.cuenta) { setCuenta(payload.cuenta); try { localStorage.setItem("metricas-cuenta", payload.cuenta); } catch { /* sin almacenamiento */ } }
  };
  useEffect(() => {
    let saved: string | null = null;
    try { saved = new URLSearchParams(window.location.search).get("cuenta") ?? localStorage.getItem("metricas-cuenta"); } catch { /* sin almacenamiento */ }
    void load(undefined, saved);
  }, []);
  const today = data?.range.today ?? "";
  const presets = today ? [
    ["Hoy", today, today], ["Ayer", shift(today, -1), shift(today, -1)], ["7 días", shift(today, -6), today],
    ["30 días", shift(today, -29), today], ["Este mes", `${today.slice(0, 8)}01`, today],
  ] as const : [];
  const money = (value: number) => formatMoney(value, { currency: data?.meta.currency === "USD" ? "USD" : "PEN" });
  const per = (spend: number, count: number) => count ? money(spend / count) : "—";

  const view = useMemo(() => {
    if (!data) return null;
    const crmBy = new Map(data.crm.map((row) => [row.adId, row]));
    const campaigns = new Map<string, { id: string; name: string; totals: Totals; ads: Array<AdRow & Totals> }>();
    for (const ad of data.meta.ads) {
      const crm = crmBy.get(ad.adId);
      const row = { ...ad, chats: crm?.chats ?? 0, orders: crm?.orders ?? 0, paid: crm?.paid ?? 0, revenue: crm?.revenue ?? 0 };
      const group = campaigns.get(ad.campaignId) ?? { id: ad.campaignId, name: ad.campaignName, totals: blank(), ads: [] };
      group.ads.push(row);
      for (const key of Object.keys(group.totals) as Array<keyof Totals>) group.totals[key] += Number(row[key] ?? 0);
      campaigns.set(ad.campaignId, group);
    }
    // Campañas activas que aún no gastan en estas fechas (recién publicadas o en revisión): igual se muestran.
    for (const c of data.meta.campaigns) if (c.status === "ACTIVE" && !campaigns.has(c.id)) campaigns.set(c.id, { id: c.id, name: c.name, totals: blank(), ads: [] });
    const metaIds = new Set(data.meta.ads.map((ad) => ad.adId));
    const unmatched = data.crm.filter((row) => !metaIds.has(row.adId));
    const crm = data.crm.reduce((sum, row) => ({ chats: sum.chats + row.chats, orders: sum.orders + row.orders, paid: sum.paid + row.paid, revenue: sum.revenue + row.revenue }), { chats: 0, orders: 0, paid: 0, revenue: 0 });
    const days = new Map<string, { spend: number; conversations: number; chats: number; orders: number }>();
    for (const day of data.meta.days) days.set(day.date, { spend: day.spend, conversations: day.conversations, chats: 0, orders: 0 });
    for (const day of data.crmDays) days.set(day.date, { ...(days.get(day.date) ?? { spend: 0, conversations: 0, chats: 0, orders: 0 }), chats: day.chats, orders: day.orders });
    const dayList = [...days.entries()].sort(([a], [b]) => a.localeCompare(b));
    const status = new Map(data.meta.campaigns.map((item) => [item.id, item]));
    return { campaigns: [...campaigns.values()].sort((a, b) => b.totals.spend - a.totals.spend), unmatched, crm, dayList, status };
  }, [data]);

  const account = data?.meta.account;
  const maxSpend = Math.max(1, ...(view?.dayList.map(([, d]) => d.spend) ?? [1]));
  return <main className="app-shell"><AppSidebar /><section className="crm-page meta-page">
    <header className="module-head"><div><p>MI NEGOCIO</p><h1>Métricas Meta</h1>
      <span>Datos directos de tu cuenta publicitaria, cruzados con los chats y ventas reales del CRM.{data?.meta.timezone ? ` Zona horaria de la cuenta: ${data.meta.timezone}.` : ""}</span></div></header>
    {(data?.accounts?.length ?? 0) > 1 && <div className="meta-range meta-accounts" role="group" aria-label="Cuenta publicitaria"><em style={{ fontStyle: "normal" }}>🗂 Cuenta:</em>
      {data!.accounts!.map((a) => <button key={a.accountId} className={data?.cuenta === a.accountId ? "on" : ""} aria-pressed={data?.cuenta === a.accountId} disabled={loading}
        onClick={() => { setCuenta(a.accountId); void load(range ?? undefined, a.accountId); }}>{a.isMain ? "Principal" : a.label}{a.niche ? ` · ${a.niche}` : ""}</button>)}</div>}
    <div className="meta-range">{presets.map(([label, from, to]) => <button key={label} className={range?.from === from && range?.to === to ? "on" : ""} onClick={() => void load({ from, to })}>{label}</button>)}
      {range && <span className="meta-dates"><input type="date" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} /> a <input type="date" value={range.to} min={range.from} max={today} onChange={(e) => setRange({ ...range, to: e.target.value })} /><button onClick={() => range && void load(range)}>Ver</button></span>}
      {loading && <em>Cargando…</em>}</div>
    {error && <p className="meta-alert">{error}</p>}
    {data && !data.meta.configured && <div className="meta-alert"><b>Falta conectar tu cuenta de Meta Ads.</b> Agrega en EasyPanel → Environment las variables <code>META_ADS_ACCESS_TOKEN</code> y <code>META_AD_ACCOUNT_ID</code>. Mientras tanto ves solo los datos del CRM.</div>}
    {data?.meta.error && <p className="meta-alert">{data.meta.error}</p>}
    {data && account && view && <>
      <div className="meta-kpis main">
        <article><span>Inversión</span><b>{money(account.spend)}</b></article>
        <article><span>Conversaciones (Meta)</span><b>{int(account.conversations)}</b><small>{per(account.spend, account.conversations)} c/u</small></article>
        <article><span>Chats reales en el CRM</span><b>{int(view.crm.chats)}</b><small>{per(account.spend, view.crm.chats)} c/u</small></article>
        <article><span>Pedidos</span><b>{int(view.crm.orders)}</b><small>{per(account.spend, view.crm.orders)} por pedido</small></article>
        <article><span>Ventas</span><b>{money(view.crm.revenue)}</b><small>{int(view.crm.paid)} pagados</small></article>
        <article className="roas"><span>ROAS real</span><b>{account.spend ? `${(view.crm.revenue / account.spend).toFixed(2)}x` : "—"}</b><small>ventas ÷ inversión</small></article>
      </div>
      <div className="meta-kpis small">
        <article><span>Impresiones</span><b>{int(account.impressions)}</b></article>
        <article><span>Alcance</span><b>{int(account.reach)}</b></article>
        <article><span>Frecuencia</span><b>{account.frequency.toFixed(2)}</b></article>
        <article><span>CPM</span><b>{account.impressions ? money(account.spend / account.impressions * 1000) : "—"}</b></article>
        <article><span>Clics</span><b>{int(account.clicks)}</b></article>
        <article><span>CTR</span><b>{account.impressions ? pct(account.clicks / account.impressions) : "—"}</b></article>
        <article><span>CPC</span><b>{per(account.spend, account.clicks)}</b></article>
        <article><span>Chat → pedido</span><b>{view.crm.chats ? pct(view.crm.orders / view.crm.chats) : "—"}</b></article>
      </div>
      <section className="meta-card"><h2>Día a día</h2>
        {view.dayList.length ? <div className="meta-days">{view.dayList.map(([date, d]) => <div key={date} className="meta-day" title={`${date}: ${money(d.spend)} · ${d.chats} chats · ${d.orders} pedidos`}>
          <div className="bar-wrap"><i style={{ height: `${Math.max(3, d.spend / maxSpend * 100)}%` }} /></div>
          <b>{d.chats}</b><small>{date.slice(8)}/{date.slice(5, 7)}</small></div>)}</div> : <p className="meta-empty">Sin datos en estas fechas.</p>}
        <p className="meta-legend"><i /> inversión del día · número = chats reales en el CRM</p></section>
      <section className="meta-card"><h2>Campañas y anuncios</h2>
        <div className="meta-table-wrap"><table className="meta-table"><thead><tr>
          <th>Campaña / anuncio</th><th>Estado</th><th>Presupuesto</th><th>Inversión</th><th>Impr.</th><th>CTR</th><th>Conv. Meta</th><th>Chats CRM</th><th>Costo/chat</th><th>Pedidos</th><th>Costo/pedido</th><th>Ventas</th><th>ROAS</th></tr></thead>
          <tbody>{view.campaigns.map((campaign) => {
            const info = view.status.get(campaign.id); const t = campaign.totals;
            return <Fragment key={campaign.id}>
              <tr className="camp" onClick={() => setOpen(open === campaign.id ? null : campaign.id)}>
                <td><b>{open === campaign.id ? "▾" : "▸"} {campaign.name}</b></td>
                <td><em className={`st ${info?.status === "ACTIVE" ? "on" : ""}`}>{statusName[info?.status ?? ""] ?? info?.status ?? "—"}</em></td>
                <td>{info?.dailyBudget ? `${money(info.dailyBudget)}/día` : info?.lifetimeBudget ? `${money(info.lifetimeBudget)} total` : "Por conjunto"}</td>
                <td>{money(t.spend)}</td><td>{int(t.impressions)}</td><td>{t.impressions ? pct(t.clicks / t.impressions) : "—"}</td>
                <td>{int(t.conversations)}</td><td>{int(t.chats)}</td><td>{per(t.spend, t.chats)}</td><td>{int(t.orders)}</td><td>{per(t.spend, t.orders)}</td>
                <td>{money(t.revenue)}</td><td>{t.spend ? `${(t.revenue / t.spend).toFixed(2)}x` : "—"}</td></tr>
              {open === campaign.id && campaign.ads.map((ad) => <tr key={ad.adId} className="ad">
                <td>{ad.adName}<small>{ad.adsetName}</small></td><td></td><td></td>
                <td>{money(ad.spend)}</td><td>{int(ad.impressions)}</td><td>{ad.impressions ? pct(ad.clicks / ad.impressions) : "—"}</td>
                <td>{int(ad.conversations)}</td><td>{int(ad.chats)}</td><td>{per(ad.spend, ad.chats)}</td><td>{int(ad.orders)}</td><td>{per(ad.spend, ad.orders)}</td>
                <td>{money(ad.revenue)}</td><td>{ad.spend ? `${(ad.revenue / ad.spend).toFixed(2)}x` : "—"}</td></tr>)}
            </Fragment>;
          })}
          {view.unmatched.map((row) => <tr key={`crm-${row.adId}`} className="ad other">
            <td>{row.headline ?? "Anuncio sin nombre"}<small>{row.adId ? `Anuncio ${row.adId} (sin gasto en estas fechas)` : "Anuncio sin identificador"}</small></td><td></td><td></td>
            <td>—</td><td>—</td><td>—</td><td>—</td><td>{int(row.chats)}</td><td>—</td><td>{int(row.orders)}</td><td>—</td><td>{money(row.revenue)}</td><td>—</td></tr>)}
          {!view.campaigns.length && !view.unmatched.length && <tr><td colSpan={13} className="meta-empty">Sin campañas con datos en estas fechas.</td></tr>}
          </tbody></table></div>
        <p className="meta-legend">Toca una campaña para ver sus anuncios. "Conv. Meta" es lo que reporta Meta; "Chats CRM" son los chats reales que llegaron con ese anuncio.</p></section>
    </>}
  </section></main>;
}
