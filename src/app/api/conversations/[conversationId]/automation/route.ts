import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { canAccessConversation, getSession } from "@/lib/auth";
export async function GET(request: Request,{params}:{params:Promise<{conversationId:string}>}){const {conversationId}=await params;const user=await getSession(request);if(!user)return NextResponse.json({error:"Sesión requerida."},{status:401});if(!await canAccessConversation(user,conversationId))return NextResponse.json({error:"No tienes acceso a esta conversación."},{status:403});const rows=await db()`SELECT automation_mode AS mode FROM conversations WHERE id=${conversationId} LIMIT 1`;return NextResponse.json({mode:rows[0]?.mode??"AI"})}
export async function POST(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  const { conversationId } = await params; const user = await getSession(request); if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 }); if (!await canAccessConversation(user, conversationId)) return NextResponse.json({ error: "No tienes acceso a esta conversación." }, { status: 403 }); const body = await request.json().catch(() => null);
  const mode = body?.mode;
  if (mode !== "AI" && mode !== "HUMAN") return NextResponse.json({ error: "Modo inválido." }, { status: 400 });
  const result = await db().begin(async (tx) => {
    const updated = await tx`UPDATE conversations SET automation_mode=${mode}, updated_at=now() WHERE id=${conversationId} RETURNING id`;
    if (updated.length && mode === "HUMAN") await tx`UPDATE ai_response_jobs SET generation=generation+1,
      status='IDLE', claimed_at=NULL, updated_at=now() WHERE conversation_id=${conversationId}`;
    // Al tocar "IA activa", la IA responde lo que el cliente dejó sin contestar (dentro de las 24 h), aunque el chat
    // no haya llegado por un anuncio: es una decisión explícita del asesor. Lo ya respondido no se repite.
    let queued = false;
    if (updated.length && mode === "AI") {
      const pending = await tx`SELECT
          (SELECT MAX(created_at) FROM messages WHERE conversation_id=${conversationId} AND direction='OUTBOUND') AS "lastOut",
          (SELECT MAX(created_at) FROM messages WHERE conversation_id=${conversationId} AND direction='INBOUND') AS "lastIn"`;
      const lastIn = pending[0]?.lastIn ? new Date(pending[0].lastIn) : null;
      const lastOut = pending[0]?.lastOut ? new Date(pending[0].lastOut) : null;
      if (lastIn && (!lastOut || lastIn > lastOut) && Date.now() - lastIn.getTime() < 23.5 * 3600000) {
        const since = (lastOut ?? new Date(0)).toISOString();
        await tx`INSERT INTO ai_response_jobs(conversation_id, due_at, handled_through)
          VALUES (${conversationId}, now(), ${since}::timestamptz)
          ON CONFLICT (conversation_id) DO UPDATE SET generation=ai_response_jobs.generation+1, status='PENDING',
            due_at=now(), handled_through=${since}::timestamptz,
            attempts=0, last_error=NULL, updated_at=now()`;
        queued = true;
      }
    }
    return { updated, queued };
  });
  if (!result.updated.length) return NextResponse.json({ error: "Conversación no encontrada." }, { status: 404 });
  return NextResponse.json({ ok: true, mode, queued: result.queued });
}
