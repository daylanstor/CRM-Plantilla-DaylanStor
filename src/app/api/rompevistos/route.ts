import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { parseRompevisto, type Rompevisto } from "@/lib/rompevistos-rules";

// Rompevistos: lista con métricas (GET) y guardado de todos los cambios de una vez (PUT, solo administrador).
// Impresiones = envíos; reactivaciones = chats que volvieron a escribir después; conversiones = de esos, los que compraron.
export async function GET(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const [items, tags, products, uploads] = await Promise.all([
    db()`SELECT rv.id::text AS id, rv.name, rv.folder, rv.active, rv.position, rv.trigger, rv.delay_minutes AS "delayMinutes", rv.stage,
        rv.schedule_hour AS "scheduleHour", rv.coverage, rv.tag, rv.product, rv.message, rv.media_url AS "mediaUrl",
        COUNT(s.id)::int AS impressions,
        COUNT(s.id) FILTER (WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = s.conversation_id AND m.direction = 'INBOUND' AND m.created_at > s.sent_at))::int AS reactivations,
        COUNT(s.id) FILTER (WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = s.conversation_id AND m.direction = 'INBOUND' AND m.created_at > s.sent_at)
          AND EXISTS (SELECT 1 FROM sales_orders o WHERE o.conversation_id = s.conversation_id AND o.status <> 'CANCELLED' AND o.created_at > s.sent_at))::int AS conversions
      FROM rompevistos rv LEFT JOIN rompevistos_sends s ON s.rompevisto_id = rv.id
      GROUP BY rv.id ORDER BY rv.position, rv.created_at`,
    db()`SELECT name FROM tags ORDER BY name`,
    db()`SELECT title, media_url AS "mediaUrl", video_url AS "videoUrl", followup_images AS "followupImages" FROM knowledge_entries
      WHERE status='APPROVED' AND category='PRODUCTO' ORDER BY title`,
    db()`SELECT '/rv-media/' || id::text || '.' || extension AS url, name, kind, size_bytes AS size, duration_seconds AS duration
      FROM rompevistos_media ORDER BY created_at DESC LIMIT 200`,
  ]);
  const media = [...new Set(products.flatMap((p) => [p.mediaUrl, p.videoUrl, ...(Array.isArray(p.followupImages) ? p.followupImages : [])]).filter(Boolean).map(String))];
  return NextResponse.json({ items, tags: tags.map((t) => String(t.name)), products: products.map((p) => String(p.title)), media,
    uploads: uploads.map((u) => ({ url: String(u.url), name: String(u.name), kind: String(u.kind), size: Number(u.size), duration: u.duration == null ? null : Number(u.duration) })), canEdit: user.role === "ADMIN" });
}

export async function PUT(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Solo el administrador puede cambiar los rompevistos." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const list = Array.isArray(body?.items) ? body.items.slice(0, 50) : null;
  if (!list) return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  const parsed: Rompevisto[] = [];
  for (let index = 0; index < list.length; index++) {
    const item = parseRompevisto(list[index], index);
    if (typeof item === "string") return NextResponse.json({ error: item }, { status: 400 });
    parsed.push(item);
  }
  await db().begin(async (tx) => {
    const keep = parsed.map((item) => item.id).filter(Boolean) as string[];
    if (keep.length) await tx`DELETE FROM rompevistos WHERE id::text <> ALL(${keep})`;
    else await tx`DELETE FROM rompevistos`;
    for (const item of parsed) {
      const values = { name: item.name, folder: item.folder, active: item.active, position: item.position, trigger: item.trigger, delay_minutes: item.delayMinutes,
        stage: item.stage, schedule_hour: item.scheduleHour, coverage: item.coverage, tag: item.tag, product: item.product, message: item.message, media_url: item.mediaUrl };
      const updated = item.id ? await tx`UPDATE rompevistos SET ${tx(values)}, updated_at=now() WHERE id=${item.id} RETURNING id` : [];
      if (!updated.length) await tx`INSERT INTO rompevistos ${tx(values)}`;
    }
    await tx`INSERT INTO crm_audit_log(action,details,actor_name) VALUES ('ROMPEVISTOS_SAVED',${JSON.stringify({ total: parsed.length, active: parsed.filter((i) => i.active).length })}::text::jsonb,${user.name})`;
  });
  return NextResponse.json({ ok: true });
}
