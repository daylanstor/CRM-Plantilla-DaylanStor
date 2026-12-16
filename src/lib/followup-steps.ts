// Seguimiento automático al cliente que deja de responder (sin dependencias: se prueba en los tests).
// Tipo 1 (mismo día): mensajes libres dentro de la ventana de 24 h de WhatsApp.
// Tipo 2 (24, 36 y 48 h): promociones; fuera de la ventana solo se permiten plantillas aprobadas por Meta.

// withImage: el mensaje va como texto de una imagen de seguimiento del producto (si queda alguna sin enviar).
// template: plantilla de Meta (tipo 2). Su texto debe ser idéntico al aprobado; {{1}} es el nombre corto del producto.
export type FollowupStep = { step: number; afterMinutes: number; stage: 1 | 2; withImage: boolean; text?: (product: string, niche?: string | null) => string; template?: string };

// Textos de las plantillas de promoción tal como se registran en YCloud/Meta (solo cambia {{1}}).
export const PROMO_TEMPLATES: Record<string, string> = {
  seguimiento_promo_24h: "¡Hola! 😊 Vimos que te interesó {{1}} 💛 Tenemos un *5 % de descuento* especial para ti. Respóndeme este mensaje y te ayudo a separar el tuyo 📦",
  seguimiento_promo_36h: "¡Hola de nuevo! 🎁 Si haces tu pedido de {{1}}: en Lima el *delivery es gratis* 🛵 y para provincia te regalamos las *pilas del control remoto* 🔋, para que tu niño juegue apenas lo reciba. ¿Te lo separo? 😊",
  seguimiento_promo_48h: "Te tenemos un *10 % de descuento* en {{1}} 💛 Respóndeme este mensaje y coordinamos tu pedido 📦",
};

export function promoText(template: string, product: string) {
  return (PROMO_TEMPLATES[template] ?? "").replace("{{1}}", product);
}

/** Las promociones (5 %, delivery gratis + pilas del control remoto, 10 %) solo están aprobadas para juguetes (o chats sin nicho). */
export const promosAllowed = (niche: string | null | undefined) => {
  const key = String(niche ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  return !key || key === "juguetes";
};

export const FOLLOWUP_STEPS: FollowupStep[] = [
  { step: 1, withImage: false, afterMinutes: 10, stage: 1, text: (p) => `¿Pudiste ver la información de ${p}? 😊 Si te quedó alguna duda, aquí estoy para ayudarte 💛` },
  { step: 2, withImage: false, afterMinutes: 60, stage: 1, text: (p, niche) => `¿Te ayudo con algo más sobre ${p}? 😊 Te puedo contar ${promosAllowed(niche) ? "de los colores" : "cómo se usa"}, el envío o cómo hacer tu pedido 💛` },
  { step: 3, withImage: true, afterMinutes: 180, stage: 1, text: () => "Te cuento que en Lima el envío es gratis y pagas al recibir 🛵, y a provincia lo enviamos por Shalom 📦 ¿Te ayudo a separar el tuyo? 😊" },
  { step: 4, withImage: true, afterMinutes: 360, stage: 1, text: (p) => `¿Sigues interesado en ${p}? 😊 Cuéntame en qué distrito o provincia estás y te explico cómo te llega 📦` },
  { step: 5, withImage: true, afterMinutes: 600, stage: 1, text: (p) => `Te escribo por última vez hoy para no incomodarte 🙏 Si te animas con ${p}, solo respóndeme y te ayudo con tu pedido 💛` },
  { step: 6, withImage: true, afterMinutes: 1440, stage: 2, template: "seguimiento_promo_24h" },
  { step: 7, withImage: true, afterMinutes: 2160, stage: 2, template: "seguimiento_promo_36h" },
  { step: 8, withImage: true, afterMinutes: 2880, stage: 2, template: "seguimiento_promo_48h" },
];

// Margen de seguridad antes del cierre de la ventana de 24 h para mensajes libres.
const FREE_WINDOW_MINUTES = 23.5 * 60;

// Devuelve el paso que toca enviar ahora (si se atrasaron varios, solo el más reciente), o null.
// niche: las promociones (plantillas de 24, 36 y 48 h) solo están aprobadas para juguetes; en otro nicho no se envían.
export function dueFollowupStep(minutesSinceCustomer: number, lastStepSent: number, niche?: string | null): FollowupStep | null {
  const due = FOLLOWUP_STEPS.filter((item) => item.step > lastStepSent && item.afterMinutes <= minutesSinceCustomer && (!item.template || promosAllowed(niche)));
  if (!due.length) return null;
  const latest = due[due.length - 1];
  if (latest.stage === 1 && minutesSinceCustomer >= FREE_WINDOW_MINUTES) return null;
  return latest;
}

// Nombre corto del producto para el mensaje: "🤩¡PERRO ROBOT 8 RUEDAS! GIRA 360°…" → "el perro robot 8 ruedas".
export function shortProductName(title: string | null | undefined) {
  const clean = String(title ?? "").replace(/[^\p{L}\p{N}\s!.,:|·-]/gu, "").trim();
  const first = clean.split(/[!.,:|·]|\s-\s/).map((part) => part.trim()).find(Boolean) ?? "";
  return first ? `el ${first.slice(0, 40).toLowerCase()}` : "nuestros productos";
}

// Horario de descanso en Lima (UTC-5): no se escribe de 9 p. m. a 8 a. m.
export function isQuietHourLima(date = new Date()) {
  const hour = (date.getUTCHours() + 19) % 24;
  return hour >= 21 || hour < 8;
}
