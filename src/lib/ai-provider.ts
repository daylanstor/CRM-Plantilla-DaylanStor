// Conector único del modelo de IA: Google AI Studio (directo) u OpenRouter.
// Recibe la petición en formato Gemini y devuelve la respuesta en formato Gemini,
// para que el resto del CRM (ai.ts, gemini.ts) no cambie su lógica.
//
// Elección del proveedor:
// - AI_PROVIDER=google | openrouter, si se indica.
// - Si no, Google cuando hay GOOGLE_AI_API_KEY; si no, OpenRouter cuando hay OPENROUTER_API_KEY.
// El modelo sale de GOOGLE_AI_MODEL (p. ej. gemini-3.5-flash-lite). Para OpenRouter se antepone
// "google/" si falta; para Google se quita si sobra. Así sirve el mismo valor para ambos.

export type AiPart = { text: string } | { inlineData: { mimeType: string; data: string } };
export type AiConfig = { temperature: number; maxOutputTokens: number; json?: boolean };
export type AiProvider = "google" | "openrouter";

export function aiProvider(): AiProvider | null {
  const forced = (process.env.AI_PROVIDER ?? "").trim().toLowerCase();
  if (forced === "google") return process.env.GOOGLE_AI_API_KEY ? "google" : null;
  if (forced === "openrouter") return process.env.OPENROUTER_API_KEY ? "openrouter" : null;
  if (process.env.GOOGLE_AI_API_KEY) return "google";
  if (process.env.OPENROUTER_API_KEY) return "openrouter";
  return null;
}

export function aiConfigured() {
  return Boolean(aiProvider() && process.env.GOOGLE_AI_MODEL?.trim());
}

export function providerModel(provider: AiProvider, model: string) {
  const clean = model.trim();
  if (provider === "openrouter") return clean.includes("/") ? clean : `google/${clean}`;
  return clean.replace(/^google\//, "");
}

// Formato de audio que acepta OpenRouter a partir del tipo MIME de WhatsApp.
export function audioFormat(mimeType: string) {
  const mime = mimeType.toLowerCase();
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("aac")) return "aac";
  if (mime.includes("flac")) return "flac";
  if (mime.includes("mp4") || mime.includes("m4a")) return "m4a";
  if (mime.includes("aiff")) return "aiff";
  return "ogg"; // notas de voz de WhatsApp: audio/ogg (opus)
}

// Partes en formato Gemini -> contenido de mensaje en formato OpenAI/OpenRouter.
export function toOpenRouterContent(parts: AiPart[]) {
  return parts.map((part) => {
    if ("text" in part) return { type: "text", text: part.text };
    const { mimeType, data } = part.inlineData;
    if (mimeType.startsWith("image/")) return { type: "image_url", image_url: { url: `data:${mimeType};base64,${data}` } };
    if (mimeType.startsWith("audio/")) return { type: "input_audio", input_audio: { data, format: audioFormat(mimeType) } };
    return { type: "file", file: { filename: "archivo", file_data: `data:${mimeType};base64,${data}` } };
  });
}

// Respuesta de OpenRouter -> respuesta con la forma de Gemini (candidates, usageMetadata, error).
export function fromOpenRouterPayload(payload: any) {
  const choice = payload?.choices?.[0];
  const raw = choice?.message?.content;
  const text = typeof raw === "string" ? raw : Array.isArray(raw) ? raw.map((item: any) => typeof item?.text === "string" ? item.text : "").join("") : "";
  return {
    candidates: [{ content: { parts: [{ text }] }, finishReason: choice?.finish_reason ?? null }],
    usageMetadata: { promptTokenCount: Number(payload?.usage?.prompt_tokens ?? 0), candidatesTokenCount: Number(payload?.usage?.completion_tokens ?? 0) },
    ...(payload?.error ? { error: { message: String(payload.error.message ?? payload.error.code ?? "error de OpenRouter") } } : {}),
  };
}

export async function generateContent(model: string, parts: AiPart[], config: AiConfig, timeoutMs = 40000): Promise<{ ok: boolean; status: number; payload: any; provider: AiProvider }> {
  const provider = aiProvider();
  if (!provider) throw new Error("La IA no está configurada: falta GOOGLE_AI_API_KEY u OPENROUTER_API_KEY.");
  const useModel = providerModel(provider, model);
  if (provider === "google") {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(useModel)}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GOOGLE_AI_API_KEY ?? "" },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature: config.temperature, maxOutputTokens: config.maxOutputTokens, ...(config.json ? { responseMimeType: "application/json" } : {}) } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const payload = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, payload, provider };
  }
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY ?? ""}`,
      ...(process.env.APP_BASE_URL ? { "HTTP-Referer": process.env.APP_BASE_URL } : {}),
      "X-Title": "CRM WhatsApp",
    },
    body: JSON.stringify({
      model: useModel,
      messages: [{ role: "user", content: toOpenRouterContent(parts) }],
      temperature: config.temperature,
      max_tokens: config.maxOutputTokens,
      ...(config.json ? { response_format: { type: "json_object" } } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await response.json().catch(() => ({}));
  const payload = fromOpenRouterPayload(raw);
  return { ok: response.ok && !raw?.error, status: response.ok && raw?.error ? Number(raw.error.code) || 502 : response.status, payload, provider };
}
