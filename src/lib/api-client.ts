// Cómo las pantallas le mandan datos al servidor del CRM, en un solo lugar.
// Nunca lanza error: devuelve { ok, status, data, error }. Si falla, `error` ya trae un mensaje para mostrar
// (el que mandó el servidor, o `fallback`). Sin internet: status 0 y "Sin conexión…".
export type ApiResult<T = any> = { ok: boolean; status: number; data: T; error: string | null };
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
type Options = { method?: "POST" | "PUT" | "PATCH" | "DELETE"; fallback?: string; fetcher?: Fetcher };

export const OFFLINE_ERROR = "Sin conexión con el CRM. Revisa tu internet y vuelve a intentar.";

async function send<T>(url: string, init: RequestInit, { fallback = "No se pudo guardar. Vuelve a intentar.", fetcher = fetch }: Options): Promise<ApiResult<T>> {
  let response: Response;
  try { response = await fetcher(url, init); }
  catch { return { ok: false, status: 0, data: {} as T, error: OFFLINE_ERROR }; }
  const data = (await response.json().catch(() => ({}))) as T;
  const serverError = (data as { error?: unknown })?.error;
  return { ok: response.ok, status: response.status, data, error: response.ok ? null : typeof serverError === "string" && serverError ? serverError : fallback };
}

/** Envía JSON (POST por defecto). Sin `body`, no manda cuerpo. */
export function sendJson<T = any>(url: string, body?: unknown, options: Options = {}): Promise<ApiResult<T>> {
  const init: RequestInit = { method: options.method ?? "POST" };
  if (body !== undefined) { init.headers = { "Content-Type": "application/json" }; init.body = JSON.stringify(body); }
  return send<T>(url, init, options);
}

/** Envía un formulario con archivos (videos, imágenes). */
export function sendForm<T = any>(url: string, form: FormData, options: Options = {}): Promise<ApiResult<T>> {
  return send<T>(url, { method: options.method ?? "POST", body: form }, options);
}

/**
 * Para mensajes de WhatsApp que pueden tener costo: si el servidor responde 409 con `costWarning`,
 * pregunta con `confirm(aviso)` y, si dice que sí, reenvía con `confirmCost: true`.
 * Si dice que no: { ok: false, declined: true, error: aviso }.
 */
export async function sendWithCostCheck<T = any>(url: string, body: Record<string, unknown>, confirm: (warning: string) => boolean, options: Options = {}): Promise<ApiResult<T> & { declined?: boolean }> {
  const first = await sendJson<T>(url, body, options);
  const warning = (first.data as { costWarning?: unknown })?.costWarning;
  if (first.status !== 409 || typeof warning !== "string" || !warning) return first;
  if (!confirm(warning)) return { ...first, declined: true, error: warning };
  return sendJson<T>(url, { ...body, confirmCost: true }, options);
}
