"use client";

import { FormEvent, useEffect, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { sendJson } from "@/lib/api-client";

type User = { id: string; name: string; email: string; role: "ADMIN" | "ADVISOR"; active: boolean; createdAt: string };
type Settings = { user: { name: string; email: string; role: "ADMIN" | "ADVISOR" }; connections: Record<string, boolean> };
const labels: Record<string, string> = { database: "PostgreSQL", ycloud: "YCloud / WhatsApp", gemini: "Google Gemini", media: "Imágenes de productos" };

export default function SettingsWorkspace() {
  const [settings, setSettings] = useState<Settings | null>(null); const [users, setUsers] = useState<User[]>([]); const [notice, setNotice] = useState(""); const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "ADVISOR" });
  const isAdmin = settings?.user.role === "ADMIN";
  async function load() { const response = await fetch("/api/settings", { cache: "no-store" }); if (response.ok) setSettings(await response.json()); if (isAdmin || !settings) { const list = await fetch("/api/users", { cache: "no-store" }); if (list.ok) setUsers((await list.json()).users || []); } }
  useEffect(() => { void load(); }, []);
  async function create(event: FormEvent) { event.preventDefault(); setError(""); setNotice(""); const r = await sendJson("/api/users", form, { fallback: "No se pudo crear el usuario." }); if (!r.ok) { setError(r.error ?? ""); return; } setForm({ name: "", email: "", password: "", role: "ADVISOR" }); setNotice("Usuario creado. Ya puede iniciar sesión con su correo y contraseña."); await load(); }
  async function toggle(user: User) { const r = await sendJson("/api/users", { id: user.id, active: !user.active }, { method: "PATCH", fallback: "No se pudo actualizar el usuario." }); if (!r.ok) { setError(r.error ?? ""); return; } setNotice(`Usuario ${user.active ? "desactivado" : "activado"}.`); await load(); }
  async function logout() { await sendJson("/api/auth/logout"); window.location.assign("/login"); }
  return <main className="app-shell"><AppSidebar/><section className="crm-page settings-page"><header className="module-head"><div><p>ADMINISTRACIÓN</p><h1>Configuración</h1><span>Cuenta, conexiones y acceso del equipo al CRM.</span></div><button className="primary-button" onClick={() => void logout()}>Cerrar sesión</button></header>
    {settings && <section className="settings-grid"><article className="settings-card"><p>USUARIO ACTIVO</p><h2>{settings.user.name}</h2><span>{settings.user.email}</span><b>{settings.user.role === "ADMIN" ? "Administrador" : "Asesor"}</b></article><article className="settings-card"><p>CONEXIONES</p>{Object.entries(settings.connections).map(([key, online]) => <div className="connection-row" key={key}><span>{labels[key]}</span><b className={online ? "ok" : "pending"}>{online ? "Configurado" : "Pendiente"}</b></div>)}</article></section>}
    {isAdmin && <section className="settings-users"><header><div><p>USUARIOS DEL CRM</p><h2>Equipo y permisos</h2><span>Los asesores solo podrán ver las conversaciones que les asignes.</span></div></header><div className="settings-user-layout"><form className="user-form" onSubmit={create}><h3>Agregar usuario</h3><label>Nombre<input value={form.name} maxLength={100} onChange={e => setForm({ ...form, name: e.target.value })} required/></label><label>Correo<input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} required/></label><label>Contraseña temporal<input type="password" value={form.password} minLength={10} onChange={e => setForm({ ...form, password: e.target.value })} required/></label><label>Rol<select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}><option value="ADVISOR">Asesor</option><option value="ADMIN">Administrador</option></select></label><button className="primary-button">Crear usuario</button></form><div className="users-list">{users.map(user => <article key={user.id}><div><b>{user.name}</b><span>{user.email} · {user.role === "ADMIN" ? "Administrador" : "Asesor"}</span></div><button onClick={() => void toggle(user)} className={user.active ? "secondary-button" : "primary-button"}>{user.active ? "Desactivar" : "Activar"}</button></article>)}{!users.length && <p>Aún no hay usuarios registrados.</p>}</div></div></section>}
    {notice && <p className="contact-feedback" role="status">{notice}</p>}{error && <p className="send-error" role="alert">{error}</p>}</section></main>;
}
