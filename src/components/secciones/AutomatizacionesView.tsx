"use client";
import { useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { chatHref, Help, Hero, Kpi, ago, useJson } from "@/components/secciones/kit";

// Automatizaciones fáciles: "si pasa X, créame un seguimiento". Solo crean tareas internas.
type Rule = { kind: string; icon: string; when: string; then: string; unit: string; value: number; min: number; max: number; active: boolean; week: number; total: number };
type Data = { rules: Rule[]; recent: { kind: string; createdAt: string; conversationId: string | null; name: string | null }[]; running: boolean };

export default function AutomatizacionesView() {
  const { data, error, reload } = useJson<Data>("/api/automatizaciones");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const save = async (rule: Rule, active: boolean, value: number) => {
    setBusy(rule.kind); setNotice("");
    const response = await fetch("/api/automatizaciones", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: rule.kind, active, value }) }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setBusy("");
    if (!response?.ok) { setNotice(res?.error || "No se pudo guardar."); return; }
    void reload();
  };
  const active = data?.rules.filter((r) => r.active).length ?? 0;
  const week = data?.rules.reduce((s, r) => s + r.week, 0) ?? 0;
  const iconOf = (kind: string) => data?.rules.find((r) => r.kind === kind)?.icon ?? "•";

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="⚡ AUTOMATIZACIONES" title="Automatizaciones" text="Reglas simples: si pasa algo, el CRM te deja un seguimiento para que no se te escape nada. No le escriben al cliente.">
      <Kpi label="reglas activas" value={data ? `${active}/${data.rules.length}` : "…"} />
      <Kpi label="seguimientos creados (7 días)" value={week} />
    </Hero>
    <Help>Activa la regla con el interruptor y ajusta el tiempo. Cada 5 minutos el CRM revisa y, si se cumple, crea un seguimiento en <a href="/tasks">Seguimientos</a> para quien atiende ese chat. Un chat que ya tiene un seguimiento automático abierto no recibe otro hasta que lo cierres. Para mensajes automáticos al cliente usa <a href="/rompevistos">Rompevistos</a>.</Help>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className="sx-error">{notice}</p>}
    {data && !data.running && <p className="sx-error">Las automatizaciones están apagadas en el servidor (AUTOMATIONS_ENABLED=false).</p>}
    <div className="sx-grid">
      {data?.rules.map((rule) => <section key={rule.kind} className="sx-card">
        <div className="sx-rule">
          <span className="sx-rule-icon">{rule.icon}</span>
          <div style={{ flex: 1 }}>
            <p><b>Si</b> {rule.when.split("{n}")[0]}
              <input type="number" min={rule.min} max={rule.max} defaultValue={rule.value} key={rule.value} style={{ width: 68, margin: "0 4px" }} disabled={busy === rule.kind}
                onBlur={(e) => { const v = Number(e.target.value); if (Number.isInteger(v) && v !== rule.value) void save(rule, rule.active, v); }} />
              {rule.when.split("{n}")[1]}</p>
            <p className="then">→ {rule.then}</p>
            <small style={{ color: "#64748b" }}>{rule.week} esta semana · {rule.total} en total</small>
          </div>
          <button className={`sx-switch ${rule.active ? "on" : ""}`} aria-label={rule.active ? "Desactivar" : "Activar"} disabled={busy === rule.kind}
            onClick={() => void save(rule, !rule.active, rule.value)} />
        </div>
      </section>)}
      {data && data.recent.length > 0 && <section className="sx-card" style={{ gridColumn: "1/-1" }}><h2>Últimos seguimientos creados</h2>
        {data.recent.map((r, i) => r.conversationId
          ? <a key={i} className="sx-row" href={chatHref(r.conversationId)}><span>{iconOf(r.kind)} {r.name || "Cliente"}</span><small>{ago(r.createdAt)}</small></a>
          : <div key={i} className="sx-row"><span>{iconOf(r.kind)} Chat eliminado</span><small>{ago(r.createdAt)}</small></div>)}
      </section>}
    </div>
  </section></main>;
}
