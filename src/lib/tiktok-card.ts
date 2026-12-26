// Solo navegador. Deja cualquier foto lista para la tarjeta de TikTok: 750 × 421 px, JPG de menos de 2 MB.
import { TIKTOK_LIMITS } from "@/lib/tiktok-rules";

export async function makeCard(file: File, whole: boolean): Promise<{ file: File; preview: string; thumb: string }> {
  const { cardWidth: W, cardHeight: H, maxCardMb } = TIKTOK_LIMITS;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    try { await img.decode(); } catch { throw new Error("No se pudo leer la foto. Usa JPG o PNG."); }
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingQuality = "high"; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
    const scale = (whole ? Math.min : Math.max)(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    let blob: Blob | null = null;
    for (const quality of [0.92, 0.8, 0.65]) {
      blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= maxCardMb * 1024 * 1024) break;
    }
    if (!blob) throw new Error("No se pudo preparar la foto.");
    const t = document.createElement("canvas"); t.width = 160; t.height = 90;
    t.getContext("2d")!.drawImage(c, 0, 0, 160, 90);
    return { file: new File([blob], "tarjeta.jpg", { type: "image/jpeg" }), preview: c.toDataURL("image/jpeg", 0.85), thumb: t.toDataURL("image/jpeg", 0.6) };
  } finally { URL.revokeObjectURL(url); }
}
