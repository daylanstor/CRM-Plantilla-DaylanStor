import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { checkCard, imageSize, parseApp, parseDefaults, parseNewCampaign, TIKTOK_DEFAULTS, TIKTOK_LIMITS, type TikTokDefaults } from "@/lib/tiktok-rules";
import { chooseTikTokAdvertiser, disconnectTikTok, saveTikTokApp, savedTikTokToken, tiktokConnectStatus, tiktokConnectUrl } from "@/lib/tiktok-auth";
import { buildCampaign, listTikTokPosts, tiktokAccountNames, readTemplate, setTikTokStatus, tiktokAccount, tiktokCredentials, uploadCard, uploadTikTokVideo, type TikTokIds } from "@/lib/tiktok-ads";

// Sección TikTok: se suben los videos y la foto; lo demás sale por defecto. Solo administradores.
// Pasos desde la pantalla: start (foto) → video (uno por uno) → finish (crea todo apagado). Activar exige confirmar el presupuesto diario.
export const runtime = "nodejs";
export const maxDuration = 300;

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const uuid = (v: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v ?? "")) ? String(v) : null);
const postThumb = (v: unknown) => (/^https:\/\/[^\s"'<>]{4,1500}$/.test(String(v ?? "")) ? String(v) : null);
const smallJpeg = (v: unknown) => (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(String(v ?? "")) && String(v).length < 60_000 ? String(v) : null);
const audit = (action: string, details: unknown, actor: string) =>
  db()`INSERT INTO crm_audit_log(action,details,actor_name) VALUES (${action},${JSON.stringify(details)}::text::jsonb,${actor})`;

async function guard(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { error: fail("Sesión requerida.", 401) };
  if (user.role !== "ADMIN") return { error: fail("Solo administradores.", 403) };
  return { user };
}
async function loadDefaults(): Promise<TikTokDefaults> {
  const [row] = await db()`SELECT value FROM tiktok_settings WHERE id = 1`;
  const parsed = parseDefaults(row?.value ?? {});
  return parsed.ok ? parsed.value : TIKTOK_DEFAULTS;
}

export async function GET(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const creds = await tiktokCredentials();
  // Videos ya publicados en tu cuenta de TikTok, para elegirlos en vez de subirlos.
  if (request.nextUrl.searchParams.get("posts")) {
    if (!creds.ok) return fail("Falta conectar TikTok: toca “Conectar TikTok” arriba.");
    const cursor = request.nextUrl.searchParams.get("cursor") ?? undefined;
    try { return NextResponse.json(await listTikTokPosts(creds, (await loadDefaults()).templateName, cursor && /^\d{1,20}$/.test(cursor) ? cursor : undefined)); }
    catch (e) { return fail(message(e, "No se pudieron leer tus videos de TikTok."), 502); }
  }
  const [defaults, campaigns] = await Promise.all([
    loadDefaults(),
    db()`SELECT c.id::text AS id, c.name, c.daily_budget::float AS "dailyBudget", c.currency, c.message, c.status, c.error, c.card_thumb AS "cardThumb", c.tt_campaign_id AS "campaignId",
        c.created_at AS "createdAt", (SELECT count(*)::int FROM tiktok_videos v WHERE v.campaign_id = c.id) AS videos,
        (SELECT v.thumb FROM tiktok_videos v WHERE v.campaign_id = c.id AND v.thumb IS NOT NULL ORDER BY v.created_at LIMIT 1) AS thumb
      FROM tiktok_campaigns c ORDER BY c.created_at DESC LIMIT 60`,
  ]);
  let account = null as null | { name: string; currency: string }, connectionError: string | null = null;
  let template = null as null | { name: string; phone: string };
  if (creds.ok) {
    try {
      account = await tiktokAccount(creds);
      const t = await readTemplate(creds, defaults.templateName);
      if (t) template = { name: t.campaignName, phone: String((t.adgroup.phone_info as { phone_number?: string } | undefined)?.phone_number ?? "") };
    } catch (e) { connectionError = message(e, "No se pudo leer TikTok."); }
  }
  const connect = await tiktokConnectStatus();
  let advertisers: { id: string; name: string }[] = connect.advertiserIds.map((id) => ({ id, name: "" }));
  if (connect.via === "crm" && advertisers.length > 1) {
    const saved = await savedTikTokToken();
    if (saved) advertisers = await tiktokAccountNames(saved.token, connect.advertiserIds).catch(() => advertisers);
  }
  return NextResponse.json({ configured: creds.ok, missing: creds.ok ? [] : creds.missing, account, connectionError, template, defaults, limits: TIKTOK_LIMITS, campaigns,
    connect: { ...connect, advertisers } });
}

export async function POST(request: NextRequest) {
  const { user, error } = await guard(request); if (error) return error;
  const isJson = (request.headers.get("content-type") ?? "").includes("application/json");
  const form = isJson ? null : await request.formData().catch(() => null);
  if (!isJson && !form) return fail("Formulario no válido.");
  const body: Record<string, unknown> = isJson ? await request.json().catch(() => ({})) : {};
  form?.forEach((value, key) => { if (typeof value === "string") body[key] = value; });
  const action = String(body.action ?? "");

  if (action === "saveDefaults") {
    const parsed = parseDefaults(body);
    if (!parsed.ok) return fail(parsed.error);
    await db()`INSERT INTO tiktok_settings (id, value) VALUES (1, ${JSON.stringify(parsed.value)}::text::jsonb) ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return NextResponse.json({ ok: true, defaults: parsed.value });
  }

  // Conectar TikTok desde el CRM.
  if (action === "saveApp") {
    const parsed = parseApp(body);
    if (!parsed.ok) return fail(parsed.error);
    await saveTikTokApp(parsed.appId, parsed.secret);
    await audit("TIKTOK_APP_SAVE", { appId: parsed.appId }, user.name);
    return NextResponse.json({ ok: true });
  }
  if (action === "connectUrl") {
    try { return NextResponse.json({ ok: true, url: await tiktokConnectUrl(user.name) }); }
    catch (e) { return fail(message(e, "No se pudo preparar la conexión con TikTok.")); }
  }
  if (action === "chooseAdvertiser") {
    try { await chooseTikTokAdvertiser(String(body.advertiserId ?? "")); } catch (e) { return fail(message(e, "No se pudo cambiar la cuenta.")); }
    await audit("TIKTOK_ADVERTISER_CHOOSE", { advertiserId: String(body.advertiserId ?? "") }, user.name);
    return NextResponse.json({ ok: true });
  }
  if (action === "disconnect") {
    await disconnectTikTok();
    await audit("TIKTOK_DISCONNECT", {}, user.name);
    return NextResponse.json({ ok: true });
  }

  const creds = await tiktokCredentials();
  if (!creds.ok) return fail("Falta conectar TikTok: toca “Conectar TikTok” arriba.");

  // 1) Foto: nace la campaña en el CRM y se sube la tarjeta.
  if (action === "start") {
    const parsed = parseNewCampaign(body, await loadDefaults());
    if (!parsed.ok) return fail(parsed.error);
    const card = form?.get("card");
    if (!(card instanceof File) || !card.size) return fail("Sube la foto del anuncio.");
    if (card.size > TIKTOK_LIMITS.maxCardMb * 1024 * 1024) return fail("La foto pesa más de 2 MB.");
    const bytes = new Uint8Array(await card.arrayBuffer());
    const problem = checkCard(bytes);
    if (problem) return fail(problem);
    try {
      const account = await tiktokAccount(creds);
      const uploaded = await uploadCard(creds, bytes, imageSize(bytes)!.type);
      const requestId = `${Date.now()}${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}`;
      const [row] = await db()`INSERT INTO tiktok_campaigns (name, advertiser_id, daily_budget, currency, message, request_id, card_image_id, card_id, card_thumb, created_by)
        VALUES (${parsed.value.name}, ${creds.advertiserId}, ${parsed.value.dailyBudget}, ${account.currency || null}, ${parsed.value.message}, ${requestId}, ${uploaded.imageId}, ${uploaded.cardId}, ${smallJpeg(body.cardThumb)}, ${user.name})
        RETURNING id::text AS id`;
      return NextResponse.json({ ok: true, id: row.id });
    } catch (e) { return fail(message(e, "No se pudo subir la foto a TikTok."), 502); }
  }

  const id = uuid(body.id);
  const [row] = id ? await db()`SELECT id::text AS id, name, advertiser_id AS "advertiserId", daily_budget::float AS "dailyBudget", message, status, request_id AS "requestId", card_id AS "cardId",
    tt_campaign_id AS c, tt_adgroup_id AS g, tt_ad_id AS a FROM tiktok_campaigns WHERE id = ${id}::uuid` : [];
  if (!row) return fail("Campaña no encontrada.", 404);
  if (row.advertiserId !== creds.advertiserId) return fail("Esta campaña es de otra cuenta publicitaria de TikTok.", 409);

  // 2) Un video por llamada, para no pasar el tiempo límite.
  if (action === "video") {
    if (row.status !== "CREATING" && row.status !== "ERROR") return fail("Esta campaña ya está creada.", 409);
    if (row.a) return fail("El anuncio ya existe en TikTok.", 409);
    const file = form?.get("media");
    if (!(file instanceof File) || !file.size) return fail("Falta el video.");
    if (!file.type.startsWith("video/")) return fail(`“${file.name}” no es un video.`);
    if (file.size > TIKTOK_LIMITS.maxVideoMb * 1024 * 1024) return fail(`“${file.name}” pesa más de ${TIKTOK_LIMITS.maxVideoMb} MB.`);
    const bytes = await file.arrayBuffer();
    const sha = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
    const known = await db()`SELECT sha FROM tiktok_videos WHERE campaign_id = ${row.id}::uuid`;
    if (known.some((v) => v.sha === sha)) return NextResponse.json({ ok: true, repeated: true });
    if (known.length >= TIKTOK_LIMITS.maxVideos) return fail(`Máximo ${TIKTOK_LIMITS.maxVideos} videos por campaña.`);
    try {
      const up = await uploadTikTokVideo(creds, file, bytes);
      await db()`INSERT INTO tiktok_videos (campaign_id, name, sha, video_id, cover_id, thumb) VALUES (${row.id}::uuid, ${file.name.slice(0, 100)}, ${sha}, ${up.videoId}, ${up.coverId}, ${smallJpeg(body.thumb)})
        ON CONFLICT (campaign_id, sha) DO NOTHING`;
      return NextResponse.json({ ok: true });
    } catch (e) { return fail(message(e, "No se pudo subir el video a TikTok."), 502); }
  }

  // 2b) Un video ya publicado en tu cuenta de TikTok (no se sube nada: se usa la publicación).
  if (action === "post") {
    if (row.status !== "CREATING" && row.status !== "ERROR") return fail("Esta campaña ya está creada.", 409);
    if (row.a) return fail("El anuncio ya existe en TikTok.", 409);
    const itemId = String(body.itemId ?? ""), identityId = String(body.identityId ?? "");
    if (!/^\d{5,30}$/.test(itemId) || !/^[\w-]{3,80}$/.test(identityId)) return fail("Video de TikTok no válido.");
    const known = await db()`SELECT sha FROM tiktok_videos WHERE campaign_id = ${row.id}::uuid`;
    if (known.some((v) => v.sha === `post:${itemId}`)) return NextResponse.json({ ok: true, repeated: true });
    if (known.length >= TIKTOK_LIMITS.maxVideos) return fail(`Máximo ${TIKTOK_LIMITS.maxVideos} videos por campaña.`);
    const label = String(body.name ?? "").replace(/\s+/g, " ").trim().slice(0, 100) || `Video ${itemId}`;
    await db()`INSERT INTO tiktok_videos (campaign_id, name, sha, item_id, identity_id, thumb) VALUES (${row.id}::uuid, ${label}, ${`post:${itemId}`}, ${itemId}, ${identityId}, ${postThumb(body.thumb)})
      ON CONFLICT (campaign_id, sha) DO NOTHING`;
    return NextResponse.json({ ok: true });
  }

  // 3) Crear campaña, grupo y anuncio (apagados). Sirve también para reintentar.
  if (action === "finish") {
    const videos = await db()`SELECT video_id AS "videoId", cover_id AS "coverId", item_id AS "itemId", identity_id AS "identityId", name FROM tiktok_videos WHERE campaign_id = ${row.id}::uuid ORDER BY created_at`;
    if (!videos.length) return fail("Sube al menos un video.");
    // Un solo intento a la vez; si el servidor se cayó a la mitad, se puede retomar a los 10 minutos.
    const claimed = await db()`UPDATE tiktok_campaigns SET status = 'BUILDING', error = NULL, updated_at = now()
      WHERE id = ${row.id}::uuid AND (status IN ('CREATING','ERROR') OR (status = 'BUILDING' AND updated_at < now() - interval '10 minutes')) RETURNING tt_campaign_id AS c, tt_adgroup_id AS g, tt_ad_id AS a`;
    if (!claimed.length) return fail("Esta campaña ya está creada o se está creando ahora mismo.", 409);
    const ids: TikTokIds = { campaignId: claimed[0].c, adgroupId: claimed[0].g, adId: claimed[0].a };
    const save = (x: TikTokIds) => db()`UPDATE tiktok_campaigns SET tt_campaign_id = ${x.campaignId}, tt_adgroup_id = ${x.adgroupId}, tt_ad_id = ${x.adId}, updated_at = now() WHERE id = ${row.id}::uuid`;
    let problem: string | null = null;
    try {
      await buildCampaign(creds, { name: row.name, message: row.message, dailyBudget: row.dailyBudget, requestId: row.requestId, cardId: row.cardId,
        videos: videos.map((v) => ({ videoId: v.videoId ? String(v.videoId) : null, coverId: v.coverId ? String(v.coverId) : null, itemId: v.itemId ? String(v.itemId) : null, identityId: v.identityId ? String(v.identityId) : null, name: String(v.name) })) }, await loadDefaults(), ids, save);
    } catch (e) { problem = message(e, "No se pudo crear en TikTok."); }
    await db()`UPDATE tiktok_campaigns SET status = ${problem ? "ERROR" : "PAUSED"}, error = ${problem}, updated_at = now() WHERE id = ${row.id}::uuid`;
    await audit("TIKTOK_CAMPAIGN_CREATE", { id: row.id, name: row.name, dailyBudget: row.dailyBudget, videos: videos.length, ...ids, error: problem }, user.name);
    if (problem) return fail(`${problem}${ids.campaignId ? " (Lo que se alcanzó a crear quedó apagado: no gasta.)" : ""}`, 502);
    return NextResponse.json({ ok: true, id: row.id });
  }

  if (action === "activate" || action === "pause") {
    if (!row.c || !row.g || !row.a || !["PAUSED", "ACTIVE"].includes(row.status)) return fail("Esta campaña no terminó de crearse en TikTok.", 409);
    const active = action === "activate";
    if (active && (body.acceptSpend !== true || Number(body.confirmDaily) !== Number(row.dailyBudget))) return fail("Confirma el presupuesto diario para activar.", 409);
    try { await setTikTokStatus(creds, { campaignId: row.c, adgroupId: row.g, adId: row.a }, active); }
    catch (e) { return fail(message(e, "TikTok no hizo el cambio."), 502); }
    await db()`UPDATE tiktok_campaigns SET status = ${active ? "ACTIVE" : "PAUSED"}, updated_at = now(), activated_at = CASE WHEN ${active} THEN now() ELSE activated_at END,
      activated_by = CASE WHEN ${active} THEN ${user.name} ELSE activated_by END WHERE id = ${row.id}::uuid`;
    await audit(active ? "TIKTOK_CAMPAIGN_ACTIVATE" : "TIKTOK_CAMPAIGN_PAUSE", { id: row.id, name: row.name, dailyBudget: row.dailyBudget }, user.name);
    return NextResponse.json({ ok: true });
  }

  // Quitar un intento que no llegó a crear nada en TikTok (ahí no hay campaña que borrar).
  if (action === "discard") {
    const gone = await db()`DELETE FROM tiktok_campaigns WHERE id = ${row.id}::uuid AND tt_campaign_id IS NULL AND status IN ('CREATING','ERROR') RETURNING 1`;
    return gone.length ? NextResponse.json({ ok: true }) : fail("Solo se quitan intentos que no crearon nada en TikTok.", 409);
  }
  return fail("Acción no válida.");
}
