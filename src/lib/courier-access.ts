// Motorizado (rol COURIER): solo la Hoja de reparto. Puro, se usa en el middleware y se prueba en tests/courier.test.mjs.
const ORDER_DELIVERY = /^\/api\/orders\/[0-9a-f-]{36}\/delivery\/?$/i;
export const COURIER_HOME = "/reparto";
export function courierAllowed(pathname: string) {
  return pathname === "/reparto" || pathname === "/api/reparto" || ORDER_DELIVERY.test(pathname) || pathname.startsWith("/api/auth/");
}
/** Usuario de motorizado: letras, números, punto, guion o guion bajo (3 a 40). Los demás usuarios entran con correo. */
export const validUsername = (v: string) => /^[a-z0-9._-]{3,40}$/.test(v);
