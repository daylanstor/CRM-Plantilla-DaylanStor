"use client";
import { useEffect, useRef, useState } from "react";

// Botón "✨ Asistente" (solo administradores): un chat donde el dueño pide cosas y la IA las hace en el CRM.
// Lo que solo lee se hace solo; lo que cambia algo aparece como propuesta con botón "Aprobar".
type Turn = { role: "user" | "assistant" | "tool"; text: string };
type Proposal = { name: string; args: Record<string, unknown>; summary: string; intro: string };
type Review = { id: string; date: string; problem: string; example: string | null; customer: string | null; conversationId: string | null; proposal: { name: string; args: Record<string, unknown>; summary: string } };
type Bubble = { who: "me" | "ai" | "info"; text: string; proposal?: Proposal; done?: boolean };

const KEY = "crm-asistente-v1";
const VOICE_KEY = "crm-asistente-voz";

// Voz: el navegador (Chrome, Edge, Android, iPhone con Safari) pasa lo que dices a texto. No se graba ni se guarda el audio.
type Recognizer = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };
function makeRecognizer(): Recognizer | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}
function speak(text: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const clean = text.replace(/\[PROPUESTA\][\s\S]*/, "").replace(/[*_#>`]/g, "").replace(/\p{Extended_Pictographic}/gu, "").trim();
  if (!clean) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(clean.slice(0, 600));
  u.lang = "es-PE";
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith("es"));
  if (voice) u.voice = voice;
  window.speechSynthesis.speak(u);
}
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
  const recognizer = useRef<Recognizer | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceOk, setVoiceOk] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [lastRun, setLastRun] = useState<{ date: string; chats: number; proposals: number } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const loadReviews = () => fetch("/api/asistente/revisiones", { cache: "no-store" }).then((r) => r.ok ? r.json() : null)
    .then((d) => { if (d) { setReviews(d.reviews ?? []); setLastRun(d.lastRun ?? null); } }).catch(() => {});

  useEffect(() => {
    try { const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null"); if (saved?.turns && saved?.bubbles) { setTurns(saved.turns); setBubbles(saved.bubbles); } } catch { /* nada guardado */ }
    loadReviews();
    setVoiceOk(Boolean(makeRecognizer()));
    setReadAloud(localStorage.getItem(VOICE_KEY) === "1");
    if (new URLSearchParams(window.location.search).get("asistente") === "1") setOpen(true);
    const timer = window.setInterval(loadReviews, 10 * 60_000);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); window.clearInterval(timer); };
  }, []);
  useEffect(() => { if (open) loadReviews(); }, [open]);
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
      if (readAloud) speak(data.proposal ? `${data.proposal.intro} Revisa el cambio y toca Aprobar.` : said?.text ?? "Listo.");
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

  async function decideReview(r: Review, approve: boolean) {
    setReviews((list) => list.filter((x) => x.id !== r.id));
    if (!approve) { await fetch("/api/asistente/revisiones", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: r.id, status: "DISMISSED" }) }); return; }
    const res = await fetch("/api/asistente/aprobar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: r.proposal.name, args: r.proposal.args, reviewId: r.id }) });
    const data = await res.json().catch(() => ({}));
    setBubbles((b) => [...b, { who: "info", text: res.ok ? `✅ ${data.message}` : `⚠️ ${data.error ?? "No se pudo aplicar."}` }]);
    if (!res.ok) loadReviews();
  }

  async function reviewNow() {
    if (reviewing) return;
    setReviewing(true);
    try {
      const res = await fetch("/api/asistente/revisiones", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      setBubbles((b) => [...b, { who: "info", text: res.ok ? `Revisé ${data.reviewed} chat(s) de las últimas 24 h: ${data.proposals} mejora(s) nueva(s).` : `⚠️ ${data.error ?? "No se pudo revisar."}` }]);
      await loadReviews();
    } finally { setReviewing(false); }
  }

  function toggleMic() {
    if (listening) { recognizer.current?.stop(); return; }
    const rec = makeRecognizer();
    if (!rec) { setBubbles((b) => [...b, { who: "info", text: "Este navegador no reconoce voz. Usa Chrome (computadora o Android) o Safari en iPhone." }]); return; }
    recognizer.current = rec;
    rec.lang = "es-PE"; rec.interimResults = true; rec.continuous = false;
    let finalText = "";
    rec.onresult = (e) => {
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      setText((finalText + interim).trim());
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed")
        setBubbles((b) => [...b, { who: "info", text: "🎤 Permite el micrófono para este sitio (🔒 junto a la dirección) y vuelve a intentar." }]);
    };
    rec.onend = () => { setListening(false); const said = finalText.trim(); if (said) send(said); };
    window.speechSynthesis?.cancel();
    setListening(true);
    rec.start();
  }

  function toggleReadAloud() {
    const next = !readAloud;
    setReadAloud(next); localStorage.setItem(VOICE_KEY, next ? "1" : "0");
    if (!next) window.speechSynthesis?.cancel();
  }

  function reset() { setTurns([]); setBubbles([]); sessionStorage.removeItem(KEY); }

  return <>
    {!open && <button className="as-launcher" onClick={() => setOpen(true)} aria-label="Abrir asistente del CRM">
      <span className="as-launcher-icon">✨</span><span>Asistente</span>{reviews.length > 0 && <b className="as-badge">{reviews.length}</b>}
    </button>}
    {open && <div className="as-drawer" role="dialog" aria-label="Asistente del CRM">
      <header className="as-head">
        <div><b>✨ Asistente</b><small>Pídeme lo que necesites del CRM</small></div>
        <button onClick={toggleReadAloud} title={readAloud ? "Dejar de leer en voz alta" : "Leer respuestas en voz alta"} aria-pressed={readAloud} className={readAloud ? "on" : ""}>{readAloud ? "🔊" : "🔈"}</button>
        <button onClick={reset} title="Nueva conversación">↺</button>
        <button onClick={() => setOpen(false)} aria-label="Cerrar">✕</button>
      </header>
      <div className="as-list" ref={list}>
        <section className="as-reviews">
          <div className="as-reviews-head">
            <b>🌙 Revisión de tu IA {reviews.length > 0 && <em>{reviews.length}</em>}</b>
            <button onClick={reviewNow} disabled={reviewing}>{reviewing ? "Revisando…" : "Revisar ahora"}</button>
          </div>
          {!reviews.length && <small>{lastRun ? `Última revisión ${lastRun.date}: ${lastRun.chats} chat(s), sin mejoras pendientes.` : "Cada noche a las 10 p. m. reviso los chats del día y te dejo mejoras aquí."}</small>}
          {reviews.map((r) => <div key={r.id} className="as-review">
            <p><b>{r.problem}</b>{r.customer ? <span> · chat de {r.customer}</span> : null}</p>
            {r.example && <q>{r.example}</q>}
            <pre>{r.proposal.summary}</pre>
            <div className="as-actions">
              <button className="ok" onClick={() => decideReview(r, true)}>Aprobar</button>
              {r.conversationId && <a href={`/?conversation=${r.conversationId}`}>Ver chat</a>}
              <button onClick={() => decideReview(r, false)}>No</button>
            </div>
          </div>)}
        </section>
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
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={listening ? "Te escucho… habla ahora" : "Escribe o toca 🎤 y habla"} rows={2}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} />
        {voiceOk && <button type="button" className={`as-mic ${listening ? "on" : ""}`} onClick={toggleMic} disabled={busy} aria-label={listening ? "Dejar de escuchar" : "Hablar"}>{listening ? "■" : "🎤"}</button>}
        <button disabled={busy || !text.trim()}>Enviar</button>
      </form>
      <p className="as-foot">No envía mensajes a clientes ni gasta dinero. Los cambios piden tu aprobación.</p>
    </div>}
  </>;
}
