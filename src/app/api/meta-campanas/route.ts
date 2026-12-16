import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { aiConfigured } from "@/lib/ai-provider";
import { geminiJson, text as cleanText } from "@/lib/gemini";
import { adCopyPrompt, bestTests, CAMPAIGN_LIMITS, compareMedia, parseCampaign, parseFingerprint, parsePostId, parsePreset, spendEstimate, type AdResult } from "@/lib/meta-campaign-rules";
import { listAccounts, mainAccountId, resolveAccount } from "@/lib/meta-accounts";
import { accountInfo, adPostId, adsResults, createPausedCampaign, createScaleCampaign, searchLocations, setCampaignStatus } from "@/lib/meta-campaigns";

// Subir campaña a Meta (anuncios que abren WhatsApp). Solo administradores.
// Crear = queda en PAUSA (no gasta). Activar exige confirmar el presupuesto diario exacto.
// Además: filtro de videos repetidos (huella), configuraciones guardadas y título/texto con IA si se dejan vacíos.
export const maxDuration = 300;

async function guard(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { error: NextResponse.json({ error: "Sesión requerida." }, { status: 401 }) };
  if (user.role !== "ADMIN") return { error: NextResponse.json({ error: "Solo administradores." }, { status: 403 }) };
  return { user };
}
const audit = (action: string, details: unknown, actor: string) =>
  db()`INSERT INTO crm_audit_log(action,details,actor_name) VALUES (${action},${JSON.stringify(details)}::text::jsonb,${actor})`;

/** Campañas anteriores cuyo video o imagen es igual o muy parecido. */
async function findRepeats(sha: string | null, fingerprint: string[], accountId: string, excludeId: string | null = null) {
  const rows = await db()`SELECT id::text AS id, name, created_at AS "createdAt", status, media_sha AS sha, media_fingerprint AS fp, media_thumb AS thumb
    FROM meta_campaigns WHERE (media_sha IS NOT NULL OR media_fingerprint IS NOT NULL) AND status <> 'ERROR' AND COALESCE(ad_account_id, ${mainAccountId()}) = ${accountId} ORDER BY created_at DESC LIMIT 500`;
  return rows.filter((r) => r.id !== excludeId).map((r) => ({ r, match: compareMedia(sha, fingerprint, { sha: r.sha, fingerprint: parseFingerprint(r.fp) }) }))
    .filter((x) => x.match).slice(0, 5)
    .map(({ r, match }) => ({ id: r.id, name: r.name, createdAt: r.createdAt, status: r.status, thumb: r.thumb, kind: match!.kind, distance: match!.distance }));
}

const presetsQuery = () => db()`SELECT id::text AS id, name, daily_budget::float AS "dailyBudget", days, age_min AS "ageMin", age_max AS "ageMax", gender, locations,
  media_kind AS "mediaKind", ai_auto AS "aiAuto", ai_notes AS "aiNotes", is_default AS "isDefault", purpose FROM meta_campaign_presets ORDER BY is_default DESC, name`;

export async function GET(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const resolved = await resolveAccount(request.nextUrl.searchParams.get("cuenta"));
  if (resolved.error || !resolved.creds) return NextResponse.json({ error: resolved.error ?? "Cuenta no válida." }, { status: 400 });
  const creds = resolved.creds, selected = resolved.account;
  const selectedId = selected?.accountId ?? mainAccountId();
  const q = request.nextUrl.searchParams.get("lugar");
  if (q) {
    if (!creds.ok) return NextResponse.json({ locations: [] });
    try { return NextResponse.json({ locations: await searchLocations(creds, q.slice(0, 60)) }); }
    catch (e) { return NextResponse.json({ locations: [], error: e instanceof Error ? e.message : "Error" }); }
  }
  const [campaigns, presets] = await Promise.all([
    db()`SELECT id::text AS id, name, daily_budget::float AS "dailyBudget", currency, days, age_min AS "ageMin", age_max AS "ageMax", gender,
        locations, primary_text AS "primaryText", headline, media_kind AS "mediaKind", media_name AS "mediaName", media_thumb AS "thumb", status, error,
        ai_generated AS "aiGenerated", repeated_media AS "repeatedMedia", purpose, post_id AS "postId",
        (SELECT s.name FROM meta_campaigns s WHERE s.id = meta_campaigns.source_campaign_id) AS "sourceName",
        meta_campaign_id AS "metaCampaignId", meta_ad_id AS "metaAdId", created_by AS "createdBy", created_at AS "createdAt", activated_at AS "activatedAt"
      FROM meta_campaigns WHERE COALESCE(ad_account_id, ${mainAccountId()}) = ${selectedId} ORDER BY created_at DESC LIMIT 50`,
    presetsQuery(),
  ]);
  const accounts = (await listAccounts()).filter((a) => a.active && a.mode === "MANAGE");
  let account = null as null | { currency: string; timezone: string; name: string; status: number }, accountError: string | null = null;
  if (creds.ok) { try { account = await accountInfo(creds); } catch (e) { accountError = e instanceof Error ? e.message : "No se pudo leer la cuenta."; } }
  // Resultados de cada anuncio para elegir ganadores del testeo.
  let results: Record<string, AdResult> = {}, resultsError: string | null = null;
  if (creds.ok && account) { try { results = await adsResults(creds, campaigns.map((c) => String(c.metaAdId ?? "")).filter(Boolean)); } catch (e) { resultsError = e instanceof Error ? e.message : "No se pudieron leer los resultados."; } }
  const withResults = campaigns.map((c) => ({ ...c, id: String(c.id), purpose: String(c.purpose), result: c.metaAdId ? results[String(c.metaAdId)] ?? null : null }));
  const winners = bestTests(withResults.filter((c) => c.purpose === "TEST"));
  return NextResponse.json({ accounts, selected: selected ? { accountId: selected.accountId, label: selected.label, niche: selected.niche, pageId: selected.pageId, pageName: selected.pageName, mode: selected.mode } : null,
    configured: creds.ok, missing: creds.ok ? [] : creds.missing, account, accountError, adAccountId: creds.ok ? creds.account.replace("act_", "") : null,
    limits: CAMPAIGN_LIMITS, campaigns: withResults, winners, resultsError, presets, aiReady: aiConfigured() });
}

async function jsonAction(request: NextRequest, user: { name: string }) {
  const body = await request.json().catch(() => ({}));
  const action = String(body.action ?? "");

  // Filtro de videos: ¿ya se usó este creativo?
  if (action === "check") {
    const sha = /^[0-9a-f]{64}$/.test(String(body.sha ?? "")) ? String(body.sha) : null;
    const target = await resolveAccount(body.accountId);
    return NextResponse.json({ repeats: await findRepeats(sha, parseFingerprint(body.fingerprint), target.account?.accountId ?? mainAccountId()) });
  }

  // Título y texto del anuncio con IA (mira los fotogramas y el nombre de la campaña).
  if (action === "ai") {
    if (!aiConfigured()) return NextResponse.json({ error: "La IA no está configurada en el CRM." }, { status: 400 });
    const frames = (Array.isArray(body.frames) ? body.frames : []).slice(0, 4).map(String)
      .filter((f: string) => /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(f) && f.length < 400_000);
    const campaignName = String(body.name ?? "").slice(0, 120);
    const words = campaignName.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4);
    const all = await db()`SELECT title, content FROM knowledge_entries WHERE category='PRODUCTO' AND status='APPROVED' ORDER BY updated_at DESC LIMIT 40`.catch(() => []);
    const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    let products = all.filter((p) => words.some((w) => norm(String(p.title)).includes(w))).slice(0, 2);
    if (!products.length && all.length === 1) products = all; // un solo producto en el catálogo: es ese.
    const recent = await db()`SELECT headline, primary_text AS t FROM meta_campaigns WHERE status <> 'ERROR' ORDER BY created_at DESC LIMIT 6`;
    const avoid = recent.flatMap((r) => [r.headline, r.t]).filter(Boolean).map(String);
    try {
      const { data } = await geminiJson(adCopyPrompt({ campaignName, mediaKind: body.mediaKind === "IMAGE" ? "IMAGE" : "VIDEO",
        products: products.map((p) => ({ title: String(p.title), content: String(p.content ?? "") })), notes: String(body.notes ?? "").slice(0, 500), avoid }),
        { maxOutputTokens: 700, temperature: 0.8, images: frames.map((f: string) => ({ inlineData: { mimeType: "image/jpeg", data: f.split(",")[1] } })) });
      const headline = cleanText(data.headline, CAMPAIGN_LIMITS.maxTitle), primaryText = cleanText(data.primaryText, CAMPAIGN_LIMITS.maxText);
      if (!primaryText) throw new Error("La IA no devolvió texto.");
      return NextResponse.json({ headline, primaryText, usedProduct: products.map((p) => String(p.title)) });
    } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "La IA no respondió." }, { status: 502 }); }
  }

  // Configuraciones guardadas.
  if (action === "savePreset") {
    const parsed = parsePreset(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.errors.join(" ") }, { status: 400 });
    const p = parsed.value;
    if (p.isDefault) await db()`UPDATE meta_campaign_presets SET is_default=false WHERE name <> ${p.name}`;
    await db()`INSERT INTO meta_campaign_presets (name, daily_budget, days, age_min, age_max, gender, locations, media_kind, ai_auto, ai_notes, is_default, created_by, purpose)
      VALUES (${p.name}, ${p.dailyBudget}, ${p.days}, ${p.ageMin}, ${p.ageMax}, ${p.gender}, ${JSON.stringify(p.locations)}::text::jsonb, ${p.mediaKind}, ${p.aiAuto}, ${p.aiNotes}, ${p.isDefault}, ${user.name}, ${p.purpose})
      ON CONFLICT (name) DO UPDATE SET purpose=EXCLUDED.purpose, daily_budget=EXCLUDED.daily_budget, days=EXCLUDED.days, age_min=EXCLUDED.age_min, age_max=EXCLUDED.age_max, gender=EXCLUDED.gender,
        locations=EXCLUDED.locations, media_kind=EXCLUDED.media_kind, ai_auto=EXCLUDED.ai_auto, ai_notes=EXCLUDED.ai_notes, is_default=EXCLUDED.is_default, updated_at=now()`;
    return NextResponse.json({ ok: true, presets: await presetsQuery() });
  }
  if (action === "deletePreset") {
    await db()`DELETE FROM meta_campaign_presets WHERE id=${String(body.id ?? "")}::uuid`.catch(() => null);
    return NextResponse.json({ ok: true, presets: await presetsQuery() });
  }

  // La cuenta: la de la campaña (activar/pausar) o la elegida en la pantalla (escala).
  const campaignAccount = body.id ? (await db()`SELECT ad_account_id AS a FROM meta_campaigns WHERE id = ${String(body.id)}::uuid`.catch(() => []))[0]?.a ?? null : null;
  const target = await resolveAccount(campaignAccount ?? body.accountId);
  if (target.error || !target.creds) return NextResponse.json({ error: target.error ?? "Cuenta no válida." }, { status: 400 });
  if (target.account?.mode === "READ") return NextResponse.json({ error: "Esta cuenta es solo para supervisar: no se crean ni cambian campañas desde el CRM." }, { status: 403 });
  const creds = target.creds;
  if (!creds.ok) return NextResponse.json({ error: `Falta configurar en EasyPanel: ${creds.missing.join(", ")}.` }, { status: 400 });
  const accountId = target.account?.accountId ?? mainAccountId();

  // ESCALA: nueva campaña que reusa la publicación (Post ID) de un testeo ganador o una pegada a mano. Queda en pausa.
  if (action === "scale") {
    const source = body.sourceId ? (await db()`SELECT id::text AS id, name, post_id AS "postId", meta_ad_id AS "adId", media_kind AS "mediaKind", media_thumb AS thumb, primary_text AS "primaryText", headline
      FROM meta_campaigns WHERE id = ${String(body.sourceId)}::uuid`.catch(() => []))[0] : null;
    if (body.sourceId && !source) return NextResponse.json({ error: "No encontré la campaña de testeo." }, { status: 404 });
    let postId = parsePostId(body.postId, creds.pageId) ?? source?.postId ?? null;
    if (!postId && source?.adId) { try { postId = await adPostId(creds, source.adId); } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Sin Post ID." }, { status: 409 }); } }
    if (!creds.pageId) return NextResponse.json({ error: "Esta cuenta no tiene página elegida. Ponla en “Cuentas publicitarias”." }, { status: 400 });
    if (!postId) return NextResponse.json({ error: "Elige un testeo ganador o pega el Post ID (ej.: 1350459564823624_123456789)." }, { status: 400 });
    if (source && !source.postId) await db()`UPDATE meta_campaigns SET post_id=${postId} WHERE id=${source.id}::uuid`;
    const parsed = parseCampaign({ ...body, primaryText: source?.primaryText || "(publicación existente)", headline: source?.headline || "", mediaKind: source?.mediaKind || "VIDEO" });
    if (!parsed.ok) return NextResponse.json({ error: parsed.errors.join(" ") }, { status: 400 });
    const input = parsed.value;
    let currency: string | null = null;
    try { currency = (await accountInfo(creds)).currency || null; } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo leer la cuenta." }, { status: 502 }); }
    const [row] = await db()`INSERT INTO meta_campaigns (name, daily_budget, currency, days, age_min, age_max, gender, locations, primary_text, headline, media_kind, media_name, created_by,
        media_thumb, purpose, post_id, source_campaign_id, ad_account_id)
      VALUES (${input.name}, ${input.dailyBudget}, ${currency}, ${input.days}, ${input.ageMin}, ${input.ageMax}, ${input.gender}, ${JSON.stringify(input.locations)}::text::jsonb,
        ${input.primaryText}, ${input.headline || null}, ${input.mediaKind}, ${`Post ${postId}`}, ${user.name}, ${source?.thumb ?? null}, 'SCALE', ${postId}, ${source?.id ?? null}, ${accountId}) RETURNING id::text AS id`;
    const save = (ids: { campaignId?: string; adsetId?: string; creativeId?: string; adId?: string }) =>
      db()`UPDATE meta_campaigns SET meta_campaign_id=${ids.campaignId ?? null}, meta_adset_id=${ids.adsetId ?? null}, meta_creative_id=${ids.creativeId ?? null}, meta_ad_id=${ids.adId ?? null}, updated_at=now() WHERE id=${row.id}::uuid`.then(() => undefined);
    const result = await createScaleCampaign(creds, input, postId, save);
    await save(result.ids);
    await db()`UPDATE meta_campaigns SET status=${result.error ? "ERROR" : "PAUSED"}, error=${result.error}, updated_at=now() WHERE id=${row.id}::uuid`;
    await audit("META_CAMPAIGN_SCALE", { id: row.id, name: input.name, dailyBudget: input.dailyBudget, postId, source: source?.id ?? null, error: result.error }, user.name);
    if (result.error) return NextResponse.json({ error: `${result.error}${result.ids.campaignId ? " (Lo creado quedó en pausa: no gasta.)" : ""}` }, { status: 502 });
    return NextResponse.json({ ok: true, id: row.id, postId });
  }

  // Activar / pausar una campaña ya creada.
  const rows = await db()`SELECT id::text AS id, name, daily_budget::float AS "dailyBudget", days, status, meta_campaign_id AS c, meta_adset_id AS s, meta_ad_id AS a FROM meta_campaigns WHERE id = ${String(body.id ?? "")}::uuid`.catch(() => []);
  const row = rows[0];
  if (!row) return NextResponse.json({ error: "Campaña no encontrada." }, { status: 404 });
  if (!row.c || !row.s || !row.a) return NextResponse.json({ error: "Esta campaña no terminó de crearse en Meta." }, { status: 409 });
  if (action === "activate") {
    if (row.status === "ACTIVE") return NextResponse.json({ ok: true });
    if (body.acceptSpend !== true || Number(body.confirmDaily) !== Number(row.dailyBudget))
      return NextResponse.json({ error: "Confirma el presupuesto diario para activar." }, { status: 409 });
    try { await setCampaignStatus(creds, { campaignId: row.c, adsetId: row.s, adId: row.a }, "ACTIVE"); }
    catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Meta no la activó." }, { status: 502 }); }
    await db()`UPDATE meta_campaigns SET status='ACTIVE', error=NULL, activated_at=now(), activated_by=${user.name}, updated_at=now() WHERE id=${row.id}::uuid`;
    await audit("META_CAMPAIGN_ACTIVATE", { id: row.id, name: row.name, dailyBudget: row.dailyBudget, estimate: spendEstimate(row.dailyBudget, row.days) }, user.name);
    return NextResponse.json({ ok: true });
  }
  if (action === "pause") {
    try { await setCampaignStatus(creds, { campaignId: row.c, adsetId: row.s, adId: row.a }, "PAUSED"); }
    catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Meta no la pausó." }, { status: 502 }); }
    await db()`UPDATE meta_campaigns SET status='PAUSED', updated_at=now() WHERE id=${row.id}::uuid`;
    await audit("META_CAMPAIGN_PAUSE", { id: row.id, name: row.name }, user.name);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
}

export async function POST(request: NextRequest) {
  const { user, error } = await guard(request); if (error) return error;
  if ((request.headers.get("content-type") ?? "").includes("application/json")) return jsonAction(request, user);

  // Crear campaña nueva (formulario con el video o la imagen).
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Formulario no válido." }, { status: 400 });
  const target = await resolveAccount(typeof form.get("accountId") === "string" ? String(form.get("accountId")) : null);
  if (target.error || !target.creds) return NextResponse.json({ error: target.error ?? "Cuenta no válida." }, { status: 400 });
  if (target.account?.mode === "READ") return NextResponse.json({ error: "Esta cuenta es solo para supervisar." }, { status: 403 });
  const creds = target.creds;
  if (!creds.ok) return NextResponse.json({ error: `Falta configurar en EasyPanel: ${creds.missing.join(", ")}.` }, { status: 400 });
  if (!creds.pageId) return NextResponse.json({ error: "Esta cuenta no tiene página elegida. Ponla en “Cuentas publicitarias”." }, { status: 400 });
  const accountId = target.account?.accountId ?? mainAccountId();
  const raw: Record<string, unknown> = {};
  form.forEach((value, key) => { if (typeof value === "string") raw[key] = value; });
  const parsed = parseCampaign(raw);
  if (!parsed.ok) return NextResponse.json({ error: parsed.errors.join(" ") }, { status: 400 });
  const input = parsed.value;
  const file = form.get("media");
  if (!(file instanceof File) || !file.size) return NextResponse.json({ error: input.mediaKind === "VIDEO" ? "Sube el video del anuncio." : "Sube la imagen del anuncio." }, { status: 400 });
  const isVideo = file.type.startsWith("video/"), isImage = file.type.startsWith("image/");
  if (input.mediaKind === "VIDEO" ? !isVideo : !isImage) return NextResponse.json({ error: "El archivo no coincide con el tipo elegido (video o imagen)." }, { status: 400 });
  const maxMb = input.mediaKind === "VIDEO" ? CAMPAIGN_LIMITS.maxVideoMb : CAMPAIGN_LIMITS.maxImageMb;
  if (file.size > maxMb * 1024 * 1024) return NextResponse.json({ error: `El archivo pesa más de ${maxMb} MB.` }, { status: 400 });

  // Filtro de videos repetidos: la huella exacta se calcula aquí; la visual llega del navegador.
  const sha = Buffer.from(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())).toString("hex");
  const fingerprint = parseFingerprint(raw.fingerprint);
  const repeats = await findRepeats(sha, fingerprint, accountId);
  if (repeats.length && raw.allowRepeat !== "true")
    return NextResponse.json({ error: `Este ${input.mediaKind === "VIDEO" ? "video" : "creativo"} ya se usó en “${repeats[0].name}”. Usa otro para dar variedad, o marca “Usarlo igual”.`, repeats }, { status: 409 });
  const thumb = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(String(raw.thumb ?? "")) && String(raw.thumb).length < 60_000 ? String(raw.thumb) : null;

  let currency: string | null = null;
  try { currency = (await accountInfo(creds)).currency || null; } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo leer la cuenta." }, { status: 502 }); }

  const [row] = await db()`INSERT INTO meta_campaigns (name, daily_budget, currency, days, age_min, age_max, gender, locations, primary_text, headline, media_kind, media_name, created_by,
      media_sha, media_fingerprint, media_thumb, ai_generated, repeated_media, ad_account_id)
    VALUES (${input.name}, ${input.dailyBudget}, ${currency}, ${input.days}, ${input.ageMin}, ${input.ageMax}, ${input.gender}, ${JSON.stringify(input.locations)}::text::jsonb,
      ${input.primaryText}, ${input.headline || null}, ${input.mediaKind}, ${file.name.slice(0, 200)}, ${user.name},
      ${sha}, ${fingerprint.join(",") || null}, ${thumb}, ${raw.aiGenerated === "true"}, ${repeats.length > 0}, ${accountId}) RETURNING id::text AS id`;
  const save = (ids: { campaignId?: string; adsetId?: string; creativeId?: string; adId?: string; videoId?: string; imageHash?: string }) =>
    db()`UPDATE meta_campaigns SET meta_campaign_id=${ids.campaignId ?? null}, meta_adset_id=${ids.adsetId ?? null}, meta_creative_id=${ids.creativeId ?? null},
      meta_ad_id=${ids.adId ?? null}, meta_video_id=${ids.videoId ?? null}, meta_image_hash=${ids.imageHash ?? null}, updated_at=now() WHERE id=${row.id}::uuid`.then(() => undefined);

  const result = await createPausedCampaign(creds, input, file, save);
  await save(result.ids);
  await db()`UPDATE meta_campaigns SET status=${result.error ? "ERROR" : "PAUSED"}, error=${result.error}, updated_at=now() WHERE id=${row.id}::uuid`;
  await audit("META_CAMPAIGN_CREATE", { id: row.id, name: input.name, dailyBudget: input.dailyBudget, currency, error: result.error, metaCampaignId: result.ids.campaignId ?? null, repeated: repeats.length > 0 }, user.name);
  if (result.error) return NextResponse.json({ error: `${result.error}${result.ids.campaignId ? " (Lo creado quedó en pausa: no gasta.)" : ""}`, id: row.id }, { status: 502 });
  return NextResponse.json({ ok: true, id: row.id });
}
