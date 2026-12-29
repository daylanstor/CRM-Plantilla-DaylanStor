import { db } from "@/lib/database";
import { generateContent } from "@/lib/ai-provider";
import { nicheKey } from "@/lib/niches";
import { afterSaleOffers, cleanFlow, DEFAULT_FLOW, flowPrompt, hasFlowMedia, resolveMedia, parseStage, sameFlow, stagePrompt, type Flow } from "@/lib/seller-flow-rules";

// Flujo del vendedor IA, uno por producto (rubro): borrador editable, publicación y versiones.
// Sin publicar, el vendedor de ese producto no cambia. Un rubro sin flujo publicado queda exactamente como estaba.
type Row = { draft: unknown; published: unknown; version: number; draft_updated_at: string | null; published_at: string | null };
const parse = (raw: unknown): Flow | null => { const r = cleanFlow(raw); return r.ok ? r.flow : null; };

/** Productos aprobados: sus rubros (uno por rubro, con un producto de ejemplo) y la lista completa para ofrecer productos similares. */
export async function catalogChoices() {
  const rows = await db()`SELECT title, niche, media_url AS "mediaUrl", video_url AS "videoUrl", colors_url AS "colorsUrl", followup_images AS "followupImages" FROM knowledge_entries WHERE category = 'PRODUCTO' AND status = 'APPROVED' ORDER BY title`;
  const niches: Array<{ niche: string; product: string; assets: Array<{ key: string; kind: "image" | "video"; url: string }> }> = [];
  for (const r of rows) if (r.niche && !niches.some((n) => nicheKey(n.niche) === nicheKey(String(r.niche)))) {
    const keys = ["foto", "video", "colores", ...((r.followupImages as string[] | null) ?? []).map((_, i) => `extra${i + 1}`)];
    const assets = keys.flatMap((key) => resolveMedia([key], r).map((a) => ({ key, ...a })));
    niches.push({ niche: String(r.niche), product: String(r.title), assets });
  }
  return { niches, products: rows.map((r) => ({ title: String(r.title), niche: r.niche ? String(r.niche) : null })) };
}

export async function flowState(niche: string) {
  const [row] = (await db()`SELECT draft, published, version, draft_updated_at, published_at FROM seller_flows WHERE niche = ${niche}`) as unknown as Row[];
  const published = parse(row?.published);
  const draft = parse(row?.draft) ?? published ?? DEFAULT_FLOW;
  const versions = await db()`SELECT version, published_at AS "publishedAt", published_by AS "publishedBy" FROM seller_flow_versions WHERE niche = ${niche} ORDER BY version DESC LIMIT 15`;
  return { niche, draft, isPublished: Boolean(published), dirty: !sameFlow(draft, published), version: row?.version ?? 0,
    publishedAt: row?.published_at ?? null, draftUpdatedAt: row?.draft_updated_at ?? null, versions };
}

export async function saveDraft(niche: string, flow: Flow, by: string) {
  await db()`INSERT INTO seller_flows (niche, draft, draft_updated_at, updated_by) VALUES (${niche}, ${JSON.stringify(flow)}::text::jsonb, now(), ${by})
    ON CONFLICT (niche) DO UPDATE SET draft = EXCLUDED.draft, draft_updated_at = now(), updated_by = EXCLUDED.updated_by`;
  cache.clear();
}

export async function publishDraft(niche: string, by: string) {
  const [row] = (await db()`SELECT draft, version FROM seller_flows WHERE niche = ${niche}`) as unknown as Row[];
  const flow = parse(row?.draft) ?? DEFAULT_FLOW;
  const version = (row?.version ?? 0) + 1;
  await db()`INSERT INTO seller_flow_versions (niche, version, flow, published_by) VALUES (${niche}, ${version}, ${JSON.stringify(flow)}::text::jsonb, ${by})`;
  await db()`INSERT INTO seller_flows (niche, draft, published, version, published_at, updated_by)
    VALUES (${niche}, ${JSON.stringify(flow)}::text::jsonb, ${JSON.stringify(flow)}::text::jsonb, ${version}, now(), ${by})
    ON CONFLICT (niche) DO UPDATE SET published = EXCLUDED.published, draft = EXCLUDED.draft, version = EXCLUDED.version, published_at = now(), updated_by = EXCLUDED.updated_by`;
  cache.clear();
  return version;
}

export async function unpublish(niche: string) { await db()`UPDATE seller_flows SET published = NULL WHERE niche = ${niche}`; cache.clear(); }

/** Carga una versión anterior en el borrador (no la publica hasta que se pulse Publicar). */
export async function restoreVersion(niche: string, version: number, by: string) {
  const [row] = await db()`SELECT flow FROM seller_flow_versions WHERE niche = ${niche} AND version = ${version}`;
  const flow = parse(row?.flow);
  if (!flow) return false;
  await saveDraft(niche, flow, by);
  return true;
}

const cache = new Map<string, { at: number; text: string; afterSale: boolean }>();
/** Flujo publicado del rubro para el prompt ("" si ese producto no tiene flujo publicado). Se guarda 30 s en memoria. */
export async function publishedFlow(niche: string | null | undefined): Promise<{ text: string; afterSale: boolean }> {
  const key = nicheKey(niche);
  if (!key) return { text: "", afterSale: false };
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit;
  let out = { text: "", afterSale: false };
  try {
    const rows = (await db()`SELECT niche, published FROM seller_flows WHERE published IS NOT NULL`) as unknown as Array<{ niche: string; published: unknown }>;
    const row = rows.find((r) => nicheKey(r.niche) === key);
    const flow = row ? parse(row.published) : null;
    if (flow) {
      const facts: Record<string, string> = {};
      for (const u of flow.upsells ?? []) {
        const [p] = await db()`SELECT content FROM knowledge_entries WHERE category = 'PRODUCTO' AND status = 'APPROVED' AND title = ${u.product} LIMIT 1`;
        if (p?.content) facts[u.product] = String(p.content).slice(0, 600);
      }
      out = { text: flowPrompt(flow, facts), afterSale: afterSaleOffers(flow).length > 0 };
    }
  } catch { out = { text: "", afterSale: false }; }
  cache.set(key, { at: Date.now(), ...out });
  return out;
}

/** En qué etapa del borrador va la conversación de prueba (para marcarla en el mapa). Nunca falla: si no puede, devuelve null. */
export async function detectStage(transcript: string, niche: string): Promise<string | null> {
  try {
    const model = process.env.GOOGLE_AI_MODEL; if (!model) return null;
    const [row] = (await db()`SELECT draft, published FROM seller_flows WHERE niche = ${niche}`) as unknown as Array<{ draft: unknown; published: unknown }>;
    const flow = parse(row?.draft) ?? parse(row?.published) ?? DEFAULT_FLOW;
    const r = await generateContent(model, [{ text: stagePrompt(flow, transcript) }], { temperature: 0, maxOutputTokens: 60, json: true }, 15000);
    if (!r.ok) return null;
    const parts = r.payload?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((p: { text?: string }) => p.text ?? "").join("") : "";
    return parseStage(text, flow);
  } catch { return null; }
}

/**
 * Multimedia por etapa. Solo actúa si el flujo PUBLICADO del rubro tiene bloques con foto/video: detecta en qué etapa va la
 * conversación y devuelve los archivos de esa etapa que aún no se enviaron. Sin multimedia en el flujo devuelve null y todo sigue igual.
 */
export async function flowMedia(niche: string | null | undefined, transcript: string, product: Parameters<typeof resolveMedia>[1], sentUrls: string[]): Promise<{ item: { kind: "image" | "video"; url: string } | null } | null> {
  try {
    const key = nicheKey(niche); const model = process.env.GOOGLE_AI_MODEL;
    if (!key || !model) return null;
    const rows = (await db()`SELECT niche, published FROM seller_flows WHERE published IS NOT NULL`) as unknown as Array<{ niche: string; published: unknown }>;
    const flow = parse(rows.find((r) => nicheKey(r.niche) === key)?.published);
    if (!flow || !hasFlowMedia(flow)) return null;
    const r = await generateContent(model, [{ text: stagePrompt(flow, transcript) }], { temperature: 0, maxOutputTokens: 60, json: true }, 15000);
    if (!r.ok) return { item: null };
    const parts = r.payload?.candidates?.[0]?.content?.parts;
    const id = parseStage(Array.isArray(parts) ? parts.map((p: { text?: string }) => p.text ?? "").join("") : "", flow);
    const stage = flow.stages.find((s) => s.id === id);
    const sent = new Set(sentUrls);
    return { item: resolveMedia(stage?.media, product).find((m) => !sent.has(m.url)) ?? null };
  } catch { return { item: null }; }
}
