import { db } from "@/lib/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Sirve las fotos y videos propios de Rompevistos. Es público (WhatsApp y el cliente los descargan desde aquí),
// pero el nombre es un id imposible de adivinar. Acepta pedidos por partes (Range) para reproducir y adelantar videos.
const CHUNK = 4 * 1024 * 1024;

async function serve(request: Request, params: Promise<{ file: string }>, head: boolean) {
  const { file } = await params;
  const match = /^([0-9a-f-]{36})\.(jpg|png|mp4)$/i.exec(file);
  if (!match) return new Response("No encontrado", { status: 404 });
  const [meta] = await db()`SELECT mime, extension, size_bytes AS size FROM rompevistos_media WHERE id=${match[1]}`;
  if (!meta || String(meta.extension) !== match[2].toLowerCase()) return new Response("No encontrado", { status: 404 });
  const size = Number(meta.size);
  const headers: Record<string, string> = { "Content-Type": String(meta.mime), "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=31536000, immutable" };

  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  let start = 0, end = size - 1, status = 200;
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = Number(range[1]); end = range[2] ? Math.min(Number(range[2]), size - 1) : Math.min(start + CHUNK - 1, size - 1); }
    else { start = Math.max(0, size - Number(range[2])); }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    status = 206; headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["Content-Length"] = String(end - start + 1);
  if (head) return new Response(null, { status, headers });
  const [part] = await db()`SELECT substring(bytes FROM ${start + 1} FOR ${end - start + 1}) AS chunk FROM rompevistos_media WHERE id=${match[1]}`;
  return new Response(new Uint8Array(part.chunk as Buffer), { status, headers });
}

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) { return serve(request, params, false); }
export async function HEAD(request: Request, { params }: { params: Promise<{ file: string }> }) { return serve(request, params, true); }
