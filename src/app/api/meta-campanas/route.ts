import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { CAMPAIGN_LIMITS, parseCampaign, spendEstimate } from "@/lib/meta-campaign-rules";
import { accountInfo, campaignCredentials, createPausedCampaign, searchLocations, setCampaignStatus } from "@/lib/meta-campaigns";

// Subir campaña a Meta (anuncios que abren WhatsApp). Solo administradores.
// Crear = queda en PAUSA (no gasta). Activar exige confirmar el presupuesto diario exacto.
export const maxDuration = 300;

async function guard(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { error: NextResponse.json({ error: "Sesión requerida." }, { status: 401 }) };
  if (user.role !== "ADMIN") return { error: NextResponse.json({ error: "Solo administradores." }, { status: 403 }) };
  return { user };
}
const audit = (action: string, details: unknown, actor: string) =>
  db()`INSERT INTO crm_audit_log(action,details,actor_name) VALUES (${action},${JSON.stringify(details)}::text::jsonb,${actor})`;

export async function GET(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const creds = campaignCredentials();
  const q = request.nextUrl.searchParams.get("lugar");
  if (q) {
    if (!creds.ok) return NextResponse.json({ locations: [] });
    try { return NextResponse.json({ locations: await searchLocations(creds, q.slice(0, 60)) }); }
    catch (e) { return NextResponse.json({ locations: [], error: e instanceof Error ? e.message : "Error" }); }
  }
  const campaigns = await db()`SELECT id::text AS id, name, daily_budget::float AS "dailyBudget", currency, days, age_min AS "ageMin", age_max AS "ageMax", gender,
      locations, primary_text AS "primaryText", headline, media_kind AS "mediaKind", media_name AS "mediaName", status, error,
      meta_campaign_id AS "metaCampaignId", meta_ad_id AS "metaAdId", created_by AS "createdBy", created_at AS "createdAt", activated_at AS "activatedAt"
    FROM meta_campaigns ORDER BY created_at DESC LIMIT 50`;
  let account = null as null | { currency: string; timezone: string; name: string; status: number }, accountError: string | null = null;
  if (creds.ok) { try { account = await accountInfo(creds); } catch (e) { accountError = e instanceof Error ? e.message : "No se pudo leer la cuenta."; } }
  return NextResponse.json({ configured: creds.ok, missing: creds.ok ? [] : creds.missing, account, accountError, adAccountId: creds.ok ? creds.account.replace("act_", "") : null, limits: CAMPAIGN_LIMITS, campaigns });
}

export async function POST(request: NextRequest) {
  const { user, error } = await guard(request); if (error) return error;
  const creds = campaignCredentials();
  if (!creds.ok) return NextResponse.json({ error: `Falta configurar en EasyPanel: ${creds.missing.join(", ")}.` }, { status: 400 });

  const contentType = request.headers.get("content-type") ?? "";
  // Activar / pausar una campaña ya creada.
  if (contentType.includes("application/json")) {
    const body = await request.json().catch(() => ({}));
    const rows = await db()`SELECT id::text AS id, name, daily_budget::float AS "dailyBudget", days, status, meta_campaign_id AS c, meta_adset_id AS s, meta_ad_id AS a FROM meta_campaigns WHERE id = ${String(body.id ?? "")}::uuid`.catch(() => []);
    const row = rows[0];
    if (!row) return NextResponse.json({ error: "Campaña no encontrada." }, { status: 404 });
    if (!row.c || !row.s || !row.a) return NextResponse.json({ error: "Esta campaña no terminó de crearse en Meta." }, { status: 409 });
    if (body.action === "activate") {
      if (row.status === "ACTIVE") return NextResponse.json({ ok: true });
      // El administrador debe confirmar el presupuesto exacto que va a gastar.
      if (body.acceptSpend !== true || Number(body.confirmDaily) !== Number(row.dailyBudget))
        return NextResponse.json({ error: "Confirma el presupuesto diario para activar." }, { status: 409 });
      try { await setCampaignStatus(creds, { campaignId: row.c, adsetId: row.s, adId: row.a }, "ACTIVE"); }
      catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Meta no la activó." }, { status: 502 }); }
      await db()`UPDATE meta_campaigns SET status='ACTIVE', error=NULL, activated_at=now(), activated_by=${user.name}, updated_at=now() WHERE id=${row.id}::uuid`;
      await audit("META_CAMPAIGN_ACTIVATE", { id: row.id, name: row.name, dailyBudget: row.dailyBudget, estimate: spendEstimate(row.dailyBudget, row.days) }, user.name);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "pause") {
      try { await setCampaignStatus(creds, { campaignId: row.c, adsetId: row.s, adId: row.a }, "PAUSED"); }
      catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Meta no la pausó." }, { status: 502 }); }
      await db()`UPDATE meta_campaigns SET status='PAUSED', updated_at=now() WHERE id=${row.id}::uuid`;
      await audit("META_CAMPAIGN_PAUSE", { id: row.id, name: row.name }, user.name);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
  }

  // Crear campaña nueva (formulario con el video o la imagen).
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Formulario no válido." }, { status: 400 });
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

  let currency: string | null = null;
  try { currency = (await accountInfo(creds)).currency || null; } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo leer la cuenta." }, { status: 502 }); }

  const [row] = await db()`INSERT INTO meta_campaigns (name, daily_budget, currency, days, age_min, age_max, gender, locations, primary_text, headline, media_kind, media_name, created_by)
    VALUES (${input.name}, ${input.dailyBudget}, ${currency}, ${input.days}, ${input.ageMin}, ${input.ageMax}, ${input.gender}, ${JSON.stringify(input.locations)}::text::jsonb,
      ${input.primaryText}, ${input.headline || null}, ${input.mediaKind}, ${file.name.slice(0, 200)}, ${user.name}) RETURNING id::text AS id`;
  const save = (ids: { campaignId?: string; adsetId?: string; creativeId?: string; adId?: string; videoId?: string; imageHash?: string }) =>
    db()`UPDATE meta_campaigns SET meta_campaign_id=${ids.campaignId ?? null}, meta_adset_id=${ids.adsetId ?? null}, meta_creative_id=${ids.creativeId ?? null},
      meta_ad_id=${ids.adId ?? null}, meta_video_id=${ids.videoId ?? null}, meta_image_hash=${ids.imageHash ?? null}, updated_at=now() WHERE id=${row.id}::uuid`.then(() => undefined);

  const result = await createPausedCampaign(creds, input, file, save);
  await save(result.ids);
  await db()`UPDATE meta_campaigns SET status=${result.error ? "ERROR" : "PAUSED"}, error=${result.error}, updated_at=now() WHERE id=${row.id}::uuid`;
  await audit("META_CAMPAIGN_CREATE", { id: row.id, name: input.name, dailyBudget: input.dailyBudget, currency, error: result.error, metaCampaignId: result.ids.campaignId ?? null }, user.name);
  if (result.error) return NextResponse.json({ error: `${result.error}${result.ids.campaignId ? " (Lo creado quedó en pausa: no gasta.)" : ""}`, id: row.id }, { status: 502 });
  return NextResponse.json({ ok: true, id: row.id });
}
