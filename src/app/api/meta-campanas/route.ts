import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { aiConfigured } from "@/lib/ai-provider";
import { geminiJson, text as cleanText } from "@/lib/gemini";
import { adCopyPrompt, anglePrompt, parseAngles, bestTests, CAMPAIGN_LIMITS, compareMedia, MARKETERO, parseCampaign, parseDriveLink, parseFingerprint, parseMessages, parsePostId, parsePreset, spendEstimate, type AdResult, type CampaignInput } from "@/lib/meta-campaign-rules";
import { listAccounts, mainAccountId, resolveAccount } from "@/lib/meta-accounts";
import { graph, setBroadLifecycle, accountInfo, addMarketeroAd, adPostId, adsResults, createMarketeroShell, createPausedCampaign, createScaleCampaign, driveDownload, driveFolderList, searchLocations, setCampaignStatus, setGroupStatus } from "@/lib/meta-campaigns";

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
        meta_campaign_id AS "metaCampaignId", meta_ad_id AS "metaAdId", created_by AS "createdBy", created_at AS "createdAt", activated_at AS "activatedAt",
        group_id::text AS "groupId", structure, (SELECT g.name FROM meta_campaign_groups g WHERE g.id = meta_campaigns.group_id) AS "groupName",
        (SELECT g.goal FROM meta_campaign_groups g WHERE g.id = meta_campaigns.group_id) AS "groupGoal"
      FROM meta_campaigns WHERE COALESCE(ad_account_id, ${mainAccountId()}) = ${selectedId} ORDER BY created_at DESC LIMIT 80`,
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
  // Campañas del marketero que fallaron antes de tener anuncios (para ver el motivo).
  const failedGroups = await db()`SELECT id::text AS id, name, error, created_at AS "createdAt", meta_campaign_id AS "metaCampaignId" FROM meta_campaign_groups
    WHERE COALESCE(ad_account_id, ${mainAccountId()}) = ${selectedId} AND status IN ('ERROR','PAUSED') AND created_at > now() - interval '3 days'
      AND NOT EXISTS (SELECT 1 FROM meta_campaigns m WHERE m.group_id = meta_campaign_groups.id) ORDER BY created_at DESC LIMIT 5`.catch(() => []);
  return NextResponse.json({ accounts, selected: selected ? { accountId: selected.accountId, label: selected.label, niche: selected.niche, pageId: selected.pageId, pageName: selected.pageName, mode: selected.mode } : null,
    configured: creds.ok, missing: creds.ok ? [] : creds.missing, account, accountError, adAccountId: creds.ok ? creds.account.replace("act_", "") : null,
    limits: CAMPAIGN_LIMITS, campaigns: withResults, failedGroups, winners, resultsError, presets, aiReady: aiConfigured() });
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

  // Variedad creativa: la IA mira 3 fotogramas de cada video y dice su ángulo, gancho y cómo se ve.
  if (action === "angles") {
    if (!aiConfigured()) return NextResponse.json({ error: "La IA no está configurada en el CRM." }, { status: 400 });
    const valid = (f: unknown) => typeof f === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(f) && f.length < 400_000;
    const videos = (Array.isArray(body.videos) ? body.videos : []).slice(0, 8).map((v: { frames?: unknown[] }) => (Array.isArray(v?.frames) ? v.frames : []).filter(valid).slice(0, 3) as string[]);
    if (videos.length < 2 || videos.some((f: string[]) => !f.length)) return NextResponse.json({ error: "Faltan fotogramas de los videos." }, { status: 400 });
    try {
      const { data } = await geminiJson(anglePrompt(videos.map((f: string[]) => f.length), String(body.name ?? "").slice(0, 120)),
        { maxOutputTokens: 900, temperature: 0.2, images: videos.flat().map((f: string) => ({ inlineData: { mimeType: "image/jpeg", data: f.split(",")[1] } })) });
      return NextResponse.json({ angles: parseAngles(data, videos.length) });
    } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "La IA no respondió." }, { status: 502 }); }
  }

  // Videos desde Google Drive: un enlace de archivo o de carpeta compartida.
  if (action === "driveList") {
    const links = String(body.links ?? "").split(/\s+/).map((l) => l.trim()).filter(Boolean).slice(0, 20);
    const items: { id: string; name: string }[] = [];
    const errors: string[] = [];
    for (const link of links) {
      const parsed = parseDriveLink(link);
      if (!parsed) { errors.push(`No es un enlace de Google Drive: ${link.slice(0, 60)}`); continue; }
      if (parsed.kind === "file") { items.push({ id: parsed.id, name: `Video de Drive ${items.length + 1}.mp4` }); continue; }
      try { const found = await driveFolderList(parsed.id); if (!found.length) errors.push("La carpeta no tiene videos o no está compartida con “Cualquier persona con el enlace”."); items.push(...found); }
      catch (e) { errors.push(e instanceof Error ? e.message : "No se pudo leer la carpeta."); }
    }
    return NextResponse.json({ items: items.slice(0, MARKETERO.maxVideos), errors });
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

  // Limpiar campañas que fallaron: se borran del CRM y, en Meta, sus campañas vacías (nunca tuvieron un anuncio, no gastaron).
  // Nunca toca campañas con algún anuncio creado ni activas. only = una sola (id del grupo o de la fila); sin only = todas las fallidas de la cuenta.
  if (action === "cleanFailed") {
    const only = /^[0-9a-f-]{36}$/.test(String(body.only ?? "")) ? String(body.only) : null;
    const groups = await db()`SELECT id::text AS id, name, meta_campaign_id AS c FROM meta_campaign_groups g
      WHERE COALESCE(g.ad_account_id, ${mainAccountId()}) = ${accountId} AND g.status <> 'ACTIVE' AND (${only}::uuid IS NULL OR g.id = ${only}::uuid)
        AND NOT EXISTS (SELECT 1 FROM meta_campaigns m WHERE m.group_id = g.id AND m.meta_ad_id IS NOT NULL)`;
    const singles = await db()`SELECT id::text AS id, name, meta_campaign_id AS c FROM meta_campaigns m
      WHERE COALESCE(m.ad_account_id, ${mainAccountId()}) = ${accountId} AND m.status = 'ERROR' AND m.group_id IS NULL AND m.meta_ad_id IS NULL
        AND (${only}::uuid IS NULL OR m.id = ${only}::uuid)`;
    const groupRows = only && !groups.length ? await db()`SELECT id::text AS id FROM meta_campaigns WHERE id = ${only}::uuid AND status = 'ERROR' AND group_id IS NOT NULL AND meta_ad_id IS NULL` : [];
    const metaIds = [...new Set([...groups, ...singles].map((r) => r.c).filter(Boolean).map(String))];
    let metaDeleted = 0; const metaErrors: string[] = [];
    for (const id of metaIds) {
      // Solo si ninguna otra fila del CRM con anuncio usa esa campaña.
      const used = await db()`SELECT 1 FROM meta_campaigns WHERE meta_campaign_id = ${id} AND meta_ad_id IS NOT NULL LIMIT 1`;
      if (used.length) continue;
      try { await graph(creds, id, "POST", { status: "DELETED" }); metaDeleted++; }
      catch (e) { const m = e instanceof Error ? e.message : ""; if (!/does not exist|no existe|deleted|eliminad/i.test(m)) metaErrors.push(m.slice(0, 120)); else metaDeleted++; }
    }
    const gIds = groups.map((g) => String(g.id)), sIds = [...singles.map((s) => String(s.id)), ...groupRows.map((r) => String(r.id))];
    if (gIds.length) { await db()`DELETE FROM meta_campaigns WHERE group_id = ANY(${gIds}::uuid[])`; await db()`DELETE FROM meta_campaign_groups WHERE id = ANY(${gIds}::uuid[])`; }
    if (sIds.length) await db()`DELETE FROM meta_campaigns WHERE id = ANY(${sIds}::uuid[])`;
    // Filas con error de un reintento dentro de una campaña que ya tiene anuncios: solo se quitan del CRM (en Meta no hay nada que borrar).
    if (!only) await db()`DELETE FROM meta_campaigns m WHERE COALESCE(m.ad_account_id, ${mainAccountId()}) = ${accountId} AND m.status = 'ERROR' AND m.meta_ad_id IS NULL
      AND m.group_id IS NOT NULL AND EXISTS (SELECT 1 FROM meta_campaigns o WHERE o.group_id = m.group_id AND o.meta_ad_id IS NOT NULL)`;
    await audit("META_CLEAN_FAILED", { accountId, groups: groups.map((g) => g.name), singles: sIds.length, metaDeleted, metaErrors }, user.name);
    return NextResponse.json({ ok: true, removed: gIds.length + sIds.length, metaDeleted, metaErrors });
  }

  // Solo lectura: cómo está armada la campaña activa (para copiar su configuración). No cambia nada en Meta.
  if (action === "inspect") {
    const act = accountId.startsWith("act_") ? accountId : `act_${accountId}`;
    const filtering = [{ field: "effective_status", operator: "IN", value: ["ACTIVE", "PAUSED", "IN_PROCESS", "WITH_ISSUES"] }];
    const camps = await graph(creds, `${act}/campaigns`, "GET", { fields: "id,name,objective,status,effective_status,buying_type,bid_strategy,daily_budget,lifetime_budget,special_ad_categories,smart_promotion_type,is_budget_schedule_enabled", filtering, limit: "25" });
    const active = (camps.data ?? []).filter((c: any) => c.effective_status === "ACTIVE");
    const out = [];
    for (const c of (active.length ? active : camps.data ?? []).slice(0, 3)) {
      const sets = await graph(creds, `${c.id}/adsets`, "GET", { fields: "id,name,status,effective_status,optimization_goal,billing_event,bid_strategy,destination_type,promoted_object,targeting,daily_budget,attribution_spec,ad_set_goal,is_dynamic_creative,dsa_beneficiary,existing_customer_budget_percentage", limit: "5" }).catch((e) => ({ error: String(e?.message ?? e) }));
      const ads = await graph(creds, `${c.id}/ads`, "GET", { fields: "id,name,status,effective_status,creative{id,object_type,object_story_spec,asset_feed_spec,degrees_of_freedom_spec,contextual_multi_ads,call_to_action_type,effective_object_story_id}", limit: "6" }).catch((e) => ({ error: String(e?.message ?? e) }));
      out.push({ campaign: c, adsets: sets.data ?? sets, ads: ads.data ?? ads });
    }
    return NextResponse.json({ ok: true, count: (camps.data ?? []).length, campaigns: out });
  }

  // Corrige el ciclo de vida a “todos los públicos” en los conjuntos del marketero ya creados en esta cuenta.
  if (action === "mkBroad") {
    const groups = await db()`SELECT name, meta_adset_id AS s FROM meta_campaign_groups WHERE COALESCE(ad_account_id, ${mainAccountId()}) = ${accountId} AND meta_adset_id IS NOT NULL`;
    const done: string[] = [], failed: string[] = [];
    for (const g of groups) {
      try { await setBroadLifecycle(creds, String(g.s)); done.push(String(g.name)); }
      catch (e) { failed.push(`${g.name}: ${e instanceof Error ? e.message : "error"}`.slice(0, 200)); }
    }
    await audit("META_MARKETERO_BROAD", { accountId, done, failed }, user.name);
    return NextResponse.json({ ok: true, done, failed });
  }

  // CAMPAÑA DEL MARKETERO (1-1-4): primero la campaña y el conjunto; luego el navegador sube cada video con "mkAd".
  if (action === "mkStart") {
    if (!creds.pageId) return NextResponse.json({ error: "Esta cuenta no tiene página elegida. Ponla en “Cuentas publicitarias”." }, { status: 400 });
    const parsed = parseCampaign({ ...body, mediaKind: "VIDEO" });
    if (!parsed.ok) return NextResponse.json({ error: parsed.errors.join(" ") }, { status: 400 });
    const input = { ...parsed.value, ...parseMessages(body, parsed.value.name) };
    let currency: string | null = null;
    try { currency = (await accountInfo(creds)).currency || null; } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo leer la cuenta." }, { status: 502 }); }
    const [group] = await db()`INSERT INTO meta_campaign_groups (name, ad_account_id, input, currency, created_by)
      VALUES (${input.name}, ${accountId}, ${JSON.stringify(input)}::text::jsonb, ${currency}, ${user.name}) RETURNING id::text AS id`;
    const saveShell = (sh: { campaignId?: string; adsetId?: string; goal?: string }) =>
      db()`UPDATE meta_campaign_groups SET meta_campaign_id=${sh.campaignId ?? null}, meta_adset_id=${sh.adsetId ?? null}, goal=${sh.goal ?? null}, updated_at=now() WHERE id=${group.id}::uuid`.then(() => undefined);
    const result = await createMarketeroShell(creds, input, saveShell);
    await saveShell(result.shell);
    await db()`UPDATE meta_campaign_groups SET status=${result.error ? "ERROR" : "PAUSED"}, error=${result.error}, updated_at=now() WHERE id=${group.id}::uuid`;
    await audit("META_MARKETERO_START", { id: group.id, name: input.name, dailyBudget: input.dailyBudget, goal: result.shell.goal ?? null, error: result.error }, user.name);
    if (result.error) return NextResponse.json({ error: `${result.error}${result.shell.campaignId ? " (Lo creado quedó en pausa: no gasta.)" : ""}` }, { status: 502 });
    return NextResponse.json({ ok: true, groupId: group.id, goal: result.shell.goal });
  }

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
  const rows = await db()`SELECT id::text AS id, name, daily_budget::float AS "dailyBudget", days, status, meta_campaign_id AS c, meta_adset_id AS s, meta_ad_id AS a,
    group_id::text AS "groupId" FROM meta_campaigns WHERE id = ${String(body.id ?? "")}::uuid`.catch(() => []);
  const row = rows[0];
  if (!row) return NextResponse.json({ error: "Campaña no encontrada." }, { status: 404 });
  // Campaña del marketero: se activa o pausa entera (sus 4 anuncios, el conjunto y la campaña).
  if (row.groupId && (action === "activate" || action === "pause")) {
    const [g] = await db()`SELECT name, meta_campaign_id AS c, meta_adset_id AS s, (input->>'dailyBudget')::float AS "dailyBudget", (input->>'days')::int AS days, status FROM meta_campaign_groups WHERE id=${row.groupId}::uuid`;
    const ads = await db()`SELECT meta_ad_id AS a FROM meta_campaigns WHERE group_id=${row.groupId}::uuid AND meta_ad_id IS NOT NULL AND status <> 'ERROR'`;
    if (!g?.c || !g?.s || !ads.length) return NextResponse.json({ error: "Esta campaña no terminó de crearse en Meta." }, { status: 409 });
    if (action === "activate" && (body.acceptSpend !== true || Number(body.confirmDaily) !== Number(g.dailyBudget)))
      return NextResponse.json({ error: "Confirma el presupuesto diario para activar." }, { status: 409 });
    const status = action === "activate" ? "ACTIVE" : "PAUSED";
    try { await setGroupStatus(creds, g.c, g.s, ads.map((x) => String(x.a)), status); }
    catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Meta no hizo el cambio." }, { status: 502 }); }
    await db()`UPDATE meta_campaign_groups SET status=${status}, updated_at=now() WHERE id=${row.groupId}::uuid`;
    await db()`UPDATE meta_campaigns SET status=${status}, updated_at=now(), activated_at=CASE WHEN ${status}='ACTIVE' THEN now() ELSE activated_at END,
      activated_by=CASE WHEN ${status}='ACTIVE' THEN ${user.name} ELSE activated_by END WHERE group_id=${row.groupId}::uuid AND status <> 'ERROR'`;
    await audit(action === "activate" ? "META_MARKETERO_ACTIVATE" : "META_MARKETERO_PAUSE", { group: row.groupId, name: g.name, dailyBudget: g.dailyBudget, ads: ads.length,
      ...(action === "activate" ? { estimate: spendEstimate(Number(g.dailyBudget), g.days ?? null) } : {}) }, user.name);
    return NextResponse.json({ ok: true });
  }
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
  if (raw.action === "mkAd") return marketeroAd(form, raw, creds, accountId, user.name);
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

/** Un video de la campaña del marketero: se sube y se crea su anuncio dentro del conjunto (en pausa). Archivo subido o video de Drive. */
async function marketeroAd(form: FormData, raw: Record<string, unknown>, creds: Extract<Awaited<ReturnType<typeof resolveAccount>>["creds"], { ok: true }>, accountId: string, actor: string) {
  const [group] = await db()`SELECT id::text AS id, name, input, currency, meta_campaign_id AS c, meta_adset_id AS s, ad_account_id AS account
    FROM meta_campaign_groups WHERE id=${String(raw.groupId ?? "")}::uuid`.catch(() => []);
  if (!group || group.account !== accountId) return NextResponse.json({ error: "Campaña del marketero no encontrada." }, { status: 404 });
  if (!group.c || !group.s) return NextResponse.json({ error: "La campaña no terminó de crearse en Meta." }, { status: 409 });
  const input = group.input as CampaignInput & { welcome: string; prefill: string };
  const adName = String(raw.adName ?? "video").trim().slice(0, 80) || "video";
  let file = form.get("media");
  try {
    if (!(file instanceof File) || !file.size) {
      const driveId = String(raw.driveId ?? "");
      if (!/^[A-Za-z0-9_-]{10,}$/.test(driveId)) return NextResponse.json({ error: "Sube el video o pega su enlace de Drive." }, { status: 400 });
      file = await driveDownload(driveId, String(raw.driveName ?? adName).slice(0, 120));
    }
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo descargar de Drive." }, { status: 400 }); }
  if (!file.type.startsWith("video/")) return NextResponse.json({ error: `“${file.name}” no es un video.` }, { status: 400 });
  if (file.size > CAMPAIGN_LIMITS.maxVideoMb * 1024 * 1024) return NextResponse.json({ error: `“${file.name}” pesa más de ${CAMPAIGN_LIMITS.maxVideoMb} MB.` }, { status: 400 });
  const sha = Buffer.from(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())).toString("hex");
  const fingerprint = parseFingerprint(raw.fingerprint);
  const repeats = await findRepeats(sha, fingerprint, accountId);
  if (repeats.length && raw.allowRepeat !== "true")
    return NextResponse.json({ error: `“${file.name}” ya se usó en “${repeats[0].name}”. Quítalo o marca “Usar aunque se repitan”.`, repeats }, { status: 409 });
  const thumb = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(String(raw.thumb ?? "")) && String(raw.thumb).length < 60_000 ? String(raw.thumb) : null;
  const [row] = await db()`INSERT INTO meta_campaigns (name, daily_budget, currency, days, age_min, age_max, gender, locations, primary_text, headline, media_kind, media_name, created_by,
      media_sha, media_fingerprint, media_thumb, ai_generated, repeated_media, ad_account_id, group_id, structure, meta_campaign_id, meta_adset_id)
    VALUES (${`${group.name} · ${adName}`}, ${input.dailyBudget}, ${group.currency}, ${input.days}, ${input.ageMin}, ${input.ageMax}, ${input.gender}, ${JSON.stringify(input.locations)}::text::jsonb,
      ${input.primaryText}, ${input.headline || null}, 'VIDEO', ${file.name.slice(0, 200)}, ${actor}, ${sha}, ${fingerprint.join(",") || null}, ${thumb}, ${raw.aiGenerated === "true"},
      ${repeats.length > 0}, ${accountId}, ${group.id}::uuid, 'MARKETERO', ${group.c}, ${group.s}) RETURNING id::text AS id`;
  const save = (ids: { creativeId?: string; adId?: string; videoId?: string }) =>
    db()`UPDATE meta_campaigns SET meta_creative_id=${ids.creativeId ?? null}, meta_ad_id=${ids.adId ?? null}, meta_video_id=${ids.videoId ?? null}, updated_at=now() WHERE id=${row.id}::uuid`.then(() => undefined);
  const result = await addMarketeroAd(creds, String(group.s), { ...input, adName }, file, save);
  await save(result.ids);
  await db()`UPDATE meta_campaigns SET status=${result.error ? "ERROR" : "PAUSED"}, error=${result.error}, updated_at=now() WHERE id=${row.id}::uuid`;
  await audit("META_MARKETERO_AD", { id: row.id, group: group.id, ad: adName, error: result.error }, actor);
  if (result.error) return NextResponse.json({ error: `${adName}: ${result.error}` }, { status: 502 });
  return NextResponse.json({ ok: true, id: row.id });
}
