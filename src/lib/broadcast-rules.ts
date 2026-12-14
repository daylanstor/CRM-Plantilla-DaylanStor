// Reglas puras de Difusiones (WhatsApp masivo). Sin base de datos: se prueban en tests/broadcast-rules.test.mjs.

export const LEAD_LEVELS: Record<string, string> = {
  NEW: "Nuevo", INTERESTED: "Interesado", POTENTIAL: "Potencial", HOT: "Caliente",
  PAYMENT_PENDING: "Por pagar", WON: "Compró", LOST: "Perdido",
};
export const OPT_OUT_TAG = "No escribir";
export const MAX_RECIPIENTS = 1000;

export type Audience = {
  levels: string[];
  tag: string | null;
  product: string | null;
  bought: "ANY" | "YES" | "NO";
  coverage: "ALL" | "LIMA" | "PROVINCIA";
  activeDays: number;
  skipRecentDays: number;
};

export type BroadcastInput = {
  name: string;
  mode: "FREE" | "TEMPLATE";
  message: string;
  mediaUrl: string | null;
  templateName: string | null;
  templateLanguage: string | null;
  templateImage: string | null;
  templateParam: "NONE" | "NOMBRE" | "PRODUCTO";
  audience: Audience;
};

const text = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
const int = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
const httpsUrl = (value: unknown) => {
  const url = text(value, 600);
  if (!url) return null;
  if (url.startsWith("/products/")) return url;
  return /^https:\/\/[^\s]+$/i.test(url) ? url : undefined;
};

export function parseAudience(raw: any): Audience {
  const levels = Array.isArray(raw?.levels) ? raw.levels.filter((l: unknown) => typeof l === "string" && l in LEAD_LEVELS) : [];
  return {
    levels: [...new Set<string>(levels)],
    tag: text(raw?.tag, 80) || null,
    product: text(raw?.product, 200) || null,
    bought: raw?.bought === "YES" || raw?.bought === "NO" ? raw.bought : "ANY",
    coverage: raw?.coverage === "LIMA" || raw?.coverage === "PROVINCIA" ? raw.coverage : "ALL",
    activeDays: int(raw?.activeDays, 1, 365, 30),
    skipRecentDays: int(raw?.skipRecentDays, 0, 60, 7),
  };
}

// Devuelve la difusión lista o un texto con lo que falta.
export function parseBroadcast(raw: any): BroadcastInput | string {
  const name = text(raw?.name, 80);
  if (!name) return "Ponle un nombre a la difusión (solo lo ves tú).";
  const mode = raw?.mode === "TEMPLATE" ? "TEMPLATE" : "FREE";
  const audience = parseAudience(raw?.audience);
  if (mode === "FREE") {
    const message = text(raw?.message, 1000);
    if (message.length < 3) return "Escribe el mensaje.";
    const mediaUrl = httpsUrl(raw?.mediaUrl);
    if (mediaUrl === undefined) return "La foto o video debe ser un enlace https:// o de /products/.";
    return { name, mode, message, mediaUrl, templateName: null, templateLanguage: null, templateImage: null, templateParam: "NONE", audience };
  }
  const templateName = text(raw?.templateName, 120).toLowerCase();
  if (!/^[a-z0-9_]{2,120}$/.test(templateName)) return "Escribe el nombre exacto de la plantilla aprobada (minúsculas y guion bajo).";
  const templateLanguage = text(raw?.templateLanguage, 10) || "es";
  if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(templateLanguage)) return "Idioma de la plantilla no válido (ej.: es o es_PE).";
  const templateImage = httpsUrl(raw?.templateImage);
  if (templateImage === undefined) return "La imagen de la plantilla debe ser un enlace https:// o de /products/.";
  const param = raw?.templateParam === "NOMBRE" || raw?.templateParam === "PRODUCTO" ? raw.templateParam : "NONE";
  return { name, mode, message: text(raw?.message, 1000), mediaUrl: null, templateName, templateLanguage, templateImage, templateParam: param, audience };
}

// Costo estimado en dólares (Meta cobra en USD). Sin precio conocido no se estima.
export function estimateCost(paid: number, priceUsd: number | null) {
  if (!priceUsd || priceUsd <= 0 || paid <= 0) return 0;
  return Math.round(paid * priceUsd * 100) / 100;
}

export function audienceSummary(a: Audience) {
  const parts: string[] = [];
  parts.push(a.levels.length ? a.levels.map((l) => LEAD_LEVELS[l]).join(", ") : "todas las etapas");
  if (a.bought === "YES") parts.push("que ya compraron");
  if (a.bought === "NO") parts.push("que no compraron");
  if (a.coverage === "LIMA") parts.push("de Lima");
  if (a.coverage === "PROVINCIA") parts.push("de provincia");
  if (a.tag) parts.push(`etiqueta “${a.tag}”`);
  if (a.product) parts.push(`interesados en ${a.product}`);
  parts.push(`escribieron en los últimos ${a.activeDays} días`);
  if (a.skipRecentDays) parts.push(`sin difusión en ${a.skipRecentDays} días`);
  return parts.join(" · ");
}

// Enlace de pedido por WhatsApp para la tienda (wa.me solo acepta dígitos).
export function whatsappOrderLink(phone: string, greeting: string, product: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return null;
  const message = (greeting || "Hola, quiero el {producto}").replace(/\{producto\}/g, product).slice(0, 400);
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
