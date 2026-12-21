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
/** Habla y resuelve cuando termina (o a los pocos segundos si el navegador no avisa). */
function speak(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return resolve();
    const clean = text.replace(/\[PROPUESTA\][\s\S]*/, "").replace(/[*_#>`•]/g, "").replace(/\p{Extended_Pictographic}/gu, "").replace(/\s+/g, " ").trim();
    if (!clean) return resolve();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean.slice(0, 700));
    u.lang = "es-PE"; u.rate = 1.05;
    const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("es"));
    const voice = voices.find((v) => /natural|google|online|neural/i.test(v.name)) ?? voices[0];
    if (voice) u.voice = voice;
    const done = () => { window.clearTimeout(guard); resolve(); };
    const guard = window.setTimeout(done, 4000 + clean.length * 90);
    u.onend = done; u.onerror = done;
    window.speechSynthesis.speak(u);
  });
}
// Frases para terminar la conversación y para aprobar o rechazar un cambio por voz.
const STOP_WORDS = /\b(gracias|listo|ya está|terminar|termina|apágate|apagar|adiós|chau|hasta luego|eso es todo)\b/i;
const YES_WORDS = /^\s*(s[ií]|dale|ok(ey)?|apru[eé]b[ao](lo)?|aprobado|hazlo|de acuerdo|claro|correcto)\b/i;
const NO_WORDS = /^\s*(no|nop|desc[aá]rtalo|cancela|mejor no|rechaza)\b/i;
type Phase = "off" | "listening" | "thinking" | "speaking";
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
  const [phase, setPhase] = useState<Phase>("off");
  const [live, setLive] = useState("");
  const talkRef = useRef(false);
  const turnsRef = useRef<Turn[]>([]);
  const bubblesRef = useRef<Bubble[]>([]);
  turnsRef.current = turns; bubblesRef.current = bubbles;
  const [reviews, setReviews] = useState<Review[]>([]);
  const [lastRun, setLastRun] = useState<{ date: string; chats: number; proposals: number; skippedToys?: number; skippedNoProduct?: number } | null>(null);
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
  useEffect(() => { if (open) loadReviews(); else stopTalk(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { sessionStorage.setItem(KEY, JSON.stringify({ turns: turns.slice(-30), bubbles: bubbles.slice(-40) })); list.current?.scrollTo({ top: 1e9, behavior: "smooth" }); }, [turns, bubbles]);

  async function send(value: string): Promise<string> {
    const ask = value.trim();
    if (!ask || (busy && !talkRef.current)) return "";
    const nextTurns: Turn[] = [...turnsRef.current, { role: "user", text: ask }];
    turnsRef.current = nextTurns;
    setTurns(nextTurns); setBubbles((b) => [...b, { who: "me", text: ask }]); setText(""); setBusy(true);
    try {
      const res = await fetch("/api/asistente", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ turns: nextTurns }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "No respondió.");
      turnsRef.current = [...nextTurns, ...(data.turns ?? [])];
      setTurns(turnsRef.current);
      const steps: string[] = data.steps ?? [];
      const said = [...(data.turns ?? [])].reverse().find((t: Turn) => t.role === "assistant");
      setBubbles((b) => [...b,
        ...(steps.length ? [{ who: "info" as const, text: [...new Set(steps.map((s) => STEP_LABEL[s] ?? s))].join(" · ") }] : []),
        data.proposal ? { who: "ai", text: data.proposal.intro, proposal: data.proposal } : { who: "ai", text: said?.text ?? "Listo." }]);
      const reply = data.proposal ? `${data.proposal.intro} ¿Lo apruebo? Dime sí o no.` : said?.text ?? "Listo.";
      if (readAloud && !talkRef.current) void speak(reply);
      return reply;
    } catch (e) {
      setBubbles((b) => [...b, { who: "info", text: `⚠️ ${e instanceof Error ? e.message : "Error"}` }]);
      return "Tuve un problema para responder. Inténtalo otra vez.";
    } finally { setBusy(false); }
  }

  async function decide(index: number, approve: boolean): Promise<string> {
    const bubble = bubblesRef.current[index];
    if (!bubble?.proposal || bubble.done) return "";
    setBubbles((b) => b.map((x, i) => i === index ? { ...x, done: true } : x));
    if (!approve) { turnsRef.current = [...turnsRef.current, { role: "user", text: "No apruebo ese cambio." }]; setTurns(turnsRef.current); setBubbles((b) => [...b, { who: "info", text: "Cambio descartado." }]); return "Listo, no hago ese cambio."; }
    const res = await fetch("/api/asistente/aprobar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: bubble.proposal.name, args: bubble.proposal.args }) });
    const data = await res.json().catch(() => ({}));
    const msg = res.ok ? `✅ ${data.message}` : `⚠️ ${data.error ?? "No se pudo aplicar."}`;
    turnsRef.current = [...turnsRef.current, { role: "tool", text: `Aprobación del dueño → ${msg}` }];
    setTurns(turnsRef.current);
    setBubbles((b) => [...b, { who: "info", text: msg }]);
    return res.ok ? `Hecho. ${data.message}` : `No pude aplicarlo: ${data.error ?? "error"}`;
  }

  /** Escucha una frase. Devuelve el texto, "" si no oyó nada, o null si el micrófono no está disponible. */
  function listenOnce(): Promise<string | null> {
    return new Promise((resolve) => {
      const rec = makeRecognizer();
      if (!rec) return resolve(null);
      recognizer.current = rec;
      rec.lang = "es-PE"; rec.interimResults = true; rec.continuous = false;
      let finalText = "", fatal = false;
      rec.onresult = (e) => {
        let interim = "";
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
        }
        setLive((finalText + interim).trim());
      };
      rec.onerror = (e) => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "audio-capture") {
          fatal = true;
          setBubbles((b) => [...b, { who: "info", text: "🎤 Permite el micrófono para este sitio (🔒 junto a la dirección) y vuelve a intentar." }]);
        }
      };
      rec.onend = () => resolve(fatal ? null : finalText.trim());
      setLive(""); setPhase("listening");
      try { rec.start(); } catch { resolve(null); }
    });
  }

  /** Modo conversación (manos libres): escucha → responde con voz → vuelve a escuchar, hasta "gracias" o "listo". */
  async function startTalk() {
    if (talkRef.current) return stopTalk();
    talkRef.current = true;
    setPhase("speaking");
    await speak("Hola, te escucho.");
    let misses = 0;
    while (talkRef.current) {
      const heard = await listenOnce();
      if (!talkRef.current) break;
      if (heard === null) break;
      if (!heard) {
        if (++misses >= 3) { setPhase("speaking"); await speak("Me quedo en pausa. Toca conversar cuando me necesites."); break; }
        continue;
      }
      misses = 0;
      setLive(heard);
      let reply = "";
      const pendingIndex = bubblesRef.current.map((b, i) => (b.proposal && !b.done ? i : -1)).reduce((a, i) => Math.max(a, i), -1);
      if (pendingIndex >= 0 && (YES_WORDS.test(heard) || NO_WORDS.test(heard)) && heard.split(/\s+/).length <= 5) {
        setBubbles((b) => [...b, { who: "me", text: heard }]);
        setPhase("thinking");
        reply = await decide(pendingIndex, YES_WORDS.test(heard));
      } else if (STOP_WORDS.test(heard) && heard.split(/\s+/).length <= 5) {
        setPhase("speaking"); await speak("Listo, aquí estaré cuando me necesites."); break;
      } else {
        setPhase("thinking");
        reply = await send(heard);
      }
      if (!talkRef.current) break;
      setPhase("speaking");
      await speak(reply);
    }
    talkRef.current = false; setPhase("off"); setLive("");
  }

  function stopTalk() {
    talkRef.current = false;
    recognizer.current?.stop();
    window.speechSynthesis?.cancel();
    setPhase("off"); setLive("");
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
      setBubbles((b) => [...b, { who: "info", text: res.ok ? `Revisé ${data.reviewed} chat(s) de las últimas 24 h: ${data.proposals} mejora(s) nueva(s).${data.skippedToys ? ` (${data.skippedToys} de juguetes no se revisan.)` : ""}` : `⚠️ ${data.error ?? "No se pudo revisar."}` }]);
      await loadReviews();
    } finally { setReviewing(false); }
  }

  function toggleMic() {
    if (talkRef.current) return;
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
      <span className="as-launcher-icon">✨</span><span className="as-launcher-label">Asistente</span>{reviews.length > 0 && <b className="as-badge">{reviews.length}</b>}
    </button>}
    {open && <div className="as-drawer" role="dialog" aria-label="Asistente del CRM">
      <header className="as-head">
        <div><b>✨ Asistente</b><small>Pídeme lo que necesites del CRM</small></div>
        {voiceOk && <button onClick={startTalk} title={phase === "off" ? "Conversar por voz (manos libres)" : "Terminar conversación"} className={`as-talk ${phase !== "off" ? "on" : ""}`}>{phase === "off" ? "🎙️ Conversar" : "■ Terminar"}</button>}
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
          {!reviews.length && <small>{lastRun ? `Última revisión ${lastRun.date}: ${lastRun.chats} chat(s) revisado(s), sin mejoras pendientes.${lastRun.skippedToys ? ` ${lastRun.skippedToys} de juguetes no se revisan (su vendedor queda igual).` : ""}${lastRun.skippedNoProduct ? ` ${lastRun.skippedNoProduct} sin producto definido.` : ""}` : "Cada noche a las 10 p. m. reviso los chats del día y te dejo mejoras aquí."}</small>}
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
      {phase !== "off" && <div className={`as-voice ${phase}`} onClick={stopTalk} role="status" aria-live="polite">
        <div className="as-orb"><i /><i /><i /></div>
        <b>{phase === "listening" ? "Te escucho…" : phase === "thinking" ? "Pensando…" : "Hablando…"}</b>
        <p>{live || (phase === "listening" ? "Habla con normalidad. Di «gracias» o «listo» para terminar." : "")}</p>
        <small>Toca aquí para terminar</small>
      </div>}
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
