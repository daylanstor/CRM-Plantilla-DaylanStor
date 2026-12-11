export async function sendYcloudText(input: { to: string; body: string }) {
  const apiKey = process.env.YCLOUD_API_KEY;
  const from = process.env.YCLOUD_WHATSAPP_NUMBER;
  if (!apiKey || !from) throw new Error("Faltan las credenciales de YCloud.");
  const response = await fetch("https://api.ycloud.com/v2/whatsapp/messages", { method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey }, body: JSON.stringify({ from, to: `+${input.to.replace(/^\+/, "")}`, type: "text", text: { body: input.body, preview_url: true } }) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("YCloud rechazó el envío.");
  const id = typeof payload.id === "string" ? payload.id : typeof payload.whatsappMessage?.id === "string" ? payload.whatsappMessage.id : null;
  if (!id) throw new Error("YCloud no devolvió un identificador del mensaje.");
  return { id, payload };
}

// Plantilla aprobada por Meta con imagen en la cabecera y variables en el cuerpo (necesaria fuera de la ventana de 24 h).
export async function sendYcloudTemplate(input: { to: string; name: string; language: string; imageLink?: string; bodyParams?: string[] }) {
  const apiKey = process.env.YCLOUD_API_KEY;
  const from = process.env.YCLOUD_WHATSAPP_NUMBER;
  if (!apiKey || !from) throw new Error("Faltan las credenciales de YCloud.");
  const components = [
    ...(input.imageLink ? [{ type: "header", parameters: [{ type: "image", image: { link: input.imageLink } }] }] : []),
    ...(input.bodyParams?.length ? [{ type: "body", parameters: input.bodyParams.map((text) => ({ type: "text", text })) }] : []),
  ];
  const response = await fetch("https://api.ycloud.com/v2/whatsapp/messages", { method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify({ from, to: `+${input.to.replace(/^\+/, "")}`, type: "template", template: { name: input.name, language: { code: input.language }, components } }),
    signal: AbortSignal.timeout(20000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`YCloud rechazó la plantilla ${input.name} (HTTP ${response.status}, código ${String(payload?.error?.code ?? "desconocido")}).`);
  const id = typeof payload.id === "string" ? payload.id : typeof payload.whatsappMessage?.id === "string" ? payload.whatsappMessage.id : null;
  if (!id) throw new Error("YCloud no devolvió un identificador de la plantilla.");
  return { id, payload };
}

// Marca el mensaje como leído y muestra "escribiendo…" al cliente. WhatsApp lo quita al responder o a los 25 s.
// Es solo visual: si falla, no debe frenar la respuesta.
export async function showYcloudTyping(inboundMessageId: string) {
  const apiKey = process.env.YCLOUD_API_KEY;
  if (!apiKey || !inboundMessageId) return false;
  try {
    const response = await fetch(`https://api.ycloud.com/v2/whatsapp/inboundMessages/${encodeURIComponent(inboundMessageId)}/typing`,
      { method: "POST", headers: { "X-API-Key": apiKey }, signal: AbortSignal.timeout(8000) });
    return response.ok;
  } catch {
    return false;
  }
}

// Mantiene "escribiendo…" visible mientras la IA prepara y envía la respuesta (se renueva antes de los 25 s).
export function keepYcloudTyping(inboundMessageId: string) {
  void showYcloudTyping(inboundMessageId);
  const timer = setInterval(() => void showYcloudTyping(inboundMessageId), 20000);
  return () => clearInterval(timer);
}

export async function sendYcloudImage(input: { to: string; link: string; caption?: string }) {
  const apiKey = process.env.YCLOUD_API_KEY;
  const from = process.env.YCLOUD_WHATSAPP_NUMBER;
  if (!apiKey || !from) throw new Error("Faltan las credenciales de YCloud.");
  const response = await fetch("https://api.ycloud.com/v2/whatsapp/messages", { method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey }, body: JSON.stringify({ from, to: `+${input.to.replace(/^\+/, "")}`, type: "image", image: { link: input.link, ...(input.caption ? { caption: input.caption } : {}) } }), signal: AbortSignal.timeout(20000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`YCloud rechazó la imagen (HTTP ${response.status}, código ${String(payload?.error?.code ?? "desconocido")}).`);
  const id = typeof payload.id === "string" ? payload.id : typeof payload.whatsappMessage?.id === "string" ? payload.whatsappMessage.id : null;
  if (!id) throw new Error("YCloud no devolvió un identificador de imagen.");
  return { id, payload };
}

export async function sendYcloudVideo(input: { to: string; link: string; caption?: string }) {
  const apiKey = process.env.YCLOUD_API_KEY;
  const from = process.env.YCLOUD_WHATSAPP_NUMBER;
  if (!apiKey || !from) throw new Error("Faltan las credenciales de YCloud.");
  const response = await fetch("https://api.ycloud.com/v2/whatsapp/messages", { method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey }, body: JSON.stringify({ from, to: `+${input.to.replace(/^\+/, "")}`, type: "video", video: { link: input.link, ...(input.caption ? { caption: input.caption } : {}) } }), signal: AbortSignal.timeout(20000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`YCloud rechazó el video (HTTP ${response.status}, código ${String(payload?.error?.code ?? "desconocido")}).`);
  const id = typeof payload.id === "string" ? payload.id : typeof payload.whatsappMessage?.id === "string" ? payload.whatsappMessage.id : null;
  if (!id) throw new Error("YCloud no devolvió un identificador de video.");
  return { id, payload };
}
