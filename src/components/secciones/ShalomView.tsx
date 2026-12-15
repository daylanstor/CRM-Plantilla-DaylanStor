"use client";
import { useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { chatHref, Help, Hero, Kpi, money, useJson } from "@/components/secciones/kit";

// Envíos Shalom: agencia de cada pedido de provincia (reconocida o por elegir), buscador de agencias y Excel masivo.
type Agency = { id: number; label: string; name: string; address: string };
type Order = { id: string; conversationId: string; customerName: string | null; document: string | null; phone: string | null; city: string | null; address: string | null;
  agencyId: number | null; sure: boolean; total: number; advance: number | null; advancePaidAt: string | null; proofAt: string | null; shippedAt: string | null; dispatchDate: string | null; arrivedAt: string | null;
  tracking: string | null; excelAt: string | null; createdAt: string; quantity: number; agency: Agency | null; suggestions: Agency[]; massReady: boolean; massReasons: string[] };
type Data = { settings: { originAgencyId: number | null; package: string; trackingEnabled: boolean; originLabel: string | null }; origins: { id: number; label: string }[]; orders: Order[] };
const PACKAGES = ["SOBRE", "PAQUETE XXS", "PAQUETE XS", "PAQUETE S", "PAQUETE M", "PAQUETE L"];
const date = (iso: string) => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
const stage = (o: Order): [string, string] => o.arrivedAt ? ["en agencia", "blue"] : o.shippedAt ? ["en camino", "blue"] : o.advancePaidAt ? [`por despachar${o.dispatchDate ? ` ${o.dispatchDate.slice(8)}/${o.dispatchDate.slice(5, 7)}` : ""}`, ""] : o.proofAt ? ["📸 pagó · captura por validar", "warn"] : ["esperando adelanto", "warn"];

export default function ShalomView() {
  const { data, error, reload } = useJson<Data>("/api/shalom");
  const [origin, setOrigin] = useState("");
  const [pkg, setPkg] = useState("PAQUETE S");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Agency[]>([]);
  const [choosing, setChoosing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!data) return;
    setOrigin(data.settings.originAgencyId ? String(data.settings.originAgencyId) : "");
    setPkg(data.settings.package);
    setPicked(new Set(data.orders.filter((o) => o.massReady && o.advancePaidAt && !o.shippedAt && !o.excelAt).map((o) => o.id)));
  }, [data]);
  useEffect(() => {
    if (query.trim().length < 3) { setFound([]); return; }
    const t = setTimeout(() => { void fetch(`/api/shalom?q=${encodeURIComponent(query)}`).then((r) => r.json()).then((j) => setFound(j.agencies ?? [])).catch(() => undefined); }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const send = async (method: "PUT" | "POST", body: Record<string, unknown>, ok: string) => {
    setBusy(true); setNotice("");
    const response = await fetch("/api/shalom", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) { setNotice(res?.error || "No se pudo guardar."); return false; }
    setNotice(ok); void reload(); return true;
  };
  const download = async () => {
    setBusy(true); setNotice("");
    const response = await fetch(`/api/shalom/excel?ids=${[...picked].join(",")}`).catch(() => null);
    setBusy(false);
    if (!response?.ok) { const res = await response?.json().catch(() => null); setNotice(res?.error || "No se pudo generar el Excel."); return; }
    const blob = await response.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "shalom-masivo.xlsx";
    link.click(); URL.revokeObjectURL(link.href);
    setNotice("Excel descargado. Súbelo en Shalom Pro → Registro masivo."); void reload();
  };

  const orders = data?.orders ?? [];
  const toConfirm = orders.filter((o) => !o.sure && !o.shippedAt).length;
  const ready = orders.filter((o) => o.massReady && o.advancePaidAt && !o.shippedAt).length;
  const pickable = useMemo(() => new Set(orders.filter((o) => o.massReady).map((o) => o.id)), [orders]);
  const toggle = (id: string) => { const next = new Set(picked); if (next.has(id)) next.delete(id); else next.add(id); setPicked(next); };

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🚚 ENVÍOS SHALOM" title="Envíos Shalom" text="La agencia de cada pedido de provincia y el Excel para registrar todas las guías de una vez en Shalom Pro.">
      <Kpi label="pedidos de provincia" value={data ? orders.length : "…"} />
      <Kpi label="agencias por confirmar" value={toConfirm} tone={toConfirm ? "warn" : undefined} />
      <Kpi label="listos para el Excel" value={ready} />
    </Hero>
    <Help>
      <p>Cuando la IA registra un pedido de provincia, busca la agencia en la lista oficial de Shalom (564 sedes). Si el cliente la nombró sin dudas (o su ciudad tiene una sola agencia), queda <b>confirmada</b> y el voucher usa su nombre real. Si no, queda <b>por confirmar</b>: elige la correcta aquí con las sugerencias o el buscador.</p>
      <p><b>Excel masivo:</b> marca los pedidos y descarga el archivo en el formato oficial de Shalom Pro (Registro masivo). Solo entran pedidos con DNI, celular y agencia confirmada. Después registra la guía de cada uno en su chat como siempre (N.° de orden).</p>
    </Help>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={/^(No|Primero|Elige|Ninguno|El pedido)/.test(notice) ? "sx-error" : "sx-notice"}>{notice}</p>}
    {data && <div className="sx-grid">
      <section className="sx-card">
        <h2>Desde dónde despachas</h2>
        <div className="sx-form">
          <label>Agencia de origen<select value={origin} onChange={(e) => setOrigin(e.target.value)}><option value="">Elige tu agencia…</option>{data.origins.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
          <label>Tipo de paquete<select value={pkg} onChange={(e) => setPkg(e.target.value)}>{PACKAGES.map((p) => <option key={p}>{p}</option>)}</select></label>
        </div>
        <button className="sx-btn" style={{ marginTop: 10 }} disabled={busy} onClick={() => void send("PUT", { originAgencyId: origin ? Number(origin) : null, package: pkg, trackingEnabled: data.settings.trackingEnabled }, "Guardado.")}>Guardar</button>
      </section>
      <section className="sx-card">
        <h2>Buscar agencia</h2>
        <input style={{ width: "100%" }} placeholder="Ej.: arequipa parra, chiclayo, juliaca…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {found.map((a) => <div key={a.id} className="sx-row"><span><strong>{a.label}</strong><small>{a.address}</small></span>
          {choosing && <button className="sx-ghost" disabled={busy} onClick={async () => { if (await send("POST", { orderId: choosing, agencyId: a.id }, "Agencia confirmada.")) { setChoosing(null); setQuery(""); } }}>Elegir</button>}</div>)}
        {choosing && <p style={{ fontSize: 12.5, color: "#9a5a00" }}>Buscando agencia para un pedido. <button className="sx-ghost" onClick={() => setChoosing(null)}>Cancelar</button></p>}
      </section>
      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2><span>Pedidos de provincia</span>
          <button className="sx-btn" disabled={busy || !picked.size || !data.settings.originLabel} title={data.settings.originLabel ? "" : "Primero elige tu agencia de origen"} onClick={() => void download()}>⬇ Excel masivo ({picked.size})</button></h2>
        {orders.length ? <table className="sx-table"><thead><tr><th></th><th>Cliente</th><th>Agencia</th><th>Estado</th><th>Total</th><th>Excel</th></tr></thead><tbody>
          {orders.map((o) => {
            const [label, tone] = stage(o);
            return <tr key={o.id}>
              <td><input type="checkbox" disabled={!pickable.has(o.id)} checked={picked.has(o.id)} onChange={() => toggle(o.id)} /></td>
              <td><a href={chatHref(o.conversationId)}><b>{o.customerName || "Cliente"}</b></a><br /><small style={{ color: "#64748b" }}>DNI {o.document || "—"} · {date(o.createdAt)}</small></td>
              <td style={{ minWidth: 220 }}>
                {o.sure && o.agency ? <><span className="sx-badge">confirmada</span> {o.agency.label}</> : <>
                  <span className="sx-badge warn">por confirmar</span> <small>{String(o.address ?? "").replace(/^Agencia Shalom\s*/i, "")}{o.city ? ` · ${o.city}` : ""}</small>
                  {!o.shippedAt && <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                    {o.suggestions.length > 0 && <select defaultValue="" disabled={busy} onChange={(e) => { if (e.target.value) void send("POST", { orderId: o.id, agencyId: Number(e.target.value) }, "Agencia confirmada."); }}>
                      <option value="">Elegir sugerida…</option>{o.suggestions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>}
                    <button className="sx-ghost" onClick={() => { setChoosing(o.id); setQuery(o.city ?? ""); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Buscar</button>
                  </div>}
                </>}
                {o.massReasons.length > 0 && !o.shippedAt && <div><small style={{ color: "#9a5a00" }}>Excel: {o.massReasons.join(", ")}</small></div>}
              </td>
              <td><span className={`sx-badge ${tone}`}>{label}</span>{o.tracking ? <><br /><small>Orden {o.tracking}</small></> : null}</td>
              <td>{money(o.total)}</td>
              <td>{o.excelAt ? <small>{date(o.excelAt)}</small> : "—"}</td>
            </tr>;
          })}</tbody></table> : <p className="sx-empty">No hay pedidos de provincia pendientes.</p>}
      </section>
    </div>}
  </section></main>;
}
