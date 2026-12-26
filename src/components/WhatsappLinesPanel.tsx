"use client";

import { useEffect, useState } from "react";
import { sendJson } from "@/lib/api-client";

type Line = { id: string | null; phone: string; label: string; main: boolean; tag: string; sameAccount: boolean; chats30d: number };
type Choice = { phone: string; name: string; status: string; quality: string; connected: boolean };
const quality: Record<string, string> = { GREEN: "Alta", YELLOW: "Media", RED: "Baja" };

// Configuración → Números de WhatsApp: agregar números de otras cuentas de YCloud pegando su API key.
export default function WhatsappLinesPanel() {
  const [lines, setLines] = useState<Line[] | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [label, setLabel] = useState("");
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => fetch("/api/whatsapp-lines", { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((d) => d && setLines(d.lines)).catch(() => {});
  useEffect(() => { void load(); }, []);

  async function preview() {
    setBusy(true); setMsg(null); setChoices(null);
    const r = await sendJson("/api/whatsapp-lines", { action: "preview", apiKey }, { fallback: "No se pudo revisar la cuenta." });
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error ?? "" }); return; }
    const list = (r.data.numbers ?? []) as Choice[];
    setChoices(list);
    setPicked(list.filter((n) => !n.connected).map((n) => n.phone));
    if (!list.length) setMsg({ ok: false, text: "Esa cuenta de YCloud no tiene números de WhatsApp conectados." });
  }

  async function add() {
    setBusy(true); setMsg(null);
    const r = await sendJson("/api/whatsapp-lines", { action: "add", apiKey, label, phones: picked }, { fallback: "No se pudo agregar." });
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error ?? "" }); return; }
    setMsg({ ok: true, text: `✅ ${r.data.added} número(s) agregado(s). Los clientes que les escriban aparecerán en Chats y la IA les responderá desde ese mismo número.` });
    setApiKey(""); setLabel(""); setChoices(null); setPicked([]); void load();
  }

  async function rename(line: Line) {
    const name = window.prompt("Nuevo nombre para este número:", line.label)?.trim();
    if (!name || !line.id) return;
    const r = await sendJson("/api/whatsapp-lines", { id: line.id, label: name }, { method: "PATCH", fallback: "No se pudo renombrar." });
    if (!r.ok) setMsg({ ok: false, text: r.error ?? "" }); else void load();
  }

  async function remove(line: Line) {
    if (!line.id || !window.confirm(`¿Quitar ${line.tag} del CRM? Dejarán de llegar sus mensajes aquí (en YCloud y WhatsApp no se borra nada).`)) return;
    const r = await sendJson(`/api/whatsapp-lines?id=${encodeURIComponent(line.id)}`, {}, { method: "DELETE", fallback: "No se pudo quitar." });
    if (!r.ok) setMsg({ ok: false, text: r.error ?? "" }); else { setMsg({ ok: true, text: "Número quitado del CRM." }); void load(); }
  }

  return <section className="settings-users wa-lines">
    <header><div><p>WHATSAPP</p><h2>📱 Números de WhatsApp</h2><span>Conecta números de tus otras cuentas de YCloud. Todos los chats llegan aquí y cada cliente recibe la respuesta desde el número al que escribió.</span></div></header>
    {lines?.map((line) => <div className="connection-row" key={line.phone}>
      <span>{line.main ? "⭐" : "📱"} <b>{line.label}</b> · +{line.phone}{line.chats30d ? ` · ${line.chats30d} chat(s) en 30 días` : ""}{line.sameAccount ? " · misma cuenta que el principal" : ""}</span>
      {line.main ? <small>Principal (configurado en el servidor)</small> : <span>
        <button className="secondary-button" onClick={() => void rename(line)}>Renombrar</button>{" "}
        <button className="secondary-button" onClick={() => void remove(line)}>Quitar</button>
      </span>}
    </div>)}
    <div className="wa-lines-add">
      <h3>➕ Agregar números de otra cuenta</h3>
      <ol>
        <li>En YCloud, entra a esa cuenta → <b>Developers → API Keys</b> y copia la API key.</li>
        <li>Pégala aquí y toca <b>Ver números</b>.</li>
        <li>Elige los números, ponles un nombre y toca <b>Agregar</b>. El CRM configura solo el aviso de mensajes (webhook) en esa cuenta.</li>
      </ol>
      <input type="password" autoComplete="off" placeholder="API key de la cuenta de YCloud" value={apiKey} onChange={(e) => { setApiKey(e.target.value); setChoices(null); }} />
      <button className="secondary-button" disabled={busy || apiKey.trim().length < 16} onClick={() => void preview()}>{busy && !choices ? "Revisando…" : "Ver números"}</button>
      {choices && choices.length > 0 && <>
        {choices.map((n) => <label className="wa-lines-choice" key={n.phone}>
          <input type="checkbox" disabled={n.connected} checked={n.connected || picked.includes(n.phone)}
            onChange={(e) => setPicked((p) => e.target.checked ? [...p, n.phone] : p.filter((x) => x !== n.phone))} />
          <span><b>+{n.phone}</b> {n.name && `· ${n.name}`} · {n.status === "CONNECTED" ? "Conectado" : n.status} · calidad {quality[n.quality] ?? "—"}{n.connected ? " · ya está en el CRM" : ""}</span>
        </label>)}
        <input placeholder="Nombre de la línea (ej.: Juguetes, Jabón, Tienda 2)" maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} />
        <button className="primary-button" disabled={busy || !picked.length || !label.trim()} onClick={() => void add()}>{busy ? "Agregando…" : `Agregar ${picked.length || ""} número(s)`}</button>
      </>}
    </div>
    {msg && <p className={msg.ok ? "contact-feedback" : "send-error"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
  </section>;
}
