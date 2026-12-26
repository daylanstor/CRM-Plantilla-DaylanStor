// Reglas puras de los números de WhatsApp del CRM (sin base de datos), para poder probarlas.

export type LineLike = { phone: string; main?: boolean };

/** Solo dígitos: "+51 925-392 227" → "51925392227". */
export function linePhone(value: unknown) {
  return String(value ?? "").replace(/\D/g, "");
}

/** Línea que corresponde a un número del negocio; si no hay o ya no existe, la principal (la primera). */
export function pickLine<T extends LineLike>(lines: T[], phone: unknown): T | null {
  const wanted = linePhone(phone);
  return (wanted && lines.find((line) => line.phone === wanted)) || lines[0] || null;
}

/** Líneas en orden de intento para descargar un archivo: primero la preferida, luego el resto (sin repetir clave). */
export function lineTryOrder<T extends LineLike & { apiKey: string }>(lines: T[], preferPhone: unknown): T[] {
  const first = pickLine(lines, preferPhone);
  const ordered = first ? [first, ...lines.filter((line) => line !== first)] : lines;
  const seen = new Set<string>();
  return ordered.filter((line) => !seen.has(line.apiKey) && seen.add(line.apiKey));
}

export const LINE_WEBHOOK_EVENTS = ["whatsapp.inbound_message.received", "whatsapp.message.updated", "whatsapp.smb.message.echoes"];

export type YcloudNumber = { phone: string; name: string; status: string; quality: string; wabaId: string | null };

/** Números que devuelve YCloud (GET /v2/whatsapp/phoneNumbers), en forma simple para elegir en pantalla. */
export function toNumberChoices(payload: unknown): YcloudNumber[] {
  const items = Array.isArray((payload as { items?: unknown })?.items) ? (payload as { items: Record<string, unknown>[] }).items : [];
  return items.map((item) => ({
    phone: linePhone(item.phoneNumber),
    name: String(item.verifiedName ?? item.ycloudName ?? item.displayPhoneNumber ?? "").trim(),
    status: String(item.status ?? "UNKNOWN"),
    quality: String(item.qualityRating ?? "UNKNOWN"),
    wabaId: typeof item.wabaId === "string" ? item.wabaId : null,
  })).filter((item) => item.phone.length >= 8);
}

/** Nombre corto para mostrar una línea: "Juguetes · …2227". */
export function lineTag(label: string, phone: string) {
  return `${label.trim() || "WhatsApp"} · …${linePhone(phone).slice(-4)}`;
}

/** Valida lo que se escribe al agregar números. Devuelve el error o null. */
export function validateNewLines(input: { apiKey?: unknown; label?: unknown; phones?: unknown }) {
  const key = String(input.apiKey ?? "").trim();
  if (key.length < 16 || /\s/.test(key)) return "Pega la API key completa de esa cuenta de YCloud.";
  const label = String(input.label ?? "").trim();
  if (!label || label.length > 40) return "Ponle un nombre corto a la línea (por ejemplo: Juguetes).";
  if (!Array.isArray(input.phones) || !input.phones.length || input.phones.some((p) => linePhone(p).length < 8)) return "Elige al menos un número.";
  return null;
}
