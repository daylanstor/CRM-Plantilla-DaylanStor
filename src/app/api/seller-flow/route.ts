import { NextRequest, NextResponse } from "next/server";
import { adminOnly, getSession } from "@/lib/auth";
import { catalogChoices, flowState, publishDraft, restoreVersion, saveDraft, unpublish } from "@/lib/seller-flow";
import { cleanFlow, DEFAULT_FLOW } from "@/lib/seller-flow-rules";

// Flujo del vendedor IA, uno por producto (rubro). Solo administradores: cambia lo que dice el bot a los clientes.
const nicheOf = (raw: unknown) => typeof raw === "string" ? raw.trim().slice(0, 80) : "";

export async function GET(request: NextRequest) {
  const denied = await adminOnly(request); if (denied) return denied;
  const catalog = await catalogChoices();
  const asked = nicheOf(request.nextUrl.searchParams.get("niche"));
  const niche = catalog.niches.find((n) => n.niche === asked)?.niche ?? catalog.niches[0]?.niche ?? "";
  if (!niche) return NextResponse.json({ ...catalog, niche: "", empty: true });
  return NextResponse.json({ ...catalog, ...(await flowState(niche)) });
}

export async function PUT(request: NextRequest) {
  const denied = await adminOnly(request); if (denied) return denied;
  const user = await getSession(request);
  const body = await request.json().catch(() => null);
  const niche = nicheOf(body?.niche);
  if (!niche) return NextResponse.json({ error: "Elige un producto." }, { status: 400 });
  const parsed = cleanFlow(body?.flow);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  await saveDraft(niche, parsed.flow, user?.name ?? "admin");
  return NextResponse.json({ ok: true, ...(await flowState(niche)) });
}

export async function POST(request: NextRequest) {
  const denied = await adminOnly(request); if (denied) return denied;
  const user = await getSession(request);
  const by = user?.name ?? "admin";
  const body = await request.json().catch(() => null);
  const niche = nicheOf(body?.niche);
  if (!niche) return NextResponse.json({ error: "Elige un producto." }, { status: 400 });
  const action = String(body?.action ?? "");
  if (action === "publish") {
    const parsed = body?.flow ? cleanFlow(body.flow) : null;
    if (parsed && !parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    if (parsed?.ok) await saveDraft(niche, parsed.flow, by);
    await publishDraft(niche, by);
  } else if (action === "unpublish") await unpublish(niche);
  else if (action === "reset") await saveDraft(niche, DEFAULT_FLOW, by);
  else if (action === "restore") {
    if (!(await restoreVersion(niche, Number(body?.version), by))) return NextResponse.json({ error: "Esa versión no existe." }, { status: 404 });
  } else return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
  return NextResponse.json({ ok: true, ...(await flowState(niche)) });
}
