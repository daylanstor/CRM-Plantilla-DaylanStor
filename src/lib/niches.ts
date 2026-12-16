// IA por nicho: cada producto o regla es de un nicho (Juguetes, Belleza…) o de todos (sin nicho).
// Así la IA de un nicho nunca usa las reglas, promociones ni productos del otro. Sin dependencias: se prueba en los tests.
export const nicheKey = (value: string | null | undefined) =>
  String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase() || null;
export const sameNiche = (a: string | null | undefined, b: string | null | undefined) => nicheKey(a) !== null && nicheKey(a) === nicheKey(b);

/** Entradas que ve la IA en un chat del nicho dado. Sin nicho conocido: reglas generales y todos los productos. */
export function forNiche<T extends { niche?: string | null; category?: string | null }>(entries: T[], niche: string | null | undefined): T[] {
  return entries.filter((entry) => !nicheKey(entry.niche) || (nicheKey(niche) ? sameNiche(entry.niche, niche) : entry.category === "PRODUCTO"));
}
/** Productos del nicho (sin nicho conocido: todos). */
export function productsOfNiche<T extends { niche?: string | null }>(products: T[], niche: string | null | undefined): T[] {
  if (!nicheKey(niche)) return products;
  const own = products.filter((p) => !nicheKey(p.niche) || sameNiche(p.niche, niche));
  return own.length ? own : products;
}
