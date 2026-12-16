// Solo navegador. Analiza el video o la imagen elegida para "Subir campaña":
// - huella visual (dHash de 64 bits por fotograma) para detectar creativos repetidos aunque se reexporten;
// - fotogramas JPEG chicos para que la IA vea el anuncio;
// - miniatura para el historial.
export type MediaAnalysis = { fingerprint: string[]; frames: string[]; thumb: string | null; duration: number | null };

const POINTS = [0.15, 0.4, 0.65, 0.9];

function dHash(source: CanvasImageSource) {
  const c = document.createElement("canvas"); c.width = 9; c.height = 8;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, 9, 8);
  const px = ctx.getImageData(0, 0, 9, 8).data;
  const gray = (x: number, y: number) => { const i = (y * 9 + x) * 4; return px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114; };
  let bits = "";
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += gray(x, y) > gray(x + 1, y) ? "1" : "0";
  return BigInt(`0b${bits}`).toString(16).padStart(16, "0");
}

function jpeg(source: CanvasImageSource, w: number, h: number, maxSide: number, quality: number) {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
  c.getContext("2d")!.drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", quality);
}

export async function analyzeMedia(file: File): Promise<MediaAnalysis> {
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith("image/")) {
      const img = new Image(); img.src = url; await img.decode();
      return { fingerprint: [dHash(img)], frames: [jpeg(img, img.naturalWidth, img.naturalHeight, 640, 0.75)], thumb: jpeg(img, img.naturalWidth, img.naturalHeight, 160, 0.6), duration: null };
    }
    const video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = url;
    await new Promise<void>((resolve, reject) => { video.onloadeddata = () => resolve(); video.onerror = () => reject(new Error("No se pudo leer el video en el navegador.")); });
    const seek = (t: number) => new Promise<void>((resolve) => { video.onseeked = () => resolve(); video.currentTime = t; });
    const fingerprint: string[] = [], frames: string[] = [];
    let thumb: string | null = null;
    for (const p of POINTS) {
      await seek(Math.max(0, Math.min(video.duration - 0.05, video.duration * p)));
      fingerprint.push(dHash(video));
      frames.push(jpeg(video, video.videoWidth, video.videoHeight, 512, 0.7));
      if (!thumb) thumb = jpeg(video, video.videoWidth, video.videoHeight, 160, 0.6);
    }
    return { fingerprint, frames, thumb, duration: Number.isFinite(video.duration) ? video.duration : null };
  } finally { URL.revokeObjectURL(url); }
}

/** Huella exacta del archivo (SHA-256). En archivos muy grandes se omite para no colgar el navegador; el servidor la calcula igual. */
export async function fileSha(file: File) {
  if (file.size > 150 * 1024 * 1024) return null;
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
