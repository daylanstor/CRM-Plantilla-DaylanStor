"use client";
import { useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, money, useJson } from "@/components/secciones/kit";
import type { GoalPlan } from "@/lib/goal-rules";

// Meta del mes: pones cuánto quieres vender y ves a qué ritmo vas, a dónde llegas y cuánto te falta por día.
type Data = { month: string; today: string; hasGoal: boolean; plan: GoalPlan; orders: number; paid: number; paidOrders: number };
const monthName = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("es-PE", { month: "long", year: "numeric" });
const shift = (month: string, delta: number) => { const [y, m] = month.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + delta, 1)); return d.toISOString().slice(0, 7); };

export default function MetaMesView() {
  const [month, setMonth] = useState<string | null>(null);
  const { data, error, loading, reload } = useJson<Data>(`/api/meta-del-mes${month ? `?month=${month}` : ""}`);
  const [goal, setGoal] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const current = data?.month ?? month ?? "";
  const save = async () => {
    setSaving(true); setNotice("");
    const response = await fetch("/api/meta-del-mes", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month: current, goalPen: Number(goal) }) }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setSaving(false);
    if (!response?.ok) { setNotice(body?.error || "No se pudo guardar."); return; }
    setGoal(""); setNotice("Meta guardada."); void reload();
  };
  const p = data?.plan;
  const max = p ? Math.max(p.goal, p.series.reduce((m, s) => Math.max(m, s.actual ?? 0), 0), 1) : 1;
  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🎯 META DEL MES" title={current ? `Meta de ${monthName(current)}` : "Meta del mes"} text="Cuánto quieres vender este mes y si vas a llegar al ritmo de hoy.">
      {p && data?.hasGoal ? <>
        <Kpi label={`de ${money(p.goal)}`} value={`${Math.round(p.percent * 100)}%`} tone={p.onTrack ? undefined : "warn"} />
        <Kpi label="vas a terminar en" value={money(p.projected)} tone={p.onTrack ? undefined : "warn"} />
        <Kpi label="necesitas por día" value={money(p.neededPerDay)} />
        <Kpi label="ritmo actual por día" value={money(p.pacePerDay)} />
      </> : <Kpi label="sin meta" value="—" />}
    </Hero>
    <Help>Cuenta todos los pedidos no cancelados por el día en que se registraron (hora de Lima). “Vas a terminar en” supone que sigues vendiendo al mismo ritmo de los días que van del mes. La línea gris es por dónde deberías ir si la meta se repartiera parejo.</Help>
    <div className="sx-toolbar">
      <div className="sx-tabs"><button onClick={() => setMonth(shift(current, -1))} disabled={!current}>‹ Mes anterior</button><button className="on">{current ? monthName(current) : "…"}</button><button onClick={() => setMonth(shift(current, 1))} disabled={!current || current >= (data?.today ?? "").slice(0, 7)}>Mes siguiente ›</button></div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="number" min="1" step="1" inputMode="decimal" placeholder={data?.hasGoal ? `Meta actual ${p?.goal}` : "Meta en soles, ej. 15000"} value={goal} onChange={(e) => setGoal(e.target.value)} />
        <button className="sx-btn" disabled={saving || !goal || !current} onClick={save}>{data?.hasGoal ? "Cambiar meta" : "Guardar meta"}</button></div>
    </div>
    {notice && <p className="sx-notice">{notice}</p>}
    {error && <p className="sx-error">{error}</p>}
    {loading && !data && <p className="sx-empty">Cargando…</p>}
    {p && <div className="sx-grid">
      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2>Contra la meta, día a día<small>{money(p.sold)} vendidos · {p.daysLeft} días restantes</small></h2>
        {data?.hasGoal && <div className="sx-meter"><i style={{ width: `${Math.min(100, p.percent * 100)}%` }} /></div>}
        <div className="sx-bars" aria-label="Acumulado por día">{p.series.map((s) => <div key={s.date} title={`Día ${s.day}: ${s.actual == null ? "—" : money(s.actual)} · ideal ${money(s.ideal)}`} style={{ position: "relative" }}>
          {data?.hasGoal && <i style={{ position: "absolute", left: 0, right: 0, bottom: `${(s.ideal / max) * 100}%`, height: 2, background: "#94a3b8", borderRadius: 0 }} />}
          <i style={{ height: `${((s.actual ?? 0) / max) * 100}%`, background: s.actual == null ? "transparent" : (data?.hasGoal && (s.actual ?? 0) < s.ideal ? "#f59e0b" : "#22c55e") }} />
        </div>)}</div>
        <div className="sx-legend"><span><i style={{ background: "#22c55e" }} />por encima del ritmo</span><span><i style={{ background: "#f59e0b" }} />por debajo</span><span><i style={{ background: "#94a3b8" }} />ritmo ideal</span></div>
      </section>
      <section className="sx-card"><h2>Pedidos del mes<small>{data?.orders}</small></h2>
        <div className="sx-row"><span>Vendido (pedidos)</span><b>{money(p.sold)}</b></div>
        <div className="sx-row"><span>Ya cobrado</span><b>{money(data?.paid ?? 0)}</b></div>
        <div className="sx-row"><span>Pedidos cobrados</span><b>{data?.paidOrders}</b></div>
        <div className="sx-row"><span>Ticket promedio</span><b>{money(data?.orders ? p.sold / data.orders : 0)}</b></div>
      </section>
      {data?.hasGoal && <section className="sx-card"><h2>Qué significa</h2>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>{p.daysLeft === 0 ? (p.sold >= p.goal ? "✅ Cumpliste la meta del mes." : `El mes terminó a ${money(p.goal - p.sold)} de la meta.`)
          : p.onTrack ? `✅ Vas bien: al ritmo de ${money(p.pacePerDay)} por día terminarías en ${money(p.projected)}.`
          : `⚠️ Al ritmo de hoy terminarías en ${money(p.projected)}. Para llegar necesitas ${money(p.neededPerDay)} por día los ${p.daysLeft} días que quedan.`}</p></section>}
    </div>}
  </section></main>;
}
