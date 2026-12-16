// Reglas puras que corrigen errores vistos en chats reales de anuncios (dic 2026). Sin red ni base de datos.
const norm = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** El modelo a veces devuelve JSON roto ({ "messages": [ texto ], "needsHuman": false }). Nunca debe llegar eso al cliente. */
export function salvageModelText(raw: string): string {
  let text = String(raw ?? "").trim();
  if (!/^\{?\s*"?messages"?\s*:/.test(text.replace(/^```(?:json)?/i, "").trim()) && !/"needsHuman"\s*:/.test(text)) return text;
  text = text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim()
    .replace(/^\{\s*"?messages"?\s*:\s*\[?/, "")
    .replace(/\]?\s*,?\s*"?needsHuman"?\s*:\s*(?:true|false)[\s\S]*$/, "")
    .replace(/\]?\s*\}\s*$/, "")
    .replace(/"?\s*\][\s\S]*$/, "");
  return text.split(/"\s*,\s*"/).map((part) => part.trim().replace(/^"+|"+$/g, "").replace(/\\n/g, "\n").replace(/\\"/g, '"').trim())
    .filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

/** El cliente se echa para atrás: "no voy a poder comprarlo", "ya no lo quiero", "cancela mi pedido". */
export function isCancellation(message: string) {
  const text = norm(message);
  return /\b(no (?:voy a|podre|puedo) (?:poder )?(?:comprar(?:lo|la|los)?|hacer el pedido|pedir(?:lo|la)?|recibir(?:lo|la)?)|ya no (?:lo |la |los )?(?:quiero|deseo|voy a comprar)|cancel(?:a|ar|o|en) (?:mi |el )?pedido|anul(?:a|ar|en) (?:mi |el )?pedido|por ahora no (?:podre|puedo|voy)|mejor (?:ya )?no (?:lo )?(?:compro|pido|quiero)|me arrepenti)\b/.test(text);
}

/** Pide rebaja o precio por cantidad. No es una compra todavía. */
export function wantsDiscount(message: string) {
  const text = norm(message);
  return /\b(rebaja|descuento|cuanto me (?:deja|dejas|dejan|haces)|a cuanto me (?:deja|dejas|dejan)|precio por (?:mayor|cantidad)|por mayor|si (?:compro|llevo) (?:\d+|dos|tres|cuatro|varios))\b/.test(text);
}

const PALETTE = ["black", "white", "rosado", "rosa", "blanco", "plomo", "plateado", "gris", "negro", "azul", "rojo", "verde", "amarillo", "morado", "celeste", "naranja", "dorado", "marron", "lila", "fucsia"];
const SAME: Record<string, string[]> = { negro: ["black"], black: ["negro"], blanco: ["white"], white: ["blanco"], rosa: ["rosado"], rosado: ["rosa"], plomo: ["gris", "plateado"], gris: ["plomo", "plateado"], plateado: ["plomo", "gris"] };
/** Colores que pide el cliente y que el producto NO tiene (según su ficha). Vacío si no menciona colores o si la ficha no los lista. */
export function unofferedColors(message: string, productContent: string) {
  const offered = new Set(PALETTE.filter((c) => new RegExp(`\\b${c}s?\\b`).test(norm(productContent))));
  if (!offered.size) return [];
  const asked = PALETTE.filter((c) => new RegExp(`\\b${c}s?\\b`).test(norm(message)));
  return asked.filter((c) => !offered.has(c) && !(SAME[c] ?? []).some((alt) => offered.has(alt)));
}
export function offeredColors(productContent: string) {
  const text = norm(productContent);
  const found = PALETTE.filter((c) => new RegExp(`\\b${c}s?\\b`).test(text) && !(c === "rosa" && /\brosados?\b/.test(text)));
  // Si la ficha dice "negro (black)", se nombra una sola vez, en español.
  return found.filter((c) => !((c === "black" && found.includes("negro")) || (c === "white" && found.includes("blanco"))));
}

/** El cliente habla de la foto, el video o los colores (para recordarle que ya se lo enviamos). */
export function mentionsMedia(message: string) {
  return /\b(fotos?|imagen(?:es)?|videos?|colores|verlo|verla|ver como|como se ve|reenvia|manda(?:me)?)\b/.test(norm(message));
}

/** Ya se presentó como asistente (de IA, virtual…): no se antepone otra presentación. */
export function hasAssistantIntro(answer: string) {
  return /\basistente (?:de ia|de inteligencia artificial|virtual)\b/.test(norm(answer));
}

/** Elige un cierre que no se haya usado en los últimos mensajes de la IA (para no sonar a robot). */
export function pickClosing(options: string[], recentAiBodies: string[]) {
  const recent = recentAiBodies.map((b) => norm(b));
  const unused = options.find((option) => !recent.some((body) => body.includes(norm(option).slice(0, 28))));
  return unused ?? options[recent.length % options.length];
}
