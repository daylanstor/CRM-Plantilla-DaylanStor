import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { AUTOMATIONS, clampAutomationValue } from "@/lib/automation-rules";

// Automatizaciones fáciles: activar/desactivar y ajustar el tiempo. Solo administradores.
async function guard(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { error: NextResponse.json({ error: "Sesión requerida." }, { status: 401 }) };
  if (user.role !== "ADMIN") return { error: NextResponse.json({ error: "Solo administradores." }, { status: 403 }) };
  return { user };
}

export async function GET(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const [saved, counts, recent] = await Promise.all([
    db()`SELECT kind, active, value FROM automation_rules`,
    db()`SELECT kind, COUNT(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS week, COUNT(*)::int AS total FROM automation_runs GROUP BY kind`,
    db()`SELECT r.kind, r.created_at AS "createdAt", r.conversation_id::text AS "conversationId", ct.display_name AS name
      FROM automation_runs r LEFT JOIN conversations c ON c.id = r.conversation_id LEFT JOIN contacts ct ON ct.id = c.contact_id
      ORDER BY r.created_at DESC LIMIT 15`,
  ]);
  const byKind = new Map(saved.map((s) => [String(s.kind), s]));
  const countBy = new Map(counts.map((c) => [String(c.kind), c]));
  return NextResponse.json({
    rules: AUTOMATIONS.map((def) => ({ ...def, active: Boolean(byKind.get(def.kind)?.active), value: Number(byKind.get(def.kind)?.value ?? def.value),
      week: Number(countBy.get(def.kind)?.week ?? 0), total: Number(countBy.get(def.kind)?.total ?? 0) })),
    recent,
    running: process.env.AUTOMATIONS_ENABLED !== "false",
  });
}

export async function PUT(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const body = await request.json().catch(() => null);
  const kind = String(body?.kind ?? "");
  const value = clampAutomationValue(kind, body?.value);
  if (value === null || typeof body?.active !== "boolean") return NextResponse.json({ error: "Datos no válidos." }, { status: 400 });
  await db()`INSERT INTO automation_rules (kind, active, value) VALUES (${kind}, ${body.active}, ${value})
    ON CONFLICT (kind) DO UPDATE SET active = EXCLUDED.active, value = EXCLUDED.value, updated_at = now()`;
  return NextResponse.json({ ok: true, value });
}
