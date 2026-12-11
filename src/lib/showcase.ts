// Presentación visual: en los primeros mensajes la IA acompaña su explicación con una foto o el video
// del producto (uno por mensaje, sin repetir), para que el cliente no reciba solo texto.
// Orden: foto principal → video → fotos de seguimiento → imagen de colores. Si el cliente menciona un color
// y hay una foto de ese color, va esa primero. Regla pura: se prueba en tests.

export type ShowcaseProduct = { mediaUrl?: string | null; videoUrl?: string | null; colorsUrl?: string | null; followupImages?: string[] | null };
export type ShowcaseItem = { kind: "image" | "video"; url: string };

export const SHOWCASE_MAX_AI_MESSAGES = 8;
const COLORS = ["rosado", "rosa", "gris", "plomo", "plateado", "blanco", "negro", "azul", "rojo", "verde", "amarillo", "morado", "celeste"];
const strip = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function nextShowcase(input: { product: ShowcaseProduct | null; sentUrls: string[]; customerText: string; aiMessagesSoFar: number; purchaseStage: boolean }): ShowcaseItem | null {
  const { product } = input;
  if (!product || input.purchaseStage || input.aiMessagesSoFar >= SHOWCASE_MAX_AI_MESSAGES) return null;
  const sent = new Set(input.sentUrls.filter(Boolean));
  const followups = (product.followupImages ?? []).map((url) => String(url ?? "").trim()).filter(Boolean);
  const text = strip(input.customerText);
  const color = COLORS.find((name) => new RegExp(`\\b${name}\\b`).test(text));
  const colorPhoto = color ? followups.find((url) => strip(url).includes(color === "rosa" ? "rosad" : color === "plomo" || color === "plateado" ? "gris" : color)) : undefined;
  const sequence: ShowcaseItem[] = [
    ...(colorPhoto ? [{ kind: "image" as const, url: colorPhoto }] : []),
    ...(product.mediaUrl ? [{ kind: "image" as const, url: product.mediaUrl }] : []),
    ...(product.videoUrl ? [{ kind: "video" as const, url: product.videoUrl }] : []),
    ...followups.map((url) => ({ kind: "image" as const, url })),
    ...(product.colorsUrl ? [{ kind: "image" as const, url: product.colorsUrl }] : []),
  ];
  return sequence.find((item) => !sent.has(item.url)) ?? null;
}
