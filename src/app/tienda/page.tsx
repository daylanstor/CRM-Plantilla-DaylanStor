import type { Metadata } from "next";
import { db } from "@/lib/database";
import { priceFromContent } from "@/lib/lima-order-rules";
import { whatsappOrderLink } from "@/lib/broadcast-rules";
import "./tienda.css";

// Tienda online pública: solo productos aprobados y marcados como visibles en "Mi tienda".
// No muestra el contenido interno de la ficha: solo título, foto, video, precio de oferta y la descripción corta.
export const dynamic = "force-dynamic";

async function loadShop() {
  const settings = (await db()`SELECT active, title, subtitle, greeting FROM shop_settings WHERE id = 1`)[0];
  if (!settings?.active) return null;
  const products = await db()`SELECT id::text AS id, title, content, media_url AS "mediaUrl", video_url AS "videoUrl", shop_description AS description
    FROM knowledge_entries WHERE category = 'PRODUCTO' AND status = 'APPROVED' AND shop_visible ORDER BY shop_position, title`;
  return { settings, products };
}

export async function generateMetadata(): Promise<Metadata> {
  const shop = await loadShop().catch(() => null);
  return { title: shop ? String(shop.settings.title) : "Tienda", description: shop ? String(shop.settings.subtitle) : undefined };
}

export default async function TiendaPage() {
  const shop = await loadShop().catch(() => null);
  const phone = String(process.env.YCLOUD_WHATSAPP_NUMBER ?? "");
  if (!shop) return <main className="tn-page"><section className="tn-closed"><h1>Tienda en preparación</h1><p>Vuelve pronto.</p></section></main>;
  const { settings, products } = shop;
  const general = whatsappOrderLink(phone, "Hola, quiero información de sus productos", "");
  return <main className="tn-page">
    <header className="tn-hero">
      <h1>{String(settings.title)}</h1>
      {settings.subtitle ? <p>{String(settings.subtitle)}</p> : null}
      {general && <a className="tn-btn ghost" href={general} target="_blank" rel="noreferrer">Escríbenos por WhatsApp</a>}
    </header>
    <section className="tn-grid">
      {products.length ? products.map((p) => {
        const price = priceFromContent(String(p.content ?? ""));
        const link = whatsappOrderLink(phone, String(settings.greeting), String(p.title));
        return <article key={String(p.id)} className="tn-card">
          {p.videoUrl ? <video src={String(p.videoUrl)} poster={p.mediaUrl ? String(p.mediaUrl) : undefined} controls playsInline preload="none" />
            : p.mediaUrl ? <img src={String(p.mediaUrl)} alt={String(p.title)} loading="lazy" /> : <div className="tn-noimg" />}
          <div className="tn-body">
            <h2>{String(p.title)}</h2>
            {p.description ? <p>{String(p.description)}</p> : null}
            <div className="tn-foot">
              {price ? <strong>S/ {price.toFixed(2)}</strong> : <span />}
              {link && <a className="tn-btn" href={link} target="_blank" rel="noreferrer">Pedir por WhatsApp</a>}
            </div>
          </div>
        </article>;
      }) : <p className="tn-empty">Pronto publicaremos nuestros productos.</p>}
    </section>
    <footer className="tn-footer">Pedidos y consultas por WhatsApp</footer>
  </main>;
}
