import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { handleTelegramUpdate, telegramReady, webhookSecret } from "@/lib/telegram";

// Telegram llama aquí con cada mensaje o botón. Solo se acepta si trae la clave secreta que le dimos al configurar el webhook.
export async function POST(request: Request) {
  if (!(await telegramReady()) || !process.env.AUTH_SECRET) return NextResponse.json({ ok: false }, { status: 503 });
  const given = Buffer.from(request.headers.get("x-telegram-bot-api-secret-token") ?? "");
  const expected = Buffer.from(webhookSecret());
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return NextResponse.json({ ok: false }, { status: 401 });
  const update = await request.json().catch(() => null);
  if (update) {
    try { await handleTelegramUpdate(update); }
    catch (error) { console.error("[telegram] error:", error instanceof Error ? error.message.slice(0, 200) : "error"); }
  }
  // Siempre 200: si no, Telegram reintenta el mismo aviso.
  return NextResponse.json({ ok: true });
}
