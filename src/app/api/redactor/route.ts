import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { adminOnly } from "@/lib/auth";
import { aiConfigured } from "@/lib/ai-provider";
import { geminiJson } from "@/lib/gemini";
import { adVariantsPrompt, DEFAULT_AD_ANGLES, parseAdVariants } from "@/lib/meta-campaign-rules";

// Redactor de anuncios: con la ficha aprobada del producto (y la estrategia de venta de su nicho) la IA escribe
// 3 versiones con ángulos distintos. No crea nada en Meta: el texto elegido se lleva a "Subir campaña".
export async function GET(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const products = await db()`SELECT title, niche, media_url AS "mediaUrl" FROM knowledge_entries
    WHERE category='PRODUCTO' AND status='APPROVED' ORDER BY updated_at DESC LIMIT 60`;
  return NextResponse.json({ products, angles: DEFAULT_AD_ANGLES, aiReady: aiConfigured() });
}

export async function POST(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  if (!aiConfigured()) return NextResponse.json({ error: "La IA no está configurada en el CRM." }, { status: 400 });
  const body = await request.json().catch(() => null) as { product?: unknown; notes?: unknown; angles?: unknown } | null;
  const title = String(body?.product ?? "").trim().slice(0, 180);
  const [product] = await db()`SELECT title, content, niche FROM knowledge_entries WHERE category='PRODUCTO' AND status='APPROVED' AND title=${title} LIMIT 1`;
  if (!product) return NextResponse.json({ error: "Elige un producto aprobado del vendedor IA." }, { status: 400 });
  // Guías de venta del mismo nicho (p. ej. "Estrategia de venta · Jabón…"): mandan sobre el tono y el orden.
  const guides = await db()`SELECT title, content FROM knowledge_entries WHERE status='APPROVED' AND category<>'PRODUCTO'
    AND niche IS NOT DISTINCT FROM ${product.niche ?? null} AND (title ILIKE '%estrategia%' OR title ILIKE '%venta%' OR title ILIKE '%promo%') ORDER BY updated_at DESC LIMIT 2`;
  const recent = await db()`SELECT headline, primary_text AS t FROM meta_campaigns WHERE status <> 'ERROR' ORDER BY created_at DESC LIMIT 6`;
  const avoid = recent.flatMap((r) => [r.headline, r.t]).filter(Boolean).map(String);
  const custom = (Array.isArray(body?.angles) ? body.angles : []).map((a) => String(a ?? "").trim().slice(0, 80)).filter(Boolean).slice(0, 3);
  const angles = [...custom, ...DEFAULT_AD_ANGLES].slice(0, 3);
  try {
    const prompt = adVariantsPrompt({ product: { title: String(product.title), content: String(product.content ?? "") },
      guides: guides.map((g) => ({ title: String(g.title), content: String(g.content ?? "") })), notes: String(body?.notes ?? "").trim().slice(0, 500), avoid, angles });
    // A veces la IA corta la respuesta o no devuelve JSON: se reintenta una vez antes de avisar.
    let variants: ReturnType<typeof parseAdVariants> = [];
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2 && variants.length < 2; attempt++) {
      try { variants = parseAdVariants((await geminiJson(prompt, { maxOutputTokens: 4096, temperature: attempt ? 0.7 : 0.85 })).data, String(product.title)); }
      catch (e) { lastError = e; }
    }
    if (!variants.length) throw lastError instanceof Error ? lastError : new Error("La IA no devolvió textos. Vuelve a intentar.");
    console.log("[redactor]", JSON.stringify({ product: String(product.title).slice(0, 40), variants: variants.length }));
    return NextResponse.json({ variants, product: String(product.title), usedGuides: guides.map((g) => String(g.title)) });
  } catch (e) {
    console.error("[redactor]", e instanceof Error ? e.message.slice(0, 200) : "error");
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 200) : "La IA no respondió." }, { status: 500 });
  }
}
