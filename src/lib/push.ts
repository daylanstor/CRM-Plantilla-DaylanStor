// Notificaciones push al celular (la app instalada desde el navegador). Avisa de chats nuevos, pedidos y pedidos de asesor.
// Las claves VAPID se crean solas en la base la primera vez; nunca se muestran.
import webpush from "web-push";
import { db } from "@/lib/database";

export type PushKind = "CHAT" | "MESSAGE" | "ORDER" | "ADVISOR" | "PAYMENT" | "TEST";
type Payload = { title: string; body: string; url?: string; tag?: string };

let keys: { publicKey: string; privateKey: string } | null = null;
async function vapid() {
  if (keys) return keys;
  const rows = await db()`SELECT public_key AS "publicKey", private_key AS "privateKey" FROM push_keys WHERE id=1`;
  if (rows.length) keys = { publicKey: String(rows[0].publicKey), privateKey: String(rows[0].privateKey) };
  else {
    const fresh = webpush.generateVAPIDKeys();
    await db()`INSERT INTO push_keys (id, public_key, private_key) VALUES (1, ${fresh.publicKey}, ${fresh.privateKey}) ON CONFLICT (id) DO NOTHING`;
    const again = await db()`SELECT public_key AS "publicKey", private_key AS "privateKey" FROM push_keys WHERE id=1`;
    keys = { publicKey: String(again[0].publicKey), privateKey: String(again[0].privateKey) };
  }
  return keys;
}
export async function pushPublicKey() { return (await vapid()).publicKey; }

/**
 * Envía a los celulares suscritos. Los administradores reciben todo; un asesor solo lo de sus chats asignados.
 * Nunca lanza error (una notificación que falla no debe romper el chat ni el pedido).
 */
export async function sendPush(kind: PushKind, payload: Payload, opts: { conversationId?: string | null; userId?: string } = {}) {
  try {
    const { publicKey, privateKey } = await vapid();
    const conv = opts.conversationId ?? null;
    const subs = await db()`SELECT s.id::text AS id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN users u ON u.id = s.user_id
      WHERE (${opts.userId ?? null}::uuid IS NULL OR s.user_id = ${opts.userId ?? null}::uuid)
        AND (${opts.userId ?? null}::uuid IS NOT NULL OR u.role = 'ADMIN'
          OR (${conv}::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM conversations c WHERE c.id = ${conv}::uuid AND c.assigned_user_id = u.id)))`;
    if (!subs.length) return 0;
    const body = JSON.stringify({ ...payload, kind, url: payload.url ?? (conv ? `/?conversation=${conv}` : "/") });
    let sent = 0;
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: String(s.endpoint), keys: { p256dh: String(s.p256dh), auth: String(s.auth) } }, body,
          { vapidDetails: { subject: "https://crm.local/privacidad", publicKey, privateKey }, TTL: 3600, urgency: kind === "TEST" ? "normal" : "high" });
        sent++; await db()`UPDATE push_subscriptions SET last_ok_at=now() WHERE id=${String(s.id)}::uuid`;
      } catch (e) {
        const code = (e as { statusCode?: number })?.statusCode;
        if (code === 404 || code === 410) await db()`DELETE FROM push_subscriptions WHERE id=${String(s.id)}::uuid`; // el celular ya no la usa
      }
    }));
    return sent;
  } catch { return 0; }
}

/** Versión "dispara y olvida" para usar dentro del flujo de chats y pedidos. {cliente} en el título se cambia por el nombre o número. */
export function notify(kind: PushKind, payload: Payload, conversationId?: string | null) {
  void (async () => {
    let who = "Cliente";
    if (conversationId && payload.title.includes("{cliente}")) {
      const rows = await db()`SELECT COALESCE(NULLIF(ct.display_name, ''), ct.whatsapp_phone) AS who FROM conversations c JOIN contacts ct ON ct.id = c.contact_id WHERE c.id = ${conversationId}::uuid`.catch(() => []);
      who = String(rows[0]?.who ?? who).slice(0, 40);
    }
    await sendPush(kind, { ...payload, title: payload.title.replace("{cliente}", who), body: payload.body.slice(0, 160),
      tag: payload.tag ?? (conversationId ? `${kind}-${conversationId}` : undefined) }, { conversationId });
  })().catch(() => 0);
}
