"use client";
import { useEffect, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, money, useJson } from "@/components/secciones/kit";

// Mi tienda: qué productos se ven en la tienda pública (/tienda) y con qué texto.
type Product = { id: string; title: string; mediaUrl: string | null; videoUrl: string | null; visible: boolean; description: string; position: number; price: number | null };
type Settings = { active: boolean; title: string; subtitle: string; greeting: string };
type Data = { settings: Settings; products: Product[]; hasWhatsapp: boolean };

export default function MiTiendaView() {
  const { data, error, reload } = useJson<Data>("/api/mi-tienda");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => { if (data) setSettings(data.settings); }, [data]);
  useEffect(() => { setOrigin(window.location.origin); }, []);
  const put = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true); setNotice("");
    const response = await fetch("/api/mi-tienda", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) { setNotice(res?.error || "No se pudo guardar."); return; }
    setNotice(ok); void reload();
  };
  const visible = data?.products.filter((p) => p.visible).length ?? 0;
  const url = `${origin}/tienda`;

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🛍 TIENDA ONLINE" title="Mi tienda online" text="Una página pública con tus productos, precios y un botón para pedir por WhatsApp. Compártela en tu bio, estados o anuncios.">
      <Kpi label="estado" value={data ? (data.settings.active ? "publicada" : "apagada") : "…"} tone={data && !data.settings.active ? "warn" : undefined} />
      <Kpi label="productos visibles" value={visible} />
    </Hero>
    <Help>Solo se muestran los productos que marques como visibles, con la foto, el video, el precio de oferta de su ficha y la descripción corta que escribas aquí (lo interno de la ficha nunca sale). El botón abre WhatsApp con el mensaje de pedido ya escrito y la IA lo atiende como siempre.</Help>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={notice.startsWith("No") ? "sx-error" : "sx-notice"}>{notice}</p>}
    {data && !data.hasWhatsapp && <p className="sx-error">Falta YCLOUD_WHATSAPP_NUMBER: sin número, la tienda no puede mostrar el botón de WhatsApp.</p>}
    {settings && <div className="sx-grid">
      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2><span>Tu tienda</span>
          <button className={`sx-switch ${settings.active ? "on" : ""}`} aria-label="Publicar tienda" disabled={busy} onClick={() => void put({ settings: { ...settings, active: !settings.active } }, settings.active ? "Tienda apagada." : "Tienda publicada.")} /></h2>
        <div className="sx-form">
          <label>Título<input value={settings.title} maxLength={80} onChange={(e) => setSettings({ ...settings, title: e.target.value })} /></label>
          <label>Frase debajo del título<input value={settings.subtitle} maxLength={200} onChange={(e) => setSettings({ ...settings, subtitle: e.target.value })} /></label>
          <label>Mensaje al tocar “Pedir”<input value={settings.greeting} maxLength={200} onChange={(e) => setSettings({ ...settings, greeting: e.target.value })} /></label>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
          <button className="sx-btn" disabled={busy} onClick={() => void put({ settings }, "Guardado.")}>Guardar</button>
          <a className="sx-ghost" href="/tienda" target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>Ver tienda ↗</a>
          <button className="sx-ghost" onClick={() => { void navigator.clipboard?.writeText(url); setNotice("Enlace copiado."); }}>Copiar enlace</button>
          <code style={{ fontSize: 12.5, color: "#64748b" }}>{url}</code>
        </div>
      </section>
      {data!.products.length ? data!.products.map((p) => <ProductCard key={p.id} product={p} busy={busy} onSave={(next) => put({ product: next }, "Producto actualizado.")} />)
        : <section className="sx-card"><p className="sx-empty">No tienes productos publicados en Vendedor IA.</p></section>}
    </div>}
  </section></main>;
}

function ProductCard({ product, busy, onSave }: { product: Product; busy: boolean; onSave: (p: Record<string, unknown>) => void }) {
  const [description, setDescription] = useState(product.description);
  const [position, setPosition] = useState(String(product.position));
  return <section className="sx-card">
    <h2><span>{product.title}</span>
      <button className={`sx-switch ${product.visible ? "on" : ""}`} aria-label="Mostrar en la tienda" disabled={busy} onClick={() => onSave({ id: product.id, visible: !product.visible, description, position: Number(position) })} /></h2>
    <div className="sx-product">
      {product.mediaUrl ? <img src={product.mediaUrl} alt="" /> : <span style={{ width: 72, height: 72, borderRadius: 10, background: "#f1f5f9" }} />}
      <div>
        <div className="sx-row"><span>Precio (de la ficha)</span><b>{product.price ? money(product.price) : <span className="sx-badge warn">sin precio</span>}</b></div>
        <div className="sx-row"><span>Video</span><b>{product.videoUrl ? "sí" : "no"}</b></div>
      </div>
    </div>
    <div className="sx-form">
      <label className="wide">Descripción corta para la tienda<textarea value={description} maxLength={500} placeholder="Qué es y por qué le encanta a la gente (2-3 líneas)." onChange={(e) => setDescription(e.target.value)} /></label>
      <label>Orden<input type="number" min={0} max={999} value={position} onChange={(e) => setPosition(e.target.value)} /></label>
    </div>
    <button className="sx-btn" style={{ marginTop: 10 }} disabled={busy} onClick={() => onSave({ id: product.id, visible: product.visible, description, position: Number(position) })}>Guardar</button>
  </section>;
}
