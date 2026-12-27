"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { sendJson } from "@/lib/api-client";
import { formatMoney } from "@/lib/money";
import { addDays } from "@/lib/lima-time";

// App de entregas (celular): los pedidos de Lima contra entrega del día con botones grandes.
// Usa /api/reparto (lista) y /api/orders/[id]/delivery (salió / no se pudo / entregado y cobrado). Se actualiza sola cada 15 s.
type Item = { name: string; quantity: number };
type Order = { id: string; conversationId: string; items: Item[]; total: number; name: string; phone: string; district: string | null; address: string | null;
  reference: string | null; status: string; locationUrl: string | null; deliveryDate: string | null; shippedAt: string | null; attempts: number; lastNote: string | null };
type Data = { date: string; today: string; orders: Order[] };

function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)) }), () => resolve(null), { timeout: 6000, maximumAge: 60000 }));
}

export default function EntregasView() {
  const [date, setDate] = useState<string | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/reparto?all=1${date ? `&date=${date}` : ""}`, { cache: "no-store" });
      if (response.status === 401) { window.location.href = "/login"; return; }
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "No se pudo cargar.");
      if (alive.current) { setData(body as Data); setOnline(true); setError(""); }
    } catch (e) { if (alive.current) { setOnline(false); setError(e instanceof Error ? e.message : "Sin conexión."); } }
  }, [date]);

  useEffect(() => {
    alive.current = true; void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15000);
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { alive.current = false; clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [load]);

  const act = async (order: Order, action: "dispatched" | "failed" | "delivered") => {
    let note = "";
    if (action === "delivered" && !window.confirm(`¿Entregaste a ${order.name} y cobraste ${formatMoney(order.total)}?\nEl pedido pasará a Pagado.`)) return;
    if (action === "failed") { note = (window.prompt("¿Por qué no se pudo entregar?") ?? "").trim(); if (!note) return; }
    setBusy(order.id);
    const location = action === "dispatched" ? null : await currentPosition();
    const result = await sendJson(`/api/orders/${order.id}/delivery`, { action, note, location });
    setBusy(null);
    if (!result.ok) { setError(result.error ?? "No se pudo guardar."); void load(); return; }
    setError("");
    if (action === "delivered") setDoneIds((ids) => [...ids, order.id]);
    await load();
  };

  const all = data?.orders ?? [];
  const orders = all.filter((o) => o.status !== "PAID");
  const done = all.filter((o) => o.status === "PAID");
  const onRoute = orders.filter((o) => o.shippedAt).length;
  const total = orders.reduce((s, o) => s + o.total, 0);
  const collected = done.reduce((s, o) => s + o.total, 0);
  const current = data?.date ?? date ?? "";
  const label = !data ? "…" : current === data.today ? "Hoy" : current === addDays(data.today, -1) ? "Ayer" : new Date(`${current}T12:00:00Z`).toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long" });
  const logout = async () => { await sendJson("/api/auth/logout"); window.location.href = "/login"; };

  return <main className="en-wrap">
    <div className="en-top"><h1>🛵 Entregas</h1><button className="en-out" onClick={logout}>Salir</button></div>
    <div className="en-days">
      <button onClick={() => setDate(addDays(current, -1))} disabled={!current}>‹</button>
      <button className="en-day" onClick={() => setDate(null)}>{label}</button>
      <button onClick={() => setDate(addDays(current, 1))} disabled={!current}>›</button>
      <input type="date" value={current} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Elegir día" />
    </div>
    <p className={`en-live${online ? "" : " off"}`}><i />{online ? "En vivo · se actualiza sola" : "Sin conexión · reintentando"}</p>
    <div className="en-sum"><div><b>{orders.length}</b><span>por entregar</span></div><div><b>{onRoute}</b><span>en reparto</span></div><div><b>{formatMoney(total)}</b><span>por cobrar</span></div></div>
    {done.length > 0 && <p className="en-live">✅ {done.length} entregado(s) · {formatMoney(collected)} cobrado</p>}
    {error && <p className="en-error">{error}</p>}
    {data && !orders.length && <p className="en-empty">{done.length ? "Todo entregado. 🎉" : "No hay entregas para este día."}</p>}
    {!data && !error && <p className="en-empty">Cargando…</p>}
    {orders.map((o) => <article key={o.id} className={`en-card${doneIds.includes(o.id) ? " done" : ""}`}>
      <div className="en-head">
        <div><div className="en-district">📍 {o.district || "Sin distrito"}</div><div className="en-name">{o.name}</div></div>
        <div style={{ textAlign: "right" }}><div className="en-total">{formatMoney(o.total)}</div>
          {o.shippedAt ? <span className="en-badge">en reparto</span> : o.deliveryDate && o.deliveryDate < data!.today ? <span className="en-badge late">atrasado</span> : null}</div>
      </div>
      <p className="en-line">{o.address || "Sin dirección"}{o.reference ? ` · Ref: ${o.reference}` : ""}</p>
      <p className="en-line">{(o.items || []).map((it) => `${it.quantity} × ${it.name}`).join(", ")}</p>
      {o.attempts ? <p className="en-warn">⚠ {o.attempts} intento(s) fallido(s): {o.lastNote}</p> : null}
      <div className="en-links">
        <a href={`tel:${o.phone}`}>📞 Llamar</a>
        <a href={`https://wa.me/${o.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">💬 WhatsApp</a>
        {o.locationUrl && <a href={o.locationUrl} target="_blank" rel="noreferrer">🗺 Ubicación</a>}
      </div>
      <div className="en-actions">
        {!o.shippedAt
          ? <button className="en-btn" disabled={busy === o.id} onClick={() => act(o, "dispatched")}>🛵 Salí a entregar</button>
          : <>
            <button className="en-btn ok" disabled={busy === o.id} onClick={() => act(o, "delivered")}>✅ Entregado y cobrado</button>
            <button className="en-btn bad" disabled={busy === o.id} onClick={() => act(o, "failed")}>No se pudo entregar</button>
          </>}
      </div>
    </article>)}
    {done.map((o) => <article key={o.id} className="en-card done">
      <div className="en-head"><div><div className="en-district">✅ Entregado · {o.district || "Sin distrito"}</div><div className="en-name">{o.name}</div></div><div className="en-total">{formatMoney(o.total)}</div></div>
      <p className="en-line">{(o.items || []).map((it) => `${it.quantity} × ${it.name}`).join(", ")}</p>
    </article>)}
  </main>;
}
