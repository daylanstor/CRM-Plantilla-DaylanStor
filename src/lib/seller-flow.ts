import { db } from "@/lib/database";
import { generateContent } from "@/lib/ai-provider";
import { sameNiche } from "@/lib/niches";
import { cleanFlow, DEFAULT_FLOW, flowPrompt, parseStage, sameFlow, stagePrompt, type Flow } from "@/lib/seller-flow-rules";

// Flujo del vendedor IA: borrador editable, publicación y versiones. Sin publicar, el vendedor no cambia.
type Row = { draft: unknown; published: unknown; version: number; draft_updated_at: string | null; published_at: string | null; applies_to: string | null };
const parse = (raw: unknown): Flow | null => { const r = cleanFlow(raw); return r.ok ? r.flow : null; };

export async function flowState() {
  const [row] = (await db()`SELECT draft, published, version, draft_updated_at, published_at, applies_to FROM seller_flow WHERE id = 1`) as unknown as Row[];
  const published = parse(row?.published);
  const draft = parse(row?.draft) ?? published ?? DEFAULT_FLOW;
  const versions = await db()`SELECT version, published_at AS "publishedAt", published_by AS "publishedBy" FROM seller_flow_versions ORDER BY version DESC LIMIT 15`;
  const niches = await db()`SELECT DISTINCT ON (niche) niche, title FROM knowledge_entries WHERE category = 'PRODUCTO' AND status = 'APPROVED' AND niche IS NOT NULL ORDER BY niche, title`;
  return { draft, appliesTo: row?.applies_to ?? null, niches: niches.map((n) => ({ niche: String(n.niche), product: String(n.title) })),
    isPublished: Boolean(published), dirty: !sameFlow(draft, published), version: row?.version ?? 0,
    publishedAt: row?.published_at ?? null, draftUpdatedAt: row?.draft_updated_at ?? null, versions };
}

export async function saveDraft(flow: Flow, by: string) {
  await db()`UPDATE seller_flow SET draft = ${JSON.stringify(flow)}::text::jsonb, draft_updated_at = now(), updated_by = ${by} WHERE id = 1`;
  cache = null;
}

export async function publishDraft(by: string) {
  const [row] = (await db()`SELECT draft, version FROM seller_flow WHERE id = 1`) as unknown as Row[];
  const flow = parse(row?.draft) ?? DEFAULT_FLOW;
  const version = (row?.version ?? 0) + 1;
  await db()`INSERT INTO seller_flow_versions (version, flow, published_by) VALUES (${version}, ${JSON.stringify(flow)}::text::jsonb, ${by})`;
  await db()`UPDATE seller_flow SET published = ${JSON.stringify(flow)}::text::jsonb, draft = ${JSON.stringify(flow)}::text::jsonb, version = ${version}, published_at = now(), updated_by = ${by} WHERE id = 1`;
  cache = null;
  return version;
}

/** Rubro al que se aplica el flujo publicado (null = a ninguno). */
export async function setAppliesTo(niche: string | null) {
  await db()`UPDATE seller_flow SET applies_to = ${niche} WHERE id = 1`;
  cache = null;
}

export async function unpublish() { await db()`UPDATE seller_flow SET published = NULL WHERE id = 1`; cache = null; }

/** Carga una versión anterior en el borrador (no la publica hasta que se pulse Publicar). */
export async function restoreVersion(version: number, by: string) {
  const [row] = await db()`SELECT flow FROM seller_flow_versions WHERE version = ${version}`;
  const flow = parse(row?.flow);
  if (!flow) return false;
  await saveDraft(flow, by);
  return true;
}

let cache: { at: number; text: string; appliesTo: string | null } | null = null;
/** Texto del flujo publicado para el prompt: solo si el chat es del rubro elegido; en cualquier otro caso "". Se guarda 30 s en memoria. */
export async function publishedFlowPrompt(niche: string | null | undefined): Promise<string> {
  if (!cache || Date.now() - cache.at > 30_000) {
    let text = ""; let appliesTo: string | null = null;
    try {
      const [row] = (await db()`SELECT published, applies_to FROM seller_flow WHERE id = 1`) as unknown as Array<{ published: unknown; applies_to: string | null }>;
      const flow = parse(row?.published);
      text = flow ? flowPrompt(flow) : ""; appliesTo = row?.applies_to ?? null;
    } catch { text = ""; }
    cache = { at: Date.now(), text, appliesTo };
  }
  return sameNiche(cache.appliesTo, niche) ? cache.text : "";
}

/** En qué etapa del borrador va la conversación de prueba (para marcarla en el mapa). Nunca falla: si no puede, devuelve null. */
export async function detectStage(transcript: string): Promise<string | null> {
  try {
    const model = process.env.GOOGLE_AI_MODEL; if (!model) return null;
    const [row] = (await db()`SELECT draft, published FROM seller_flow WHERE id = 1`) as unknown as Array<{ draft: unknown; published: unknown }>;
    const flow = parse(row?.draft) ?? parse(row?.published) ?? DEFAULT_FLOW;
    const r = await generateContent(model, [{ text: stagePrompt(flow, transcript) }], { temperature: 0, maxOutputTokens: 60, json: true }, 15000);
    if (!r.ok) return null;
    const parts = r.payload?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((p: { text?: string }) => p.text ?? "").join("") : "";
    return parseStage(text, flow);
  } catch { return null; }
}
