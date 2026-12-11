"use client";
import { useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { priceFromContent } from "@/lib/lima-order-rules";

// Productos: vista de catálogo de las fichas PRODUCTO de la base de conocimiento.
// Se editan en /knowledge; la IA solo usa las publicadas.
type Entry = { id: string; title: string; category: string; content: string; status: "DRAFT" | "APPROVED" | "ARCHIVED"; mediaUrl: string | null; videoUrl?: string | null; updatedAt: string };
type Tab = "APPROVED" | "DRAFT" | "ARCHIVED" | "ALL";
const tabs: Array<[Tab, string]> = [["ALL", "Todos"], ["APPROVED", "Publicados"], ["DRAFT", "Borradores"], ["ARCHIVED", "Archivados"]];
const statusLabel = { APPROVED: "Publicado", DRAFT: "Borrador", ARCHIVED: "Archivado" } as const;

export default function CatalogView() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [tab, setTab] = useState<Tab>("ALL");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/knowledge", { cache: "no-store" })
      .then(async r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(data => setEntries((Array.isArray(data.entries) ? data.entries : []).filter((e: Entry) => e.category === "PRODUCTO")))
      .catch(() => setError("No se pudo cargar el catálogo. Vuelve a intentar o inicia sesión otra vez."))
      .finally(() => setLoading(false));
  }, []);

  const count = (value: Tab) => value === "ALL" ? entries.filter(e => e.status !== "ARCHIVED").length : entries.filter(e => e.status === value).length;
  const visible = useMemo(() => entries.filter(e =>
    (tab === "ALL" ? e.status !== "ARCHIVED" : e.status === tab) &&
    `${e.title} ${e.content}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())), [entries, tab, query]);

  return <main className="app-shell"><AppSidebar /><section className="crm-page store-page">
    <header className="store-head">
      <div><h1>Productos</h1><span>Tu catálogo. El vendedor IA solo ofrece los productos publicados.</span></div>
      <div className="store-actions"><a className="ghost-button" href="/knowledge">Vendedor IA</a><a className="primary-link" href="/knowledge?nuevo=producto">+ Nuevo producto</a></div>
    </header>
    <nav className="store-tabs" aria-label="Estado del producto">{tabs.map(([value, label]) => <button key={value} className={tab === value ? "active" : ""} onClick={() => setTab(value)}>{label}<b>{count(value)}</b></button>)}</nav>
    <div className="store-toolbar"><input aria-label="Buscar producto" placeholder="⌕  Buscar producto…" value={query} onChange={e => setQuery(e.target.value)} /></div>
    <div className="store-table">
      {loading && <p className="store-empty">Cargando productos…</p>}
      {error && <p className="store-empty error">{error}</p>}
      {!loading && !error && !visible.length && <p className="store-empty">{entries.length ? "No hay productos con este filtro." : "Aún no tienes productos. Crea el primero con su foto y precio real."}</p>}
      {visible.map(e => <div key={e.id} className="store-row products">
        <span className="thumb">{e.mediaUrl ? <img src={e.mediaUrl} alt={e.title} loading="lazy" onError={ev => { ev.currentTarget.style.display = "none"; }} /> : <i>Sin foto</i>}</span>
        <span><strong>{e.title}{e.videoUrl ? <i className="pill video">▶ Video</i> : null}</strong><small>{e.content.replace(/\s+/g, " ").slice(0, 140)}{e.content.length > 140 ? "…" : ""}</small></span>
        <span className="product-state"><i className={`pill ${e.status.toLowerCase()}`}>{statusLabel[e.status]}</i>{priceFromContent(e.content) ? <b className="product-price">S/ {priceFromContent(e.content)!.toFixed(2)}</b> : null}</span>
        <span><a className="ghost-button small" href={`/knowledge?producto=${e.id}`}>Editar</a></span>
      </div>)}
    </div>
    {!loading && !error && <p className="store-foot">Total: {visible.length} {visible.length === 1 ? "producto" : "productos"}</p>}
  </section></main>;
}
