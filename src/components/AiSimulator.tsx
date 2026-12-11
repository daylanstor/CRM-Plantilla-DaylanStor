"use client";
import { useEffect, useRef, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { BRAND } from "@/lib/brand";

// Probar IA: chat de práctica. Tú escribes como si fueras un cliente y la IA responde como en WhatsApp.
// No se envía nada por WhatsApp ni se guardan mensajes, pedidos o etiquetas. La prueba vive en este navegador.
type SimMessage = { role: "client" | "ai" | "note"; text: string; kind?: "text" | "image" | "video"; mediaUrl?: string | null; at?: string };
type State = { messages: SimMessage[]; memories: Array<{ kind: string; subject: string }>; orderDone: boolean };
const KEY = "probar-ia-chat";
const empty: State = { messages: [], memories: [], orderDone: false };
const examples = ["Hola, quiero información del perro robot", "¿Cuánto cuesta?", "¿Tienes en rosado?", "Mándame el video", "Soy de San Juan de Lurigancho, ¿cómo es la entrega?"];
const time = () => new Date().toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit" });

export default function AiSimulator() {
  const [state, setState] = useState<State>(empty);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => { try { const saved = JSON.parse(localStorage.getItem(KEY) || "null"); if (saved?.messages) setState(saved); } catch { /* prueba nueva */ } }, []);
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(state)); window.requestAnimationFrame(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }); }, [state, busy]);

  const send = async (value?: string) => {
    const text = (value ?? draft).trim();
    if (!text || busy) return;
    const before = state;
    const withClient: State = { ...state, messages: [...state.messages, { role: "client", text, at: time() }] };
    setState(withClient); setDraft(""); setBusy(true); setError("");
    try {
      const response = await fetch("/api/simulator", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, messages: before.messages.filter((m) => m.role !== "note"), memories: before.memories, orderDone: before.orderDone }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo generar la respuesta.");
      const replies: SimMessage[] = (data.messages ?? []).map((m: SimMessage) => ({ ...m, at: time() }));
      setState({ messages: [...withClient.messages, ...replies], memories: data.memories ?? before.memories, orderDone: Boolean(data.orderDone) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo generar la respuesta.");
    } finally { setBusy(false); }
  };
  const reset = () => { if (!state.messages.length || window.confirm("¿Empezar una prueba nueva? Se borra este chat de práctica.")) { setState(empty); setError(""); } };

  return <main className="app-shell"><AppSidebar /><section className="sim-page">
    <header className="sim-head">
      <div><h1>Probar IA</h1><span>Escribe como si fueras un cliente. La IA responde igual que en WhatsApp, pero aquí no se envía nada ni se guarda ningún pedido.</span></div>
      <button className="ghost-button" onClick={reset}>↺ Nueva prueba</button>
    </header>
    <div className="sim-phone">
      <div className="sim-bar"><span className="sim-avatar">{BRAND.name.slice(0, 1).toUpperCase()}</span><div><strong>{BRAND.name}</strong><small>{busy ? "escribiendo…" : "Vendedor IA · chat de prueba"}</small></div></div>
      <div className="sim-messages" ref={listRef}>
        {!state.messages.length && <div className="sim-empty"><p>Empieza escribiendo como un cliente. Por ejemplo:</p>{examples.map((e) => <button key={e} onClick={() => send(e)}>{e}</button>)}</div>}
        {state.messages.map((m, i) => m.role === "note"
          ? <p key={i} className="sim-note">ⓘ {m.text}</p>
          : <div key={i} className={`sim-bubble ${m.role === "client" ? "out" : "in"}`}>
            {m.kind === "image" && m.mediaUrl ? <img src={m.mediaUrl} alt={m.text} /> : null}
            {m.kind === "video" && m.mediaUrl ? <video src={m.mediaUrl} controls playsInline preload="metadata" /> : null}
            {m.text ? <p>{m.text}</p> : null}
            <small>{m.at}{m.role === "client" ? " ✓✓" : ""}</small>
          </div>)}
        {busy && <div className="sim-bubble in typing"><i /><i /><i /></div>}
        {error && <p className="sim-note error">{error}</p>}
      </div>
      <form className="sim-composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input aria-label="Mensaje de prueba" placeholder="Escribe como cliente…" value={draft} onChange={(e) => setDraft(e.target.value)} disabled={busy} />
        <button disabled={busy || !draft.trim()} aria-label="Enviar">➤</button>
      </form>
    </div>
    <p className="sim-foot">Usa los productos, precios y reglas reales de tu Vendedor IA. Cada respuesta consume un poco de IA, igual que un chat real.</p>
  </section></main>;
}
