import { NextResponse } from "next/server";
import { adminOnly } from "@/lib/auth";
import { db } from "@/lib/database";
import { checkRvUpload, RV_MEDIA_LIMITS } from "@/lib/rompevistos-rules";

export const runtime = "nodejs";

// Sube una foto o un video propio para Rompevistos (solo administrador). Queda guardado en la base
// y se sirve en /rv-media/<id>.<ext>, que es lo que se elige en el rompevistos.
export async function POST(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > RV_MEDIA_LIMITS.longVideo + 256 * 1024) return NextResponse.json({ error: "El archivo pesa más de 100 MB." }, { status: 413 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Elige una foto o un video." }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = checkRvUpload(bytes);
  if (typeof type === "string") return NextResponse.json({ error: type }, { status: 400 });
  const rawDuration = Math.round(Number(form?.get("duration")));
  const duration = type.kind === "video" && rawDuration > 0 && rawDuration < 86_400 ? rawDuration : null;
  const name = file.name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 80) || (type.kind === "video" ? "video" : "foto");
  const [row] = await db()`INSERT INTO rompevistos_media (kind, mime, extension, name, size_bytes, duration_seconds, bytes)
    VALUES (${type.kind}, ${type.mime}, ${type.extension}, ${name}, ${bytes.length}, ${duration}, ${Buffer.from(bytes)})
    RETURNING id::text AS id`;
  return NextResponse.json({ url: `/rv-media/${row.id}.${type.extension}`, name, kind: type.kind, size: bytes.length, duration });
}
