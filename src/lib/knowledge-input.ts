// Ruta local (/products/...) con la extensión indicada, o URL pública HTTPS sin credenciales.
function safeMediaUrl(value: string, extensions: string) {
  if (!value) return true;
  if (value.startsWith("/products/")) return !value.includes("..") && new RegExp(`^\\/products\\/[a-zA-Z0-9/_-]+\\.(${extensions})$`, "i").test(value);
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }
  catch { return false; }
}

export function parseKnowledgeInput(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  const title = typeof value.title === "string" ? value.title.trim() : "";
  const content = typeof value.content === "string" ? value.content.trim() : "";
  const category = typeof value.category === "string" ? value.category.trim() : "GENERAL";
  const status = typeof value.status === "string" ? value.status : "DRAFT";
  const mediaUrl = typeof value.mediaUrl === "string" ? value.mediaUrl.trim() : "";
  const videoUrl = typeof value.videoUrl === "string" ? value.videoUrl.trim() : "";
  const colorsUrl = typeof value.colorsUrl === "string" ? value.colorsUrl.trim() : "";
  if (!title || title.length > 180 || !content || content.length > 12000 || !/^[A-Z_]{2,40}$/.test(category) || !["DRAFT", "APPROVED", "ARCHIVED"].includes(status)) return null;
  if (!safeMediaUrl(mediaUrl, "png|jpg|jpeg|webp")) return null;
  // WhatsApp acepta video MP4 (H.264 + AAC) de hasta 16 MB.
  if (!safeMediaUrl(videoUrl, "mp4")) return null;
  if (!safeMediaUrl(colorsUrl, "png|jpg|jpeg|webp")) return null;
  // Imágenes de seguimiento: una por línea (o lista), máximo 10.
  const rawFollowup = Array.isArray(value.followupImages) ? value.followupImages : typeof value.followupImages === "string" ? value.followupImages.split("\n") : [];
  const followupImages = rawFollowup.map((item) => typeof item === "string" ? item.trim() : "").filter(Boolean);
  if (followupImages.length > 10 || followupImages.some((item) => !safeMediaUrl(item, "png|jpg|jpeg|webp"))) return null;
  // Nicho (Juguetes, Belleza…): vacío = sirve para todos. hasNiche = el cliente lo envió (los antiguos no lo envían y no se toca).
  const hasNiche = "niche" in value;
  const niche = typeof value.niche === "string" ? value.niche.trim().slice(0, 40) : "";
  return { title, content, category, status, mediaUrl: mediaUrl || null, videoUrl: videoUrl || null, colorsUrl: colorsUrl || null, followupImages, hasNiche, niche: niche || null };
}
