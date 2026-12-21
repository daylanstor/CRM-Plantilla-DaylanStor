import { db } from "@/lib/database";
import { aiConfigured } from "@/lib/ai-provider";
import { geminiJson } from "@/lib/gemini";
import { limaDate, limaStart } from "@/lib/lima-time";
import { promosAllowed } from "@/lib/followup-steps";
import { sendPush } from "@/lib/push";
import { describeProposal, parseReview, reviewPrompt, similarRule, type ReviewGuide } from "@/lib/asistente-rules";

// Revisión nocturna de la IA vendedora: después de las 10 p. m. (hora de Lima) lee los chats del día donde respondió la IA
// y guarda propuestas de reglas nuevas para las fichas. No cambia nada: el dueño aprueba cada una en el Asistente.
// La tienda de juguetes no se revisa (su vendedor se queda como está).

const REVIEW_HOUR = 22;
const MAX_CHATS = 12;
const MAX_PROPOSALS = 6;
let lastCheck = 0;

export async function processNightlyReview() {
  if (Date.now() - lastCheck < 10 * 60_000) return 0;
  lastCheck = Date.now();
  const limaHour = (new Date().getUTCHours() + 19) % 24;
  if (limaHour < REVIEW_HOUR || !aiConfigured()) return 0;
  const today = limaDate();
  const claimed = await db()`INSERT INTO assistant_review_runs (review_date, nightly_at) VALUES (${today}::date, now())
    ON CONFLICT (review_date) DO UPDATE SET nightly_at = now() WHERE assistant_review_runs.nightly_at IS NULL RETURNING review_date`;
  if (!claimed.length) return 0;
  const start = limaStart(today);
  const result = await runReview(today, start, new Date(Date.parse(start) + 86_400_000).toISOString());
  if (result.proposals) await sendPush("ADVISOR", { title: "✨ Revisión de tu IA", body: `${result.proposals} mejora(s) para aprobar en el Asistente.`, url: "/?asistente=1", tag: "asistente-review" });
  return result.proposals;
}

/** Revisa los chats entre "from" y "to" (la nocturna: el día; "Revisar ahora": las últimas 24 h). Guarda con la fecha "date". */
export async function runReviewLast24h() {
  return runReview(limaDate(), new Date(Date.now() - 86_400_000).toISOString(), new Date().toISOString());
}

export async function runReview(date: string, from: string, to: string) {
  const sql = db();
  const chats = await sql`SELECT c.id::text AS id, c.interest_product AS product, COUNT(m.id)::int AS n
    FROM conversations c JOIN messages m ON m.conversation_id = c.id AND m.created_at >= ${from}::timestamptz AND m.created_at < ${to}::timestamptz
    WHERE EXISTS (SELECT 1 FROM messages a WHERE a.conversation_id = c.id AND a.sender = 'AI' AND a.created_at >= ${from}::timestamptz AND a.created_at < ${to}::timestamptz)
    GROUP BY c.id HAVING COUNT(m.id) >= 4 ORDER BY COUNT(m.id) DESC LIMIT 80`;
  const pending = await sql`SELECT proposal FROM assistant_reviews WHERE status = 'PENDING' OR created_at > now() - interval '14 days'`;
  const known: { id: string; rule: string }[] = pending.map((p) => ({ id: String(p.proposal?.args?.id ?? ""), rule: String(p.proposal?.args?.texto ?? "") }));
  let saved = 0, reviewed = 0, skippedToys = 0, skippedNoProduct = 0;
  // Se miran hasta 80 chats del periodo: los de juguetes se saltan sin ocupar cupo; se revisan hasta MAX_CHATS.
  for (const chat of chats) {
    if (saved >= MAX_PROPOSALS || reviewed >= MAX_CHATS) break;
    const [product] = chat.product ? await sql`SELECT id::text AS id, title, content, niche FROM knowledge_entries
      WHERE category='PRODUCTO' AND status='APPROVED' AND title=${String(chat.product)} LIMIT 1` : [];
    if (!product) { skippedNoProduct++; continue; }
    if (promosAllowed(product.niche)) { skippedToys++; continue; }
    const others = await sql`SELECT id::text AS id, title, content FROM knowledge_entries WHERE status='APPROVED' AND category<>'PRODUCTO'
      AND niche IS NOT DISTINCT FROM ${product.niche ?? null} ORDER BY updated_at DESC LIMIT 3`;
    const guides: ReviewGuide[] = [product, ...others].map((g) => ({ id: String(g.id), title: String(g.title), content: String(g.content ?? "") }));
    const msgs = await sql`SELECT direction, sender, content_type AS tipo, left(coalesce(body,''), 500) AS texto FROM messages
      WHERE conversation_id=${chat.id} AND created_at < ${to}::timestamptz ORDER BY created_at DESC LIMIT 40`;
    const transcript = msgs.reverse().map((m) => `${m.direction === "INBOUND" ? "CLIENTE" : m.sender === "AI" ? "IA" : "TIENDA"}: ${m.tipo !== "text" && !m.texto ? `[${m.tipo}]` : m.texto}`).join("\n");
    reviewed++;
    try {
      const { data } = await geminiJson(reviewPrompt({ transcript, product: String(product.title), guides }), { maxOutputTokens: 2048, temperature: 0.2, conversationId: chat.id });
      for (const f of parseReview(data, guides.map((g) => g.id))) {
        if (saved >= MAX_PROPOSALS) break;
        if (known.some((k) => k.id === f.entryId && similarRule(k.rule, f.rule))) continue;
        const title = guides.find((g) => g.id === f.entryId)?.title ?? "ficha";
        const proposal = describeProposal("agregar_a_ficha", { id: f.entryId, texto: f.rule }, title);
        if (!proposal) continue;
        await sql`INSERT INTO assistant_reviews (review_date, conversation_id, problem, example, proposal)
          VALUES (${date}::date, ${chat.id}, ${f.problem}, ${f.example || null}, ${JSON.stringify(proposal)}::text::jsonb)`;
        known.push({ id: f.entryId, rule: f.rule });
        saved++;
      }
    } catch (e) {
      console.error("[revision-ia]", e instanceof Error ? e.message.slice(0, 160) : "error");
    }
  }
  await sql`INSERT INTO assistant_review_runs (review_date, chats, proposals, skipped_toys, skipped_no_product)
    VALUES (${date}::date, ${reviewed}, ${saved}, ${skippedToys}, ${skippedNoProduct})
    ON CONFLICT (review_date) DO UPDATE SET chats = assistant_review_runs.chats + ${reviewed}, proposals = assistant_review_runs.proposals + ${saved},
      skipped_toys = ${skippedToys}, skipped_no_product = ${skippedNoProduct}`;
  console.log("[revision-ia]", JSON.stringify({ date, reviewed, saved, skippedToys, skippedNoProduct }));
  return { reviewed, proposals: saved, skippedToys, skippedNoProduct };
}
