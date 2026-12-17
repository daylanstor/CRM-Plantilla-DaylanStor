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
  const withPrice = (re: RegExp) => lines.find((line) => re.test(line) && /S\/\s*\d/.test(line));
  // Fichas con lista de precios por cantidad ("• 1 jabón …: S/ 89"): el de 1 unidad.
  return pick(withPrice(/precio\s+oferta/i)) ?? pick(withPrice(/precio/i)) ?? bundlePrices(content).get(1) ?? null;
}

// Promos por cantidad de la ficha: "• PROMO 2 jabones + 2 mascarillas: S/ 129" → 2 → 129. Nunca inventa: solo lo escrito.
export function bundlePrices(content: string) {
  const out = new Map<number, number>();
  for (const line of content.split(/\n/)) {
    const match = line.match(/^[\s•\-*✅]*(?:promo\s+)?(\d{1,2})\s+[^:\n]{2,80}?:\s*S\/\s*(\d{1,6}(?:[.,]\d{1,2})?)/i);
    if (match) { const qty = Number(match[1]); if (qty >= 1 && qty <= 20 && !out.has(qty)) out.set(qty, Number(match[2].replace(",", "."))); }
  }
  return out;
}

// Envío en Lima según la ficha: "ENVÍO EN LIMA: 1 jabón paga S/ 9 de envío … Desde 2 jabones el envío es GRATIS." → 9 si lleva menos de 2.
// Sin esa línea, el envío en Lima es gratis (regla general del negocio).
export function limaShippingFromContent(content: string, quantity: number) {
  const line = content.split(/\n/).find((l) => /env[ií]o\s+en\s+lima/i.test(l));
  if (!line) return 0;
  const cost = line.match(/S\/\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*de\s+env[ií]o/i);
  if (!cost) return 0;
  const from = line.match(/desde\s+(\d{1,2})\b[^.\n]*gratis/i);
  return from && quantity >= Number(from[1]) ? 0 : Number(cost[1].replace(",", "."));
}

// Señales de que el lote puede traer datos del pedido (para no consultar a la IA en cada mensaje).
export function mayContainOrderData(text: string) {
  const t = strip(text);
  return /\b(av|avenida|jr|jiron|calle|psje|pasaje|mz|manzana|lote|lt|urb|urbanizacion|asoc|asociacion|aa ?hh|nro|cdra|cuadra|referencia|ref|frente a|altura de|cerca (a|de)|direccion|distrito)\b/.test(t)
    || /\b(hoy|manana|pasado|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.test(t)
    || /\b\d{1,2}\s*(\/|de)\s*(\d{1,2}|enero|febrero|marzo|abril|mayo|junio|julio|agosto|setiembre|septiembre|octubre|noviembre|diciembre)\b/.test(t)
    || /^(si|sii+|ok|okey|dale|listo|confirmo|confirmado|de acuerdo|perfecto|claro|ya|va|esta bien|correcto)\b/.test(t)
    || /\b(shalom|agencia|dni)\b/.test(t) || /\b\d{8}\b/.test(t)
    || Boolean(limaDistrict(t));
}

export type ExtractedOrder = {
  confirmed?: unknown; city?: unknown; district?: unknown; address?: unknown; reference?: unknown;
  deliveryDate?: unknown; deliveryDayText?: unknown; customerName?: unknown; hasLocation?: unknown;
  shippingType?: unknown; shalomAgency?: unknown; customerDocument?: unknown; freeShipping?: unknown;
  items?: unknown;
};
export type CatalogEntry = { title: string; content: string };
export type ValidOrder = {
  district: string; address: string; reference: string | null; deliveryDate: string | null; deliveryDay: string; customerName: string | null;
  items: Array<{ name: string; product: string; color: string | null; quantity: number; unitPricePen: string; subtotalPen: string; promo?: boolean }>; totalPen: string;
  /** Costo de envío en Lima ("0.00" = gratis). Ya está sumado en totalPen. */
  shippingPen: string;
};

const text = (value: unknown, max: number) => typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ").slice(0, max) : null;
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];

export function formatDeliveryDate(date: string) {
  const parsed = new Date(`${date}T12:00:00Z`);
  return `${WEEKDAYS[parsed.getUTCDay()]} ${parsed.getUTCDate()} de ${MONTHS[parsed.getUTCMonth()]}`;
}

// Fecha que pidió el cliente ("de aquí 5 días", "el 22 que estaré"): YYYY-MM-DD entre hoy y 30 días; si no, null.
export function requestedDate(value: unknown, todayLima: string) {
  const date = text(value, 10);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const days = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${todayLima}T00:00:00Z`)) / 86_400_000;
  return days >= 0 && days <= 30 ? date : null;
}

// Calendario para la IA vendedora: así no calcula mal "de aquí 5 días" ni el día de la semana.
export function calendarText(todayLima: string, days = 30) {
  const base = Date.parse(`${todayLima}T12:00:00Z`);
  return Array.from({ length: days + 1 }, (_, i) => {
    const iso = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    return `${i === 0 ? "hoy" : i === 1 ? "mañana" : `+${i}`}=${formatDeliveryDate(iso)}`;
  }).join("; ");
}

// Valida lo que extrajo la IA. Solo pasa si: el cliente confirmó, es de Lima/Callao, dio dirección y día,
// y los productos existen en el catálogo con precio aprobado. Nunca inventa datos.
export function validateLimaOrder(raw: ExtractedOrder | null, catalog: CatalogEntry[], todayLima: string, notCovered: string[] = []): ValidOrder | null {
  if (!raw || raw.confirmed !== true) return null;
  const district = limaDistrict(text(raw.district, 80)) ?? limaDistrict(text(raw.city, 80), notCovered) ?? limaDistrict(text(raw.address, 300), notCovered);
  if (!district || (notCovered.length && !limaDistrict(district, notCovered))) return null;
  const address = text(raw.address, 300);
  if (!address || address.length < 6) return null;
  const deliveryDate = requestedDate(raw.deliveryDate, todayLima);
  const deliveryDay = deliveryDate ? formatDeliveryDate(deliveryDate) : text(raw.deliveryDayText, 60);
  if (!deliveryDay) return null;
  const lines = validateItems(raw.items, catalog);
  if (!lines) return null;
  const { items } = lines;
  // Envío: el de la ficha del producto (p. ej. S/ 9 por 1 jabón); gratis si la tienda se lo regaló en el chat.
  const quantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const product = catalog.find((p) => p.title === items[0].product);
  const shippingCents = raw.freeShipping === true || !product ? 0 : Math.round(limaShippingFromContent(product.content, quantity) * 100);
  const totalPen = ((Math.round(Number(lines.totalPen) * 100) + shippingCents) / 100).toFixed(2);
  return { district, address, reference: text(raw.reference, 200), deliveryDate, deliveryDay, customerName: text(raw.customerName, 80), items, totalPen, shippingPen: (shippingCents / 100).toFixed(2) };
}

// Productos del pedido: solo los del catálogo, con su precio aprobado. Nunca inventa precios.
function validateItems(rawItems: unknown, catalog: CatalogEntry[]): { items: ValidOrder["items"]; totalPen: string } | null {
  const list = Array.isArray(rawItems) ? rawItems.slice(0, 10) : [];
  const items: ValidOrder["items"] = [];
  let totalCents = 0;
  for (const item of list) {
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
    // Si la ficha tiene promo para esa cantidad (2 jabones S/ 129), se cobra la promo, no precio × cantidad.
    const bundle = quantity > 1 ? bundlePrices(product.content).get(quantity) : undefined;
    const subtotalCents = bundle ? Math.round(bundle * 100) : Math.round(price * 100) * quantity;
    const unitCents = bundle ? Math.round(subtotalCents / quantity) : Math.round(price * 100);
    totalCents += subtotalCents;
    items.push({ name: `${product.title}${color ? ` · color ${color}` : ""}${bundle ? ` · promo x${quantity}` : ""}`.slice(0, 180), product: product.title, color, quantity,
      unitPricePen: (unitCents / 100).toFixed(2), subtotalPen: (subtotalCents / 100).toFixed(2), ...(bundle ? { promo: true } : {}) });
  }
  if (!items.length) return null;
  return { items, totalPen: (totalCents / 100).toFixed(2) };
}

// Voucher que recibe el cliente en WhatsApp.
export function limaVoucher(order: ValidOrder, askLocation: boolean) {
  const lines = [
    "🧾 *¡Pedido confirmado!* 💛",
    "",
    ...order.items.map((item) => `📦 *Producto:* ${item.product}${item.color ? `\n🎨 *Color:* ${item.color}` : ""}\n🔢 *Cantidad:* ${item.quantity}\n💵 *Precio:* ${item.promo ? `S/ ${item.subtotalPen} (promo x${item.quantity})` : `S/ ${item.unitPricePen}${item.quantity > 1 ? ` c/u (S/ ${item.subtotalPen})` : ""}`}`),
    "",
    `💰 *Total a pagar:* S/ ${order.totalPen} — pagas al recibir (contra entrega)`,
    `🚚 *Envío:* ${Number(order.shippingPen) > 0 ? `S/ ${order.shippingPen} (incluido en el total)` : "gratis"}`,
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

// ── Provincia (agencia Shalom) ────────────────────────────────────────────────
// Adelanto por Yape, envío el mismo día, saldo al llegar a la agencia y clave de 4 dígitos para retirar.
// El monto del adelanto y el Yape salen de las reglas aprobadas del negocio: si no están, no hay flujo automático.
export type ProvincePayment = { advancePen: string; yapeNumber: string | null; yapeName: string | null };
export type ProvinceOrder = {
  city: string; agency: string; customerName: string; customerDocument: string;
  items: ValidOrder["items"]; totalPen: string; advancePen: string; balancePen: string;
  /** Fecha que pidió el cliente para su envío (YYYY-MM-DD); null = sale el mismo día del adelanto. */
  shipDate?: string | null; shipDay?: string | null;
};

export function provincePaymentFromRules(texts: string[]): ProvincePayment | null {
  const all = texts.join("\n");
  const advance = all.match(/adelanto de S\/\s*(\d+(?:[.,]\d{1,2})?)/i);
  if (!advance) return null;
  const yape = all.match(/(?:yape|n[uú]mero)[^\d\n]{0,30}(9\d{2}\s?\d{3}\s?\d{3})/i);
  const name = all.match(/a nombre de:?\s*([^\n]{2,60})/i);
  return { advancePen: Number(advance[1].replace(",", ".")).toFixed(2), yapeNumber: yape ? yape[1].replace(/\s/g, "") : null,
    yapeName: name ? name[1].trim().replace(/[.\s]+$/, ".") : null };
}

const isLimaCity = (value: string) => /^(lima|callao|lima metropolitana|lima ciudad)$/.test(strip(value)) || Boolean(limaDistrict(value));

export function validateProvinceOrder(raw: ExtractedOrder | null, catalog: CatalogEntry[], payment: ProvincePayment | null, todayLima?: string): ProvinceOrder | null {
  if (!raw || raw.confirmed !== true || !payment) return null;
  const city = text(raw.city, 80);
  if (!city || isLimaCity(city)) return null;
  const customerName = text(raw.customerName, 80);
  if (!customerName || customerName.length < 3) return null;
  const customerDocument = String(raw.customerDocument ?? "").replace(/\D/g, "");
  if (!/^\d{8}$/.test(customerDocument)) return null;
  const agency = text(raw.shalomAgency, 120) ?? city;
  const lines = validateItems(raw.items, catalog);
  if (!lines) return null;
  const totalCents = Math.round(Number(lines.totalPen) * 100);
  const advanceCents = Math.round(Number(payment.advancePen) * 100);
  if (!(totalCents > advanceCents)) return null;
  return { city, agency, customerName, customerDocument, items: lines.items, totalPen: lines.totalPen,
    advancePen: payment.advancePen, balancePen: ((totalCents - advanceCents) / 100).toFixed(2),
    ...shipDateOf(raw, todayLima) };
}

// Solo cuenta si es un día futuro: "hoy" es el envío normal del mismo día.
function shipDateOf(raw: ExtractedOrder, todayLima?: string) {
  const date = todayLima ? requestedDate(raw.deliveryDate, todayLima) : null;
  return date && date > (todayLima ?? "") ? { shipDate: date, shipDay: formatDeliveryDate(date) } : { shipDate: null, shipDay: null };
}

const itemLines = (items: ValidOrder["items"]) => items.map((item) => `📦 *Producto:* ${item.product}${item.color ? `\n🎨 *Color:* ${item.color}` : ""}\n🔢 *Cantidad:* ${item.quantity}\n💵 *Precio:* ${item.promo ? `S/ ${item.subtotalPen} (promo x${item.quantity})` : `S/ ${item.unitPricePen}${item.quantity > 1 ? ` c/u (S/ ${item.subtotalPen})` : ""}`}`);
const yapeLine = (payment: ProvincePayment) => payment.yapeNumber ? `al Yape *${payment.yapeNumber}*${payment.yapeName ? ` (a nombre de ${payment.yapeName})` : ""}` : "por Yape";

// Voucher del pedido: lo que el cliente debe yapear ahora y lo que paga al llegar.
export function provinceVoucher(order: ProvinceOrder, payment: ProvincePayment) {
  return [
    "🧾 *¡Pedido registrado!* 💛", "",
    ...itemLines(order.items), "",
    `💰 *Total:* S/ ${order.totalPen}`,
    `💜 *Adelanto:* S/ ${order.advancePen} por Yape`,
    `📦 *Saldo:* S/ ${order.balancePen} — lo pagas cuando tu pedido llegue a la agencia`,
    `🚚 *Envío:* Shalom · agencia ${order.agency}`,
    `👤 *Recibe:* ${order.customerName} · DNI ${order.customerDocument}`,
    ...(order.shipDay ? [`📅 *Fecha de envío:* ${order.shipDay} (la que nos pediste)`] : []), "",
    `📲 Yapea el adelanto de *S/ ${order.advancePen}* ${yapeLine(payment)} y envía la *captura* por este chat 📸`,
    order.shipDay ? `🚀 Con tu adelanto, tu pedido queda separado y sale el *${order.shipDay}*; ese día te enviamos el voucher de envío 🧾`
      : "🚀 Con tu adelanto, tu pedido sale *el mismo día* y te enviamos el voucher de envío 🧾",
  ].join("\n");
}

export const provinceProofReceived = "¡Gracias! 📸 Recibimos tu captura. Un asesor valida el pago y te confirmamos por aquí en breve 💛";

// Adelanto validado: pedido enviado por Shalom el mismo día.
export function provinceShippedMessage(order: Pick<ProvinceOrder, "agency" | "customerName" | "balancePen">, tracking: string) {
  return [
    "✅ *¡Adelanto confirmado!* 💛", "",
    "🧾 *Voucher de envío*",
    "🚚 Tu pedido salió *hoy* por Shalom",
    `🔢 *N.° de orden:* ${tracking}`,
    `🏢 *Destino:* agencia ${order.agency}`,
    `👤 *Recibe:* ${order.customerName}`,
    `💵 *Saldo a pagar al llegar:* S/ ${order.balancePen}`, "",
    "Te avisamos apenas llegue a la agencia 📦",
  ].join("\n");
}

// Llegó a la agencia: código de Shalom y pedido del saldo.
export function provinceArrivedMessage(order: Pick<ProvinceOrder, "agency" | "balancePen">, shalomCode: string, payment: ProvincePayment) {
  return [
    `📦 *¡Tu pedido llegó a la agencia Shalom ${order.agency}!* 🎉`,
    `🔢 *Código Shalom:* ${shalomCode}`, "",
    `💵 Falta el saldo de *S/ ${order.balancePen}*. Yapéalo ${yapeLine(payment)} y envía la captura por este chat 📸`,
    "🔑 Apenas lo validemos, te damos la *clave de 4 dígitos* para retirar tu pedido.",
  ].join("\n");
}

// Pago completo: clave de retiro.
export function provincePickupMessage(order: Pick<ProvinceOrder, "agency">, pin: string) {
  return [
    "✅ *¡Pago completo recibido!* 💛", "",
    `🔑 *Clave de retiro:* ${pin}`,
    `🏢 *Agencia:* Shalom ${order.agency}`,
    "🪪 Lleva tu DNI y da tu código y esta clave en ventanilla.", "",
    "¡Gracias por tu compra! Que lo disfruten mucho 😊",
  ].join("\n");
}

export const isPickupPin = (value: string) => /^\d{4}$/.test(value.trim());
