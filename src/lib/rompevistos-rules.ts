// Reglas puras de Rompevistos (sin base de datos: se prueban en los tests).
export type RvTrigger = "SEEN" | "STAGE" | "SCHEDULED";
export type RvCoverage = "ALL" | "LIMA" | "PROVINCIA";
export type Rompevisto = {
  id?: string; name: string; folder: string | null; active: boolean; position: number; trigger: RvTrigger; delayMinutes: number;
  stage: string | null; scheduleHour: number | null; coverage: RvCoverage; tag: string | null; product: string | null; message: string; mediaUrl: string | null;
};

// Etapas que se pueden monitorear: las del embudo del chat y las de los pedidos.
export const RV_STAGES: Record<string, string> = {
  NEW: "Nuevo", INTERESTED: "Interesado", POTENTIAL: "Potencial", HOT: "Cliente listo", PAYMENT_PENDING: "Pago pendiente",
  ORDER_LIMA: "Pedido Lima por entregar", ORDER_ADVANCE: "Provincia: adelanto pendiente", ORDER_AGENCY: "Provincia: en agencia Shalom (por recoger)",
};
export const RV_FIELDS = ["{nombre}", "{producto}"];

const text = (value: unknown, max: number) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

// Valida lo que llega del formulario. Devuelve el rompevistos limpio o un mensaje de error.
export function parseRompevisto(raw: any, index: number): Rompevisto | string {
  if (!raw || typeof raw !== "object") return `Revisa el rompevistos ${index + 1}.`;
  const name = text(raw.name, 60) ?? `Rompevistos ${index + 1}`;
  const trigger: RvTrigger = raw.trigger === "STAGE" || raw.trigger === "SCHEDULED" ? raw.trigger : "SEEN";
  const delay = Math.round(Number(raw.delayMinutes));
  if (trigger !== "SCHEDULED" && !(delay >= 1 && delay <= 20160)) return `"${name}": el tiempo debe ser entre 1 minuto y 14 días.`;
  const stage = trigger === "STAGE" ? text(raw.stage, 30) : null;
  if (trigger === "STAGE" && (!stage || !RV_STAGES[stage])) return `"${name}": elige la etapa a monitorear.`;
  const hour = Number(raw.scheduleHour);
  if (trigger === "SCHEDULED" && !(Number.isInteger(hour) && hour >= 8 && hour <= 20)) return `"${name}": la hora programada debe ser entre 8 a. m. y 8 p. m.`;
  const message = text(raw.message, 1000) ?? "";
  if (raw.active === true && message.length < 3) return `"${name}": escribe el mensaje antes de activarlo.`;
  const media = text(raw.mediaUrl, 400);
  if (media && !/^(\/products\/[\w.-]+|\/rv-media\/[0-9a-f-]{36}\.(jpg|png|mp4)|https:\/\/\S+)$/i.test(media)) return `"${name}": la imagen o video debe ser un archivo de tus productos o un enlace https.`;
  return {
    id: typeof raw.id === "string" && /^[0-9a-f-]{36}$/i.test(raw.id) ? raw.id : undefined,
    name, folder: text(raw.folder, 40), active: raw.active === true, position: index + 1, trigger,
    delayMinutes: trigger === "SCHEDULED" ? 60 : delay, stage, scheduleHour: trigger === "SCHEDULED" ? hour : null,
    coverage: raw.coverage === "LIMA" || raw.coverage === "PROVINCIA" ? raw.coverage : "ALL",
    tag: text(raw.tag, 60), product: text(raw.product, 200), message, mediaUrl: media,
  };
}

// Reemplaza los campos del mensaje. Si falta el nombre, se quita con su espacio para que no quede "¡Hola !".
export function fillRompevisto(message: string, fields: { nombre?: string | null; producto?: string | null }) {
  const name = (fields.nombre ?? "").trim().split(/\s+/)[0] ?? "";
  return message
    .replace(/\s*\{nombre\}/g, (match) => name ? match.replace("{nombre}", name) : "")
    .replace(/\{producto\}/g, fields.producto?.trim() || "nuestros productos")
    .replace(/^[,\s]+/, "").replace(/\s+([!?,.])/g, "$1").trim();
}

export const isVideoUrl = (url: string) => /\.(mp4|mov|webm|3gp)(\?|$)/i.test(url);

// Fotos y videos propios. WhatsApp acepta fotos de hasta 5 MB y videos de hasta 16 MB dentro del chat;
// un video más pesado (largo) se manda como enlace para verlo en el navegador.
export const RV_MEDIA_LIMITS = { image: 5 * 1024 * 1024, chatVideo: 16 * 1024 * 1024, longVideo: 100 * 1024 * 1024 };
export type RvMediaKind = "image" | "video";

// Reconoce el archivo por sus primeros bytes (no por el nombre): JPEG, PNG o MP4.
export function rvMediaType(bytes: Uint8Array): { kind: RvMediaKind; mime: string; extension: "jpg" | "png" | "mp4" } | "mov" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { kind: "image", mime: "image/jpeg", extension: "jpg" };
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)) return { kind: "image", mime: "image/png", extension: "png" };
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp") {
    const brand = String.fromCharCode(...bytes.slice(8, 12));
    return brand === "qt  " ? "mov" : { kind: "video", mime: "video/mp4", extension: "mp4" };
  }
  return null;
}

// Revisa tipo y peso del archivo subido. Devuelve el tipo o el mensaje de error para el dueño.
export function checkRvUpload(bytes: Uint8Array) {
  const type = rvMediaType(bytes);
  if (type === "mov") return "Ese video es .MOV (iPhone). Expórtalo como MP4 (por ejemplo desde CapCut) y vuelve a subirlo.";
  if (!type) return "El archivo debe ser una foto JPG o PNG, o un video MP4.";
  if (type.kind === "image" && bytes.length > RV_MEDIA_LIMITS.image) return "La foto pesa más de 5 MB: redúcela y vuelve a subirla.";
  if (type.kind === "video" && bytes.length > RV_MEDIA_LIMITS.longVideo) return "El video pesa más de 100 MB: recórtalo o expórtalo en menor calidad.";
  return type;
}

export const isRvMediaUrl = (url: string) => /^\/rv-media\/[0-9a-f-]{36}\.(jpg|png|mp4)$/i.test(url);

// Cómo sale el archivo por WhatsApp: foto, video dentro del chat o enlace (video largo).
export function rvSendMode(kind: RvMediaKind, sizeBytes: number): "image" | "video" | "link" {
  if (kind === "image") return "image";
  return sizeBytes <= RV_MEDIA_LIMITS.chatVideo ? "video" : "link";
}
export const withVideoLink = (body: string, link: string) => `${body}\n\n▶️ Mira el video aquí: ${link}`;

// 75 → "1:15"; 8 → "0:08".
export const durationLabel = (seconds: number | null | undefined) =>
  seconds && seconds > 0 ? `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}` : "";
export const sizeLabel = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

// "180" → "3 horas"; "90" → "1 h 30 min".
export function delayLabel(minutes: number) {
  if (minutes % 1440 === 0) return `${minutes / 1440} día${minutes === 1440 ? "" : "s"}`;
  if (minutes % 60 === 0) return `${minutes / 60} hora${minutes === 60 ? "" : "s"}`;
  return minutes > 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}
