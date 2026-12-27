"use client";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { BRAND } from "@/lib/brand";
import { sendJson } from "@/lib/api-client";

export default function LoginForm() {
  const router = useRouter(); const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [error, setError] = useState(""); const [loading, setLoading] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); setLoading(true); setError(""); try { const r = await sendJson("/api/auth/login", { email, password }, { fallback: "No se pudo iniciar sesión." }); if (!r.ok) { setError(r.error ?? ""); return; } router.replace("/"); router.refresh(); } finally { setLoading(false); } }
  return <main className="login-page"><form className="login-card" onSubmit={submit}><strong className="login-brand">{BRAND.name}</strong><p>CRM · WHATSAPP</p><h1>Ingresa a tu bandeja</h1><label>Correo o usuario<input type="text" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required /></label><label>Contraseña<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>{error ? <div className="login-error">{error}</div> : null}<button disabled={loading}>{loading ? "Ingresando..." : "Ingresar"}</button></form></main>;
}
