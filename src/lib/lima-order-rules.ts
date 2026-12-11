// Reglas puras para registrar pedidos de Lima contra entrega (sin base de datos ni red: se prueban en tests).

const strip = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

// Distritos de Lima Metropolitana y Callao (con abreviaturas comunes) → nombre oficial.
const DISTRICTS: Record<string, string> = {
  "ancon": "Ancón", "ate": "Ate", "ate vitarte": "Ate", "vitarte": "Ate", "barranco": "Barranco", "brena": "Breña", "carabayllo": "Carabayllo",
  "chaclacayo": "Chaclacayo", "chorrillos": "Chorrillos", "cieneguilla": "Cieneguilla", "comas": "Comas", "el agustino": "El Agustino",
  "independencia": "Independencia", "jesus maria": "Jesús María", "la molina": "La Molina", "la victoria": "La Victoria",
  "cercado de lima": "Cercado de Lima", "cercado": "Cercado de Lima", "lima cercado": "Cercado de Lima", "lince": "Lince", "los olivos": "Los Olivos",
  "lurigancho": "Lurigancho-Chosica", "chosica": "Lurigancho-Chosica", "lurin": "Lurín", "magdalena": "Magdalena del Mar", "magdalena del mar": "Magdalena del Mar",
  "miraflores": "Miraflores", "pachacamac": "Pachacámac", "pucusana": "Pucusana", "pueblo libre": "Pueblo Libre", "puente piedra": "Puente Piedra",
  "punta hermosa": "Punta Hermosa", "punta negra": "Punta Negra", "rimac": "Rímac", "san bartolo": "San Bartolo", "san borja": "San Borja",
  "san isidro": "San Isidro", "san juan de lurigancho": "San Juan de Lurigancho", "sjl": "San Juan de Lurigancho",
  "san juan de miraflores": "San Juan de Miraflores", "sjm": "San Juan de Miraflores", "san luis": "San Luis",
  "san martin de porres": "San Martín de Porres", "smp": "San Martín de Porres", "san miguel": "San Miguel", "santa anita": "Santa Anita",
  "santa maria del mar": "Santa María del Mar", "santa rosa": "Santa Rosa", "santiago de surco": "Santiago de Surco", "surco": "Santiago de Surco",
  "surquillo": "Surquillo", "villa el salvador": "Villa El Salvador", "ves": "Villa El Salvador", "villa maria del triunfo": "Villa María del Triunfo",
  "vmt": "Villa María del Triunfo", "callao": "Callao", "bellavista": "Bellavista", "carmen de la legua": "Carmen de la Legua",
  "carmen de la legua reynoso": "Carmen de la Legua", "la perla": "La Perla", "la punta": "La Punta", "ventanilla": "Ventanilla", "mi peru": "Mi Perú",
};

// Devuelve el distrito oficial de Lima/Callao, o null si no es de Lima (o está en la lista de no cubiertos).
export function limaDistrict(value: string | null | undefined, notCovered: string[] = []) {
  if (!value) return null;
  const text = strip(value).replace(/^(distrito de|dist\.?)\s+/, "");
  const name = DISTRICTS[text] ?? Object.entries(DISTRICTS).sort((a, b) => b[0].length - a[0].length)
    .find(([key]) => new RegExp(`(^|[^a-z])${key}([^a-z]|$)`).test(text))?.[1] ?? null;
  if (!name) return null;
  return notCovered.some((item) => strip(item) === strip(name)) ? null : name;
}

// Precio aprobado en la ficha: "PRECIO OFERTA: S/109.90" (prioriza la línea de oferta).
export function priceFromContent(content: string) {
  const lines = content.split(/\n/);
  const pick = (line?: string) => { const match = line?.match(/S\/\s*(\d{1,6}(?:[.,]\d{1,2})?)/i); return match ? Number(match[1].replace(",", ".")) : null; };
  return pick(lines.find((line) => /precio\s+oferta/i.test(line))) ?? pick(lines.find((line) => /precio/i.test(line))) ?? null;
}

// Señales de que el lote puede traer datos del pedido (para no consultar a la IA en cada mensaje).
export function mayContainOrderData(text: string) {
  const t = strip(text);
  return /\b(av|avenida|jr|jiron|calle|psje|pasaje|mz|manzana|lote|lt|urb|urbanizacion|asoc|asociacion|aa ?hh|nro|cdra|cuadra|referencia|ref|frente a|altura de|cerca (a|de)|direccion|distrito)\b/.test(t)
    || /\b(hoy|manana|pasado|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.test(t)
    || /\b\d{1,2}\s*(\/|de)\s*(\d{1,2}|enero|febrero|marzo|abril|mayo|junio|julio|agosto|setiembre|septiembre|octubre|noviembre|diciembre)\b/.test(t)
    || /^(si|sii+|ok|okey|dale|listo|confirmo|confirmado|de acuerdo|perfecto|claro|ya|va|esta bien|correcto)\b/.test(t)
    || Boolean(limaDistrict(t));
}

export type ExtractedOrder = {
  confirmed?: unknown; city?: unknown; district?: unknown; address?: unknown; reference?: unknown;
  deliveryDate?: unknown; deliveryDayText?: unknown; customerName?: unknown; hasLocation?: unknown;
  items?: unknown;
};
export type CatalogEntry = { title: string; content: string };
export type ValidOrder = {
  district: string; address: string; reference: string | null; deliveryDate: string | null; deliveryDay: string; customerName: string | null;
  items: Array<{ name: string; product: string; color: string | null; quantity: number; unitPricePen: string; subtotalPen: string }>; totalPen: string;
};

const text = (value: unknown, max: number) => typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ").slice(0, max) : null;
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];

export function formatDeliveryDate(date: string) {
  const parsed = new Date(`${date}T12:00:00Z`);
  return `${WEEKDAYS[parsed.getUTCDay()]} ${parsed.getUTCDate()} de ${MONTHS[parsed.getUTCMonth()]}`;
}

// Valida lo que extrajo la IA. Solo pasa si: el cliente confirmó, es de Lima/Callao, dio dirección y día,
// y los productos existen en el catálogo con precio aprobado. Nunca inventa datos.
export function validateLimaOrder(raw: ExtractedOrder | null, catalog: CatalogEntry[], todayLima: string, notCovered: string[] = []): ValidOrder | null {
  if (!raw || raw.confirmed !== true) return null;
  const district = limaDistrict(text(raw.district, 80)) ?? limaDistrict(text(raw.city, 80), notCovered) ?? limaDistrict(text(raw.address, 300), notCovered);
  if (!district || (notCovered.length && !limaDistrict(district, notCovered))) return null;
  const address = text(raw.address, 300);
  if (!address || address.length < 6) return null;
  let deliveryDate = text(raw.deliveryDate, 10);
  if (deliveryDate && !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) deliveryDate = null;
  if (deliveryDate) {
    const days = (Date.parse(`${deliveryDate}T00:00:00Z`) - Date.parse(`${todayLima}T00:00:00Z`)) / 86_400_000;
    if (!(days >= 0 && days <= 30)) deliveryDate = null;
  }
  const deliveryDay = deliveryDate ? formatDeliveryDate(deliveryDate) : text(raw.deliveryDayText, 60);
  if (!deliveryDay) return null;
  const rawItems = Array.isArray(raw.items) ? raw.items.slice(0, 10) : [];
  const items: ValidOrder["items"] = [];
  let totalCents = 0;
  for (const item of rawItems) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const wanted = strip(String(entry.product ?? ""));
    const product = catalog.find((p) => strip(p.title) === wanted) ?? (catalog.length === 1 && wanted ? catalog[0] : null);
    if (!product) return null;
    const price = priceFromContent(product.content);
    if (!price) return null;
    const quantity = Number(entry.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) return null;
    const color = text(entry.color, 40);
    const unitCents = Math.round(price * 100);
    totalCents += unitCents * quantity;
    items.push({ name: `${product.title}${color ? ` · color ${color}` : ""}`.slice(0, 180), product: product.title, color, quantity,
      unitPricePen: (unitCents / 100).toFixed(2), subtotalPen: (unitCents * quantity / 100).toFixed(2) });
  }
  if (!items.length) return null;
  return { district, address, reference: text(raw.reference, 200), deliveryDate, deliveryDay, customerName: text(raw.customerName, 80), items, totalPen: (totalCents / 100).toFixed(2) };
}

// Voucher que recibe el cliente en WhatsApp.
export function limaVoucher(order: ValidOrder, askLocation: boolean) {
  const lines = [
    "🧾 *¡Pedido confirmado!* 💛",
    "",
    ...order.items.map((item) => `📦 *Producto:* ${item.product}${item.color ? `\n🎨 *Color:* ${item.color}` : ""}\n🔢 *Cantidad:* ${item.quantity}\n💵 *Precio:* S/ ${item.unitPricePen}${item.quantity > 1 ? ` c/u (S/ ${item.subtotalPen})` : ""}`),
    "",
    `💰 *Total a pagar:* S/ ${order.totalPen} — pagas al recibir (contra entrega)`,
    `🚚 *Envío:* gratis`,
    `📅 *Día de entrega:* ${order.deliveryDay}, de 11:00 a. m. a 6:00 p. m.`,
    `📍 *Dirección:* ${order.address}${order.address.toLowerCase().includes(order.district.toLowerCase()) ? "" : `, ${order.district}`}`,
    ...(order.reference ? [`🏠 *Referencia:* ${order.reference}`] : []),
    "",
    "🛵 El motorizado se comunicará contigo cuando esté en ruta, entre las 11:00 a. m. y las 6:00 p. m.",
  ];
  if (askLocation) lines.push("", "📌 ¿Nos compartes tu *ubicación* por WhatsApp (📎 → Ubicación) para que el motorizado llegue más rápido?");
  lines.push("", "¡Gracias por tu compra! 😊");
  return lines.join("\n");
}
