// Reglas puras del bot de Telegram (sin red ni base de datos), para poder probarlas.

// Botones: "<letra>|<id del pedido>". Telegram permite hasta 64 bytes.
//  v = llegó el adelanto, despacho hoy · w = llegó, despacho mañana · n = no llegó
//  g = escribir la guía · b = llegó el saldo, escribir la clave · s = enviar al cliente · c = enviar aunque tenga costo · x = cancelar
export type TelegramAction = "v" | "w" | "n" | "g" | "b" | "s" | "c" | "x";
const ACTIONS = new Set(["v", "w", "n", "g", "b", "s", "c", "x"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function packCallback(action: TelegramAction, orderId: string) { return `${action}|${orderId}`; }
export function parseCallback(data: unknown): { action: TelegramAction; orderId: string } | null {
  if (typeof data !== "string") return null;
  const [action, orderId, extra] = data.split("|");
  if (extra !== undefined || !ACTIONS.has(action) || !UUID.test(orderId ?? "")) return null;
  return { action: action as TelegramAction, orderId };
}

/** "/start ABC123" → "ABC123". Códigos de 6 a 32 letras o números. */
export function parseStartCode(text: unknown): string | null {
  const match = typeof text === "string" ? text.trim().match(/^\/start(?:@\w+)?\s+([A-Za-z0-9]{6,32})$/) : null;
  return match ? match[1] : null;
}

const pen = (value: number) => `S/ ${value.toFixed(2)}`;
const escape = (text: string) => text.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));

export type ProofInfo = { customerName: string; phone: string; products: string; totalPen: number; advancePen: number; agency: string; balanceStage: boolean };
/** Texto de la foto que llega a Telegram cuando el cliente manda su captura (HTML de Telegram). */
export function proofCaption(p: ProofInfo) {
  const owed = p.balanceStage ? p.totalPen - p.advancePen : p.advancePen;
  return [
    `📸 <b>${p.balanceStage ? "Captura del SALDO" : "Captura del ADELANTO"}</b>`,
    `👤 ${escape(p.customerName || "Cliente")} · ${escape(p.phone)}`,
    `📦 ${escape(p.products)}`,
    `💰 Debe pagar: <b>${pen(owed)}</b> (total ${pen(p.totalPen)})`,
    `🚚 Shalom ${escape(p.agency)}`,
    "",
    "Revisa tu Yape y confirma 👇",
  ].join("\n");
}

/** Lo que vas a escribir en Telegram (guía o clave) ya validado. */
export function cleanReply(kind: "advance" | "paid", text: unknown): { value: string } | { error: string } {
  const value = typeof text === "string" ? text.trim().replace(/\s+/g, " ") : "";
  if (kind === "paid") return /^\d{4}$/.test(value) ? { value } : { error: "La clave debe tener 4 dígitos. Escríbela otra vez." };
  if (!value || value.length > 40 || value.startsWith("/")) return { error: "Escribe solo el N.° de orden de Shalom (máx. 40 caracteres)." };
  return { value };
}

/** Clave secreta del webhook (Telegram la reenvía en cada aviso): solo letras, números, _ y -. */
export function isValidWebhookSecret(secret: string) { return /^[A-Za-z0-9_-]{1,256}$/.test(secret); }
