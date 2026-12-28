"use client";
import { useEffect, useRef, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { BRAND } from "@/lib/brand";
import { provinceArrivedMessage, provincePickupMessage, provinceProofReceived, provinceShippedMessage, type ProvinceOrder, type ProvincePayment } from "@/lib/lima-order-rules";
import { sendJson } from "@/lib/api-client";

// Probar IA: chat de práctica. Tú escribes como si fueras un cliente y la IA responde como en WhatsApp.
// No se envía nada por WhatsApp ni se guardan mensajes, pedidos o etiquetas. La prueba vive en este navegador.
type SimMessage = { role: "client" | "ai" | "note"; text: string; kind?: "text" | "image" | "video" | "yape"; mediaUrl?: string | null; at?: string;
  yape?: { amount: string; to: string; operation: string; date: string } };
type Stage = "advance" | "advanceProof" | "shipped" | "arrived" | "balanceProof" | "done";
type Province = { order: ProvinceOrder; payment: ProvincePayment; stage: Stage };
type State = { messages: SimMessage[]; memories: Array<{ kind: string; subject: string }>; orderDone: boolean; province?: Province | null };
const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join("");
// Pasos del pedido de provincia con pago FICTICIO: el botón hace de cliente (captura) o de asesor (validar y enviar).
const stageButton: Record<Exclude<Stage, "done">, string> = {
  advance: "💜 Simular pago con Yape (adelanto)",
  advanceProof: "👤 Asesor: adelanto recibido → enviar voucher de envío",
  shipped: "📦 Simular: el pedido llegó a la agencia Shalom",
  arrived: "💜 Simular pago con Yape (saldo)",
  balanceProof: "👤 Asesor: saldo recibido → enviar clave de 4 dígitos",
};
const KEY = "probar-ia-chat";
const empty: State = { messages: [], memories: [], orderDone: false };
const examples = ["Hola, quiero información del perro robot", "¿Cuánto cuesta?", "¿Tienes en rosado?", "Mándame el video", "Soy de San Juan de Lurigancho, ¿cómo es la entrega?", "Soy de Arequipa, ¿hacen envíos?"];
const time = () => new Date().toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit" });

export default function AiSimulator() {
  return <main className="app-shell"><AppSidebar /><section className="sim-page">
    <header className="sim-head">
      <div><h1>Probar IA</h1><span>Escribe como si fueras un cliente. La IA responde igual que en WhatsApp, pero aquí no se envía nada ni se guarda ningún pedido.</span></div>
    </header>
    <SimulatorChat />
    <p className="sim-foot">Usa los productos, precios y reglas reales de tu Vendedor IA. Cada respuesta consume un poco de IA, igual que un chat real.</p>
  </section></main>;
}

// Chat de prueba reutilizable: página Probar IA y panel flotante "Prueba del bot". Comparten la misma prueba guardada.
export function SimulatorChat({ onClose }: { onClose?: () => void }) {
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
      const r = await sendJson("/api/simulator", { text, messages: before.messages.filter((m) => m.role !== "note"), memories: before.memories, orderDone: before.orderDone, trackStage: window.location.pathname.startsWith("/vendedor-flujo"), flowNiche: window.location.pathname.startsWith("/vendedor-flujo") ? localStorage.getItem("vf-niche") ?? "" : "" },
        { fallback: "No se pudo generar la respuesta." });
      if (!r.ok) throw new Error(r.error ?? "");
      const data = r.data;
      if (data.stage) window.dispatchEvent(new CustomEvent("sandbox-stage", { detail: { stage: String(data.stage) } }));
      const replies: SimMessage[] = (data.messages ?? []).map((m: SimMessage) => ({ ...m, at: time() }));
      // En la prueba también suena la caja cuando la IA cierra la compra (voucher).
      if (data.orderDone && !before.orderDone) void new Audio("/sounds/compra.mp3").play().catch(() => {});
      setState({ messages: [...withClient.messages, ...replies], memories: data.memories ?? before.memories, orderDone: Boolean(data.orderDone), province: data.province ?? before.province ?? null });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo generar la respuesta.");
    } finally { setBusy(false); }
  };
  const advanceProvince = () => {
    const province = state.province;
    if (!province || province.stage === "done" || busy) return;
    const { order, payment } = province;
    const at = time();
    const add: SimMessage[] = [];
    let stage: Stage = province.stage;
    if (stage === "advance" || stage === "arrived") {
      const amount = stage === "advance" ? order.advancePen : order.balancePen;
      const date = new Date().toLocaleString("es-PE", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
      add.push({ role: "client", kind: "yape", text: `📸 [Captura de Yape FICTICIA · S/ ${amount}]`, at,
        yape: { amount, to: payment.yapeName ?? "Tienda", operation: digits(8), date } });
      add.push({ role: "ai", text: provinceProofReceived, at });
      add.push({ role: "note", text: "En WhatsApp el chat se marca \"Pago por validar\". La IA no confirma el pago: el asesor revisa la captura y toca el botón del pedido." });
      stage = stage === "advance" ? "advanceProof" : "balanceProof";
    } else if (stage === "advanceProof") {
      const tracking = `${digits(8)}`;
      add.push({ role: "ai", text: provinceShippedMessage(order, tracking), at });
      add.push({ role: "note", text: `Número de orden ficticio (${tracking}). En el CRM el asesor escribe el número real de Shalom y puede enviar también la foto del voucher. La etiqueta pasa a "Compró".` });
      stage = "shipped";
    } else if (stage === "shipped") {
      const code = digits(6);
      add.push({ role: "ai", text: provinceArrivedMessage(order, code, payment), at });
      add.push({ role: "note", text: `Código Shalom ficticio (${code}). En el CRM el asesor lo escribe al marcar "Llegó a la agencia".` });
      stage = "arrived";
    } else if (stage === "balanceProof") {
      const pin = digits(4);
      add.push({ role: "ai", text: provincePickupMessage(order, pin), at });
      add.push({ role: "note", text: `Clave ficticia (${pin}). En el CRM el asesor escribe la clave real y el pedido queda Pagado (cuenta como ingreso).` });
      stage = "done";
    }
    setState({ ...state, messages: [...state.messages, ...add], province: { ...province, stage } });
  };
  const reset = () => { if (!state.messages.length || window.confirm("¿Empezar una prueba nueva? Se borra este chat de práctica.")) { setState(empty); setError(""); window.dispatchEvent(new CustomEvent("sandbox-stage", { detail: { stage: null } })); } };

  return <>
    <div className="sim-phone">
      <div className="sim-bar"><span className="sim-avatar">{BRAND.name.slice(0, 1).toUpperCase()}</span><div><strong>{BRAND.name}</strong><small>{busy ? "escribiendo…" : "Vendedor IA · chat de prueba"}</small></div>
        <span className="sim-bar-actions"><button type="button" onClick={reset} title="Empezar una prueba nueva">↺ Nueva</button>{onClose && <button type="button" onClick={onClose} aria-label="Cerrar">✕</button>}</span></div>
      <div className="sim-messages" ref={listRef}>
        {!state.messages.length && <div className="sim-empty"><p>Empieza escribiendo como un cliente. Por ejemplo:</p>{examples.map((e) => <button key={e} onClick={() => send(e)}>{e}</button>)}</div>}
        {state.messages.map((m, i) => m.role === "note"
          ? <p key={i} className="sim-note">ⓘ {m.text}</p>
          : <div key={i} className={`sim-bubble ${m.role === "client" ? "out" : "in"}`}>
            {m.kind === "yape" && m.yape ? <div className="yape-receipt" aria-label={m.text}>
              <span className="yape-sim">SIMULACIÓN</span>
              <b className="yape-logo">yape</b>
              <strong>¡Yapeaste!</strong>
              <em>S/ {m.yape.amount}</em>
              <dl><dt>Para</dt><dd>{m.yape.to}</dd><dt>Fecha</dt><dd>{m.yape.date}</dd><dt>N.° de operación</dt><dd>{m.yape.operation}</dd></dl>
              <small>Pago ficticio de prueba · no es un comprobante real</small>
            </div> : null}
            {m.kind === "image" && m.mediaUrl ? <img src={m.mediaUrl} alt={m.text} /> : null}
            {m.kind === "video" && m.mediaUrl ? <video src={m.mediaUrl} controls playsInline preload="metadata" /> : null}
            {m.text && m.kind !== "yape" ? <p>{m.text}</p> : null}
            <small>{m.at}{m.role === "client" ? " ✓✓" : ""}</small>
          </div>)}
        {busy && <div className="sim-bubble in typing"><i /><i /><i /></div>}
        {error && <p className="sim-note error">{error}</p>}
      </div>
      {state.province && state.province.stage !== "done" && <button className="sim-step" onClick={advanceProvince} disabled={busy}>{stageButton[state.province.stage]} <small>(prueba)</small></button>}
      <form className="sim-composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input aria-label="Mensaje de prueba" placeholder="Escribe como cliente…" value={draft} onChange={(e) => setDraft(e.target.value)} disabled={busy} />
        <button disabled={busy || !draft.trim()} aria-label="Enviar">➤</button>
      </form>
    </div>
  </>;
}
