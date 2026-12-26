// Números de WhatsApp del CRM: el principal (variables YCLOUD_* del servidor) y los que se agregan desde
// Configuración, cada uno con la API key de su cuenta de YCloud (guardada cifrada).
// Los envíos salen del número al que el cliente escribió por última vez; los chats viejos, del principal.
import crypto from "node:crypto";
import { db } from "@/lib/database";
import { linePhone, lineTryOrder, pickLine } from "@/lib/wa-lines-rules";

export type WaLine = { id: string | null; phone: string; label: string; apiKey: string; webhookSecret: string | null; main: boolean };

function cipherKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("Falta AUTH_SECRET para cifrar las claves.");
  return crypto.createHash("sha256").update(`wa-lines:${secret}`).digest();
}

export function sealSecret(plain: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", cipherKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

export function openSecret(sealed: string) {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Clave guardada inválida.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", cipherKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

let cache: { at: number; lines: WaLine[] } | null = null;
export function forgetLines() { cache = null; }

export function mainLine(): WaLine | null {
  const phone = linePhone(process.env.YCLOUD_WHATSAPP_NUMBER);
  const apiKey = process.env.YCLOUD_API_KEY;
  return phone && apiKey ? { id: null, phone, label: "Principal", apiKey, webhookSecret: process.env.YCLOUD_WEBHOOK_SECRET || null, main: true } : null;
}

/** Todas las líneas: la principal primero. Se guarda 30 s en memoria. */
export async function listLines(): Promise<WaLine[]> {
  if (cache && Date.now() - cache.at < 30_000) return cache.lines;
  const main = mainLine();
  const lines: WaLine[] = main ? [main] : [];
  try {
    const rows = await db()`SELECT id::text AS id, phone, label, api_key_enc AS "apiKey", webhook_secret_enc AS "secret" FROM whatsapp_lines ORDER BY created_at`;
    for (const row of rows) {
      if (lines.some((line) => line.phone === row.phone)) continue;
      try {
        lines.push({ id: String(row.id), phone: String(row.phone), label: String(row.label), apiKey: openSecret(String(row.apiKey)),
          webhookSecret: row.secret ? openSecret(String(row.secret)) : null, main: false });
      } catch { console.error("[lineas] No se pudo leer la clave de", String(row.label)); }
    }
  } catch { /* Tabla aún no creada: solo la línea principal. */ }
  cache = { at: Date.now(), lines };
  return lines;
}

export async function lineByPhone(phone: unknown) { return pickLine(await listLines(), phone); }

/** Número del negocio de un chat (por id de conversación o por el número / @usuario del cliente). */
async function businessPhoneOf(where: { conversationId?: string; customer?: string }) {
  try {
    if (where.conversationId) {
      const rows = await db()`SELECT business_phone AS "phone" FROM conversations WHERE id=${where.conversationId} LIMIT 1`;
      return rows[0]?.phone ? String(rows[0].phone) : null;
    }
    const customer = String(where.customer ?? "").trim().replace(/^\+/, "");
    if (!customer) return null;
    const rows = await db()`SELECT c.business_phone AS "phone" FROM conversations c JOIN contacts k ON k.id=c.contact_id
      WHERE k.whatsapp_phone=${customer} LIMIT 1`;
    return rows[0]?.phone ? String(rows[0].phone) : null;
  } catch { return null; }
}

/** Línea desde la que se le escribe a un cliente. */
export async function lineForRecipient(customer: string) {
  const lines = await listLines();
  return lines.length > 1 ? pickLine(lines, await businessPhoneOf({ customer })) : lines[0] ?? null;
}

export async function lineForConversation(conversationId: string) {
  const lines = await listLines();
  return lines.length > 1 ? pickLine(lines, await businessPhoneOf({ conversationId })) : lines[0] ?? null;
}

/** Descarga un archivo de YCloud probando la clave de la línea del chat y luego las demás. */
export async function fetchYcloudMedia(url: URL, conversationId?: string | null) {
  const lines = await listLines();
  const prefer = conversationId && lines.length > 1 ? await businessPhoneOf({ conversationId }) : null;
  let last: Response | null = null;
  for (const line of lineTryOrder(lines, prefer)) {
    last = await fetch(url, { headers: { "X-API-Key": line.apiKey }, redirect: "manual", signal: AbortSignal.timeout(15000) });
    if (last.ok) return last;
  }
  return last;
}

/** Línea cuyo secreto valida la firma del webhook (cada cuenta de YCloud firma con el suyo). */
export async function lineForSignature(valid: (secret: string) => boolean) {
  for (const line of await listLines()) if (line.webhookSecret && valid(line.webhookSecret)) return line;
  return null;
}
