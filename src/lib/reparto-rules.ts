// Hoja de reparto: enlace de mapa y texto para el motorizado (puro, sin dependencias; se prueba en tests/reparto.test.mjs).
export type RepartoOrder = { name: string; phone: string; district: string | null; address: string | null; reference: string | null; locationUrl: string | null; total: number; items: { name: string; quantity: number }[] };

/** Ubicación que mandó el cliente; si no hay, una búsqueda en Google Maps con la dirección y el distrito. */
export function mapsUrl(o: Pick<RepartoOrder, "address" | "district" | "locationUrl">) {
  if (o.locationUrl && /^https:\/\//.test(o.locationUrl)) return { url: o.locationUrl, exact: true };
  const place = [o.address, o.district].map((v) => (v ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!place.length) return null;
  return { url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([...place, "Lima, Perú"].join(", "))}`, exact: false };
}

const soles = (n: number) => `S/ ${n.toFixed(2)}`;
export function shareText(title: string, orders: RepartoOrder[]) {
  const total = orders.reduce((s, o) => s + o.total, 0);
  const body = orders.map((o, i) => {
    const map = mapsUrl(o);
    return [`${i + 1}. ${o.name} · ${o.phone}`, [o.address, o.district].filter(Boolean).join(", "), o.reference ? `Ref: ${o.reference}` : "",
      map ? `${map.exact ? "📍" : "🗺"} ${map.url}` : "", `Cobrar: ${soles(o.total)}`, (o.items || []).map((it) => `${it.quantity} × ${it.name}`).join(", ")].filter(Boolean).join("\n");
  }).join("\n\n");
  return `${title}\n${orders.length} ${orders.length === 1 ? "entrega" : "entregas"} · Total a cobrar: ${soles(total)}\n\n${body}`;
}
