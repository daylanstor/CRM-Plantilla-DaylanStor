import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { finishTikTokConnect } from "@/lib/tiktok-auth";

// Vuelta desde TikTok tras autorizar la cuenta publicitaria. Es pública porque la cookie de sesión no viaja
// desde otro sitio; la protege la llave de un solo uso (state) que creó un administrador al tocar "Conectar TikTok".
// Al terminar, una página propia lleva a /tiktok (ahí la sesión sí viaja).
export const runtime = "nodejs";

const page = (ok: boolean, text: string) => {
  const target = `/tiktok?tiktok=${ok ? "ok" : "error"}`;
  const safe = text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return new NextResponse(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="${ok ? 1 : 6};url=${target}"><title>TikTok</title></head>
<body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 20px;text-align:center;color:#0f172a"><p style="font-size:40px;margin:0">${ok ? "✅" : "⚠️"}</p><h1 style="font-size:20px">${ok ? "TikTok conectado" : "No se pudo conectar TikTok"}</h1><p>${safe}</p><p><a href="${target}">Volver al CRM</a></p></body></html>`,
    { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
};

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const code = q.get("auth_code") ?? q.get("code") ?? "", state = q.get("state") ?? "";
  if (!code) return page(false, "TikTok no mandó la autorización. Vuelve a tocar “Conectar TikTok” y acepta los permisos.");
  try {
    const done = await finishTikTokConnect(code, state);
    await db()`INSERT INTO crm_audit_log(action,details,actor_name) VALUES ('TIKTOK_CONNECT', ${JSON.stringify({ advertiserIds: done.advertiserIds, advertiserId: done.advertiserId })}::text::jsonb, ${done.actor})`.catch(() => null);
    return page(true, done.advertiserId ? "Listo. Volviendo al CRM…" : "Se conectó, pero TikTok no autorizó ninguna cuenta publicitaria. Vuelve a conectar y marca tu cuenta.");
  } catch (e) {
    return page(false, e instanceof Error && e.message ? e.message : "TikTok no respondió bien. Intenta de nuevo.");
  }
}
