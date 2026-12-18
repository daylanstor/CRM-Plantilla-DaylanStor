"use client";
import { useEffect, useState } from "react";

// Activa las notificaciones push en ESTE celular o computadora (chats nuevos, pedidos, pedidos de asesor).
type State = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on";

function b64ToBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export default function PushToggle({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (compact && Number(localStorage.getItem("push-banner-hidden") ?? 0) > Date.now()) setHidden(true);
    void (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { setState(ios && !standalone ? "ios-install" : "unsupported"); return; }
      if (Notification.permission === "denied") { setState("denied"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js").catch(() => null);
      const sub = await reg?.pushManager.getSubscription().catch(() => null);
      setState(sub && Notification.permission === "granted" ? "on" : "off");
    })();
  }, []);

  async function enable() {
    setBusy(true); setMsg("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setState(permission === "denied" ? "denied" : "off"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const { publicKey } = await fetch("/api/push", { cache: "no-store" }).then((r) => r.json());
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
      const device = /android/i.test(navigator.userAgent) ? "Android" : /iphone|ipad/i.test(navigator.userAgent) ? "iPhone" : "Computadora";
      const r = await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subscription: sub.toJSON(), device }) });
      if (!r.ok) throw new Error();
      await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "test" }) });
      setState("on"); setMsg("Listo. Te mandé una notificación de prueba.");
    } catch { setMsg("No se pudo activar. Intenta de nuevo."); }
    finally { setBusy(false); }
  }

  async function disable() {
    setBusy(true); setMsg("");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) { await fetch("/api/push", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }); await sub.unsubscribe(); }
      setState("off"); setMsg("Notificaciones apagadas en este dispositivo.");
    } finally { setBusy(false); }
  }

  async function test() {
    setBusy(true);
    const r = await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "test" }) }).then((x) => x.json()).catch(() => null);
    setBusy(false); setMsg(r?.ok ? "Prueba enviada: debería llegarte en unos segundos." : "No llegó: vuelve a activar las notificaciones.");
  }

  if (state === "loading" || (compact && (state === "on" || hidden))) return null;
  const hide = () => { localStorage.setItem("push-banner-hidden", String(Date.now() + 7 * 86_400_000)); setHidden(true); };
  const text: Record<Exclude<State, "loading">, string> = {
    unsupported: "Este navegador no permite notificaciones. Abre el CRM en Chrome (Android) o instálalo en tu iPhone.",
    "ios-install": "En iPhone: toca Compartir ⬆ → “Agregar a inicio”, abre el CRM desde ese ícono y vuelve aquí para activarlas.",
    denied: "Bloqueaste las notificaciones. Actívalas en los ajustes del navegador para este sitio (🔒 junto a la dirección → Notificaciones → Permitir).",
    off: "Te aviso al celular cuando llega un chat nuevo, un pedido, un comprobante de pago o un cliente pide hablar con un asesor.",
    on: "✅ Activas en este dispositivo: chats nuevos, pedidos, comprobantes y pedidos de asesor.",
  };
  return <div className="push-toggle" role="region" aria-label="Notificaciones" style={{ display: "grid", gap: 8, padding: compact ? "12px 14px" : 0, borderRadius: 14,
    background: compact ? "var(--surface, #fff)" : undefined, border: compact ? "1px solid rgba(15,27,45,.1)" : undefined, margin: compact ? "0 0 14px" : 0 }}>
    {compact && <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}><b>🔔 Notificaciones en tu celular</b><button type="button" onClick={hide} aria-label="Ocultar por 7 días" style={{ border: 0, background: "transparent", fontSize: 13, fontWeight: 700, color: "inherit", opacity: .6, cursor: "pointer" }}>Ahora no ✕</button></div>}
    <span style={{ fontSize: ".92rem", opacity: .85 }}>{text[state]}</span>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {state === "off" && <button className="primary-button" disabled={busy} onClick={() => void enable()}>{busy ? "Activando…" : "🔔 Activar notificaciones"}</button>}
      {state === "on" && <><button className="secondary-button" disabled={busy} onClick={() => void test()}>Enviar prueba</button>
        <button className="secondary-button" disabled={busy} onClick={() => void disable()}>Apagar en este dispositivo</button></>}
    </div>
    {msg && <span role="status" style={{ fontSize: ".9rem" }}>{msg}</span>}
  </div>;
}
