"use client";
import { useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";

// Inventario: cuántas unidades te quedan de cada producto. Se descuenta solo con cada pedido no cancelado.
type Item = { product: string; lowAlert: number; startedAt: string; entered: number; sold: number; stock: number; perDay: number };
type Move = { product: string; quantity: number; note: string | null; actor: string; createdAt: string };
type Data = { items: Item[]; catalog: string[]; moves: Move[] };
const date = (iso: string) => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });

export default function InventarioView() {
  const { data, error, loading, reload } = useJson<Data>("/api/inventario");
  const [product, setProduct] = useState("");
  const [stock, setStock] = useState("");
  const [alert, setAlert] = useState("3");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const post = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true); setNotice("");
    const response = await fetch("/api/inventario", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) { setNotice(res?.error || "No se pudo guardar."); return false; }
    setNotice(ok); void reload(); return true;
  };
  const move = (item: Item, sign: 1 | -1) => {
    const raw = window.prompt(sign > 0 ? `¿Cuántas unidades de “${item.product}” ingresaron?` : `¿Cuántas unidades quitas de “${item.product}”? (rotas, regaladas, conteo)`);
    const qty = Number(raw);
    if (!raw || !Number.isInteger(qty) || qty <= 0) return;
    const note = window.prompt("Nota (opcional): proveedor, motivo…") ?? "";
    void post({ action: "move", product: item.product, quantity: sign * qty, note }, sign > 0 ? "Ingreso registrado." : "Ajuste registrado.");
  };
  const tracked = new Set(data?.items.map((i) => i.product));
  const available = (data?.catalog ?? []).filter((c) => !tracked.has(c));
  const low = data?.items.filter((i) => i.stock <= i.lowAlert) ?? [];
  const units = data?.items.reduce((s, i) => s + Math.max(0, i.stock), 0) ?? 0;

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="📦 INVENTARIO" title="Inventario" text="Cuántas unidades te quedan de cada producto. Cada pedido las descuenta solo; si se cancela, vuelven.">
      <Kpi label="productos contados" value={data?.items.length ?? "…"} />
      <Kpi label="unidades en stock" value={units} />
      <Kpi label="con stock bajo" value={low.length} tone={low.length ? "warn" : undefined} />
    </Hero>
    <Help>Empieza a contar un producto escribiendo cuántas unidades tienes HOY. Desde ese momento, cada pedido (no cancelado) descuenta sus unidades, aunque el pedido diga el color. Cuando llegue mercadería, toca “+ Ingreso”. Si se rompe o regalas algo, “− Ajuste”. “Te alcanza para” usa lo vendido en los últimos 14 días.</Help>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={notice.endsWith(".") && !notice.startsWith("No") ? "sx-notice" : "sx-error"}>{notice}</p>}
    <div className="sx-toolbar">
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select value={product} onChange={(e) => setProduct(e.target.value)} style={{ maxWidth: 360 }}><option value="">Elige un producto del catálogo…</option>{available.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <input type="number" min="0" placeholder="Unidades hoy" value={stock} onChange={(e) => setStock(e.target.value)} style={{ width: 130 }} />
        <input type="number" min="0" title="Avisarme cuando queden" value={alert} onChange={(e) => setAlert(e.target.value)} style={{ width: 90 }} />
        <button className="sx-btn" disabled={busy || !product || stock === ""} onClick={async () => { if (await post({ action: "track", product, stock: Number(stock), lowAlert: Number(alert) }, "Producto agregado al inventario.")) { setProduct(""); setStock(""); } }}>Empezar a contar</button>
      </div>
    </div>
    {loading && !data && <p className="sx-empty">Cargando…</p>}
    {data && <div className="sx-grid">
      {data.items.length ? data.items.map((item) => {
        const days = item.perDay > 0 ? Math.floor(Math.max(0, item.stock) / item.perDay) : null;
        const tone = item.stock <= 0 ? "bad" : item.stock <= item.lowAlert ? "warn" : "";
        return <section key={item.product} className="sx-card">
          <h2><span>{item.product}</span><span className={`sx-badge ${tone}`}>{item.stock <= 0 ? "agotado" : item.stock <= item.lowAlert ? "stock bajo" : "ok"}</span></h2>
          <div style={{ fontSize: 34, fontWeight: 800, color: tone === "bad" ? "#b91c1c" : "#0f172a" }}>{item.stock}<small style={{ fontSize: 14, color: "#64748b", fontWeight: 600 }}> unidades</small></div>
          <div className="sx-row"><span>Ingresaron</span><b>{item.entered}</b></div>
          <div className="sx-row"><span>Vendidas desde {date(item.startedAt)}</span><b>{item.sold}</b></div>
          <div className="sx-row"><span>Te alcanza para</span><b>{days == null ? "—" : `${days} días`}</b></div>
          <div className="sx-row"><span>Avisar cuando queden</span><b><button className="sx-ghost" onClick={() => { const v = window.prompt("¿Con cuántas unidades te aviso?", String(item.lowAlert)); if (v !== null && v !== "") void post({ action: "alert", product: item.product, lowAlert: Number(v) }, "Aviso actualizado."); }}>{item.lowAlert}</button></b></div>
          <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            <button className="sx-btn" disabled={busy} onClick={() => move(item, 1)}>+ Ingreso</button>
            <button className="sx-ghost" disabled={busy} onClick={() => move(item, -1)}>− Ajuste</button>
            <button className="sx-ghost" style={{ marginLeft: "auto", color: "#991b1b" }} disabled={busy} onClick={() => { if (window.confirm(`¿Dejar de contar “${item.product}”? Se borra su historial de ingresos.`)) void post({ action: "untrack", product: item.product }, "Producto quitado del inventario."); }}>Dejar de contar</button>
          </div>
        </section>;
      }) : <section className="sx-card"><p className="sx-empty">Todavía no cuentas ningún producto. Elige uno arriba y escribe cuántas unidades tienes hoy.</p></section>}
      {data.moves.length > 0 && <section className="sx-card" style={{ gridColumn: "1/-1" }}><h2>Últimos movimientos</h2>
        <table className="sx-table"><thead><tr><th>Fecha</th><th>Producto</th><th>Cantidad</th><th>Nota</th><th>Quién</th></tr></thead><tbody>
          {data.moves.map((m, i) => <tr key={i}><td>{date(m.createdAt)}</td><td>{m.product}</td><td><b style={{ color: m.quantity > 0 ? "#15803d" : "#b91c1c" }}>{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</b></td><td>{m.note}</td><td>{m.actor}</td></tr>)}</tbody></table></section>}
    </div>}
  </section></main>;
}
