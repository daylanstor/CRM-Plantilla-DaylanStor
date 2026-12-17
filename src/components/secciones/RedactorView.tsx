"use client";
import { useEffect, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";

// Redactor de anuncios: eliges un producto aprobado, la IA escribe 3 versiones (dolor, oferta, deseo) con los datos
// reales de su ficha, las editas y la que elijas pasa a "Subir campaña" con título, texto y mensaje de WhatsApp.
type Product = { title: string; niche: string | null; mediaUrl: string | null };
type Variant = { angle: string; headline: string; primaryText: string; prefill: string };
type Meta = { products: Product[]; angles: string[]; aiReady: boolean };
type Saved = { product: string; at: string; variants: Variant[] };
const HISTORY = "redactor-historial";
export const HANDOFF_KEY = "redactor-usar";

export default function RedactorView() {
  const { data, error: loadError } = useJson<Meta>("/api/redactor");
  const [product, setProduct] = useState("");
  const [notes, setNotes] = useState("");
  const [angles, setAngles] = useState<string[]>(["", "", ""]);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<Saved[]>([]);

  useEffect(() => {
    try { setHistory(JSON.parse(localStorage.getItem(HISTORY) || "[]")); } catch { setHistory([]); }
    const fromUrl = new URLSearchParams(window.location.search).get("producto");
    if (fromUrl) setProduct(fromUrl);
  }, []);
  useEffect(() => { if (data && !product && data.products.length === 1) setProduct(data.products[0].title); }, [data, product]);

  async function write() {
    if (!product) { setError("Elige un producto."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/redactor", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ product, notes, angles: angles.map((a) => a.trim()).filter(Boolean) }) });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "La IA no respondió. Espera unos segundos y vuelve a intentar.");
      setVariants(body.variants);
      const next = [{ product, at: new Date().toISOString(), variants: body.variants as Variant[] }, ...history].slice(0, 8);
      setHistory(next); localStorage.setItem(HISTORY, JSON.stringify(next));
      if (body.usedGuides?.length) setNotice(`Escrito con la ficha del producto y “${body.usedGuides.join("”, “")}”.`);
    } catch (e) { setError(e instanceof Error ? e.message : "La IA no respondió."); }
    finally { setBusy(false); }
  }

  const edit = (i: number, key: keyof Variant, value: string) => setVariants((list) => list.map((v, n) => (n === i ? { ...v, [key]: value } : v)));
  async function copy(v: Variant) {
    await navigator.clipboard.writeText(`${v.headline}\n\n${v.primaryText}`).catch(() => null);
    setNotice("Copiado ✓");
  }
  function use(v: Variant) {
    localStorage.setItem(HANDOFF_KEY, JSON.stringify({ name: `${product.split(/[·|(]/)[0].trim().slice(0, 50)} · ${v.angle}`, headline: v.headline, primaryText: v.primaryText, prefill: v.prefill }));
    window.location.href = "/subir-campana";
  }

  const chosen = data?.products.find((p) => p.title === product);
  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="✍ REDACTOR DE ANUNCIOS" title="Textos para tus anuncios en segundos" text="Elige un producto y la IA escribe 3 versiones con ángulos distintos, usando solo los datos reales de su ficha. Las editas y la que más te guste pasa a Subir campaña.">
      <Kpi label="productos listos" value={data?.products.length ?? "…"} />
      <Kpi label="textos guardados" value={history.reduce((s, h) => s + h.variants.length, 0)} />
    </Hero>
    <Help>La IA lee la ficha aprobada del producto en Vendedor IA (precios, promos, beneficios) y la estrategia de venta de su nicho. No inventa precios, descuentos ni resultados, y evita repetir los textos de tus campañas anteriores. Escribir los textos no crea nada en Meta ni gasta en anuncios: la campaña se crea en pausa en Subir campaña y tú la activas.</Help>
    {(loadError || error) && <p className="sx-error">{loadError || error}</p>}
    {data && !data.aiReady && <p className="sx-error">La IA no está configurada en el CRM.</p>}
    {data && <section className="sx-card" style={{ marginTop: 16 }}>
      <h2>1 · ¿Qué producto anuncias?</h2>
      {data.products.length ? <div className="rd-products">{data.products.map((p) =>
        <button key={p.title} className={p.title === product ? "on" : ""} onClick={() => setProduct(p.title)} title={p.title}>
          {p.mediaUrl ? <img src={p.mediaUrl} alt="" /> : <img alt="" />}<span>{p.title}</span></button>)}</div>
        : <p className="sx-empty">No hay productos aprobados. Créalos en <a href="/knowledge">Vendedor IA</a>.</p>}
      <div className="rd-form">
        <label>2 · Ángulos (opcional)<div className="rd-angles">{angles.map((a, i) =>
          <input key={i} value={a} maxLength={80} placeholder={data.angles[i]} onChange={(e) => setAngles(angles.map((x, n) => (n === i ? e.target.value : x)))} />)}</div></label>
        <label>3 · Indicaciones (opcional)<textarea value={notes} maxLength={500} placeholder="Ej.: para mamás con manchas por el sol, tono cercano, resalta el envío gratis desde 2" onChange={(e) => setNotes(e.target.value)} /></label>
      </div>
      <div className="rd-go">
        <button className="sx-btn" disabled={busy || !product || !data.aiReady} onClick={() => void write()}>{busy ? "Escribiendo…" : variants.length ? "✨ Escribir otras 3" : "✨ Escribir 3 versiones"}</button>
        {chosen && <small>Producto: <b>{chosen.title}</b>{chosen.niche ? ` · ${chosen.niche}` : ""}</small>}
        {notice && <small style={{ color: "#16a34a" }}>{notice}</small>}
      </div>
    </section>}

    {variants.length > 0 && <div className="rd-variants">{variants.map((v, i) => <section key={i} className="sx-card rd-card">
      <span className="rd-angle">{v.angle}</span>
      <label>Título <em>{v.headline.length}/60</em><input value={v.headline} maxLength={60} onChange={(e) => edit(i, "headline", e.target.value)} /></label>
      <label>Texto del anuncio <em>{v.primaryText.length} caracteres</em><textarea value={v.primaryText} maxLength={1500} onChange={(e) => edit(i, "primaryText", e.target.value)} /></label>
      <label>Mensaje que ya tiene escrito al abrir WhatsApp <em>{v.prefill.length}/80</em><input value={v.prefill} maxLength={80} onChange={(e) => edit(i, "prefill", e.target.value)} /></label>
      <div className="rd-preview" aria-label="Vista previa"><p>{v.primaryText}</p><div><b>{v.headline}</b><span>✆ Enviar mensaje</span></div></div>
      <div className="rd-actions">
        <button className="sx-btn" onClick={() => use(v)}>🚀 Usar en Subir campaña</button>
        <button className="sx-ghost" onClick={() => void copy(v)}>Copiar</button>
      </div>
    </section>)}</div>}

    {history.length > 0 && <section className="sx-card" style={{ marginTop: 18 }}>
      <h2>Textos anteriores<small>en este equipo</small></h2>
      {history.map((h, i) => <div key={`${h.at}-${i}`} className="sx-row">
        <span><strong>{h.product}</strong><small>{new Date(h.at).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short" })} · {h.variants.map((v) => v.angle).join(" · ")}</small></span>
        <button className="sx-ghost" onClick={() => { setProduct(h.product); setVariants(h.variants); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Abrir</button>
      </div>)}
    </section>}
  </section></main>;
}
