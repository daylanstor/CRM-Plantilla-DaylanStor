import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { audienceRows, lastMarketingPrice } from "@/lib/broadcasts";
import { isYcloudTemplateApproved } from "@/lib/ycloud";
import { estimateCost, MAX_RECIPIENTS, parseAudience, parseBroadcast, audienceSummary } from "@/lib/broadcast-rules";

// Difusiones: mensaje a muchos contactos a la vez. Solo administradores.
// Gratis = solo a quienes están dentro de la ventana de 24 h. Plantilla = Meta cobra cada mensaje fuera de la ventana de anuncio:
// se exige que el administrador acepte el gasto estimado y que Meta tenga aprobada la plantilla.
async function guard(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { error: NextResponse.json({ error: "Sesión requerida." }, { status: 401 }) };
  if (user.role !== "ADMIN") return { error: NextResponse.json({ error: "Solo administradores." }, { status: 403 }) };
  return { user };
}

export async function GET(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const [list, tags, products, price] = await Promise.all([
    db()`SELECT b.id::text AS id, b.name, b.mode, b.message, b.template_name AS "templateName", b.audience, b.status,
        b.price_usd::float AS "priceUsd", b.total, b.created_by AS "createdBy", b.created_at AS "createdAt", b.finished_at AS "finishedAt",
        COUNT(*) FILTER (WHERE r.status = 'SENT')::int AS sent,
        COUNT(*) FILTER (WHERE r.status = 'SKIPPED')::int AS skipped,
        COUNT(*) FILTER (WHERE r.status = 'FAILED')::int AS failed,
        COUNT(*) FILTER (WHERE r.status IN ('PENDING','SENDING'))::int AS pending,
        (SELECT COUNT(*) FROM messages m JOIN broadcast_recipients rr ON rr.conversation_id = m.conversation_id
          WHERE rr.broadcast_id = b.id AND rr.status = 'SENT' AND m.direction = 'INBOUND' AND m.created_at > rr.sent_at
            AND m.created_at < rr.sent_at + interval '3 days')::int AS replies
      FROM broadcasts b LEFT JOIN broadcast_recipients r ON r.broadcast_id = b.id
      GROUP BY b.id ORDER BY b.created_at DESC LIMIT 30`,
    db()`SELECT name FROM tags ORDER BY name`,
    db()`SELECT title FROM knowledge_entries WHERE category = 'PRODUCTO' AND status = 'APPROVED' ORDER BY title`,
    lastMarketingPrice(),
  ]);
  return NextResponse.json({
    broadcasts: list.map((b) => ({ ...b, summary: audienceSummary(parseAudience(b.audience)) })),
    tags: tags.map((t) => String(t.name)),
    products: products.map((p) => String(p.title)),
    marketingPrice: price,
    sendingNow: process.env.BROADCASTS_ENABLED !== "false",
  });
}

export async function POST(request: NextRequest) {
  const { user, error } = await guard(request); if (error) return error;
  const body = await request.json().catch(() => null);
  const action = String(body?.action ?? "");

  if (action === "pause" || action === "resume" || action === "cancel") {
    const id = String(body?.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Difusión no válida." }, { status: 400 });
    const next = action === "pause" ? "PAUSED" : action === "resume" ? "SENDING" : "CANCELLED";
    const from = action === "resume" ? ["PAUSED"] : ["SENDING", "PAUSED"];
    const rows = await db()`UPDATE broadcasts SET status = ${next}, finished_at = CASE WHEN ${next} = 'CANCELLED' THEN now() ELSE finished_at END
      WHERE id = ${id} AND status = ANY(string_to_array(${from.join(",")}, ',')) RETURNING id`;
    if (!rows.length) return NextResponse.json({ error: "La difusión ya cambió. Actualiza la página." }, { status: 409 });
    if (next === "CANCELLED") await db()`UPDATE broadcast_recipients SET status = 'SKIPPED', reason = 'Difusión cancelada.' WHERE broadcast_id = ${id} AND status = 'PENDING'`;
    return NextResponse.json({ ok: true });
  }

  if (action === "preview") {
    const audience = parseAudience(body?.audience);
    const mode = body?.mode === "TEMPLATE" ? "TEMPLATE" : "FREE";
    const rows = await audienceRows(audience, mode === "FREE" ? "service" : "template");
    const capped = rows.slice(0, MAX_RECIPIENTS);
    const free = capped.filter((r) => r.free).length;
    return NextResponse.json({
      total: capped.length, tooMany: rows.length > MAX_RECIPIENTS, free, paid: mode === "FREE" ? 0 : capped.length - free,
      outsideWindow: mode === "FREE" ? capped.length - free : 0,
      sample: capped.slice(0, 6).map((r) => r.name || "Sin nombre"), summary: audienceSummary(audience),
    });
  }

  if (action === "create") {
    const input = parseBroadcast(body);
    if (typeof input === "string") return NextResponse.json({ error: input }, { status: 400 });
    const rows = (await audienceRows(input.audience, input.mode === "FREE" ? "service" : "template")).slice(0, MAX_RECIPIENTS);
    const targets = input.mode === "FREE" ? rows.filter((r) => r.free) : rows;
    if (!targets.length) return NextResponse.json({ error: input.mode === "FREE"
      ? "Nadie de ese público está dentro de las 24 h gratis. Usa una plantilla aprobada o cambia el público." : "Ese público no tiene contactos." }, { status: 400 });
    let priceUsd: number | null = null;
    if (input.mode === "TEMPLATE") {
      const paid = targets.filter((r) => !r.free).length;
      priceUsd = Number(body?.priceUsd);
      if (paid > 0 && !(priceUsd > 0 && priceUsd < 1)) return NextResponse.json({ error: "Escribe el precio por mensaje de marketing que te cobra Meta (en dólares, lo ves en YCloud)." }, { status: 400 });
      if (paid > 0 && body?.acceptCost !== true) return NextResponse.json({ error: "Debes aceptar el gasto estimado antes de enviar." }, { status: 400 });
      if (paid > Number(body?.acceptedPaid ?? -1)) return NextResponse.json({ error: `El público cambió: ahora son ${paid} mensajes con costo. Vuelve a calcular y acepta el nuevo gasto.` }, { status: 409 });
      if (!(await isYcloudTemplateApproved(input.templateName!, input.templateLanguage!)))
        return NextResponse.json({ error: `Meta no tiene aprobada la plantilla “${input.templateName}” (${input.templateLanguage}). Revísala en YCloud.` }, { status: 400 });
      if (paid === 0) priceUsd = null;
    }
    const created = await db().begin(async (tx) => {
      const b = await tx`INSERT INTO broadcasts (name, mode, message, media_url, template_name, template_language, template_image, template_param, audience, price_usd, total, created_by)
        VALUES (${input.name}, ${input.mode}, ${input.message || null}, ${input.mediaUrl}, ${input.templateName}, ${input.templateLanguage}, ${input.templateImage},
          ${input.templateParam}, ${JSON.stringify(input.audience)}::text::jsonb, ${priceUsd}, ${targets.length}, ${user!.name})
        RETURNING id::text AS id`;
      await tx`INSERT INTO broadcast_recipients (broadcast_id, conversation_id)
        SELECT ${b[0].id}::uuid, unnest(string_to_array(${targets.map((t) => t.id).join(",")}, ','))::uuid ON CONFLICT DO NOTHING`;
      return b[0].id as string;
    });
    const paid = input.mode === "TEMPLATE" ? targets.filter((r) => !r.free).length : 0;
    return NextResponse.json({ ok: true, id: created, total: targets.length, estimatedUsd: estimateCost(paid, priceUsd) }, { status: 201 });
  }
  return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
}
