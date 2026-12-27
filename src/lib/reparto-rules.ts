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

// ── Mapa de reparto ──
// Centro aproximado de cada distrito de Lima y Callao: se usa cuando el cliente no mandó su ubicación (punto "zona").
const DISTRICT_CENTER: Record<string, [number, number]> = {
  "ancon": [-11.774, -77.176], "ate": [-12.026, -76.918], "barranco": [-12.149, -77.021], "brena": [-12.059, -77.05], "carabayllo": [-11.86, -77.03],
  "chaclacayo": [-11.975, -76.77], "chorrillos": [-12.17, -77.015], "cieneguilla": [-12.11, -76.81], "comas": [-11.933, -77.05], "el agustino": [-12.042, -76.997],
  "independencia": [-11.99, -77.05], "jesus maria": [-12.075, -77.045], "la molina": [-12.08, -76.94], "la victoria": [-12.07, -77.02], "cercado de lima": [-12.046, -77.043],
  "lince": [-12.085, -77.035], "los olivos": [-11.97, -77.07], "lurigancho-chosica": [-11.94, -76.7], "lurin": [-12.275, -76.87], "magdalena del mar": [-12.09, -77.07],
  "miraflores": [-12.121, -77.03], "pachacamac": [-12.23, -76.86], "pucusana": [-12.48, -76.8], "pueblo libre": [-12.075, -77.065], "puente piedra": [-11.865, -77.075],
  "punta hermosa": [-12.335, -76.825], "punta negra": [-12.365, -76.795], "rimac": [-12.03, -77.03], "san bartolo": [-12.39, -76.78], "san borja": [-12.1, -76.995],
  "san isidro": [-12.097, -77.036], "san juan de lurigancho": [-11.98, -77.0], "san juan de miraflores": [-12.16, -76.97], "san luis": [-12.075, -76.995],
  "san martin de porres": [-12.0, -77.07], "san miguel": [-12.078, -77.09], "santa anita": [-12.045, -76.97], "santa maria del mar": [-12.405, -76.775],
  "santa rosa": [-11.8, -77.165], "santiago de surco": [-12.145, -76.99], "surquillo": [-12.115, -77.015], "villa el salvador": [-12.21, -76.935],
  "villa maria del triunfo": [-12.16, -76.93], "callao": [-12.056, -77.118], "bellavista": [-12.06, -77.1], "carmen de la legua": [-12.045, -77.095], "la perla": [-12.068, -77.11],
  "la punta": [-12.072, -77.163], "ventanilla": [-11.875, -77.13], "mi peru": [-11.855, -77.12],
};
const key = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export const LIMA_CENTER: [number, number] = [-12.06, -77.04];

/** Coordenadas de un enlace de Google Maps (?q=lat,lng · @lat,lng · ll=lat,lng), si están en Lima y alrededores. */
export function linkCoords(url: string | null): [number, number] | null {
  if (!url) return null;
  const m = url.match(/[?&](?:q|ll|query|destination)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) ?? url.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return lat > -13.5 && lat < -10.5 && lng > -78.5 && lng < -75.5 ? [lat, lng] : null;
}

export type MapPoint = { id: string; n: number; lat: number; lng: number; exact: boolean };
/** Un punto por pedido: la ubicación del cliente (exacta) o el centro de su distrito, un poco corrido para que no se encimen. */
export function mapPoints(orders: { id: string; district: string | null; locationUrl: string | null }[]): MapPoint[] {
  const used = new Map<string, number>();
  return orders.flatMap((o, i): MapPoint[] => {
    const exact = linkCoords(o.locationUrl);
    if (exact) return [{ id: o.id, n: i + 1, lat: exact[0], lng: exact[1], exact: true }];
    const center = o.district ? DISTRICT_CENTER[key(o.district)] : undefined;
    if (!center) return [];
    const k = key(o.district!), seen = used.get(k) ?? 0; used.set(k, seen + 1);
    const angle = seen * 2.4, r = seen ? 0.004 * Math.sqrt(seen) : 0;
    return [{ id: o.id, n: i + 1, lat: center[0] + r * Math.sin(angle), lng: center[1] + r * Math.cos(angle), exact: false }];
  });
}

/** Ruta completa en Google Maps desde donde está el motorizado, parando en cada entrega (Google acepta hasta 10 paradas). */
export function routeUrl(orders: Pick<RepartoOrder, "address" | "district" | "locationUrl">[]) {
  const stops = orders.slice(0, 10).map((o) => {
    const c = linkCoords(o.locationUrl);
    return c ? `${c[0]},${c[1]}` : [o.address, o.district, "Lima, Perú"].map((v) => (v ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).join(", ");
  }).filter((s) => s && s !== "Lima, Perú");
  if (!stops.length) return null;
  const q = new URLSearchParams({ api: "1", travelmode: "driving", destination: stops[stops.length - 1] });
  if (stops.length > 1) q.set("waypoints", stops.slice(0, -1).join("|"));
  return { url: `https://www.google.com/maps/dir/?${q}`, stops: stops.length, cut: orders.length > 10 };
}

// ── Paradas reenviadas por WhatsApp ──
export type ForwardFields = { name?: string; phone?: string; address?: string; district?: string; reference?: string; total?: number; items?: string; locationUrl?: string };
const MAPS_LINK = /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.[a-z.]+|(?:www\.)?google\.[a-z.]+\/maps)[^\s<>"']*/i;
const ADDRESS_WORD = /(^|\s)(av\.?|avenida|jr\.?|jir[oó]n|calle|ca\.|mz\.?|manzana|lote|lt\.?|psje\.?|pasaje|urb\.?|urbanizaci[oó]n|asoc\.?|aa\.?\s?hh\.?|asentamiento|sector|block|dpto\.?|departamento|n[°º]|#)(\s|\d|$)/i;
const LABEL = /^\s*[*_]*\s*(nombre|cliente|celular|cel|tel[eé]fono|n[uú]mero|whatsapp|direcci[oó]n|dir|distrito|referencia|ref|producto|productos|pedido|cobrar|total|monto|precio)\s*[*_]*\s*[:：-]\s*(.+)$/i;
const clean = (v: string) => v.replace(/[*_~]/g, "").replace(/\s+/g, " ").trim();
export const peruMobile = (v: string) => { const d = v.replace(/\D/g, "").replace(/^51(?=9\d{8}$)/, ""); return /^9\d{8}$/.test(d) ? `+51${d}` : null; };
const money = (v: string) => { const n = Number(v.replace(",", ".")); return Number.isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 100) / 100 : undefined; };

/** Saca de un texto reenviado lo que sirve para la parada. `district` recibe un texto y devuelve el distrito oficial o null. */
export function parseForward(raw: string, district: (v: string) => string | null): ForwardFields {
  const out: ForwardFields = {};
  const text = String(raw ?? "").slice(0, 4000);
  const link = text.match(MAPS_LINK)?.[0]; if (link) out.locationUrl = link.replace(/[).,]+$/, "");
  const lines = text.split(/\r?\n/).map((l) => l.replace(MAPS_LINK, "").trim()).filter(Boolean);
  const free: string[] = [];
  for (const line of lines) {
    const m = line.match(LABEL);
    if (!m) { free.push(clean(line)); continue; }
    const key = m[1].toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""), value = clean(m[2]);
    if (!value) continue;
    if (["nombre", "cliente"].includes(key)) out.name ??= value.slice(0, 80);
    else if (["celular", "cel", "telefono", "numero", "whatsapp"].includes(key)) out.phone ??= peruMobile(value) ?? undefined;
    else if (["direccion", "dir"].includes(key)) out.address ??= value.slice(0, 200);
    else if (key === "distrito") out.district ??= district(value) ?? value.slice(0, 60);
    else if (["referencia", "ref"].includes(key)) out.reference ??= value.slice(0, 200);
    else if (["producto", "productos", "pedido"].includes(key)) out.items ??= value.slice(0, 200);
    else { const n = value.match(/(\d+(?:[.,]\d{1,2})?)/); if (n) out.total ??= money(n[1]); }
  }
  if (!out.phone) { const p = text.match(/(?:\+?51[\s-]?)?9\d{2}[\s-]?\d{3}[\s-]?\d{3}/); if (p) out.phone = peruMobile(p[0]) ?? undefined; }
  if (out.total === undefined) { const t = text.match(/(?:s\/\.?|soles|cobrar|total|monto)\s*:?\s*(\d+(?:[.,]\d{1,2})?)/i); if (t) out.total = money(t[1]); }
  if (!out.address) out.address = free.find((l) => ADDRESS_WORD.test(l))?.slice(0, 200);
  if (!out.reference) { const r = free.find((l) => /^ref(erencia)?\b/i.test(l)); if (r) out.reference = r.replace(/^ref(erencia)?\.?\s*:?\s*/i, "").slice(0, 200); }
  if (!out.district) {
    const found = [out.address ?? "", ...free].map((l) => district(l)).filter((d): d is string => !!d);
    out.district = found.find((d) => d !== "Cercado de Lima") ?? (/cercado/i.test(text) ? found[0] : undefined);
  }
  if (!out.name) out.name = free.find((l) => /^[A-Za-zÁÉÍÓÚÑáéíóúñü'. ]{3,60}$/.test(l) && l.split(" ").length <= 5 && !ADDRESS_WORD.test(l) && !district(l))?.slice(0, 80);
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && v !== "")) as ForwardFields;
}

/** Junta lo nuevo con lo que ya tenía la parada: no pisa lo que ya estaba. */
export function mergeForward(prev: ForwardFields, next: ForwardFields): ForwardFields {
  const merged: ForwardFields = { ...next, ...Object.fromEntries(Object.entries(prev).filter(([, v]) => v !== undefined && v !== null && v !== "")) };
  // Una ubicación exacta (con coordenadas) reemplaza a un enlace sin coordenadas.
  if (next.locationUrl && linkCoords(next.locationUrl) && !linkCoords(prev.locationUrl ?? null)) merged.locationUrl = next.locationUrl;
  return merged;
}
export const forwarderPhones = (list: unknown) => [...new Set((Array.isArray(list) ? list : String(list ?? "").split(/[,;\n]/)).map((v) => peruMobile(String(v))).filter((v): v is string => !!v))].slice(0, 10);
