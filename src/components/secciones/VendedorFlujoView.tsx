"use client";
import { useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import { sendJson } from "@/lib/api-client";
import { orderedStages, STAGE_KINDS, type Flow, type Link, type Stage, type StageKind } from "@/lib/seller-flow-rules";

// Flujo del vendedor: mapa de etapas con sus condiciones de paso, editor de cada etapa, borrador y publicación.
type Version = { version: number; publishedAt: string; publishedBy: string | null };
type State = { draft: Flow; isPublished: boolean; dirty: boolean; version: number; publishedAt: string | null; versions: Version[] };

const newId = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2, 7)}`;
const when = (iso: string) => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export default function VendedorFlujoView() {
  const { data, error, reload } = useJson<State>("/api/seller-flow");
  const [flow, setFlow] = useState<Flow | null>(null);
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);

  useEffect(() => { if (data) { setFlow(data.draft); setTouched(false); setSelected((s) => (data.draft.stages.some((x) => x.id === s) ? s : data.draft.stages[0]?.id ?? "")); } }, [data]);
  const stage = flow?.stages.find((s) => s.id === selected) ?? null;
  const ordered = useMemo(() => (flow ? orderedStages(flow) : []), [flow]);
  const main = ordered.filter((s) => !s.anywhere);
  const anywhere = ordered.filter((s) => s.anywhere);
  const unsaved = touched || Boolean(data?.dirty);

  const edit = (next: Flow) => { setFlow(next); setTouched(true); setNotice(""); };
  const patch = (id: string, change: Partial<Stage>) => flow && edit({ ...flow, stages: flow.stages.map((s) => (s.id === id ? { ...s, ...change } : s)) });
  const call = async (body: Record<string, unknown> | null, ok: string, method: "POST" | "PUT" = "POST") => {
    setBusy(true); setNotice("");
    const r = await sendJson("/api/seller-flow", body ?? { flow }, { method });
    setBusy(false);
    if (!r.ok) { setNotice(r.error ?? "No se pudo guardar."); return false; }
    setNotice(ok); await reload(); return true;
  };
  const addStage = () => {
    if (!flow) return;
    const id = newId("etapa");
    edit({ ...flow, stages: [...flow.stages, { id, name: "Nueva etapa", kind: "asesoria", objective: "", steps: "", extra: "", example: "", anywhere: false, data: [] }] });
    setSelected(id);
  };
  const removeStage = (id: string) => {
    if (!flow) return;
    const s = flow.stages.find((x) => x.id === id);
    if (!s || s.kind === "entrada") return;
    if (!window.confirm(`¿Quitar la etapa «${s.name}»? También se quitan sus pasos.`)) return;
    edit({ stages: flow.stages.filter((x) => x.id !== id), links: flow.links.filter((l) => l.from !== id && l.to !== id) });
    setSelected(flow.stages[0].id);
  };
  const outgoing = (id: string) => flow?.links.filter((l) => l.from === id) ?? [];
  const setLink = (id: string, change: Partial<Link>) => flow && edit({ ...flow, links: flow.links.map((l) => (l.id === id ? { ...l, ...change } : l)) });
  const addLink = (from: string) => {
    if (!flow) return;
    const to = flow.stages.find((s) => s.id !== from)?.id;
    if (to) edit({ ...flow, links: [...flow.links, { id: newId("paso"), from, to, condition: "" }] });
  };

  const card = (s: Stage) => {
    const into = s.anywhere ? undefined : (flow?.links.find((l) => l.to === s.id && main.some((m) => m.id === l.from)) ?? flow?.links.find((l) => l.to === s.id));
    return <div key={s.id}>
      {into && s.kind !== "entrada" && <div className="vf-link"><span>Si · {into.condition || "sin condición"}</span></div>}
      <button type="button" className={`vf-card${s.id === selected ? " on" : ""}`} onClick={() => setSelected(s.id)}>
        <span className="vf-ico">{STAGE_KINDS[s.kind].icon}</span>
        <b>{s.name}</b><small>{STAGE_KINDS[s.kind].label}{s.anywhere ? " · desde cualquier punto" : s.kind === "entrada" ? " · siempre primero" : ""}</small>
        <p>{s.objective || "Sin objetivo todavía."}</p>
      </button>
    </div>;
  };

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🧭 VENDEDOR IA" title="Flujo del vendedor" text="Las etapas por las que pasa tu vendedor: qué hace en cada una y cuándo pasa a la siguiente. Edita, prueba y publica cuando estés listo.">
      <Kpi label="estado" value={data ? (!data.isPublished ? "sin publicar" : unsaved ? "cambios sin publicar" : `publicado v${data.version}`) : "…"} tone={data && (!data.isPublished || unsaved) ? "warn" : undefined} />
      <Kpi label="etapas" value={flow?.stages.length ?? "…"} />
    </Hero>
    <Help>Mientras no publiques, tu vendedor sigue exactamente como está. Al publicar, estas etapas se suman a sus reglas como guía: si algo choca con una regla obligatoria (precios, envío, datos aprobados), manda la regla. Se aplica a tus tiendas que no son de juguetes: la de juguetes queda como estaba. Para probar sin escribirle a nadie usa «Probar IA» (usa lo publicado).</Help>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={/^(No|El|Debe|Cada|Hay|Máx|Esa)/.test(notice) ? "sx-error" : "sx-notice"}>{notice}</p>}

    {flow && <>
      <div className="sx-toolbar">
        <div className="sx-tabs"><button type="button" className="on">Flujo</button></div>
        <div className="vf-actions">
          <button className="sx-ghost" type="button" onClick={addStage} disabled={busy}>＋ Etapa</button>
          <a className="sx-ghost" href="/probar-ia">💬 Probar IA</a>
          <button className="sx-ghost" type="button" disabled={busy || !touched} onClick={() => void call(null, "Borrador guardado.", "PUT")}>Guardar borrador</button>
          <button className="sx-btn" type="button" disabled={busy || (!unsaved && data?.isPublished)}
            onClick={() => { if (window.confirm("¿Publicar este flujo? Tu vendedor lo usará desde ya en los chats de tus tiendas (no juguetes).")) void call({ action: "publish", flow }, "Publicado. Tu vendedor ya usa este flujo."); }}>
            🚀 Publicar
          </button>
        </div>
      </div>

      <div className="vf-layout">
        <section className="vf-map" aria-label="Mapa del flujo">
          <div className="vf-col"><h3>Camino de la venta</h3>{main.map(card)}</div>
          {anywhere.length > 0 && <div className="vf-col vf-side"><h3>Desde cualquier punto</h3>{anywhere.map(card)}</div>}
        </section>

        {stage && <aside className="vf-panel">
          <header><h2>{stage.name}</h2><span>{STAGE_KINDS[stage.kind].label}</span></header>
          <label>Nombre<input value={stage.name} maxLength={60} onChange={(e) => patch(stage.id, { name: e.target.value })} /></label>
          <label>Tipo<select value={stage.kind} disabled={stage.kind === "entrada"} onChange={(e) => patch(stage.id, { kind: e.target.value as StageKind })}>
            {Object.entries(STAGE_KINDS).filter(([k]) => k !== "entrada" || stage.kind === "entrada").map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select></label>
          <label>Objetivo<textarea rows={3} value={stage.objective} onChange={(e) => patch(stage.id, { objective: e.target.value })} placeholder="Qué debe lograr el vendedor en esta etapa." /></label>
          {stage.kind !== "entrada" && <label className="vf-check"><input type="checkbox" checked={stage.anywhere} onChange={(e) => patch(stage.id, { anywhere: e.target.checked })} /> Accesible desde cualquier punto</label>}
          <label>Pasos<textarea rows={5} value={stage.steps} onChange={(e) => patch(stage.id, { steps: e.target.value })} placeholder={"1. ...\n2. ..."} /></label>
          <label>Instrucciones adicionales<textarea rows={3} value={stage.extra} onChange={(e) => patch(stage.id, { extra: e.target.value })} /></label>
          <label>Ejemplo de respuesta<textarea rows={3} value={stage.example} onChange={(e) => patch(stage.id, { example: e.target.value })} placeholder="Un mensaje real, con el tono y el largo que usarías tú." /></label>

          <div className="vf-block"><h4>Datos que recoge</h4>
            {stage.data.map((d, i) => <div className="vf-data" key={i}>
              <input value={d.label} maxLength={40} onChange={(e) => patch(stage.id, { data: stage.data.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
              <label><input type="checkbox" checked={d.required} onChange={(e) => patch(stage.id, { data: stage.data.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)) })} /> Obligatorio</label>
              <button type="button" className="vf-x" aria-label="Quitar dato" onClick={() => patch(stage.id, { data: stage.data.filter((_, j) => j !== i) })}>✕</button>
            </div>)}
            {stage.data.length < 12 && <button type="button" className="sx-ghost" onClick={() => patch(stage.id, { data: [...stage.data, { label: "", required: true }] })}>＋ Dato</button>}
          </div>

          <div className="vf-block"><h4>Pasa a otra etapa cuando…</h4>
            {outgoing(stage.id).map((l) => <div className="vf-step" key={l.id}>
              <select value={l.to} onChange={(e) => setLink(l.id, { to: e.target.value })}>
                {flow.stages.filter((s) => s.id !== stage.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <textarea rows={2} value={l.condition} placeholder="Ej. el cliente ya dijo qué producto quiere" onChange={(e) => setLink(l.id, { condition: e.target.value })} />
              <button type="button" className="vf-x" aria-label="Quitar paso" onClick={() => edit({ ...flow, links: flow.links.filter((x) => x.id !== l.id) })}>✕</button>
            </div>)}
            <button type="button" className="sx-ghost" onClick={() => addLink(stage.id)} disabled={flow.stages.length < 2}>＋ Paso a otra etapa</button>
          </div>
          {stage.kind !== "entrada" && <button type="button" className="vf-del" onClick={() => removeStage(stage.id)}>Quitar esta etapa</button>}
        </aside>}
      </div>

      <section className="sx-card vf-history">
        <h2>Versiones publicadas <small>{data?.isPublished ? `activa: v${data.version}${data.publishedAt ? ` · ${when(data.publishedAt)}` : ""}` : "ninguna activa"}</small></h2>
        {data?.versions.length ? data.versions.map((v) => <div className="sx-row" key={v.version}>
          <span>Versión {v.version} · {when(v.publishedAt)}{v.publishedBy ? ` · ${v.publishedBy}` : ""}</span>
          <button type="button" className="sx-ghost" disabled={busy} onClick={() => { if (window.confirm(`¿Cargar la versión ${v.version} en el borrador? No se publica hasta que pulses Publicar.`)) void call({ action: "restore", version: v.version }, `Versión ${v.version} cargada en el borrador.`); }}>Cargar en borrador</button>
        </div>) : <p>Todavía no publicaste ninguna versión.</p>}
        <div className="vf-actions" style={{ marginTop: 12 }}>
          <button type="button" className="sx-ghost" disabled={busy} onClick={() => { if (window.confirm("¿Volver el borrador al flujo de ejemplo?")) void call({ action: "reset" }, "Borrador vuelto al flujo de ejemplo."); }}>Restaurar flujo de ejemplo</button>
          {data?.isPublished && <button type="button" className="sx-ghost" disabled={busy} onClick={() => { if (window.confirm("¿Dejar de usar el flujo? Tu vendedor vuelve a como estaba antes.")) void call({ action: "unpublish" }, "Flujo desactivado: el vendedor sigue con sus reglas de siempre."); }}>Desactivar flujo</button>}
        </div>
      </section>
    </>}
  </section></main>;
}
