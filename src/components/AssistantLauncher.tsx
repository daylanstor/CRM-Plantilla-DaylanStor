"use client";
import { useEffect, useRef, useState } from "react";

// Botón "✨ Asistente" (solo administradores): un chat donde el dueño pide cosas y la IA las hace en el CRM.
// Lo que solo lee se hace solo; lo que cambia algo aparece como propuesta con botón "Aprobar".
type Turn = { role: "user" | "assistant" | "tool"; text: string };
type Proposal = { name: string; args: Record<string, unknown>; summary: string; intro: string };
type Bubble = { who: "me" | "ai" | "info"; text: string; proposal?: Proposal; done?: boolean };

const KEY = "crm-asistente-v1";
const IDEAS = ["¿Cómo voy hoy?", "¿Cómo van mis anuncios esta semana?", "Escribe 3 anuncios para el jabón", "Prueba el bot: cliente de Cusco que quiere 1 jabón"];
const STEP_LABEL: Record<string, string> = { resumen_dia: "revisé el día", buscar_chats: "busqué chats", leer_chat: "leí un chat", ver_pedidos: "vi pedidos",
  ver_anuncios: "revisé anuncios", ver_fichas: "vi las fichas", leer_ficha: "leí una ficha", escribir_anuncios: "escribí anuncios", probar_bot: "probé el bot" };

export default function AssistantLauncher() {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try { const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null"); if (saved?.turns && saved?.bubbles) { setTurns(saved.turns); setBubbles(saved.bubbles); } } catch { /* nada guardado */ }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { sessionStorage.setItem(KEY, JSON.stringify({ turns: turns.slice(-30), bubbles: bubbles.slice(-40) })); list.current?.scrollTo({ top: 1e9, behavior: "smooth" }); }, [turns, bubbles]);

  async function send(value: string) {
    const ask = value.trim();
    if (!ask || busy) return;
    const nextTurns: Turn[] = [...turns, { role: "user", text: ask }];
    setTurns(nextTurns); setBubbles((b) => [...b, { who: "me", text: ask }]); setText(""); setBusy(true);
    try {
      const res = await fetch("/api/asistente", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ turns: nextTurns }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "No respondió.");
      setTurns([...nextTurns, ...(data.turns ?? [])]);
      const steps: string[] = data.steps ?? [];
      const said = [...(data.turns ?? [])].reverse().find((t: Turn) => t.role === "assistant");
      setBubbles((b) => [...b,
        ...(steps.length ? [{ who: "info" as const, text: [...new Set(steps.map((s) => STEP_LABEL[s] ?? s))].join(" · ") }] : []),
        data.proposal ? { who: "ai", text: data.proposal.intro, proposal: data.proposal } : { who: "ai", text: said?.text ?? "Listo." }]);
    } catch (e) {
      setBubbles((b) => [...b, { who: "info", text: `⚠️ ${e instanceof Error ? e.message : "Error"}` }]);
    } finally { setBusy(false); }
  }

  async function decide(index: number, approve: boolean) {
    const bubble = bubbles[index];
    if (!bubble?.proposal || bubble.done) return;
    setBubbles((b) => b.map((x, i) => i === index ? { ...x, done: true } : x));
    if (!approve) { setTurns((t) => [...t, { role: "user", text: "No apruebo ese cambio." }]); setBubbles((b) => [...b, { who: "info", text: "Cambio descartado." }]); return; }
    const res = await fetch("/api/asistente/aprobar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: bubble.proposal.name, args: bubble.proposal.args }) });
    const data = await res.json().catch(() => ({}));
    const msg = res.ok ? `✅ ${data.message}` : `⚠️ ${data.error ?? "No se pudo aplicar."}`;
    setTurns((t) => [...t, { role: "tool", text: `Aprobación del dueño → ${msg}` }]);
    setBubbles((b) => [...b, { who: "info", text: msg }]);
  }

  function reset() { setTurns([]); setBubbles([]); sessionStorage.removeItem(KEY); }

  return <>
    {!open && <button className="as-launcher" onClick={() => setOpen(true)} aria-label="Abrir asistente del CRM">
      <span className="as-launcher-icon">✨</span><span>Asistente</span>
    </button>}
    {open && <div className="as-drawer" role="dialog" aria-label="Asistente del CRM">
      <header className="as-head">
        <div><b>✨ Asistente</b><small>Pídeme lo que necesites del CRM</small></div>
        <button onClick={reset} title="Nueva conversación">↺</button>
        <button onClick={() => setOpen(false)} aria-label="Cerrar">✕</button>
      </header>
      <div className="as-list" ref={list}>
        {!bubbles.length && <div className="as-empty">
          <p>Puedo revisar tus ventas, chats, pedidos y anuncios, escribir anuncios, probar el bot y ajustar las fichas del vendedor IA (con tu aprobación).</p>
          {IDEAS.map((idea) => <button key={idea} onClick={() => send(idea)}>{idea}</button>)}
        </div>}
        {bubbles.map((b, i) => <div key={i} className={`as-msg ${b.who}`}>
          <p>{b.text}</p>
          {b.proposal && <div className="as-proposal">
            <pre>{b.proposal.summary}</pre>
            {b.done ? <small>Decidido</small> : <div className="as-actions">
              <button className="ok" onClick={() => decide(i, true)}>Aprobar</button>
              <button onClick={() => decide(i, false)}>No</button>
            </div>}
          </div>}
        </div>)}
        {busy && <div className="as-msg ai"><p className="as-typing">Trabajando…</p></div>}
      </div>
      <form className="as-input" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Ej.: ¿qué chats calientes no tienen respuesta?" rows={2}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} />
        <button disabled={busy || !text.trim()}>Enviar</button>
      </form>
      <p className="as-foot">No envía mensajes a clientes ni gasta dinero. Los cambios piden tu aprobación.</p>
    </div>}
  </>;
}
