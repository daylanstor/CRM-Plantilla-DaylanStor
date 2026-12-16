import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { parseKnowledgeInput } from "@/lib/knowledge-input";
import { adminOnly } from "@/lib/auth";

export async function PATCH(request: Request, { params }: { params: Promise<{ entryId: string }> }) {
  const denied = await adminOnly(request); if (denied) return denied;
  const { entryId } = await params;
  const body = await request.json().catch(() => null);
  const input = parseKnowledgeInput(body);
  if (!input) return NextResponse.json({ error: "Revisa título, contenido, estado y las URL de imagen, video (MP4) e imágenes de seguimiento." }, { status: 400 });

  // Foto, video, colores e imágenes de seguimiento: si no vienen en el pedido, se conservan (no se borran por accidente).
  const has = (key: string) => Boolean(body && typeof body === "object" && key in body);
  // Los clientes antiguos sin versión mantienen el comportamiento anterior.
  const expectedVersion = typeof body?.version === "number" && Number.isSafeInteger(body.version) ? body.version : null;
  const rows = await db()`UPDATE knowledge_entries
    SET title=${input.title}, category=${input.category}, content=${input.content}, status=${input.status},
        media_url=CASE WHEN ${has("mediaUrl")} THEN ${input.mediaUrl} ELSE media_url END, video_url=CASE WHEN ${has("videoUrl")} THEN ${input.videoUrl} ELSE video_url END,
        colors_url=CASE WHEN ${has("colorsUrl")} THEN ${input.colorsUrl} ELSE colors_url END, followup_images=CASE WHEN ${has("followupImages")} THEN ${input.followupImages} ELSE followup_images END, niche=CASE WHEN ${input.hasNiche} THEN ${input.niche} ELSE niche END, version=version+1, updated_at=now()
    WHERE id=${entryId} AND (${expectedVersion}::integer IS NULL OR version=${expectedVersion})
    RETURNING id::text AS id, title, category, content, status, version,
              media_url AS "mediaUrl", video_url AS "videoUrl", colors_url AS "colorsUrl", followup_images AS "followupImages", niche, updated_at AS "updatedAt"`;
  if (rows[0]) return NextResponse.json(rows[0]);

  const exists = await db()`SELECT 1 FROM knowledge_entries WHERE id=${entryId}`;
  return NextResponse.json({ error: exists.length
    ? "Esta entrada cambió en otra sesión. Recarga la página antes de guardar para no sobrescribirla."
    : "No encontrado." }, { status: exists.length ? 409 : 404 });
}
