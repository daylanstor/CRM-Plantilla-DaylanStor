import { jwtVerify, SignJWT } from "jose";
import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { requireEnv } from "@/lib/env";

const SESSION_DURATION_SECONDS = 60 * 60 * 12;

export function authSecret() { return new TextEncoder().encode(requireEnv("AUTH_SECRET")); }

export type SessionUser = { id: string; email: string; role: "ADMIN" | "ADVISOR" | "COURIER"; name: string };

export async function createSession(user: SessionUser) {
  return new SignJWT({ email: user.email, role: user.role, name: user.name })
    .setSubject(user.id).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${SESSION_DURATION_SECONDS}s`).sign(authSecret());
}

export const sessionMaxAge = SESSION_DURATION_SECONDS;

export async function getSession(request: Request): Promise<SessionUser | null> {
  const token = request.headers.get("cookie")?.match(/(?:^|;\s*)crm_session=([^;]+)/)?.[1];
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, authSecret());
    if (typeof payload.sub !== "string" || typeof payload.email !== "string" || (payload.role !== "ADMIN" && payload.role !== "ADVISOR" && payload.role !== "COURIER") || typeof payload.name !== "string") return null;
    return { id: payload.sub, email: payload.email, role: payload.role, name: payload.name };
  } catch { return null; }
}

export async function canAccessConversation(user: SessionUser, conversationId: string) {
  if (user.role === "ADMIN") return true;
  if (user.role === "COURIER") return false; // el motorizado no entra a conversaciones
  const rows = await db()`SELECT 1 FROM conversations WHERE id=${conversationId} AND assigned_user_id=${user.id} LIMIT 1`;
  return rows.length > 0;
}

// Acciones que cambian lo que vende el bot (precios, fichas) o gastan dinero: solo administradores.
// Devuelve la respuesta de error lista para enviar, o null si puede seguir.
export async function adminOnly(request: Request): Promise<NextResponse | null> {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Solo administradores." }, { status: 403 });
  return null;
}
