"use client";

import { FormEvent, useEffect, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { sendJson } from "@/lib/api-client";
import PushToggle from "@/components/PushToggle";
import WhatsappLinesPanel from "@/components/WhatsappLinesPanel";

type TgLink = { chatId: string; telegramName: string | null; userName: string; createdAt: string };
type User = { id: string; name: string; email: string; role: "ADMIN" | "ADVISOR" | "COURIER"; active: boolean; createdAt: string };
type Settings = { user: { name: string; email: string; role: "ADMIN" | "ADVISOR" }; connections: Record<string, boolean> };
const labels: Record<string, string> = { database: "PostgreSQL", ycloud: "YCloud / WhatsApp", gemini: "Google Gemini", media: "Imágenes de productos" };

export default function SettingsWorkspace() {
  const [settings, setSettings] = useState<Settings | null>(null); const [users, setUsers] = useState<User[]>([]); const [notice, setNotice] = useState(""); const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "ADVISOR" });
  const isAdmin = settings?.user.role === "ADMIN";
  const [tg, setTg] = useState<{ ready: boolean; botName?: string | null; canSetToken?: boolean; links: TgLink[] } | null>(null);
  const [tgToken, setTgToken] = useState(""); const [tgBusy, setTgBusy] = useState(false);
  const [tgLink, setTgLink] = useState("");
  const loadTg = () => fetch("/api/telegram", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(setTg).catch(() => {});
  useEffect(() => { void loadTg(); }, []);
  async function saveTgToken() { setError(""); setNotice(""); setTgBusy(true); const r = await sendJson("/api/telegram", { action: "token", token: tgToken }, { fallback: "No se pudo guardar el token." }); setTgBusy(false); if (!r.ok) { setError(r.error ?? ""); return; } setTgToken(""); setNotice(`✅ Bot @${r.data.botName} conectado. Ahora toca “Conectar mi Telegram”.`); void loadTg(); }
  async function connectTg() { setError(""); setTgLink(""); const r = await sendJson("/api/telegram", { action: "link" }, { fallback: "No se pudo conectar con Telegram." }); if (!r.ok) { setError(r.error ?? ""); return; } setTgLink(r.data.url); window.open(r.data.url, "_blank", "noopener"); }
  async function unlinkTg(chatId: string) { if (!window.confirm("¿Desconectar este Telegram? Dejará de recibir los avisos de Yape.")) return; const r = await sendJson("/api/telegram", { action: "unlink", chatId }); if (!r.ok) { setError(r.error ?? ""); return; } setNotice("Telegram desconectado."); void loadTg(); }
  async function load() { const response = await fetch("/api/settings", { cache: "no-store" }); if (response.ok) setSettings(await response.json()); if (isAdmin || !settings) { const list = await fetch("/api/users", { cache: "no-store" }); if (list.ok) setUsers((await list.json()).users || []); } }
  useEffect(() => { void load(); }, []);
  async function create(event: FormEvent) { event.preventDefault(); setError(""); setNotice(""); const r = await sendJson("/api/users", form, { fallback: "No se pudo crear el usuario." }); if (!r.ok) { setError(r.error ?? ""); return; } setForm({ name: "", email: "", password: "", role: "ADVISOR" }); setNotice(form.role === "COURIER" ? "Motorizado creado. Entra con su usuario y contraseña y solo verá la Hoja de reparto." : "Usuario creado. Ya puede iniciar sesión con su correo y contraseña."); await load(); }
  async function toggle(user: User) { const r = await sendJson("/api/users", { id: user.id, active: !user.active }, { method: "PATCH", fallback: "No se pudo actualizar el usuario." }); if (!r.ok) { setError(r.error ?? ""); return; } setNotice(`Usuario ${user.active ? "desactivado" : "activado"}.`); await load(); }
  async function logout() { await sendJson("/api/auth/logout"); window.location.assign("/login"); }
  return <main className="app-shell"><AppSidebar/><section className="crm-page settings-page"><header className="module-head"><div><p>ADMINISTRACIÓN</p><h1>Configuración</h1><span>Cuenta, conexiones y acceso del equipo al CRM.</span></div><button className="primary-button" onClick={() => void logout()}>Cerrar sesión</button></header>
    {settings && <section className="settings-grid"><article className="settings-card"><p>USUARIO ACTIVO</p><h2>{settings.user.name}</h2><span>{settings.user.email}</span><b>{settings.user.role === "ADMIN" ? "Administrador" : "Asesor"}</b></article><article className="settings-card"><p>CONEXIONES</p>{Object.entries(settings.connections).map(([key, online]) => <div className="connection-row" key={key}><span>{labels[key]}</span><b className={online ? "ok" : "pending"}>{online ? "Configurado" : "Pendiente"}</b></div>)}</article></section>}
    {isAdmin && <WhatsappLinesPanel />}
    <section className="settings-users"><header><div><p>CELULAR</p><h2>🔔 Notificaciones</h2><span>Actívalas en cada celular o computadora donde quieras recibir avisos.</span></div></header><PushToggle /></section>
    {tg && <section className="settings-users"><header><div><p>TELEGRAM</p><h2>✈️ Confirmar Yapes desde Telegram</h2><span>Cuando un cliente de provincia manda su captura, te llega a Telegram con botones: “✅ Llegó” o “❌ No llegó”. Después escribes la guía de Shalom, revisas el mensaje y lo envías al cliente.</span></div></header>
      {!tg.ready ? <div className="tg-steps">
        <h3>Cómo conectarlo (5 minutos, una sola vez)</h3>
        <ol>
          <li>Abre <b>Telegram</b> en tu celular y busca <b>@BotFather</b> (el oficial, con ✔️ azul). Toca <b>Iniciar</b>.</li>
          <li>Escríbele <b>/newbot</b>.</li>
          <li>Te pide un <b>nombre</b>: escribe por ejemplo <i>Avisos DaylanStor</i>. Luego un <b>usuario</b> que termine en <b>bot</b>, por ejemplo <i>daylanstor_avisos_bot</i> (si ya existe, prueba otro).</li>
          <li>BotFather te responde con un <b>token</b> (se ve así: <code>123456789:AAH…</code>). Cópialo completo y pégalo aquí:</li>
        </ol>
        {tg.canSetToken ? <div className="tg-token">
          <input type="password" autoComplete="off" placeholder="Token del bot de Telegram" value={tgToken} onChange={e => setTgToken(e.target.value)} />
          <button className="primary-button" disabled={tgBusy || tgToken.trim().length < 30} onClick={() => void saveTgToken()}>{tgBusy ? "Revisando…" : "Guardar token"}</button>
        </div> : <p>Pídele a un administrador que pegue el token.</p>}
        <p>5. Cuando se guarde, toca <b>Conectar mi Telegram</b>: se abre tu bot y pulsas <b>Iniciar</b>. Listo, desde ahí te llegan los Yapes con botones.</p>
        <small>El token es como una contraseña del bot: no lo compartas por chat. Aquí se guarda cifrado.</small>
      </div> : <>
        {tg.botName && <p>🤖 Bot conectado: <b>@{tg.botName}</b></p>}
        {tg.links.length ? tg.links.map(l => <div className="connection-row" key={l.chatId}><span>✅ {l.telegramName || "Telegram"} · {l.userName}</span><button className="secondary-button" onClick={() => void unlinkTg(l.chatId)}>Desconectar</button></div>) : <p>Aún no hay ningún Telegram conectado.</p>}
        <button className="primary-button" onClick={() => void connectTg()}>✈️ {tg.links.length ? "Conectar otro Telegram" : "Conectar mi Telegram"}</button>
        {tgLink && <p>Se abrió Telegram. Si no, <a href={tgLink} target="_blank" rel="noreferrer">toca aquí</a> y pulsa <b>Iniciar</b>. El enlace vence en 30 minutos. Luego <button className="secondary-button" onClick={() => void loadTg()}>actualizar</button></p>}
      </>}
    </section>}
    {isAdmin && <section className="settings-users"><header><div><p>USUARIOS DEL CRM</p><h2>Equipo y permisos</h2><span>Los asesores solo podrán ver las conversaciones que les asignes. El motorizado solo ve la Hoja de reparto.</span></div></header><div className="settings-user-layout"><form className="user-form" onSubmit={create}><h3>Agregar usuario</h3><label>Nombre<input value={form.name} maxLength={100} onChange={e => setForm({ ...form, name: e.target.value })} required/></label><label>{form.role === "COURIER" ? "Usuario (ej.: motorizado1)" : "Correo"}<input type={form.role === "COURIER" ? "text" : "email"} autoCapitalize="none" value={form.email} onChange={e => setForm({ ...form, email: e.target.value.toLowerCase() })} required/></label><label>Contraseña temporal<input type="password" value={form.password} minLength={10} onChange={e => setForm({ ...form, password: e.target.value })} required/></label><label>Rol<select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}><option value="ADVISOR">Asesor</option><option value="COURIER">Motorizado (solo reparto)</option><option value="ADMIN">Administrador</option></select></label><button className="primary-button">Crear usuario</button></form><div className="users-list">{users.map(user => <article key={user.id}><div><b>{user.name}</b><span>{user.email} · {user.role === "ADMIN" ? "Administrador" : user.role === "COURIER" ? "Motorizado" : "Asesor"}</span></div><button onClick={() => void toggle(user)} className={user.active ? "secondary-button" : "primary-button"}>{user.active ? "Desactivar" : "Activar"}</button></article>)}{!users.length && <p>Aún no hay usuarios registrados.</p>}</div></div></section>}
    {notice && <p className="contact-feedback" role="status">{notice}</p>}{error && <p className="send-error" role="alert">{error}</p>}</section></main>;
}
