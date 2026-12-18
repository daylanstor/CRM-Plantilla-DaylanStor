import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { adminOnly } from "@/lib/auth";
import { aiConfigured } from "@/lib/ai-provider";
import { geminiJson } from "@/lib/gemini";
import { BRAND } from "@/lib/brand";
import { addDays, limaDate, limaStart } from "@/lib/lima-time";
import { listAccounts } from "@/lib/meta-accounts";
import { metaInsights } from "@/lib/meta-insights";
import { calendarText } from "@/lib/lima-order-rules";
import { assistantPrompt, describeProposal, isWriteTool, maskPhones, parseAgentStep, type ChatTurn, type Proposal } from "@/lib/asistente-rules";
import { POST as simulatorPost } from "@/app/api/simulator/route";
import { POST as redactorPost } from "@/app/api/redactor/route";

// Asistente del CRM (botón ✨ "Asistente"). Solo administradores. La IA usa herramientas de lectura sola;
// lo que cambia datos vuelve como "propuesta" y se aplica en /api/asistente/aprobar cuando el dueño toca Aprobar.
// No envía mensajes a clientes, no gasta dinero y no crea ni activa campañas.

const MAX_STEPS = 6;
const clip = (value: unknown, max = 3500) => maskPhones(typeof value === "string" ? value : JSON.stringify(value)).slice(0, max);
const isId = (v: unknown) => typeof v === "string" && /^[0-9a-f-]{32,36}$/i.test(v);

async function runReadTool(name: string, args: Record<string, unknown>, request: Request): Promise<string> {
  const sql = db();
  if (name === "resumen_dia") {
    const today = limaDate(), start = limaStart(today), yStart = limaStart(addDays(today, -1));
    const [o] = await sql`SELECT
        COUNT(*) FILTER (WHERE created_at >= ${start}::timestamptz)::int AS hoy,
        COALESCE(SUM(total_pen) FILTER (WHERE created_at >= ${start}::timestamptz),0)::float AS "montoHoy",
        COUNT(*) FILTER (WHERE created_at >= ${yStart}::timestamptz AND created_at < ${start}::timestamptz)::int AS ayer,
        COUNT(*) FILTER (WHERE status='PENDING')::int AS pendientes
      FROM sales_orders WHERE status<>'CANCELLED'`;
    const [c] = await sql`SELECT
        COUNT(*) FILTER (WHERE created_at >= ${start}::timestamptz)::int AS "chatsNuevosHoy",
        COUNT(*) FILTER (WHERE last_inbound_at IS NOT NULL AND (last_outbound_at IS NULL OR last_inbound_at > last_outbound_at)
          AND last_inbound_at > now() - interval '24 hours')::int AS "sinResponder24h",
        COUNT(*) FILTER (WHERE automation_mode='HUMAN')::int AS "enModoAsesor"
      FROM conversations`;
    return clip({ fecha: today, pedidos: o, chats: c });
  }
  if (name === "buscar_chats") {
    const q = String(args.texto ?? "").trim().slice(0, 60);
    if (q.length < 2) return "Falta el texto a buscar.";
    const digits = q.replace(/\D/g, "");
    const rows = await sql`SELECT cv.id::text AS "conversationId", ct.display_name AS nombre, right(ct.whatsapp_phone, 3) AS "telFinal",
        cv.automation_mode AS modo, cv.lead_level AS nivel, cv.interest_product AS producto, cv.last_inbound_at AS "ultimoMensaje"
      FROM conversations cv JOIN contacts ct ON ct.id = cv.contact_id
      WHERE ct.display_name ILIKE ${"%" + q + "%"} OR (${digits.length >= 4} AND ct.whatsapp_phone LIKE ${"%" + digits + "%"})
      ORDER BY cv.updated_at DESC LIMIT 8`;
    return rows.length ? clip(rows) : "No encontré chats con ese nombre o número.";
  }
  if (name === "leer_chat") {
    let id = isId(args.conversationId) ? String(args.conversationId) : "";
    const digits = String(args.telefono ?? "").replace(/\D/g, "");
    if (!id && digits.length >= 6) {
      const [r] = await sql`SELECT cv.id::text AS id FROM conversations cv JOIN contacts ct ON ct.id=cv.contact_id
        WHERE ct.whatsapp_phone LIKE ${"%" + digits.slice(-9)} ORDER BY cv.updated_at DESC LIMIT 1`;
      id = r?.id ?? "";
    }
    if (!id) return "Necesito el conversationId (usa buscar_chats).";
    const [head] = await sql`SELECT ct.display_name AS nombre, cv.automation_mode AS modo, cv.ai_summary AS resumen
      FROM conversations cv JOIN contacts ct ON ct.id=cv.contact_id WHERE cv.id=${id}`;
    if (!head) return "Ese chat no existe.";
    const msgs = await sql`SELECT direction, sender, content_type AS tipo, left(coalesce(body,''), 400) AS texto, created_at
      FROM messages WHERE conversation_id=${id} ORDER BY created_at DESC LIMIT 30`;
    const lines = msgs.reverse().map((m) => `${m.direction === "INBOUND" ? "CLIENTE" : m.sender === "AI" ? "IA" : "TIENDA"}: ${m.tipo !== "text" && !m.texto ? `[${m.tipo}]` : m.texto}`);
    return clip(`Chat de ${head.nombre ?? "cliente"} · modo ${head.modo}${head.resumen ? ` · resumen: ${head.resumen}` : ""}\n${lines.join("\n")}`, 6000);
  }
  if (name === "ver_pedidos") {
    const estado = String(args.estado ?? "todos");
    const start = limaStart(limaDate());
    const rows = await sql`SELECT so.id::text AS id, so.created_at::date AS fecha, so.status AS estado, so.total_pen::float AS total,
        so.payment_method AS pago, so.delivery_city AS ciudad, so.delivery_day AS entrega, so.customer_name AS cliente,
        (SELECT string_agg(i->>'name', ', ') FROM jsonb_array_elements(so.items) i) AS productos
      FROM sales_orders so WHERE so.status<>'CANCELLED'
        AND (${estado} <> 'pendientes' OR so.status='PENDING') AND (${estado} <> 'hoy' OR so.created_at >= ${start}::timestamptz)
      ORDER BY so.created_at DESC LIMIT 15`;
    return rows.length ? clip(rows) : "No hay pedidos con ese filtro.";
  }
  if (name === "ver_anuncios") {
    const dias = Math.min(Math.max(Number(args.dias) || 7, 1), 30);
    const today = limaDate();
    const accounts = (await listAccounts()).slice(0, 5);
    const results = await Promise.all((accounts.length ? accounts.map((a) => a.accountId) : [null]).map((id) => metaInsights(addDays(today, -(dias - 1)), today, id)));
    if (!results.some((r) => r.configured)) return "Meta Ads no está conectado en el CRM.";
    return clip(results.filter((r) => r.configured).map((r, i) => ({
      cuenta: accounts[i]?.label ?? "Principal", moneda: r.currency, gasto: r.account.spend, conversaciones: r.account.conversations,
      costoPorConversacion: r.account.conversations ? +(r.account.spend / r.account.conversations).toFixed(2) : null, error: r.error,
      campanas: r.campaigns.slice(0, 10).map((c) => ({ nombre: c.name, estado: c.status, presupuestoDiario: c.dailyBudget,
        gasto: +r.ads.filter((a) => a.campaignId === c.id).reduce((s, a) => s + a.spend, 0).toFixed(2),
        conversaciones: r.ads.filter((a) => a.campaignId === c.id).reduce((s, a) => s + a.conversations, 0) })),
    })), 5000);
  }
  if (name === "ver_fichas") {
    const rows = await sql`SELECT id::text AS id, title AS titulo, category AS tipo, status AS estado, niche AS nicho
      FROM knowledge_entries ORDER BY status, updated_at DESC LIMIT 60`;
    return clip(rows, 5000);
  }
  if (name === "leer_ficha") {
    const titulo = String(args.titulo ?? "").trim().slice(0, 120);
    const [row] = isId(args.id)
      ? await sql`SELECT id::text AS id, title, category, status, content FROM knowledge_entries WHERE id=${String(args.id)}`
      : titulo ? await sql`SELECT id::text AS id, title, category, status, content FROM knowledge_entries WHERE title ILIKE ${"%" + titulo + "%"} ORDER BY updated_at DESC LIMIT 1` : [];
    return row ? clip(`[${row.id}] ${row.title} (${row.category}, ${row.status})\n${row.content}`, 7000) : "No encontré esa ficha (usa ver_fichas).";
  }
  if (name === "escribir_anuncios") {
    const res = await redactorPost(new Request(request.url, { method: "POST", headers: { cookie: request.headers.get("cookie") ?? "", "content-type": "application/json" },
      body: JSON.stringify({ product: String(args.producto ?? ""), notes: String(args.indicaciones ?? "") }) }));
    const data = await res.json().catch(() => ({}));
    return clip(data.error ? `Error: ${data.error}` : data, 5000);
  }
  if (name === "probar_bot") {
    const turns = (Array.isArray(args.mensajes) ? args.mensajes : []).map((m) => String(m ?? "").slice(0, 300)).filter(Boolean).slice(0, 8);
    if (!turns.length) return "Dame los mensajes del cliente a simular.";
    let messages: { role: string; text?: string; kind?: string }[] = [], memories: unknown[] = [], orderDone = false;
    const log: string[] = [];
    for (const text of turns) {
      log.push(`CLIENTE: ${text}`);
      const res = await simulatorPost(new Request(request.url, { method: "POST", headers: { cookie: request.headers.get("cookie") ?? "", "content-type": "application/json" },
        body: JSON.stringify({ text, messages, memories, orderDone }) }));
      const data = await res.json().catch(() => ({}));
      if (data.error) { log.push(`ERROR: ${data.error}`); break; }
      messages = [...messages, { role: "client", text }];
      for (const m of data.messages ?? []) {
        if (m.role === "note") continue;
        messages.push(m);
        log.push(`BOT: ${m.kind && m.kind !== "text" ? `[${m.kind}]` : String(m.text ?? "").slice(0, 500)}`);
      }
      memories = data.memories ?? memories; orderDone = data.orderDone ?? orderDone;
    }
    return clip(log.join("\n"), 6000);
  }
  return "Herramienta desconocida.";
}

async function entryTitle(id: unknown) {
  if (!isId(id)) return null;
  const [row] = await db()`SELECT title FROM knowledge_entries WHERE id=${String(id)}`;
  return row ? String(row.title) : null;
}

export async function POST(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  if (!aiConfigured()) return NextResponse.json({ error: "La IA no está configurada en el CRM." }, { status: 400 });
  const body = await request.json().catch(() => null) as { turns?: unknown } | null;
  const turns: ChatTurn[] = (Array.isArray(body?.turns) ? body.turns : []).flatMap((t) => {
    const role = t?.role === "user" || t?.role === "assistant" || t?.role === "tool" ? t.role : null;
    const text = typeof t?.text === "string" ? t.text.slice(0, 7000) : "";
    return role && text ? [{ role, text } as ChatTurn] : [];
  }).slice(-30);
  if (!turns.length || turns[turns.length - 1].role !== "user") return NextResponse.json({ error: "Escribe un pedido." }, { status: 400 });

  const brand = process.env.CRM_BRAND_NAME?.trim() || BRAND.name;
  const today = calendarText(limaDate(), 1);
  const added: ChatTurn[] = [];
  const steps: string[] = [];
  try {
    for (let i = 0; i < MAX_STEPS; i++) {
      const { data } = await geminiJson(assistantPrompt({ brand, today, turns: [...turns, ...added] }), { maxOutputTokens: 3000, temperature: 0.3 });
      const step = parseAgentStep(data);
      if (!step.call) {
        const say = step.say || "Listo.";
        added.push({ role: "assistant", text: say });
        return NextResponse.json({ turns: added, steps });
      }
      if (isWriteTool(step.call.name)) {
        const title = step.call.name === "cambiar_modo_chat" ? null : await entryTitle(step.call.args.id);
        const proposal: Proposal | null = describeProposal(step.call.name, step.call.args, title);
        if (!proposal || (step.call.name !== "cambiar_modo_chat" && !title)) {
          added.push({ role: "tool", text: `${step.call.name}: datos inválidos o id inexistente. Busca el id correcto antes de proponer.` });
          continue;
        }
        const say = step.say || "Te propongo este cambio. Revísalo y toca Aprobar si está bien.";
        added.push({ role: "assistant", text: `${say}\n[PROPUESTA] ${proposal.summary}` });
        return NextResponse.json({ turns: added, steps, proposal: { ...proposal, intro: say } });
      }
      steps.push(step.call.name);
      const result = await runReadTool(step.call.name, step.call.args, request).catch((e) => `Error: ${e instanceof Error ? e.message.slice(0, 200) : "falló"}`);
      added.push({ role: "tool", text: `${step.call.name} ${JSON.stringify(step.call.args).slice(0, 200)} →\n${result}` });
    }
    added.push({ role: "assistant", text: "Revisé varias cosas pero no llegué a una respuesta. ¿Me lo dices más concreto?" });
    return NextResponse.json({ turns: added, steps });
  } catch (e) {
    console.error("[asistente]", e instanceof Error ? e.message.slice(0, 200) : "error");
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 200) : "La IA no respondió." }, { status: 500 });
  }
}
