import { NextRequest, NextResponse } from "next/server";
import { adminOnly, getSession } from "@/lib/auth";
import { flowState, publishDraft, restoreVersion, saveDraft, setAppliesTo, unpublish } from "@/lib/seller-flow";
import { cleanFlow, DEFAULT_FLOW } from "@/lib/seller-flow-rules";

// Flujo del vendedor IA. Solo administradores: cambia lo que dice el bot a los clientes.
export async function GET(request: NextRequest) {
  const denied = await adminOnly(request); if (denied) return denied;
  return NextResponse.json(await flowState());
}

export async function PUT(request: NextRequest) {
  const denied = await adminOnly(request); if (denied) return denied;
  const user = await getSession(request);
  const body = await request.json().catch(() => null);
  const parsed = cleanFlow(body?.flow);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  await saveDraft(parsed.flow, user?.name ?? "admin");
  return NextResponse.json({ ok: true, ...(await flowState()) });
}

export async function POST(request: NextRequest) {
  const denied = await adminOnly(request); if (denied) return denied;
  const user = await getSession(request);
  const by = user?.name ?? "admin";
  const body = await request.json().catch(() => null);
  const action = String(body?.action ?? "");
  if (action === "publish") {
    const parsed = body?.flow ? cleanFlow(body.flow) : null;
    if (parsed && !parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    if (parsed?.ok) await saveDraft(parsed.flow, by);
    await publishDraft(by);
  } else if (action === "appliesTo") {
    const niche = typeof body?.niche === "string" && body.niche.trim() ? body.niche.trim().slice(0, 80) : null;
    await setAppliesTo(niche);
  } else if (action === "unpublish") await unpublish();
  else if (action === "reset") await saveDraft(DEFAULT_FLOW, by);
  else if (action === "restore") {
    if (!(await restoreVersion(Number(body?.version), by))) return NextResponse.json({ error: "Esa versión no existe." }, { status: 404 });
  } else return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
  return NextResponse.json({ ok: true, ...(await flowState()) });
}
