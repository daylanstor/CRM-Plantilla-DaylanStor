// Bot de Telegram: te avisa cuando un cliente de provincia manda su captura de Yape y te deja, con botones,
// confirmar si llegó, y luego escribir la guía (o la clave del saldo), revisar el mensaje y enviarlo al cliente.
// Solo responde a chats vinculados desde Configuración. Cada acción usa los mismos pasos que el CRM (province-steps).
import crypto from "node:crypto";
import { db } from "@/lib/database";
import { canAccessConversation, type SessionUser } from "@/lib/auth";
import { markProofNotReceived, previewProvinceMessage, runProvinceStep } from "@/lib/province-steps";
import { downloadInboundMedia } from "@/lib/ycloud-media";
import { cleanReply, packCallback, parseCallback, parseStartCode, proofCaption } from "@/lib/telegram-rules";
import { limaDate } from "@/lib/lima-time";
import { openSecret, sealSecret } from "@/lib/wa-lines";

type Button = { text: string; callback_data?: string; url?: string };
const keyboard = (rows: Button[][]) => ({ inline_keyboard: rows });

// Token del bot: el de EasyPanel (TELEGRAM_BOT_TOKEN) o el que se pegó en Configuración (guardado cifrado). 30 s en memoria.
let tokenCache: { at: number; token: string | null; bot: string | null } | null = null;
async function botToken() {
  if (process.env.TELEGRAM_BOT_TOKEN) return process.env.TELEGRAM_BOT_TOKEN;
  if (tokenCache && Date.now() - tokenCache.at < 30_000) return tokenCache.token;
  let token: string | null = null, bot: string | null = null;
  try {
    const [row] = await db()`SELECT bot_token_enc AS "enc", bot_username AS "bot" FROM telegram_config WHERE id=1`;
    token = row?.enc ? openSecret(String(row.enc)) : null; bot = row?.bot ? String(row.bot) : null;
  } catch { /* columna aún no creada */ }
  tokenCache = { at: Date.now(), token, bot };
  return token;
}
export async function telegramReady() { return Boolean(await botToken()); }
export async function telegramBotName() { await botToken(); return tokenCache?.bot ?? null; }

/** Valida el token con Telegram (getMe) y lo guarda cifrado. Devuelve el @usuario del bot. */
export async function saveBotToken(raw: string) {
  const token = raw.trim();
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Error("Ese no parece un token de BotFather. Debe verse así: 123456789:AAH… (cópialo completo).");
  const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(15000) });
  const data = await response.json().catch(() => null) as { ok?: boolean; result?: { username?: string } } | null;
  if (!data?.ok || !data.result?.username) throw new Error("Telegram no aceptó ese token. Cópialo de nuevo desde @BotFather.");
  await db()`INSERT INTO telegram_config(id, bot_token_enc, bot_username) VALUES (1, ${sealSecret(token)}, ${data.result.username})
    ON CONFLICT (id) DO UPDATE SET bot_token_enc=EXCLUDED.bot_token_enc, bot_username=EXCLUDED.bot_username, updated_at=now()`;
  tokenCache = null;
  return data.result.username;
}
/** Clave que Telegram manda en cada aviso al webhook; sale de AUTH_SECRET (no hay que configurar nada más). */
export function webhookSecret() {
  return crypto.createHmac("sha256", process.env.AUTH_SECRET ?? "").update("telegram-webhook").digest("hex").slice(0, 48);
}

export async function tg<T = any>(method: string, payload: Record<string, unknown> | FormData): Promise<T> {
  const token = await botToken();
  if (!token) throw new Error("Falta el token del bot de Telegram (Configuración → Telegram).");
  const isForm = payload instanceof FormData;
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", body: isForm ? payload : JSON.stringify(payload),
    headers: isForm ? undefined : { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000),
  });
  const data = await response.json().catch(() => null) as { ok?: boolean; result?: T; description?: string } | null;
  if (!data?.ok) throw new Error(`Telegram: ${String(data?.description ?? response.status).slice(0, 160)}`);
  return data.result as T;
}

let savedUrl = "";
async function loadCrmUrl() {
  const [row] = await db()`SELECT crm_url AS url FROM telegram_config WHERE id=1`.catch(() => []);
  savedUrl = String(row?.url ?? process.env.CRM_PUBLIC_URL ?? "").replace(/\/$/, "");
}
const crmUrl = () => savedUrl;
const chatButton = (conversationId: string): Button[] => crmUrl() ? [{ text: "💬 Abrir chat en el CRM", url: `${crmUrl()}/?conversation=${conversationId}` }] : [];

// Avisos solo a administradores y al asesor asignado a esa conversación (los asesores no ven chats ajenos).
async function linkedChats(conversationId: string) {
  return await db()`SELECT l.chat_id::text AS "chatId" FROM telegram_links l JOIN users u ON u.id=l.user_id
    WHERE u.active=true AND (u.role='ADMIN' OR u.id=(SELECT assigned_user_id FROM conversations WHERE id=${conversationId}))`;
}
async function userForChat(chatId: number | string): Promise<SessionUser | null> {
  const [row] = await db()`SELECT u.id::text AS id, u.email, u.display_name AS name, u.role FROM telegram_links l JOIN users u ON u.id=l.user_id
    WHERE l.chat_id=${String(chatId)} AND u.active=true LIMIT 1`;
  return row ? { id: String(row.id), email: String(row.email), name: String(row.name), role: row.role === "ADMIN" ? "ADMIN" : "ADVISOR" } : null;
}

async function loadOrder(orderId: string) {
  const [o] = await db()`SELECT o.id::text AS id, o.conversation_id::text AS "conversationId", o.customer_name AS "customerName", o.items,
      o.total_pen::float AS total, COALESCE(o.advance_pen,0)::float AS advance, o.delivery_address AS address, o.arrived_at AS "arrivedAt",
      o.advance_paid_at AS "advancePaidAt", o.shipped_at AS "shippedAt", ct.whatsapp_phone AS phone
    FROM sales_orders o JOIN conversations c ON c.id=o.conversation_id JOIN contacts ct ON ct.id=c.contact_id
    WHERE o.id=${orderId} AND o.payment_method='ADELANTO_YAPE' LIMIT 1`;
  return o ?? null;
}

/** Llamar cuando un cliente de provincia manda su captura. Envía la foto con botones a cada chat vinculado. Nunca lanza. */
export async function notifyPaymentProof(conversationId: string) {
  try {
    if (!(await telegramReady())) return;
    const chats = await linkedChats(conversationId);
    if (!chats.length) return;
    await loadCrmUrl();
    const [order] = await db()`SELECT id::text AS id FROM sales_orders WHERE conversation_id=${conversationId} AND status='PENDING'
      AND payment_method='ADELANTO_YAPE' AND advance_proof_at IS NOT NULL ORDER BY advance_proof_at DESC LIMIT 1`;
    if (!order) return;
    const o = await loadOrder(String(order.id));
    if (!o) return;
    const balanceStage = Boolean(o.arrivedAt);
    const items = Array.isArray(o.items) ? o.items as { name?: string; quantity?: number }[] : [];
    const caption = proofCaption({ customerName: String(o.customerName ?? ""), phone: String(o.phone ?? ""), totalPen: Number(o.total), advancePen: Number(o.advance),
      products: items.map((i) => `${i.quantity ?? 1} × ${String(i.name ?? "").slice(0, 60)}`).join(", ") || "Pedido",
      agency: String(o.address ?? "").replace(/^Agencia Shalom\s*/i, ""), balanceStage });
    const buttons = balanceStage
      ? [[{ text: "✅ Llegó el saldo · enviar clave", callback_data: packCallback("b", o.id) }], [{ text: "❌ No llegó", callback_data: packCallback("n", o.id) }], chatButton(o.conversationId)]
      : [[{ text: "✅ Llegó · despacho hoy", callback_data: packCallback("v", o.id) }, { text: "✅ Llegó · mañana", callback_data: packCallback("w", o.id) }],
        [{ text: "❌ No llegó", callback_data: packCallback("n", o.id) }], chatButton(o.conversationId)];
    const [image] = await db()`SELECT id::text AS id FROM messages WHERE conversation_id=${conversationId} AND direction='INBOUND' AND content_type='image'
      ORDER BY created_at DESC LIMIT 1`;
    const media = image ? await downloadInboundMedia(String(image.id)) : null;
    for (const chat of chats) {
      try {
        if (media && !("error" in media)) {
          const form = new FormData();
          form.set("chat_id", String(chat.chatId)); form.set("caption", caption); form.set("parse_mode", "HTML");
          form.set("reply_markup", JSON.stringify(keyboard(buttons.filter((r) => r.length))));
          form.set("photo", new Blob([media.bytes], { type: media.mimeType }), "captura.jpg");
          await tg("sendPhoto", form);
        } else {
          await tg("sendMessage", { chat_id: chat.chatId, text: `${caption}\n\n(No se pudo adjuntar la foto: mírala en el CRM.)`, parse_mode: "HTML", reply_markup: keyboard(buttons.filter((r) => r.length)) });
        }
      } catch (error) { console.error("[telegram] aviso fallido:", error instanceof Error ? error.message.slice(0, 200) : "error"); }
    }
  } catch (error) { console.error("[telegram] aviso fallido:", error instanceof Error ? error.message.slice(0, 200) : "error"); }
}

// ── Webhook ──
type Update = {
  message?: { chat: { id: number; type: string }; from?: { first_name?: string; username?: string }; text?: string };
  callback_query?: { id: string; data?: string; from?: { first_name?: string }; message?: { chat: { id: number }; message_id: number; caption?: string; text?: string } };
};

const say = (chatId: number, text: string, extra: Record<string, unknown> = {}) => tg("sendMessage", { chat_id: chatId, text, ...extra });

async function closeMessage(cb: NonNullable<Update["callback_query"]>, status: string, rows: Button[][] = []) {
  const m = cb.message; if (!m) return;
  const markup = keyboard(rows.filter((r) => r.length));
  const base = m.caption ?? m.text ?? "";
  const method = m.caption !== undefined ? "editMessageCaption" : "editMessageText";
  const field = m.caption !== undefined ? "caption" : "text";
  await tg(method, { chat_id: m.chat.id, message_id: m.message_id, [field]: `${base}\n\n${status}`.slice(0, 1000), reply_markup: markup }).catch(() => {});
}

async function askSend(chatId: number, user: SessionUser, orderId: string, action: "advance" | "paid", value: string) {
  const preview = await previewProvinceMessage(orderId, action, value);
  if ("error" in preview) return say(chatId, `⚠️ ${preview.error}`);
  await db()`INSERT INTO telegram_pending(chat_id, order_id, action, value) VALUES (${String(chatId)}, ${orderId}, ${action}, ${value})
    ON CONFLICT (chat_id) DO UPDATE SET order_id=EXCLUDED.order_id, action=EXCLUDED.action, value=EXCLUDED.value, updated_at=now()`;
  return say(chatId, `Así le llegará a ${preview.customerName || "el cliente"} por WhatsApp:\n\n${preview.text}`, {
    reply_markup: keyboard([[{ text: "📤 Enviar al cliente", callback_data: packCallback("s", orderId) }, { text: "Cancelar", callback_data: packCallback("x", orderId) }]]) });
}

async function sendPending(chatId: number, user: SessionUser, orderId: string, confirmCost: boolean) {
  const [pending] = await db()`SELECT action, value FROM telegram_pending WHERE chat_id=${String(chatId)} AND order_id=${orderId} AND value IS NOT NULL LIMIT 1`;
  if (!pending) return say(chatId, "Ya no hay nada pendiente para este pedido.");
  const o = await loadOrder(orderId);
  if (!o || !await canAccessConversation(user, o.conversationId)) return say(chatId, "No tienes acceso a este pedido.");
  const action = String(pending.action) as "advance" | "paid";
  const body = action === "advance" ? { action, tracking: pending.value, confirmCost } : { action, pin: pending.value, confirmCost };
  const result = await runProvinceStep(user, o.conversationId, orderId, body);
  if (result.status === 409 && result.body.costWarning) {
    return say(chatId, `⚠️ ${result.body.costWarning}`, { reply_markup: keyboard([[{ text: "Enviar igual (tiene costo)", callback_data: packCallback("c", orderId) }, { text: "Cancelar", callback_data: packCallback("x", orderId) }]]) });
  }
  if (result.status !== 200) return say(chatId, `⚠️ ${result.body.error ?? "No se pudo enviar."}`);
  await db()`DELETE FROM telegram_pending WHERE chat_id=${String(chatId)}`;
  return say(chatId, action === "advance" ? `✅ Guía enviada a ${o.customerName ?? "el cliente"}. El pedido pasó a "En camino".` : `✅ Clave enviada a ${o.customerName ?? "el cliente"}. Pedido pagado.`,
    { reply_markup: keyboard([chatButton(o.conversationId)].filter((r) => r.length)) });
}

export async function handleTelegramUpdate(update: Update) {
  await loadCrmUrl();
  // Botones
  const cb = update.callback_query;
  if (cb) {
    const chatId = cb.message?.chat.id;
    const parsed = parseCallback(cb.data);
    const user = chatId ? await userForChat(chatId) : null;
    await tg("answerCallbackQuery", { callback_query_id: cb.id }).catch(() => {});
    if (!chatId || !parsed || !user) return;
    const { action, orderId } = parsed;
    const o = await loadOrder(orderId);
    if (!o || !await canAccessConversation(user, o.conversationId)) return say(chatId, "No tienes acceso a este pedido.");
    if (action === "v" || action === "w") {
      const dispatchDate = action === "v" ? limaDate() : limaDate(Date.now() + 86_400_000);
      const result = await runProvinceStep(user, o.conversationId, orderId, { action: "validate", dispatchDate });
      if (result.status !== 200) return closeMessage(cb, `⚠️ ${result.body.error ?? "No se pudo validar."}`);
      const [, m, d] = dispatchDate.split("-");
      return closeMessage(cb, `✅ Adelanto validado por ${user.name} · despacho ${d}/${m}. Cuando tengas la guía de Shalom, toca 📦.`,
        [[{ text: "📦 Escribir la guía", callback_data: packCallback("g", orderId) }], chatButton(o.conversationId)]);
    }
    if (action === "n") {
      const result = await markProofNotReceived(user, orderId);
      return closeMessage(cb, result.status === 200 ? `❌ Marcado como NO recibido por ${user.name}. Al cliente no se le escribió nada.` : `⚠️ ${result.body.error}`,
        [chatButton(o.conversationId)]);
    }
    if (action === "g" || action === "b") {
      const kind = action === "g" ? "advance" : "paid";
      await db()`INSERT INTO telegram_pending(chat_id, order_id, action, value) VALUES (${String(chatId)}, ${orderId}, ${kind}, NULL)
        ON CONFLICT (chat_id) DO UPDATE SET order_id=EXCLUDED.order_id, action=EXCLUDED.action, value=NULL, updated_at=now()`;
      return say(chatId, kind === "advance" ? `✍️ Escribe el N.° de orden (guía) de Shalom de ${o.customerName ?? "este pedido"}:` : `✍️ Escribe la clave de retiro de 4 dígitos para ${o.customerName ?? "este pedido"}:`,
        { reply_markup: { force_reply: true, input_field_placeholder: kind === "advance" ? "N.° de orden" : "4 dígitos" } });
    }
    if (action === "s" || action === "c") return sendPending(chatId, user, orderId, action === "c");
    if (action === "x") { await db()`DELETE FROM telegram_pending WHERE chat_id=${String(chatId)}`; return say(chatId, "Cancelado. No se envió nada."); }
    return;
  }

  // Mensajes de texto
  const message = update.message;
  if (!message || message.chat.type !== "private") return;
  const chatId = message.chat.id;
  const code = parseStartCode(message.text);
  if (code) {
    const [row] = await db()`UPDATE telegram_link_codes SET used_at=now() WHERE code=${code} AND used_at IS NULL AND expires_at>now() RETURNING user_id::text AS "userId"`;
    if (!row) return say(chatId, "Este enlace ya se usó o venció. Genera uno nuevo en el CRM → Configuración → Telegram.");
    await db()`INSERT INTO telegram_links(chat_id, user_id, telegram_name) VALUES (${String(chatId)}, ${row.userId}, ${message.from?.first_name ?? message.from?.username ?? null})
      ON CONFLICT (chat_id) DO UPDATE SET user_id=EXCLUDED.user_id, telegram_name=EXCLUDED.telegram_name`;
    return say(chatId, "✅ Listo, Telegram quedó conectado a tu CRM.\n\nCuando un cliente de provincia mande su captura de Yape, te llegará aquí con botones para confirmar si llegó y luego enviarle la guía.");
  }
  const user = await userForChat(chatId);
  if (!user) return say(chatId, "Este bot es privado. Conéctalo desde el CRM → Configuración → Telegram.");
  const [pending] = await db()`SELECT order_id::text AS "orderId", action FROM telegram_pending WHERE chat_id=${String(chatId)} AND value IS NULL
    AND updated_at > now() - interval '2 hours' LIMIT 1`;
  if (!pending) return say(chatId, "No estoy esperando ningún dato. Cuando llegue una captura de Yape te aviso aquí 👌");
  const action = String(pending.action) as "advance" | "paid";
  const clean = cleanReply(action, message.text);
  if ("error" in clean) return say(chatId, `⚠️ ${clean.error}`, { reply_markup: { force_reply: true } });
  return askSend(chatId, user, String(pending.orderId), action, clean.value);
}

/** Configura el webhook en Telegram y crea un enlace de un solo uso (30 min) para vincular el chat de `userId`. */
export async function createLinkFor(userId: string, publicUrl: string) {
  await db()`INSERT INTO telegram_config(id, crm_url) VALUES (1, ${publicUrl.replace(/\/$/, "")}) ON CONFLICT (id) DO UPDATE SET crm_url=EXCLUDED.crm_url, updated_at=now()`;
  await tg("setWebhook", { url: `${publicUrl.replace(/\/$/, "")}/api/telegram/webhook`, secret_token: webhookSecret(), allowed_updates: ["message", "callback_query"], drop_pending_updates: true });
  const me = await tg<{ username: string }>("getMe", {});
  const code = crypto.randomBytes(12).toString("hex");
  await db()`INSERT INTO telegram_link_codes(code, user_id, expires_at) VALUES (${code}, ${userId}, now() + interval '30 minutes')`;
  return { url: `https://t.me/${me.username}?start=${code}`, botName: me.username };
}
