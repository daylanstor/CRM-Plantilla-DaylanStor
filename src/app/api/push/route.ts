import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { pushPublicKey, sendPush } from "@/lib/push";

// Notificaciones al celular: clave pública, activar/desactivar este celular y una notificación de prueba.
export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const count = await db()`SELECT COUNT(*)::int AS n FROM push_subscriptions WHERE user_id=${user.id}::uuid`;
  return NextResponse.json({ publicKey: await pushPublicKey(), devices: Number(count[0]?.n ?? 0) });
}

export async function POST(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  if (body.action === "test") {
    const sent = await sendPush("TEST", { title: "🔔 Notificaciones activas", body: "Así te avisaré de chats nuevos, pedidos y cuando un cliente pida un asesor.", url: "/mi-dia", tag: "test" }, { userId: user.id });
    return NextResponse.json({ ok: sent > 0, sent });
  }
  const sub = body.subscription ?? {};
  const endpoint = String(sub.endpoint ?? ""), p256dh = String(sub.keys?.p256dh ?? ""), auth = String(sub.keys?.auth ?? "");
  if (!/^https:\/\/[^\s]{10,1000}$/.test(endpoint) || !p256dh || !auth || p256dh.length > 200 || auth.length > 100)
    return NextResponse.json({ error: "Suscripción no válida." }, { status: 400 });
  const device = String(body.device ?? "").slice(0, 120) || null;
  await db()`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device) VALUES (${user.id}::uuid, ${endpoint}, ${p256dh}, ${auth}, ${device})
    ON CONFLICT (endpoint) DO UPDATE SET user_id=EXCLUDED.user_id, p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth, device=EXCLUDED.device`;
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  await db()`DELETE FROM push_subscriptions WHERE user_id=${user.id}::uuid AND endpoint=${String(body.endpoint ?? "")}`;
  return NextResponse.json({ ok: true });
}
