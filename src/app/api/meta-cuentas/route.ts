import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { accountSummary, checkAccount, discover, listAccounts } from "@/lib/meta-accounts";
import { campaignCredentials, graph, normalizeAccountId } from "@/lib/meta-campaigns";

// Cuentas publicitarias: agregar (detectadas o a mano), separar por nicho, marcar de alumno y supervisar resultados. Solo administradores.
async function guard(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { error: NextResponse.json({ error: "Sesión requerida." }, { status: 401 }) };
  if (user.role !== "ADMIN") return { error: NextResponse.json({ error: "Solo administradores." }, { status: 403 }) };
  return { user };
}
const clean = (v: unknown, max: number) => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
let businessCache: { id: string; name: string } | null = null;
/** ID de tu portafolio (el que el alumno usa para compartirte su cuenta como socio). */
async function myBusiness(creds: ReturnType<typeof campaignCredentials>) {
  if (businessCache || !creds.ok) return businessCache;
  const info = await graph(creds, creds.account, "GET", { fields: "business{id,name}" }).catch(() => null);
  if (info?.business?.id) businessCache = { id: String(info.business.id), name: String(info.business.name ?? "") };
  return businessCache;
}

export async function GET(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const creds = campaignCredentials();
  const params = request.nextUrl.searchParams;
  if (params.get("detectar")) {
    if (!creds.ok) return NextResponse.json({ error: "Falta el token de Meta." }, { status: 400 });
    try { return NextResponse.json(await discover(creds)); }
    catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo detectar." }, { status: 502 }); }
  }
  const accounts = await listAccounts();
  const period = params.get("periodo") === "30" ? "last_30d" : params.get("periodo") === "hoy" ? "today" : "last_7d";
  const summaries = creds.ok ? await Promise.all(accounts.filter((a) => a.active).map((a) => accountSummary(creds, a.accountId, period))) : [];
  return NextResponse.json({ accounts, summaries, period, business: await myBusiness(creds), tokenReady: creds.ok });
}

export async function POST(request: NextRequest) {
  const { user, error } = await guard(request); if (error) return error;
  const creds = campaignCredentials();
  if (!creds.ok) return NextResponse.json({ error: "Falta el token de Meta." }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const raw = String(body.accountId ?? "").trim();
  if (!/^(act_)?\d{5,}$/.test(raw)) return NextResponse.json({ error: "El ID de la cuenta publicitaria son solo números (ej.: 1420500280246158)." }, { status: 400 });
  const accountId = normalizeAccountId(raw);
  let info;
  try { info = await checkAccount(creds, accountId); }
  catch { return NextResponse.json({ error: "El CRM no tiene acceso a esa cuenta. Si es de un alumno, primero debe compartirla con tu portafolio como socio y tú asignarla al usuario del sistema (mira “¿Cómo agrego la cuenta de un alumno?”)." }, { status: 403 }); }
  const owner = body.owner === "STUDENT" ? "STUDENT" : "MINE";
  const mode = owner === "STUDENT" && body.mode !== "MANAGE" ? "READ" : body.mode === "READ" ? "READ" : "MANAGE";
  const label = clean(body.label, 60) ?? info.name ?? accountId;
  const [row] = await db()`INSERT INTO meta_ad_accounts (account_id, label, niche, page_id, page_name, owner, student_name, mode, currency, business_name, notes, created_by)
    VALUES (${accountId}, ${label}, ${clean(body.niche, 40)}, ${clean(body.pageId, 30)}, ${clean(body.pageName, 80)}, ${owner}, ${owner === "STUDENT" ? clean(body.studentName, 60) : null},
      ${mode}, ${info.currency}, ${info.businessName}, ${clean(body.notes, 300)}, ${user.name})
    ON CONFLICT (account_id) DO UPDATE SET label=EXCLUDED.label, niche=EXCLUDED.niche, page_id=COALESCE(EXCLUDED.page_id, meta_ad_accounts.page_id), page_name=COALESCE(EXCLUDED.page_name, meta_ad_accounts.page_name),
      owner=EXCLUDED.owner, student_name=EXCLUDED.student_name, mode=EXCLUDED.mode, active=true, currency=EXCLUDED.currency, business_name=EXCLUDED.business_name, notes=EXCLUDED.notes, updated_at=now()
    RETURNING id::text AS id`;
  await db()`INSERT INTO crm_audit_log(action,details,actor_name) VALUES ('META_ACCOUNT_ADD',${JSON.stringify({ accountId, label, owner, mode })}::text::jsonb,${user.name})`;
  return NextResponse.json({ ok: true, id: row.id, name: info.name });
}

export async function PUT(request: NextRequest) {
  const { user, error } = await guard(request); if (error) return error;
  const body = await request.json().catch(() => ({}));
  const owner = body.owner === "STUDENT" ? "STUDENT" : "MINE";
  const mode = body.mode === "READ" ? "READ" : "MANAGE";
  const rows = await db()`UPDATE meta_ad_accounts SET label=COALESCE(${clean(body.label, 60)}, label), niche=${clean(body.niche, 40)}, page_id=${clean(body.pageId, 30)}, page_name=${clean(body.pageName, 80)},
      owner=${owner}, student_name=${owner === "STUDENT" ? clean(body.studentName, 60) : null}, mode=${mode}, active=${body.active !== false}, notes=${clean(body.notes, 300)}, updated_at=now()
    WHERE id=${String(body.id ?? "")}::uuid RETURNING account_id`.catch(() => []);
  if (!rows.length) return NextResponse.json({ error: "Cuenta no encontrada." }, { status: 404 });
  await db()`INSERT INTO crm_audit_log(action,details,actor_name) VALUES ('META_ACCOUNT_EDIT',${JSON.stringify({ accountId: rows[0].account_id, owner, mode })}::text::jsonb,${user.name})`;
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const { user, error } = await guard(request); if (error) return error;
  const id = request.nextUrl.searchParams.get("id") ?? "";
  // Solo la quita del CRM: en Meta no se borra nada.
  const rows = await db()`DELETE FROM meta_ad_accounts WHERE id=${id}::uuid AND NOT is_main RETURNING account_id`.catch(() => []);
  if (!rows.length) return NextResponse.json({ error: "No se puede quitar (no existe o es la cuenta principal)." }, { status: 400 });
  await db()`INSERT INTO crm_audit_log(action,details,actor_name) VALUES ('META_ACCOUNT_REMOVE',${JSON.stringify({ accountId: rows[0].account_id })}::text::jsonb,${user.name})`;
  return NextResponse.json({ ok: true });
}
