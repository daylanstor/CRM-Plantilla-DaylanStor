import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { adminOnly } from "@/lib/auth";
import { applyEntryEdit, describeProposal } from "@/lib/asistente-rules";
import { POST as automationPost } from "@/app/api/conversations/[conversationId]/automation/route";

// Aplica un cambio que el Asistente propuso y el administrador aprobó. Se vuelve a validar aquí:
// solo ediciones de fichas (añadir o reemplazar texto) y el modo IA/asesor de un chat.
export async function POST(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const body = await request.json().catch(() => null) as { name?: unknown; args?: unknown; reviewId?: unknown } | null;
  const reviewId = typeof body?.reviewId === "string" && /^[0-9a-f-]{36}$/i.test(body.reviewId) ? body.reviewId : null;
  const name = String(body?.name ?? "");
  const args = body?.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args as Record<string, unknown> : {};
  const proposal = describeProposal(name, args, null);
  if (!proposal) return NextResponse.json({ error: "El cambio no es válido." }, { status: 400 });

  if (proposal.name === "cambiar_modo_chat") {
    const id = String(proposal.args.conversationId);
    const res = await automationPost(new Request(request.url, { method: "POST",
      headers: { cookie: request.headers.get("cookie") ?? "", "content-type": "application/json" },
      body: JSON.stringify({ mode: proposal.args.modo }) }), { params: Promise.resolve({ conversationId: id }) });
    const data = await res.json().catch(() => ({}));
    return res.ok ? NextResponse.json({ ok: true, message: proposal.args.modo === "AI" ? "IA activada en el chat." : "Chat pasado a asesor." })
      : NextResponse.json({ error: data.error ?? "No se pudo cambiar el modo." }, { status: res.status });
  }

  const id = String(proposal.args.id);
  const [entry] = await db()`SELECT title, content, version FROM knowledge_entries WHERE id=${id}`;
  if (!entry) return NextResponse.json({ error: "La ficha ya no existe." }, { status: 404 });
  const next = applyEntryEdit(String(entry.content ?? ""), proposal);
  if (next === null) return NextResponse.json({ error: "No encontré ese texto exacto en la ficha (puede que haya cambiado). Pídele al asistente que lo vuelva a leer." }, { status: 409 });
  if (next.length > 60000) return NextResponse.json({ error: "La ficha quedaría demasiado larga." }, { status: 400 });
  const rows = await db()`UPDATE knowledge_entries SET content=${next}, version=version+1, updated_at=now()
    WHERE id=${id} AND version=${entry.version} RETURNING id`;
  if (!rows.length) return NextResponse.json({ error: "La ficha cambió mientras tanto. Vuelve a intentarlo." }, { status: 409 });
  if (reviewId) await db()`UPDATE assistant_reviews SET status='APPROVED', decided_at=now() WHERE id=${reviewId} AND status='PENDING'`;
  console.log("[asistente] aprobado", JSON.stringify({ name, entry: String(entry.title).slice(0, 50) }));
  return NextResponse.json({ ok: true, message: `Listo: «${entry.title}» actualizada.` });
}
