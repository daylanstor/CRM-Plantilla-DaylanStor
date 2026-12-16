import { NextResponse } from "next/server";
import { canAccessConversation, getSession } from "@/lib/auth";
import { downloadInboundMedia } from "@/lib/ycloud-media";

export async function GET(request: Request, { params }: { params: Promise<{ messageId: string }> }) {
  const { messageId } = await params;
  const user = await getSession(request); if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const media = await downloadInboundMedia(messageId);
  if ("error" in media) return NextResponse.json({ error: media.error }, { status: media.status });
  if (!await canAccessConversation(user, media.conversationId)) return NextResponse.json({ error: "No tienes acceso a este archivo." }, { status: 403 });
  return new Response(media.bytes, { headers: { "Content-Type": media.mimeType, "Content-Disposition": "inline", "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
}
