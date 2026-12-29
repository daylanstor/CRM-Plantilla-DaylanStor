"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import { sendJson } from "@/lib/api-client";
import { analyzeFlow, autoLayout, BLOCK_TEMPLATES, MEDIA_LABELS, stageFromTemplate, type BlockTemplate, NODE_H, NODE_W, STAGE_KINDS, type Finding, type Flow, type Link, type Stage, type StageKind, type Upsell } from "@/lib/seller-flow-rules";

// Flujo del vendedor: lienzo de nodos (arrastrar, zoom, deshacer), editor de cada etapa, borrador y publicación.
type Version = { version: number; publishedAt: string; publishedBy: string | null };
type State = { empty?: boolean; niche: string; niches: Array<{ niche: string; product: string; assets?: Array<{ key: string; kind: "image" | "video"; url: string }> }>; products: Array<{ title: string; niche: string | null }>; draft: Flow; isPublished: boolean; dirty: boolean; version: number; publishedAt: string | null; versions: Version[] };
type View = { x: number; y: number; z: number };

const newId = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2, 7)}`;
const when = (iso: string) => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const clampZoom = (z: number) => Math.min(1.6, Math.max(0.3, Math.round(z * 100) / 100));
const KIND_COLOR: Record<StageKind, string> = { entrada: "#d1fae5", asesoria: "#e5e7eb", catalogo: "#fef3c7", entrega: "#ffedd5", pedido: "#fef9c3", cierre: "#dbeafe" };

export default function VendedorFlujoView() {
  const [niche, setNiche] = useState<string | null>(null);
  const { data, error, reload } = useJson<State>(niche === null ? null : `/api/seller-flow?niche=${encodeURIComponent(niche)}`);
  useEffect(() => { setNiche(localStorage.getItem("vf-niche") ?? ""); }, []);
  useEffect(() => { if (data?.niche && data.niche !== niche) { setNiche(data.niche); localStorage.setItem("vf-niche", data.niche); } }, [data, niche]);
  const pickNiche = (n: string) => {
    if (n === niche) return;
    if (unsavedRef.current && !window.confirm("Tienes cambios sin guardar en este producto. ¿Cambiar de producto igual?")) return;
    localStorage.setItem("vf-niche", n); fitted.current = false; setLive(null); setNiche(n);
  };
  const [flow, setFlow] = useState<Flow | null>(null);
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [view, setView] = useState<View>({ x: 0, y: 0, z: 0.85 });
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [guide, setGuide] = useState(false);
  const [live, setLive] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ from?: string } | null>(null);
  const past = useRef<Flow[]>([]);
  const future = useRef<Flow[]>([]);
  const lastEdit = useRef(0);
  const [, tick] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "pan" | "node"; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const fitted = useRef(false);
  const unsavedRef = useRef(false);

  const fit = useCallback((f: Flow) => {
    const box = canvas.current?.getBoundingClientRect();
    if (!box || !f.stages.length) return;
    const xs = f.stages.map((s) => s.x ?? 0), ys = f.stages.map((s) => s.y ?? 0);
    const minX = Math.min(...xs) - 40, maxX = Math.max(...xs) + NODE_W + 40, minY = Math.min(...ys) - 90, maxY = Math.max(...ys) + NODE_H + 60;
    const z = clampZoom(Math.min(box.width / (maxX - minX), box.height / (maxY - minY), 1));
    setView({ z, x: (box.width - (maxX - minX) * z) / 2 - minX * z, y: (box.height - (maxY - minY) * z) / 2 - minY * z });
  }, []);

  useEffect(() => {
    if (!data) return;
    const f = data.draft.stages.every((s) => s.x !== undefined && s.y !== undefined) ? data.draft : autoLayout(data.draft);
    setFlow(f); setTouched(false); past.current = []; future.current = [];
    setSelected((s) => (f.stages.some((x) => x.id === s) ? s : f.stages[0]?.id ?? ""));
    if (!fitted.current) { fitted.current = true; requestAnimationFrame(() => fit(f)); }
  }, [data, fit]);

  // La prueba del bot (panel flotante) avisa en qué etapa va la IA después de cada respuesta.
  useEffect(() => {
    const on = (e: Event) => setLive((e as CustomEvent<{ stage: string | null }>).detail?.stage ?? null);
    window.addEventListener("sandbox-stage", on);
    return () => window.removeEventListener("sandbox-stage", on);
  }, []);

  const stage = flow?.stages.find((s) => s.id === selected) ?? null;
  const unsaved = touched || Boolean(data?.dirty);
  unsavedRef.current = touched;
  const byId = useMemo(() => new Map((flow?.stages ?? []).map((s) => [s.id, s])), [flow]);
  const entry = flow?.stages.find((s) => s.kind === "entrada");

  const edit = (next: Flow) => {
    if (flow && Date.now() - lastEdit.current > 700) { past.current.push(flow); if (past.current.length > 60) past.current.shift(); }
    lastEdit.current = Date.now(); future.current = [];
    setFlow(next); setTouched(true); setNotice(""); tick((n) => n + 1);
  };
  const undo = () => { const prev = past.current.pop(); if (prev && flow) { future.current.push(flow); setFlow(prev); setTouched(true); tick((n) => n + 1); } };
  const redo = () => { const next = future.current.pop(); if (next && flow) { past.current.push(flow); setFlow(next); setTouched(true); tick((n) => n + 1); } };
  const patch = (id: string, change: Partial<Stage>) => flow && edit({ ...flow, stages: flow.stages.map((s) => (s.id === id ? { ...s, ...change } : s)) });

  const call = async (body: Record<string, unknown> | null, ok: string, method: "POST" | "PUT" = "POST") => {
    setBusy(true); setNotice("");
    const r = await sendJson("/api/seller-flow", { ...(body ?? { flow }), niche: data?.niche }, { method });
    setBusy(false);
    if (!r.ok) { setNotice(r.error ?? "No se pudo guardar."); return false; }
    setNotice(ok); await reload(); return true;
  };

  const addStage = (from: Stage | undefined, tpl: BlockTemplate) => {
    if (!flow) return;
    const id = newId("etapa");
    const base = from ?? stage ?? entry;
    const siblings = flow.stages.filter((s) => base && Math.abs((s.y ?? 0) - ((base.y ?? 0) + NODE_H + 90)) < 40).length;
    const created = stageFromTemplate(tpl, id, (base?.x ?? 0) + siblings * (NODE_W + 60), (base?.y ?? 0) + NODE_H + 90);
    const links = from && !created.anywhere ? [...flow.links, { id: newId("paso"), from: from.id, to: id, condition: "" }] : flow.links;
    edit({ ...flow, stages: [...flow.stages, created], links });
    setSelected(id); setMenu(null);
  };
  const removeStage = (id: string) => {
    if (!flow) return;
    const s = byId.get(id);
    if (!s || s.kind === "entrada") { setNotice("El saludo es la entrada del flujo: no se puede quitar."); return; }
    if (!window.confirm(`¿Quitar la etapa «${s.name}»? También se quitan sus pasos.`)) return;
    edit({ stages: flow.stages.filter((x) => x.id !== id), links: flow.links.filter((l) => l.from !== id && l.to !== id) });
    setSelected(entry?.id ?? "");
  };
  const offerChoices = (data?.products ?? []).filter((p) => p.niche !== data?.niche);
  const setUpsell = (id: string, change: Partial<Upsell>) => flow && edit({ ...flow, upsells: (flow.upsells ?? []).map((u) => (u.id === id ? { ...u, ...change } : u)) });
  const outgoing = (id: string) => flow?.links.filter((l) => l.from === id) ?? [];
  const setLink = (id: string, change: Partial<Link>) => flow && edit({ ...flow, links: flow.links.map((l) => (l.id === id ? { ...l, ...change } : l)) });
  const addLink = (from: string) => {
    if (!flow) return;
    const to = flow.stages.find((s) => s.id !== from)?.id;
    if (to) edit({ ...flow, links: [...flow.links, { id: newId("paso"), from, to, condition: "" }] });
  };

  // ── lienzo: arrastrar tarjetas, mover el fondo y zoom ──
  const onDown = (e: React.PointerEvent, id?: string) => {
    if ((e.target as HTMLElement).closest("button.vf-plus")) return;
    e.stopPropagation();
    (canvas.current as HTMLDivElement).setPointerCapture(e.pointerId);
    const s = id ? byId.get(id) : undefined;
    drag.current = { kind: id ? "node" : "pan", id, sx: e.clientX, sy: e.clientY, ox: id ? s?.x ?? 0 : view.x, oy: id ? s?.y ?? 0 : view.y, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    if (d.kind === "pan") setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else if (flow && d.id) {
      const x = Math.round(d.ox + dx / view.z), y = Math.round(d.oy + dy / view.z);
      setFlow({ ...flow, stages: flow.stages.map((s) => (s.id === d.id ? { ...s, x, y } : s)) });
    }
  };
  const onUp = () => {
    const d = drag.current; drag.current = null;
    if (!d) return;
    if (d.kind === "node" && d.id) { if (!d.moved) setSelected(d.id); else setTouched(true); }
  };
  const zoomBy = (factor: number, cx?: number, cy?: number) => setView((v) => {
    const z = clampZoom(v.z * factor); const box = canvas.current?.getBoundingClientRect();
    const px = cx ?? (box ? box.width / 2 : 0), py = cy ?? (box ? box.height / 2 : 0);
    return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
  });
  useEffect(() => {
    const el = canvas.current; if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomBy(e.deltaY < 0 ? 1.1 : 0.9, e.clientX - box.left, e.clientY - box.top);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [flow !== null]);

  const edges = useMemo(() => (flow?.links ?? []).flatMap((l) => {
    const a = byId.get(l.from), b = byId.get(l.to);
    if (!a || !b) return [];
    const x1 = (a.x ?? 0) + NODE_W / 2, y1 = (a.y ?? 0) + NODE_H, x2 = (b.x ?? 0) + NODE_W / 2, y2 = b.y ?? 0;
    const k = Math.max(50, Math.abs(y2 - y1) / 2);
    return [{ l, d: `M${x1},${y1} C${x1},${y1 + k} ${x2},${y2 - k} ${x2},${y2}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 }];
  }), [flow, byId]);

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🧭 VENDEDOR IA" title="Flujo del vendedor" text="Las etapas por las que pasa tu vendedor: qué hace en cada una y cuándo pasa a la siguiente. Arrastra, edita, prueba y publica cuando estés listo.">
      <Kpi label="estado" value={data ? (!data.isPublished ? "sin publicar" : unsaved ? "cambios sin publicar" : `publicado v${data.version}`) : "…"} tone={data && (!data.isPublished || unsaved) ? "warn" : undefined} />
      <Kpi label="etapas" value={flow?.stages.length ?? "…"} />
    </Hero>
    <Help>Mientras no publiques, tu vendedor sigue exactamente como está. Al publicar, estas etapas se suman a sus reglas como guía: si algo choca con una regla obligatoria (precios, envío, datos aprobados), manda la regla. Cada producto tiene su propio flujo (elige el producto arriba): publicar uno no cambia a los demás, y un producto sin flujo publicado queda como estaba. Para probar sin escribirle a nadie usa «Probar IA» (usa lo publicado).</Help>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={/^(No|El |Debe|Cada|Hay|Máx|Esa)/.test(notice) ? "sx-error" : "sx-notice"}>{notice}</p>}

    {data?.empty && <p className="sx-error">Todavía no hay productos aprobados. Crea y aprueba un producto en «Productos» para armar su flujo.</p>}
    {flow && <>
      <div className="sx-toolbar">
        <div className="sx-tabs" aria-label="Producto">{data?.niches.map((n) => <button key={n.niche} type="button" className={n.niche === data.niche ? "on" : ""} onClick={() => pickNiche(n.niche)} title={n.product}>{n.product.replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 28)}</button>)}</div>
        <div className="vf-actions">
          <button className="sx-ghost" type="button" onClick={() => setFindings(analyzeFlow(flow))}>🔍 Analizar</button>
          <a className="sx-ghost" href="/probar-ia">💬 Probar IA</a>
          <button className="sx-ghost" type="button" disabled={busy || !touched} onClick={() => void call(null, "Borrador guardado.", "PUT")}>Guardar borrador</button>
          <button className="sx-btn" type="button" disabled={busy || (!unsaved && data?.isPublished)}
            onClick={() => { if (window.confirm("¿Publicar el flujo de este producto? Solo lo usarán sus chats; los demás productos no cambian.")) void call({ action: "publish", flow }, "Publicado. Tu vendedor ya usa este flujo."); }}>
            🚀 Publicar
          </button>
        </div>
      </div>
      {findings && <div className="vf-find" role="status">
        <button type="button" className="vf-x" aria-label="Cerrar" onClick={() => setFindings(null)}>✕</button>
        {findings.map((f, i) => <p key={i} className={f.level}>{f.level === "ok" ? "✅" : "⚠️"} {f.text}</p>)}
      </div>}

      <div className="vf-layout">
        <div className="vf-stage">
          <div className="vf-tools" onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" aria-label="Deshacer" disabled={!past.current.length} onClick={undo}>↶</button>
            <button type="button" aria-label="Rehacer" disabled={!future.current.length} onClick={redo}>↷</button>
            <i />
            <button type="button" aria-label="Alejar" onClick={() => zoomBy(0.85)}>−</button>
            <span>{Math.round(view.z * 100)}%</span>
            <button type="button" aria-label="Acercar" onClick={() => zoomBy(1.15)}>＋</button>
            <i />
            <button type="button" aria-label="Ajustar a la pantalla" onClick={() => fit(flow)}>⤢</button>
            <button type="button" aria-label="Ordenar automáticamente" onClick={() => { const f = autoLayout(flow); edit(f); requestAnimationFrame(() => fit(f)); }}>⌘</button>
            <i />
            <button type="button" aria-label="Quitar la etapa elegida" disabled={!stage || stage.kind === "entrada"} onClick={() => stage && removeStage(stage.id)}>🗑</button>
          </div>
          <button type="button" className="vf-addbtn" onPointerDown={(e) => e.stopPropagation()} onClick={() => setMenu(menu ? null : {})}>＋ Bloque</button>
          {menu && <div className="vf-menu" onPointerDown={(e) => e.stopPropagation()} role="menu" aria-label="Agregar un bloque">
            <header><b>Agregar un bloque</b><button type="button" className="vf-x" aria-label="Cerrar" onClick={() => setMenu(null)}>✕</button></header>
            <small>{menu.from ? `Se une después de «${byId.get(menu.from)?.name ?? ""}».` : stage ? `Se coloca cerca de «${stage.name}».` : "Elige un tipo de bloque."}</small>
            <div className="vf-menu-list">{BLOCK_TEMPLATES.map((t) => <button type="button" role="menuitem" key={t.id} onClick={() => addStage(menu.from ? byId.get(menu.from) : undefined, t)}>
              <span className="vf-ico" style={{ background: KIND_COLOR[t.stage.kind] }}>{STAGE_KINDS[t.stage.kind].icon}</span><span><b>{t.label}</b><em>{t.hint}</em></span></button>)}</div>
          </div>}
          <button type="button" className="vf-guide" onPointerDown={(e) => e.stopPropagation()} onClick={() => setGuide((g) => !g)}>? Ver la guía</button>
          {guide && <div className="vf-guide-box" onPointerDown={(e) => e.stopPropagation()}>
            <b>Cómo se usa</b>
            <p>Toca una tarjeta para editarla. Arrástrala para moverla. Arrastra el fondo para recorrer el mapa y usa Ctrl + rueda para el zoom.</p>
            <p>«＋ Bloque» (o el ＋ bajo cada tarjeta) abre la biblioteca de bloques: eliges un tipo ya prellenado y se une a la etapa. Luego lo editas. La condición de cada paso se escribe en el panel.</p>
            <p>⌘ ordena todo solo; ⤢ lo ajusta a la pantalla.</p>
          </div>}
          <div className="vf-canvas" ref={canvas} onPointerDown={(e) => onDown(e)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            style={{ backgroundSize: `${22 * view.z}px ${22 * view.z}px`, backgroundPosition: `${view.x}px ${view.y}px` }}>
            <div className="vf-world" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.z})` }}>
              <svg className="vf-svg" width="1" height="1" overflow="visible" aria-hidden="true">
                <defs><marker id="vf-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#9ca3af" /></marker></defs>
                {entry && <path d={`M${(entry.x ?? 0) + NODE_W / 2},${(entry.y ?? 0) - 36} L${(entry.x ?? 0) + NODE_W / 2},${entry.y ?? 0}`} stroke="#9ca3af" strokeWidth="2" fill="none" markerEnd="url(#vf-arrow)" />}
                {edges.map((e) => <path key={e.l.id} d={e.d} stroke={e.l.to === live ? "#2563eb" : e.l.from === selected || e.l.to === selected ? "#16a34a" : "#b6bcc6"} strokeWidth={e.l.to === live ? 3 : 2} fill="none" markerEnd="url(#vf-arrow)" />)}
              </svg>
              {entry && <div className="vf-start" style={{ left: (entry.x ?? 0) + NODE_W / 2 - 45, top: (entry.y ?? 0) - 70 }}>▶ Inicio</div>}
              {edges.map((e) => <button type="button" key={`c${e.l.id}`} className="vf-chip" style={{ left: e.mx, top: e.my }}
                onPointerDown={(ev) => ev.stopPropagation()} onClick={() => setSelected(e.l.from)} title={e.l.condition}>
                <b>Si</b> {e.l.condition || "sin condición"}
              </button>)}
              {flow.stages.map((s) => <div key={s.id} className={`vf-node${s.id === selected ? " on" : ""}${s.anywhere ? " any" : ""}${s.id === live ? " live" : ""}`} style={{ left: s.x ?? 0, top: s.y ?? 0, width: NODE_W, height: NODE_H }}
                onPointerDown={(e) => onDown(e, s.id)}>
                {s.id === live && <span className="vf-here">🤖 La IA va aquí</span>}
                <header><span className="vf-ico" style={{ background: KIND_COLOR[s.kind] }}>{STAGE_KINDS[s.kind].icon}</span>
                  <div><b>{s.name}</b><small>{STAGE_KINDS[s.kind].label}{s.anywhere ? " · desde cualquier punto" : s.kind === "entrada" ? " · siempre primero" : ""}</small></div></header>
                <p>{s.objective || "Sin objetivo todavía."}</p>
                <button type="button" className="vf-plus" aria-label={`Agregar una etapa después de ${s.name}`} onClick={() => setMenu({ from: s.id })}>＋</button>
              </div>)}
            </div>
          </div>
        </div>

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

          <div className="vf-block"><h4>Fotos y videos</h4>
            <p className="vf-hint">Lo que la IA envía en esta etapa. Solo archivos aprobados de la ficha del producto.</p>
            {(data?.niches.find((n) => n.niche === data.niche)?.assets ?? []).length ? <div className="vf-media">
              {(data?.niches.find((n) => n.niche === data.niche)?.assets ?? []).map((a) => {
                const on = (stage.media ?? []).includes(a.key);
                return <label key={a.key} className={on ? "on" : ""}>
                  <input type="checkbox" checked={on} onChange={(e) => patch(stage.id, { media: e.target.checked ? [...(stage.media ?? []), a.key].slice(0, 6) : (stage.media ?? []).filter((k) => k !== a.key) })} />
                  {a.kind === "video" ? <video src={a.url} muted preload="metadata" /> : /* eslint-disable-next-line @next/next/no-img-element */ <img src={a.url} alt="" loading="lazy" />}
                  <span>{MEDIA_LABELS(a.key)}</span></label>;
              })}</div> : <p className="vf-hint">Este producto no tiene fotos ni videos aprobados en su ficha.</p>}
          </div>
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
              <button type="button" className="vf-x" aria-label="Quitar paso" onClick={() => edit({ ...flow, links: flow.links.filter((x) => x.id !== l.id) })}>✕</button>
              <textarea rows={2} value={l.condition} placeholder="Ej. el cliente ya dijo qué producto quiere" onChange={(e) => setLink(l.id, { condition: e.target.value })} />
            </div>)}
            <button type="button" className="sx-ghost" onClick={() => addLink(stage.id)} disabled={flow.stages.length < 2}>＋ Paso a otra etapa</button>
          </div>
          {stage.kind !== "entrada" && <button type="button" className="vf-del" onClick={() => removeStage(stage.id)}>Quitar esta etapa</button>}
        </aside>}
      </div>

      <section className="sx-card vf-upsell">
        <h2>Productos similares <small>ofrécelos durante o después de la compra</small></h2>
        <p>Una sola oferta por conversación, como invitación y solo con los datos aprobados del producto. Si el cliente reclama o duda, no se ofrece.</p>
        {(flow.upsells ?? []).map((u) => <div className="vf-offer" key={u.id}>
          <select value={u.product} onChange={(e) => setUpsell(u.id, { product: e.target.value })}>
            {!offerChoices.some((p) => p.title === u.product) && <option value={u.product}>{u.product.slice(0, 60)}</option>}
            {offerChoices.map((p) => <option key={p.title} value={p.title}>{p.title.slice(0, 60)}</option>)}
          </select>
          <select value={u.when} onChange={(e) => setUpsell(u.id, { when: e.target.value as Upsell["when"] })}>
            <option value="durante">Durante la compra</option><option value="despues">Después de la compra</option>
          </select>
          <button type="button" className="vf-x" aria-label="Quitar oferta" onClick={() => edit({ ...flow, upsells: (flow.upsells ?? []).filter((x) => x.id !== u.id) })}>✕</button>
          <textarea rows={2} value={u.instruction} placeholder="Cómo ofrecerlo. Ej.: «ofrécelo como complemento ideal, sin presionar»" onChange={(e) => setUpsell(u.id, { instruction: e.target.value })} />
        </div>)}
        {offerChoices.length === 0 ? <p>No hay otros productos aprobados para ofrecer.</p>
          : (flow.upsells ?? []).length < 6 && <button type="button" className="sx-ghost" onClick={() => edit({ ...flow, upsells: [...(flow.upsells ?? []), { id: newId("of"), product: offerChoices[0].title, when: "despues", instruction: "" }] })}>＋ Producto similar</button>}
      </section>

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
