export const FREE_SERVICE_ALLOWANCE = 1000;
export const FREE_ENTRY_DAYS = 7;
export const PERU_SERVICE_REFERENCE_USD = 0.03;

type Referral = { source_type?: unknown; source_id?: unknown; headline?: unknown } | null | undefined;

export function classifyReferral(referral: Referral) {
  if (!referral || typeof referral !== "object") return null;
  const type = typeof referral.source_type === "string" ? referral.source_type.toLowerCase() : "";
  if (type !== "ad" && type !== "post") return null;
  return {
    source: type === "ad" ? "META_AD" : "META_POST",
    sourceId: typeof referral.source_id === "string" ? referral.source_id.slice(0, 200) : null,
    headline: typeof referral.headline === "string" ? referral.headline.slice(0, 240) : null,
  };
}

export function entryExpiry(start: Date) {
  return new Date(start.getTime() + FREE_ENTRY_DAYS * 86400000);
}

export function serviceAllowance(freeDelivered: number) {
  const used = Math.min(FREE_SERVICE_ALLOWANCE, Math.max(0, freeDelivered));
  return { used, remaining: FREE_SERVICE_ALLOWANCE - used, percent: Math.round(used / FREE_SERVICE_ALLOWANCE * 100) };
}

// Margen bajo los 1.000 gratis: el costo se registra al entregarse, así que unos mensajes pueden estar en camino.
export const FREE_SERVICE_SAFETY_MARGIN = 20;

export type FreeSendInput = {
  kind: "service" | "template";
  now: Date;
  entrySource: string | null;
  referralAt: Date | null;
  freeEntryExpiresAt: Date | null;
  lastInboundAt: Date | null;
  freeServiceUsed: number;
};

// ¿Este envío sería gratis? Ventana de anuncio activa: todo gratis. Si no, solo mensajes de servicio dentro de las
// 24 h y mientras queden de los 1.000 gratis del mes. Las plantillas fuera de la ventana de anuncio siempre se cobran.
export function decideFreeSend(input: FreeSendInput): { free: boolean; reason: string } {
  const now = input.now.getTime();
  const adWindow = (input.freeEntryExpiresAt !== null && input.freeEntryExpiresAt.getTime() > now) ||
    (input.entrySource === "META_AD" && input.referralAt !== null && now - input.referralAt.getTime() < 24 * 3600_000);
  if (input.kind === "service" && (input.lastInboundAt === null || now - input.lastInboundAt.getTime() >= 24 * 3600_000))
    return { free: false, reason: "Pasaron más de 24 h desde el último mensaje del cliente: solo se puede escribir con plantilla." };
  if (adWindow) return { free: true, reason: "Ventana gratis de anuncio activa." };
  if (input.kind === "template") return { free: false, reason: "Fuera de la ventana gratis de anuncio, las plantillas tienen costo." };
  if (input.freeServiceUsed >= FREE_SERVICE_ALLOWANCE - FREE_SERVICE_SAFETY_MARGIN)
    return { free: false, reason: "Se acabaron los 1.000 mensajes gratis del mes: este mensaje tendría costo." };
  return { free: true, reason: "Dentro de las 24 h y de los mensajes gratis del mes." };
}
