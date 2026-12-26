import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { adminOnly } from "@/lib/auth";
import { forgetLines, listLines, sealSecret } from "@/lib/wa-lines";
import { LINE_WEBHOOK_EVENTS, lineTag, linePhone, toNumberChoices, validateNewLines } from "@/lib/wa-lines-rules";

// Números de WhatsApp del CRM (Configuración → Números de WhatsApp). Solo administradores.
// La API key se pega una vez, se guarda cifrada y nunca se devuelve.
const API = "https://api.ycloud.com/v2";

async function ycloud(apiKey: string, path: string, init: RequestInit = {}) {
  const response = await fetch(`${API}${path}`, { ...init, headers: { "X-API-Key": apiKey, "Content-Type": "application/json", ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15000) });
  const payload = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, payload: payload as Record<string, any> };
}

async function accountNumbers(apiKey: string) {
  const res = await ycloud(apiKey, "/whatsapp/phoneNumbers?limit=100");
  if (res.status === 401 || res.status === 403) throw new Error("YCloud no aceptó esa API key. Cópiala de nuevo desde YCloud → Developers → API Keys.");
  if (!res.ok) throw new Error(`YCloud no respondió (HTTP ${res.status}). Prueba otra vez en un momento.`);
  return toNumberChoices(res.payload);
}

function webhookUrl() {
  const base = (process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
  return base ? `${base}/api/webhook/ycloud` : null;
}

/** Deja la cuenta de YCloud enviando sus mensajes al CRM. Devuelve el secreto con el que firma. */
async function ensureWebhook(apiKey: string): Promise<{ secret: string | null; id: string | null }> {
  if (apiKey === process.env.YCLOUD_API_KEY) return { secret: null, id: null }; // Misma cuenta que el número principal: ya llega.
  const shared = (await listLines()).find((line) => !line.main && line.apiKey === apiKey && line.webhookSecret);
  if (shared) {
    const [row] = await db()`SELECT webhook_id AS id FROM whatsapp_lines WHERE id=${shared.id} LIMIT 1`;
    return { secret: shared.webhookSecret, id: row?.id ? String(row.id) : null };
  }
  const url = webhookUrl();
  if (!url) throw new Error("Falta APP_BASE_URL en el servidor (la dirección pública del CRM).");
  const list = await ycloud(apiKey, "/webhookEndpoints?limit=100");
  const found = Array.isArray(list.payload?.items) ? list.payload.items.find((item: any) => String(item?.url ?? "").replace(/\/$/, "") === url) : null;
  let endpoint: Record<string, any> | null = null;
  if (found?.id) {
    const id = encodeURIComponent(String(found.id));
    await ycloud(apiKey, `/webhookEndpoints/${id}`, { method: "PATCH", body: JSON.stringify({ enabledEvents: LINE_WEBHOOK_EVENTS, status: "active" }) });
    const one = await ycloud(apiKey, `/webhookEndpoints/${id}`);
    endpoint = one.ok && one.payload?.secret ? one.payload : (await ycloud(apiKey, `/webhookEndpoints/${id}/rotateSecret`, { method: "POST" })).payload;
  } else {
    const created = await ycloud(apiKey, "/webhookEndpoints", { method: "POST",
      body: JSON.stringify({ url, enabledEvents: LINE_WEBHOOK_EVENTS, status: "active", description: "CRM: recibir mensajes de WhatsApp" }) });
    if (!created.ok) throw new Error(`YCloud no dejó crear el aviso de mensajes (HTTP ${created.status}).`);
    endpoint = created.payload;
  }
  if (!endpoint?.secret) throw new Error("YCloud no entregó la clave del aviso de mensajes. Prueba otra vez.");
  return { secret: String(endpoint.secret), id: endpoint.id ? String(endpoint.id) : null };
}

export async function GET(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const lines = await listLines();
  const counts = await db()`SELECT business_phone AS phone, COUNT(*)::int AS chats FROM conversations
    WHERE business_phone IS NOT NULL AND last_inbound_at > now() - interval '30 days' GROUP BY business_phone`.catch(() => []);
  return NextResponse.json({
    webhookUrl: webhookUrl(),
    lines: lines.map((line) => ({ id: line.id, phone: line.phone, label: line.label, main: line.main, tag: lineTag(line.label, line.phone),
      sameAccount: !line.main && !line.webhookSecret, chats30d: Number(counts.find((c) => c.phone === line.phone)?.chats ?? 0) })),
  });
}

export async function POST(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const body = await request.json().catch(() => ({})) as { action?: string; apiKey?: string; label?: string; phones?: string[] };
  const apiKey = String(body.apiKey ?? "").trim();
  try {
    if (body.action === "preview") {
      if (apiKey.length < 16) return NextResponse.json({ error: "Pega la API key completa de esa cuenta de YCloud." }, { status: 400 });
      const connected = new Set((await listLines()).map((line) => line.phone));
      return NextResponse.json({ numbers: (await accountNumbers(apiKey)).map((n) => ({ ...n, connected: connected.has(n.phone) })) });
    }
    if (body.action === "add") {
      const problem = validateNewLines(body);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      const numbers = await accountNumbers(apiKey);
      const connected = new Set((await listLines()).map((line) => line.phone));
      const chosen = [...new Set((body.phones ?? []).map(linePhone))];
      const missing = chosen.filter((phone) => !numbers.some((n) => n.phone === phone));
      if (missing.length) return NextResponse.json({ error: "Ese número no está en esa cuenta de YCloud." }, { status: 400 });
      const fresh = chosen.filter((phone) => !connected.has(phone));
      if (!fresh.length) return NextResponse.json({ error: "Esos números ya están en el CRM." }, { status: 400 });
      const hook = await ensureWebhook(apiKey);
      const label = String(body.label).trim();
      for (const phone of fresh) {
        const info = numbers.find((n) => n.phone === phone)!;
        const name = fresh.length > 1 ? `${label} ${fresh.indexOf(phone) + 1}` : label;
        await db()`INSERT INTO whatsapp_lines (phone, label, verified_name, waba_id, api_key_enc, webhook_secret_enc, webhook_id)
          VALUES (${phone}, ${name}, ${info.name || null}, ${info.wabaId}, ${sealSecret(apiKey)}, ${hook.secret ? sealSecret(hook.secret) : null}, ${hook.id})
          ON CONFLICT (phone) DO NOTHING`;
      }
      forgetLines();
      return NextResponse.json({ added: fresh.length });
    }
    return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo conectar con YCloud." }, { status: 502 });
  }
}

export async function PATCH(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const body = await request.json().catch(() => ({})) as { id?: string; label?: string };
  const label = String(body.label ?? "").trim();
  if (!body.id || !label || label.length > 40) return NextResponse.json({ error: "Nombre no válido." }, { status: 400 });
  await db()`UPDATE whatsapp_lines SET label=${label} WHERE id=${body.id}`;
  forgetLines();
  return NextResponse.json({ ok: true });
}

/** Quita un número del CRM. Si nadie más usa esa cuenta, también se borra su aviso de mensajes en YCloud. */
export async function DELETE(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Falta el número." }, { status: 400 });
  const line = (await listLines()).find((l) => l.id === id);
  if (!line) return NextResponse.json({ error: "Ese número no está en el CRM." }, { status: 404 });
  const [row] = await db()`DELETE FROM whatsapp_lines WHERE id=${id} RETURNING webhook_id AS "webhookId"`;
  forgetLines();
  const others = (await listLines()).filter((l) => l.apiKey === line.apiKey);
  if (row?.webhookId && !others.length) await ycloud(line.apiKey, `/webhookEndpoints/${encodeURIComponent(String(row.webhookId))}`, { method: "DELETE" }).catch(() => null);
  return NextResponse.json({ ok: true });
}
