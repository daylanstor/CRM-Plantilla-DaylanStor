import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { adminOnly } from "@/lib/auth";
import { aiConfigured } from "@/lib/ai-provider";
import { runReviewLast24h } from "@/lib/ai-review";

// Propuestas de la revisión nocturna de la IA (pendientes de aprobar). POST = "Revisar ahora" los chats de hoy.
export async function GET(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const rows = await db()`SELECT r.id::text AS id, r.review_date::text AS date, r.problem, r.example, r.proposal, r.conversation_id::text AS "conversationId",
      ct.display_name AS customer
    FROM assistant_reviews r LEFT JOIN conversations c ON c.id = r.conversation_id LEFT JOIN contacts ct ON ct.id = c.contact_id
    WHERE r.status='PENDING' ORDER BY r.created_at DESC LIMIT 20`;
  const [run] = await db()`SELECT review_date::text AS date, chats, proposals, skipped_toys AS "skippedToys", skipped_no_product AS "skippedNoProduct" FROM assistant_review_runs ORDER BY review_date DESC LIMIT 1`;
  return NextResponse.json({ reviews: rows, lastRun: run ?? null });
}

export async function POST(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  if (!aiConfigured()) return NextResponse.json({ error: "La IA no está configurada en el CRM." }, { status: 400 });
  const result = await runReviewLast24h();
  return NextResponse.json(result);
}

export async function PATCH(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const body = await request.json().catch(() => null) as { id?: unknown; status?: unknown } | null;
  const id = String(body?.id ?? "");
  const status = body?.status === "APPROVED" ? "APPROVED" : "DISMISSED";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Id inválido." }, { status: 400 });
  await db()`UPDATE assistant_reviews SET status=${status}, decided_at=now() WHERE id=${id} AND status='PENDING'`;
  return NextResponse.json({ ok: true });
}
