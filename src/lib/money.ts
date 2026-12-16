// Un solo formato de dinero para todo el CRM: "S/ 1,234.50" (soles por defecto), "US$ 12.00", o "S/ 1,235" sin decimales.
// Moneda de Meta: PEN → S/, USD → US$, otra → su código. Valores vacíos o inválidos cuentan como 0.
export function currencySymbol(currency?: string | null) {
  if (!currency || currency === "PEN") return "S/";
  if (currency === "USD") return "US$";
  return currency;
}

export function formatMoney(value: number | string | null | undefined, options: { currency?: string | null; decimals?: 0 | 2 } = {}) {
  const amount = Number(value);
  const safe = Number.isFinite(amount) ? amount : 0;
  const decimals = options.decimals ?? 2;
  return `${currencySymbol(options.currency)} ${safe.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}
