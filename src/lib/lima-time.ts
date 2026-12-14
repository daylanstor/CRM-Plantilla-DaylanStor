// Fechas en hora de Lima (UTC−5, sin horario de verano). Sin base de datos: se prueba en los tests.
export const DAY_MS = 86_400_000;
export const limaDate = (time: number = Date.now()) => new Date(time - 5 * 3_600_000).toISOString().slice(0, 10);
export const limaStart = (date: string) => `${date}T00:00:00-05:00`;
export const isIsoDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(limaStart(value)));
export const addDays = (date: string, days: number) => limaDate(Date.parse(limaStart(date)) + days * DAY_MS + 5 * 3_600_000);
export function monthInfo(month: string) {
  const [y, m] = month.split("-").map(Number);
  const first = `${y}-${String(m).padStart(2, "0")}-01`;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return { first, next, days };
}
