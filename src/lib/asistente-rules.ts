// Asistente del CRM (botón ✨): reglas puras, sin base de datos, para poder probarlas.
// La IA decide qué herramienta usar; las de LECTURA se ejecutan solas y las que CAMBIAN algo
// quedan como propuesta hasta que el administrador toca "Aprobar".

export type ToolKind = "read" | "write";
export type ToolDef = { name: string; kind: ToolKind; args: string; does: string };

export const ASSISTANT_TOOLS: ToolDef[] = [
  { name: "resumen_dia", kind: "read", args: "{}", does: "ventas, pedidos, chats nuevos y pendientes de hoy" },
  { name: "buscar_chats", kind: "read", args: '{"texto":"nombre o teléfono"}', does: "busca contactos/chats por nombre o número" },
  { name: "leer_chat", kind: "read", args: '{"conversationId":"id"} o {"telefono":"51…"}', does: "lee los últimos mensajes de un chat" },
  { name: "ver_pedidos", kind: "read", args: '{"estado":"pendientes|hoy|todos"}', does: "lista los últimos pedidos" },
  { name: "ver_anuncios", kind: "read", args: '{"dias":7}', does: "gasto, conversaciones y campañas de Meta Ads" },
  { name: "ver_fichas", kind: "read", args: "{}", does: "lista las fichas y reglas del vendedor IA (base de conocimiento)" },
  { name: "leer_ficha", kind: "read", args: '{"id":"id"} o {"titulo":"texto"}', does: "lee el contenido de una ficha o regla" },
  { name: "escribir_anuncios", kind: "read", args: '{"producto":"título exacto","indicaciones":"opcional"}', does: "escribe 3 textos de anuncio con la ficha (no publica nada)" },
  { name: "probar_bot", kind: "read", args: '{"mensajes":["msg 1","msg 2"]}', does: "simula un cliente en la Prueba del bot (no envía nada por WhatsApp)" },
  { name: "agregar_a_ficha", kind: "write", args: '{"id":"id","texto":"texto a añadir al final"}', does: "añade una regla o dato al final de una ficha" },
  { name: "reemplazar_en_ficha", kind: "write", args: '{"id":"id","buscar":"texto exacto actual","reemplazar":"texto nuevo"}', does: "cambia un texto exacto dentro de una ficha" },
  { name: "cambiar_modo_chat", kind: "write", args: '{"conversationId":"id","modo":"AI|HUMAN"}', does: "activa la IA o la pasa a asesor en un chat" },
];

export type ChatTurn = { role: "user" | "assistant" | "tool"; text: string };
export type AgentStep = { say: string; call: { name: string; args: Record<string, unknown> } | null };

export function assistantPrompt(input: { brand: string; today: string; turns: ChatTurn[] }) {
  const tools = ASSISTANT_TOOLS.map((t) => `- ${t.name} ${t.args}: ${t.does}${t.kind === "write" ? " (CAMBIA datos: se le pedirá aprobación al dueño)" : ""}`).join("\n");
  const history = input.turns.slice(-24).map((t) => `${t.role === "user" ? "DUEÑO" : t.role === "tool" ? "RESULTADO" : "ASISTENTE"}: ${t.text}`).join("\n");
  return `Eres el asistente interno del CRM de ${input.brand} (Perú). Hablas con el DUEÑO del negocio, en español sencillo, corto y claro.
Hoy es ${input.today} (hora de Lima). Tu trabajo: hacer en el CRM lo que el dueño pida usando estas herramientas.

HERRAMIENTAS:
${tools}

REGLAS:
- Usa una herramienta por paso. Si necesitas datos, primero lee (buscar, leer) y luego actúa. No inventes ids: búscalos.
- Nunca inventes precios, resultados, stock ni datos de clientes. Usa solo lo que devuelven las herramientas.
- Para cambiar algo usa una herramienta de CAMBIO: el dueño verá un botón "Aprobar". No digas que ya está hecho.
- No muestres teléfonos completos ni datos personales innecesarios en tus respuestas.
- No puedes enviar mensajes a clientes, gastar dinero ni crear o activar campañas: si lo piden, explica que eso se hace con los botones del CRM (por ejemplo "Subir campaña", siempre en pausa) y ofrece preparar los textos.
- Cuando ya tengas la respuesta, contesta sin herramienta, en pocas líneas.

Devuelve SOLO JSON: {"decir":"texto para el dueño (vacío si aún vas a usar una herramienta)","herramienta":null}
o {"decir":"","herramienta":{"nombre":"…","args":{…}}}

CONVERSACIÓN:
${history}`;
}

export function parseAgentStep(data: unknown): AgentStep {
  const obj = data && typeof data === "object" ? data as Record<string, unknown> : {};
  const say = typeof obj.decir === "string" ? obj.decir.trim().slice(0, 2000) : typeof obj.say === "string" ? obj.say.trim().slice(0, 2000) : "";
  const raw = (obj.herramienta ?? obj.tool ?? null) as Record<string, unknown> | null;
  const name = raw && typeof raw === "object" ? String(raw.nombre ?? raw.name ?? "").trim() : "";
  const tool = ASSISTANT_TOOLS.find((t) => t.name === name);
  const args = raw && typeof raw === "object" && raw.args && typeof raw.args === "object" && !Array.isArray(raw.args) ? raw.args as Record<string, unknown> : {};
  return { say, call: tool ? { name: tool.name, args } : null };
}

export const isWriteTool = (name: string) => ASSISTANT_TOOLS.some((t) => t.name === name && t.kind === "write");

export type Proposal = { name: string; args: Record<string, unknown>; summary: string };

/** Valida y describe en palabras simples un cambio antes de aprobarlo. Null si los datos no sirven. */
export function describeProposal(name: string, args: Record<string, unknown>, entryTitle?: string | null): Proposal | null {
  const s = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";
  const id = s(args.id ?? args.conversationId, 64);
  if (!/^[0-9a-f-]{32,36}$/i.test(id)) return null;
  if (name === "agregar_a_ficha") {
    const texto = s(args.texto, 3000);
    return texto.length >= 3 ? { name, args: { id, texto }, summary: `Añadir a «${entryTitle ?? "ficha"}»:\n${texto}` } : null;
  }
  if (name === "reemplazar_en_ficha") {
    const buscar = s(args.buscar, 2000), reemplazar = s(args.reemplazar, 3000);
    return buscar.length >= 3 ? { name, args: { id, buscar, reemplazar }, summary: `En «${entryTitle ?? "ficha"}» cambiar:\n«${buscar}»\npor:\n«${reemplazar}»` } : null;
  }
  if (name === "cambiar_modo_chat") {
    const modo = s(args.modo, 10).toUpperCase();
    return modo === "AI" || modo === "HUMAN" ? { name, args: { conversationId: id, modo }, summary: modo === "AI" ? "Activar la IA en este chat (responderá lo pendiente)." : "Pasar este chat a asesor (la IA deja de responder)." } : null;
  }
  return null;
}

/** Aplica el cambio de texto a la ficha. Null si el texto a reemplazar no está (exacto) en la ficha. */
export function applyEntryEdit(content: string, p: Proposal): string | null {
  if (p.name === "agregar_a_ficha") return `${content.replace(/\s+$/, "")}\n\n${String(p.args.texto)}`;
  if (p.name === "reemplazar_en_ficha") {
    const find = String(p.args.buscar);
    const at = content.indexOf(find);
    if (at < 0 || content.indexOf(find, at + 1) >= 0) return null;
    return content.slice(0, at) + String(p.args.reemplazar) + content.slice(at + find.length);
  }
  return null;
}

/** Oculta números de teléfono largos en lo que se muestra (deja los 3 últimos dígitos). */
export function maskPhones(text: string) {
  return text.replace(/\+?\d[\d\s]{7,}\d/g, (m) => { const d = m.replace(/\D/g, ""); return d.length >= 8 ? `***${d.slice(-3)}` : m; });
}
