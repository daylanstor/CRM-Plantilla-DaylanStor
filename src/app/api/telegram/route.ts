import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/database";
import { createLinkFor, saveBotToken, telegramBotName, telegramReady } from "@/lib/telegram";

// Configuración → Telegram: estado, conectar (enlace de un solo uso) y desconectar chats.
export async function GET(request: NextRequest) {
  const user = await getSession(request); if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const links = await db()`SELECT l.chat_id::text AS "chatId", l.telegram_name AS "telegramName", u.display_name AS "userName", l.created_at AS "createdAt"
    FROM telegram_links l JOIN users u ON u.id=l.user_id WHERE (${user.role === "ADMIN"} OR l.user_id=${user.id}) ORDER BY l.created_at`;
  return NextResponse.json({ ready: await telegramReady(), botName: await telegramBotName(), canSetToken: user.role === "ADMIN" && !process.env.TELEGRAM_BOT_TOKEN, links });
}

export async function POST(request: NextRequest) {
  const user = await getSession(request); if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (body?.action === "token") {
    if (user.role !== "ADMIN") return NextResponse.json({ error: "Solo administradores." }, { status: 403 });
    try { return NextResponse.json({ ok: true, botName: await saveBotToken(String(body.token ?? "")) }); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo guardar el token." }, { status: 400 }); }
  }
  if (body?.action === "link") {
    if (!(await telegramReady())) return NextResponse.json({ error: "Primero pega el token del bot (paso 4)." }, { status: 409 });
    const proto = request.headers.get("x-forwarded-proto") ?? "https";
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (!host) return NextResponse.json({ error: "No se pudo saber la dirección del CRM." }, { status: 400 });
    try { return NextResponse.json(await createLinkFor(user.id, process.env.CRM_PUBLIC_URL || `${proto}://${host}`)); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo conectar con Telegram." }, { status: 502 }); }
  }
  if (body?.action === "unlink" && typeof body.chatId === "string" && /^-?\d{1,20}$/.test(body.chatId)) {
    const rows = await db()`DELETE FROM telegram_links WHERE chat_id=${body.chatId} AND (${user.role === "ADMIN"} OR user_id=${user.id}) RETURNING chat_id`;
    await db()`DELETE FROM telegram_pending WHERE chat_id=${body.chatId}`;
    return rows.length ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "No se encontró ese chat." }, { status: 404 });
  }
  return NextResponse.json({ error: "Acción inválida." }, { status: 400 });
}
