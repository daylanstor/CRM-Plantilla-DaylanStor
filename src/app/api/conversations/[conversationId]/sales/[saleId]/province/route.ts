import { NextResponse } from "next/server";
import { canAccessConversation, getSession } from "@/lib/auth";
import { runProvinceStep } from "@/lib/province-steps";

// Pasos del asesor en un pedido de provincia (Shalom). La lógica vive en src/lib/province-steps.ts (también la usa Telegram).
type Context = { params: Promise<{ conversationId: string; saleId: string }> };

export async function POST(request: Request, { params }: Context) {
  const { conversationId, saleId } = await params;
  const user = await getSession(request); if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/i.test(conversationId) || !await canAccessConversation(user, conversationId)) return NextResponse.json({ error: "No tienes acceso a esta conversación." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const result = await runProvinceStep(user, conversationId, saleId, body);
  return NextResponse.json(result.body, { status: result.status });
}
