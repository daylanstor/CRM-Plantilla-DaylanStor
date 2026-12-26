// Conectar TikTok desde el CRM: el dueño pega el App ID y el Secret de su app (o los pone en EasyPanel),
// toca "Conectar TikTok", autoriza en TikTok y el CRM guarda el token cifrado. Nadie copia tokens a mano.
import crypto from "node:crypto";
import { db } from "@/lib/database";
import { openSecret, sealSecret } from "@/lib/wa-lines";
import { authUrl, pickAdvertiser, tiktokErrorText } from "@/lib/tiktok-rules";

const STATE_MINUTES = 15;
export const callbackUrl = () => `${(process.env.APP_BASE_URL ?? "").replace(/\/+$/, "")}/api/tiktok/callback`;

type Saved = { appId: string | null; secret: string | null; token: string | null; advertiserIds: string[]; advertiserId: string | null; connectedAt: string | null; connectedBy: string | null };
let cache: { at: number; value: Saved } | null = null;
export function forgetTikTokAuth() { cache = null; }

async function saved(): Promise<Saved> {
  if (cache && Date.now() - cache.at < 30_000) return cache.value;
  let value: Saved = { appId: null, secret: null, token: null, advertiserIds: [], advertiserId: null, connectedAt: null, connectedBy: null };
  try {
    const [row] = await db()`SELECT app_id, app_secret_enc, token_enc, advertiser_ids, advertiser_id, connected_at, connected_by FROM tiktok_auth WHERE id = 1`;
    if (row) value = {
      appId: row.app_id ? String(row.app_id) : null,
      secret: row.app_secret_enc ? openSecret(String(row.app_secret_enc)) : null,
      token: row.token_enc ? openSecret(String(row.token_enc)) : null,
      advertiserIds: Array.isArray(row.advertiser_ids) ? row.advertiser_ids.map(String) : [],
      advertiserId: row.advertiser_id ? String(row.advertiser_id) : null,
      connectedAt: row.connected_at ? new Date(row.connected_at).toISOString() : null, connectedBy: row.connected_by ? String(row.connected_by) : null,
    };
  } catch { /* tabla aún no creada */ }
  cache = { at: Date.now(), value };
  return value;
}

/** App de TikTok: la de EasyPanel (TIKTOK_APP_ID / TIKTOK_APP_SECRET) o la guardada en el CRM. */
async function app() {
  const envId = (process.env.TIKTOK_APP_ID ?? "").trim(), envSecret = (process.env.TIKTOK_APP_SECRET ?? "").trim();
  if (envId && envSecret) return { appId: envId, secret: envSecret, fromEnv: true };
  const s = await saved();
  return s.appId && s.secret ? { appId: s.appId, secret: s.secret, fromEnv: false } : null;
}

/** Token y cuenta guardados al conectar (los de EasyPanel, si están, mandan sobre estos). */
export async function savedTikTokToken() {
  const s = await saved();
  return s.token ? { token: s.token, advertiserId: s.advertiserId } : null;
}

/** Lo que la pantalla necesita saber (sin secretos). */
export async function tiktokConnectStatus() {
  const s = await saved(), a = await app();
  const envToken = !!(process.env.TIKTOK_ACCESS_TOKEN ?? "").trim();
  return { appReady: !!a, appFromEnv: !!a?.fromEnv, appId: a?.appId ?? null, connected: envToken || !!s.token, via: envToken ? "easypanel" : s.token ? "crm" : null,
    advertiserIds: s.advertiserIds, advertiserId: s.advertiserId, connectedAt: s.connectedAt, connectedBy: s.connectedBy, redirectUrl: callbackUrl(), baseUrlMissing: !process.env.APP_BASE_URL };
}

export async function saveTikTokApp(appId: string, secret: string) {
  await db()`INSERT INTO tiktok_auth (id, app_id, app_secret_enc) VALUES (1, ${appId}, ${sealSecret(secret)})
    ON CONFLICT (id) DO UPDATE SET app_id = EXCLUDED.app_id, app_secret_enc = EXCLUDED.app_secret_enc, updated_at = now()`;
  forgetTikTokAuth();
}

/** Enlace a TikTok para autorizar la cuenta publicitaria, con una llave de un solo uso. */
export async function tiktokConnectUrl(actor: string) {
  const a = await app();
  if (!a) throw new Error("Primero pega el App ID y el Secret de tu app de TikTok.");
  if (!process.env.APP_BASE_URL) throw new Error("Falta APP_BASE_URL en EasyPanel (la dirección pública del CRM).");
  const state = crypto.randomBytes(24).toString("hex");
  await db()`DELETE FROM tiktok_oauth_states WHERE created_at < now() - make_interval(mins => ${STATE_MINUTES})`;
  await db()`INSERT INTO tiktok_oauth_states (state, created_by) VALUES (${state}, ${actor})`;
  return authUrl(a.appId, state, callbackUrl());
}

/** Vuelta desde TikTok: revisa la llave, cambia el código por el token y lo guarda cifrado. */
export async function finishTikTokConnect(authCode: string, state: string) {
  if (!/^[A-Za-z0-9_-]{8,512}$/.test(authCode) || !/^[0-9a-f]{48}$/.test(state)) throw new Error("La respuesta de TikTok no es válida. Vuelve a tocar “Conectar TikTok”.");
  const [claimed] = await db()`DELETE FROM tiktok_oauth_states WHERE state = ${state} AND created_at > now() - make_interval(mins => ${STATE_MINUTES}) RETURNING created_by`;
  if (!claimed) throw new Error("El enlace venció o ya se usó. Vuelve a tocar “Conectar TikTok”.");
  const a = await app();
  if (!a) throw new Error("Falta el App ID y el Secret de tu app de TikTok.");
  const response = await fetch("https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ app_id: a.appId, secret: a.secret, auth_code: authCode }), signal: AbortSignal.timeout(30_000) });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.code !== 0 || !payload.data?.access_token) throw new Error(tiktokErrorText(payload, response.status));
  const ids = (Array.isArray(payload.data.advertiser_ids) ? payload.data.advertiser_ids : []).map(String);
  const before = await saved();
  const advertiserId = pickAdvertiser(ids, before.advertiserId, (process.env.TIKTOK_ADVERTISER_ID ?? "").trim() || null);
  await db()`INSERT INTO tiktok_auth (id, token_enc, advertiser_ids, advertiser_id, connected_at, connected_by) VALUES (1, ${sealSecret(String(payload.data.access_token))}, ${JSON.stringify(ids)}::text::jsonb, ${advertiserId}, now(), ${claimed.created_by})
    ON CONFLICT (id) DO UPDATE SET token_enc = EXCLUDED.token_enc, advertiser_ids = EXCLUDED.advertiser_ids, advertiser_id = EXCLUDED.advertiser_id, connected_at = now(), connected_by = EXCLUDED.connected_by, updated_at = now()`;
  forgetTikTokAuth();
  return { advertiserIds: ids, advertiserId, actor: String(claimed.created_by ?? "") };
}

export async function chooseTikTokAdvertiser(id: string) {
  const s = await saved();
  if (!s.advertiserIds.includes(id)) throw new Error("Esa cuenta publicitaria no está entre las que autorizaste.");
  await db()`UPDATE tiktok_auth SET advertiser_id = ${id}, updated_at = now() WHERE id = 1`;
  forgetTikTokAuth();
}

export async function disconnectTikTok() {
  await db()`UPDATE tiktok_auth SET token_enc = NULL, advertiser_ids = '[]'::jsonb, advertiser_id = NULL, connected_at = NULL, connected_by = NULL, updated_at = now() WHERE id = 1`;
  forgetTikTokAuth();
}
