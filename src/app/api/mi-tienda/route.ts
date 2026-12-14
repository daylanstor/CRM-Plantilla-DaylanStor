import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { priceFromContent } from "@/lib/lima-order-rules";

// Configuración de la tienda online pública (/tienda). Solo administradores.
async function guard(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { error: NextResponse.json({ error: "Sesión requerida." }, { status: 401 }) };
  if (user.role !== "ADMIN") return { error: NextResponse.json({ error: "Solo administradores." }, { status: 403 }) };
  return { user };
}
const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

export async function GET(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const [settings, products] = await Promise.all([
    db()`SELECT active, title, subtitle, greeting FROM shop_settings WHERE id = 1`,
    db()`SELECT id::text AS id, title, content, media_url AS "mediaUrl", video_url AS "videoUrl", shop_visible AS visible,
      shop_description AS description, shop_position AS position
      FROM knowledge_entries WHERE category = 'PRODUCTO' AND status = 'APPROVED' ORDER BY shop_position, title`,
  ]);
  return NextResponse.json({
    settings: settings[0] ?? { active: false, title: "Nuestra tienda", subtitle: "", greeting: "Hola, quiero el {producto}" },
    products: products.map((p) => ({ id: p.id, title: p.title, mediaUrl: p.mediaUrl, videoUrl: p.videoUrl, visible: p.visible,
      description: p.description ?? "", position: p.position, price: priceFromContent(String(p.content ?? "")) })),
    hasWhatsapp: Boolean(String(process.env.YCLOUD_WHATSAPP_NUMBER ?? "").replace(/\D/g, "")),
  });
}

export async function PUT(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const body = await request.json().catch(() => null);
  if (body?.settings) {
    const s = body.settings;
    const title = clean(s.title, 80) || "Nuestra tienda";
    const greeting = clean(s.greeting, 200) || "Hola, quiero el {producto}";
    await db()`UPDATE shop_settings SET active = ${Boolean(s.active)}, title = ${title}, subtitle = ${clean(s.subtitle, 200)},
      greeting = ${greeting}, updated_at = now() WHERE id = 1`;
  }
  if (body?.product) {
    const p = body.product;
    const id = String(p.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Producto no válido." }, { status: 400 });
    const position = Number.isInteger(Number(p.position)) ? Math.max(0, Math.min(999, Number(p.position))) : 0;
    const rows = await db()`UPDATE knowledge_entries SET shop_visible = ${Boolean(p.visible)}, shop_description = ${clean(p.description, 500) || null},
      shop_position = ${position} WHERE id = ${id} AND category = 'PRODUCTO' RETURNING id`;
    if (!rows.length) return NextResponse.json({ error: "Producto no encontrado." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
