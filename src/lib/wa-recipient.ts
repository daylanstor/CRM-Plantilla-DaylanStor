// Clientes con nombre de usuario (@) de WhatsApp: llegan sin número, solo con su ID de usuario (BSUID, p. ej. "PE.1168643452738928").
// A esos se les responde con "recipient" en YCloud; a los demás, con "to" en formato +número.
const BSUID = /^[A-Z]{2}(?:\.ENT)?\.[A-Za-z0-9]{1,128}$/;

export function isWhatsappUserId(value: string) {
  return BSUID.test(value.trim());
}

/** Campo de destino para YCloud: { to: "+51…" } o { recipient: "PE.…" }. */
export function recipientOf(value: string): { to: string } | { recipient: string } {
  const clean = value.trim();
  return isWhatsappUserId(clean) ? { recipient: clean } : { to: `+${clean.replace(/^\+/, "")}` };
}

/** Quién escribió: el número si viene; si no, su ID de usuario. */
export function inboundSender(message: { from?: unknown; fromUserId?: unknown }) {
  if (typeof message.from === "string" && message.from.trim()) return message.from.trim();
  if (typeof message.fromUserId === "string" && isWhatsappUserId(message.fromUserId)) return message.fromUserId.trim();
  return null;
}

/** Nombre para mostrar: el de su perfil, o su @usuario. */
export function inboundName(profile: { name?: unknown; username?: unknown } | undefined) {
  const name = typeof profile?.name === "string" ? profile.name.trim() : "";
  const user = typeof profile?.username === "string" ? profile.username.trim().replace(/^@/, "") : "";
  return name && user ? `${name} (@${user})` : name || (user ? `@${user}` : undefined);
}
