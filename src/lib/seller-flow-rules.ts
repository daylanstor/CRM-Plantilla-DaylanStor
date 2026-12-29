// Flujo del vendedor IA (puro, sin imports: lo prueban los tests).
// Un flujo son etapas (saludo, asesoría, catálogo, entrega, pedido, cierre) unidas por condiciones de paso.
export type StageKind = "entrada" | "asesoria" | "catalogo" | "entrega" | "pedido" | "cierre";
export const STAGE_KINDS: Record<StageKind, { label: string; icon: string }> = {
  entrada: { label: "Saludo", icon: "👋" },
  asesoria: { label: "Flujo", icon: "🧭" },
  catalogo: { label: "Catálogo", icon: "🛍" },
  entrega: { label: "Entrega", icon: "🚚" },
  pedido: { label: "Pedido", icon: "🧾" },
  cierre: { label: "Cierre", icon: "🤝" },
};
export type StageData = { label: string; required: boolean };
export type Stage = {
  id: string; name: string; kind: StageKind; objective: string; steps: string; extra: string; example: string;
  anywhere: boolean; data: StageData[]; media?: string[]; x?: number; y?: number;
};
export type Link = { id: string; from: string; to: string; condition: string };
export type Upsell = { id: string; product: string; when: "durante" | "despues"; instruction: string };
export type Flow = { stages: Stage[]; links: Link[]; upsells?: Upsell[] };

export const FLOW_LIMITS = { stages: 12, links: 30, name: 60, objective: 600, steps: 1200, extra: 1200, example: 600, condition: 400, data: 12, dataLabel: 40, upsells: 6, product: 160, upsell: 400 };

const text = (v: unknown, max: number) => typeof v === "string" ? v.replace(/\r/g, "").trim().slice(0, max) : "";
const coord = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 5000 ? Math.round(v) : null);
const slug = (v: unknown) => text(v, 40).toLowerCase().replace(/[^a-z0-9_-]/g, "");

/** Multimedia de una etapa: claves de lo aprobado en la ficha del producto (foto principal, video, imagen de colores, fotos extra). */
export const MEDIA_KEY = /^(foto|video|colores|extra\d{1,2})$/;
export const cleanMedia = (raw: unknown): string[] => [...new Set((Array.isArray(raw) ? raw : []).map((k) => String(k)).filter((k) => MEDIA_KEY.test(k)))].slice(0, 6);
/** Convierte las claves de una etapa en archivos reales de la ficha (los que no existen se omiten). */
export function resolveMedia(keys: string[] | undefined, product: { mediaUrl?: string | null; videoUrl?: string | null; colorsUrl?: string | null; followupImages?: string[] | null }): Array<{ kind: "image" | "video"; url: string }> {
  const out: Array<{ kind: "image" | "video"; url: string }> = [];
  for (const k of keys ?? []) {
    const extra = /^extra(\d+)$/.exec(k);
    const url = k === "foto" ? product.mediaUrl : k === "video" ? product.videoUrl : k === "colores" ? product.colorsUrl : extra ? product.followupImages?.[Number(extra[1]) - 1] : null;
    if (url) out.push({ kind: k === "video" ? "video" : "image", url: String(url) });
  }
  return out;
}
export const MEDIA_LABELS = (k: string) => k === "foto" ? "Foto principal" : k === "video" ? "Video" : k === "colores" ? "Imagen de colores" : `Foto extra ${k.replace("extra", "")}`;
export function cleanFlow(raw: unknown): { ok: true; flow: Flow } | { ok: false; error: string } {
  const r = (raw ?? {}) as { stages?: unknown; links?: unknown };
  if (!Array.isArray(r.stages) || !r.stages.length) return { ok: false, error: "El flujo necesita al menos una etapa." };
  if (r.stages.length > FLOW_LIMITS.stages) return { ok: false, error: `Máximo ${FLOW_LIMITS.stages} etapas.` };
  const stages: Stage[] = [];
  for (const s of r.stages as Array<Record<string, unknown>>) {
    const id = slug(s?.id);
    const name = text(s?.name, FLOW_LIMITS.name);
    if (!id || !name) return { ok: false, error: "Cada etapa necesita un nombre." };
    if (stages.some((x) => x.id === id)) return { ok: false, error: "Hay dos etapas con el mismo identificador." };
    const kind = (s?.kind as StageKind) in STAGE_KINDS ? (s.kind as StageKind) : "asesoria";
    const data = (Array.isArray(s?.data) ? (s.data as Array<Record<string, unknown>>) : []).slice(0, FLOW_LIMITS.data)
      .map((d) => ({ label: text(d?.label, FLOW_LIMITS.dataLabel), required: d?.required !== false })).filter((d) => d.label);
    stages.push({ id, name, kind, objective: text(s?.objective, FLOW_LIMITS.objective), steps: text(s?.steps, FLOW_LIMITS.steps),
      extra: text(s?.extra, FLOW_LIMITS.extra), example: text(s?.example, FLOW_LIMITS.example), anywhere: s?.anywhere === true, data,
      ...(cleanMedia(s?.media).length ? { media: cleanMedia(s?.media) } : {}),
      ...(coord(s?.x) !== null && coord(s?.y) !== null ? { x: coord(s?.x)!, y: coord(s?.y)! } : {}) });
  }
  if (stages.filter((s) => s.kind === "entrada").length !== 1) return { ok: false, error: "Debe haber exactamente una etapa de Saludo (la entrada)." };
  const ids = new Set(stages.map((s) => s.id));
  const links: Link[] = [];
  for (const l of (Array.isArray(r.links) ? (r.links as Array<Record<string, unknown>>) : []).slice(0, FLOW_LIMITS.links)) {
    const from = slug(l?.from), to = slug(l?.to), condition = text(l?.condition, FLOW_LIMITS.condition);
    if (!ids.has(from) || !ids.has(to) || from === to) continue; // se descartan los enlaces rotos
    if (!condition) return { ok: false, error: "Cada paso entre etapas necesita su condición (cuándo pasa)." };
    links.push({ id: slug(l?.id) || `${from}-${to}-${links.length}`, from, to, condition });
  }
  const upsells: Upsell[] = (Array.isArray((r as { upsells?: unknown }).upsells) ? ((r as { upsells: unknown[] }).upsells as Array<Record<string, unknown>>) : []).slice(0, FLOW_LIMITS.upsells)
    .map((u, i) => ({ id: slug(u?.id) || `of${i}`, product: text(u?.product, FLOW_LIMITS.product), when: (u?.when === "despues" ? "despues" : "durante") as Upsell["when"], instruction: text(u?.instruction, FLOW_LIMITS.upsell) }))
    .filter((u) => u.product);
  return { ok: true, flow: { stages, links, upsells } };
}

/** Etapas en el orden del camino: desde el saludo, siguiendo los pasos; el resto al final. */
export function orderedStages(flow: Flow): Stage[] {
  const entry = flow.stages.find((s) => s.kind === "entrada");
  const out: Stage[] = []; const seen = new Set<string>();
  const queue = entry ? [entry.id] : [];
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const stage = flow.stages.find((s) => s.id === id);
    if (stage) out.push(stage);
    for (const l of flow.links) if (l.from === id && !seen.has(l.to)) queue.push(l.to);
  }
  for (const s of flow.stages) if (!seen.has(s.id)) out.push(s);
  return out;
}

// Lo que se mueve en el lienzo (x, y) no cuenta como cambio del flujo: solo importa lo que lee el vendedor.
const noPos = (f: Flow | null | undefined) => (f ? { ...f, stages: f.stages.map(({ x: _x, y: _y, ...rest }) => rest) } : null);
export const afterSaleOffers = (flow: Flow) => (flow.upsells ?? []).filter((u) => u.when === "despues");
export function sameFlow(a: Flow | null | undefined, b: Flow | null | undefined) {
  return JSON.stringify(noPos(a)) === JSON.stringify(noPos(b));
}

export const NODE_W = 260;
export const NODE_H = 140;

/** Ordena las tarjetas en el lienzo: una fila por nivel desde el saludo; las de «cualquier punto» en una columna a la derecha. */
export function autoLayout(flow: Flow): Flow {
  const entry = flow.stages.find((s) => s.kind === "entrada");
  const depth = new Map<string, number>();
  if (entry) {
    depth.set(entry.id, 0);
    const queue = [entry.id];
    while (queue.length) {
      const id = queue.shift()!;
      for (const l of flow.links) if (l.from === id && !depth.has(l.to)) { depth.set(l.to, depth.get(id)! + 1); queue.push(l.to); }
    }
  }
  const last = Math.max(0, ...depth.values());
  for (const s of flow.stages) if (!depth.has(s.id)) depth.set(s.id, last + 1);
  const main = flow.stages.filter((s) => !s.anywhere);
  const side = flow.stages.filter((s) => s.anywhere).sort((a, b) => depth.get(a.id)! - depth.get(b.id)!);
  const rowY = (d: number) => 90 + d * (NODE_H + 90);
  const gap = NODE_W + 60;
  const byDepth = new Map<number, Stage[]>();
  for (const s of main) byDepth.set(depth.get(s.id)!, [...(byDepth.get(depth.get(s.id)!) ?? []), s]);
  const pos = new Map<string, { x: number; y: number }>();
  let maxX = 0;
  for (const [d, row] of byDepth) row.forEach((s, i) => { const x = Math.round((i - (row.length - 1) / 2) * gap); pos.set(s.id, { x, y: rowY(d) }); maxX = Math.max(maxX, x); });
  let sideY = -Infinity;
  side.forEach((s) => { sideY = Math.max(rowY(depth.get(s.id)!), sideY + NODE_H + 50); pos.set(s.id, { x: maxX + NODE_W + 200, y: sideY }); });
  return { ...flow, stages: flow.stages.map((s) => ({ ...s, ...pos.get(s.id)! })) };
}

export type Finding = { level: "ok" | "warn"; text: string };
/** Revisión rápida del flujo (botón «Analizar»). */
export function analyzeFlow(flow: Flow): Finding[] {
  const out: Finding[] = [];
  const entry = flow.stages.find((s) => s.kind === "entrada");
  const reach = new Set<string>(entry ? [entry.id] : []);
  const queue = entry ? [entry.id] : [];
  while (queue.length) { const id = queue.shift()!; for (const l of flow.links) if (l.from === id && !reach.has(l.to)) { reach.add(l.to); queue.push(l.to); } }
  for (const s of flow.stages) {
    if (!s.anywhere && !reach.has(s.id)) out.push({ level: "warn", text: `«${s.name}» no tiene ningún paso que llegue hasta ella: el vendedor no sabrá cuándo usarla.` });
    if (!s.objective.trim()) out.push({ level: "warn", text: `«${s.name}» no tiene objetivo.` });
    if (!flow.links.some((l) => l.from === s.id) && s.kind !== "cierre" && !s.anywhere) out.push({ level: "warn", text: `«${s.name}» no pasa a ninguna otra etapa.` });
    if (s.kind === "pedido" && !s.data.length) out.push({ level: "warn", text: `«${s.name}» es de pedido pero no pide ningún dato.` });
  }
  for (const u of flow.upsells ?? []) if (!u.instruction.trim()) out.push({ level: "warn", text: `La oferta de «${u.product}» no dice cómo ofrecerla.` });
  if (!flow.stages.some((s) => s.kind === "cierre")) out.push({ level: "warn", text: "Falta una etapa de cierre." });
  if (!out.length) out.push({ level: "ok", text: "Todo en orden: todas las etapas se alcanzan y tienen objetivo." });
  return out;
}

/** Bloque que se suma al prompt del vendedor: guía de etapas. Las reglas obligatorias siguen mandando. */
export function flowPrompt(flow: Flow, facts: Record<string, string> = {}): string {
  const stages = orderedStages(flow);
  const parts = stages.map((s, i) => {
    const out = flow.links.filter((l) => l.from === s.id);
    const lines = [`${i + 1}. ${s.name} (${STAGE_KINDS[s.kind].label}${s.anywhere ? ", puede pasar en cualquier momento" : ""})`];
    if (s.objective) lines.push(`   Objetivo: ${s.objective.replace(/\n+/g, " ")}`);
    if (s.steps) lines.push(`   Pasos: ${s.steps.replace(/\n+/g, " ")}`);
    if (s.extra) lines.push(`   Además: ${s.extra.replace(/\n+/g, " ")}`);
    if (s.data.length) lines.push(`   Datos: ${s.data.map((d) => `${d.label}${d.required ? " (obligatorio)" : ""}`).join(", ")}`);
    if (s.media?.length) lines.push(`   Multimedia: en esta etapa el sistema envía solo (${s.media.map(MEDIA_LABELS).join(", ").toLowerCase()}). Acompáñalo con tu texto; no pegues enlaces ni digas que no puedes enviarlo.`);
    if (s.example) lines.push(`   Ejemplo de respuesta: ${s.example.replace(/\n+/g, " ")}`);
    for (const l of out) {
      const target = flow.stages.find((x) => x.id === l.to)?.name;
      if (target) lines.push(`   Pasa a «${target}» cuando: ${l.condition.replace(/\n+/g, " ")}`);
    }
    return lines.join("\n");
  });
  const offers = (flow.upsells ?? []).map((u) => `- ${u.when === "despues" ? "DESPUÉS de la compra (con el pedido ya registrado)" : "DURANTE la compra (mientras arma el pedido)"}: ofrece «${u.product}».${u.instruction ? ` ${u.instruction.replace(/\n+/g, " ")}` : ""}${facts[u.product] ? ` Datos aprobados de ese producto: ${facts[u.product].replace(/\s+/g, " ")}` : ""}`);
  const upsellText = offers.length ? `\n\nVENTA ADICIONAL (productos similares). Haz UNA sola oferta por conversación, en una frase y como invitación, solo si el cliente va bien; nunca si reclama, duda o dice que no. Usa solo los datos aprobados de arriba, sin inventar precios ni promos:\n${offers.join("\n")}` : "";
  return `FLUJO DE VENTA (guía por etapas). Ubica en qué etapa está el cliente y haz solo lo de esa etapa. Si algo de aquí choca con las REGLAS OBLIGATORIAS, mandan las reglas; no inventes datos que no estén en la base:\n${parts.join("\n").slice(0, 7000)}${upsellText}`;
}

const st = (id: string, name: string, kind: StageKind, p: Partial<Stage> = {}): Stage =>
  ({ id, name, kind, objective: "", steps: "", extra: "", example: "", anywhere: false, data: [], ...p });

export const DEFAULT_FLOW: Flow = {
  stages: [
    st("saludo", "Saludo", "entrada", { objective: "Dar la bienvenida, presentarte como asistente de IA y saber qué busca el cliente.", example: "¡Hola! 😊 Soy el asistente de IA de la tienda. ¿Qué producto te interesa?" }),
    st("asesoria", "Asesoría", "asesoria", { objective: "Entender qué necesita el cliente con 1 o 2 preguntas clave antes de recomendar, en lugar de enviarle todo el catálogo de golpe.", steps: "1. Pregunta qué busca o para qué lo quiere.\n2. Con su respuesta, recomienda el producto que mejor encaja." }),
    st("catalogo", "Recomendación de productos", "catalogo", { anywhere: true, objective: "Mostrar el producto, su precio y lo que incluye, usando solo la ficha aprobada.", steps: "1. Responde lo que preguntó con datos de la ficha.\n2. Ofrece la imagen o el video aprobados si los pide." }),
    st("pedido", "Carrito y pedido", "pedido", { objective: "Confirmar qué lleva el cliente (cantidad o promo), resumir el pedido y pedir su confirmación.", steps: "1. Confirma cuántos lleva.\n2. Resume el pedido en una línea con el total.\n3. Pregunta si lo confirma.", data: [{ label: "Nombre completo", required: true }, { label: "Teléfono", required: true }, { label: "Cantidad", required: true }] }),
    st("entrega", "Entrega y envío", "entrega", { objective: "Recoger los datos de entrega según Lima (contra entrega) o provincia (Shalom con adelanto).", steps: "1. Pregunta si es Lima o provincia.\n2. Lima: distrito, dirección con referencia y día de entrega.\n3. Provincia: DNI, ciudad o agencia Shalom y explica el adelanto.", data: [{ label: "Distrito o ciudad", required: true }, { label: "Dirección con referencia", required: true }, { label: "DNI (provincia)", required: false }] }),
    st("cierre", "Cierre de la venta", "cierre", { objective: "Cerrar corto y seguro cuando el pedido ya quedó registrado, sin preguntas de relleno.", extra: "No digas «garantizamos». Si duda de la seriedad, responde con hechos: voucher de envío con código y saldo al recoger." }),
    st("despedida", "Despedida", "cierre", { anywhere: true, objective: "Cerrar la conversación de forma cálida cuando el cliente se despide." }),
  ],
  upsells: [],
  links: [
    { id: "l1", from: "saludo", to: "asesoria", condition: "El cliente expresa una necesidad pero no nombra un producto concreto (ej. «¿qué me recomiendas?»)." },
    { id: "l2", from: "saludo", to: "catalogo", condition: "El cliente nombra o pregunta por un producto o categoría concreta." },
    { id: "l3", from: "asesoria", to: "catalogo", condition: "El cliente ya dio la información suficiente, o menciona un producto específico." },
    { id: "l4", from: "catalogo", to: "pedido", condition: "El cliente confirmó que quiere el producto («lo quiero», «dame ese»)." },
    { id: "l5", from: "pedido", to: "entrega", condition: "El cliente confirmó qué y cuánto lleva." },
    { id: "l6", from: "entrega", to: "cierre", condition: "Ya están los datos de entrega y el pedido quedó registrado." },
  ],
};

/** Pregunta corta a la IA: en qué etapa del flujo está la conversación (solo para marcarla en el mapa durante la prueba). */
export function stagePrompt(flow: Flow, transcript: string): string {
  const list = orderedStages(flow).map((s) => {
    const when = flow.links.filter((l) => l.to === s.id).map((l) => l.condition.replace(/\s+/g, " ")).filter(Boolean).join(" | ");
    return `- id: ${s.id} · ${s.name} (${STAGE_KINDS[s.kind].label}${s.anywhere ? ", puede pasar en cualquier momento" : ""}). Objetivo: ${(s.objective || "—").replace(/\s+/g, " ").slice(0, 200)}${when ? ` Se llega aquí cuando: ${when.slice(0, 300)}` : ""}`;
  }).join("\n");
  return `Un vendedor por WhatsApp sigue un flujo de etapas. Según la conversación, di en qué etapa está AHORA (después de su última respuesta).\n\nETAPAS:\n${list}\n\nCONVERSACIÓN:\n${transcript.slice(-3500)}\n\nResponde solo JSON: {"stage":"<id exacto de la lista>"}`;
}
export function parseStage(raw: string, flow: Flow): string | null {
  const m = /\{[\s\S]*\}/.exec(raw);
  if (!m) return null;
  try {
    const id = String((JSON.parse(m[0]) as { stage?: unknown }).stage ?? "");
    return flow.stages.some((s) => s.id === id) ? id : null;
  } catch { return null; }
}

// Biblioteca de bloques: etapas ya prellenadas que se agregan al mapa y se editan. Textos genéricos: no traen precios ni datos del negocio.
export type BlockTemplate = { id: string; label: string; hint: string; stage: Omit<Stage, "id" | "x" | "y"> };
const blk = (id: string, label: string, hint: string, kind: StageKind, p: Partial<Stage> & { name?: string }): BlockTemplate =>
  ({ id, label, hint, stage: { name: p.name ?? label, kind, objective: "", steps: "", extra: "", example: "", anywhere: false, data: [], ...p } });
export const BLOCK_TEMPLATES: BlockTemplate[] = [
  blk("asesoria", "Asesoría", "Preguntas para entender qué necesita", "asesoria", { objective: "Entender qué necesita el cliente con 1 o 2 preguntas clave antes de recomendar.", steps: "1. Pregunta qué busca o qué le molesta.\n2. Con su respuesta, recomienda lo que mejor encaja." }),
  blk("catalogo", "Presentar el producto", "Beneficios y precio de la ficha", "catalogo", { anywhere: true, name: "Presentación del producto", objective: "Mostrar el beneficio primero y el precio con claridad, usando solo la ficha aprobada.", steps: "1. Da 1 o 2 detalles útiles de la ficha.\n2. Ofrece la foto o el video aprobados si los pide." }),
  blk("multimedia", "Foto o video", "Envía foto o video aprobados", "catalogo", { anywhere: true, name: "Foto y video del producto", objective: "Mostrar al cliente la foto o el video aprobados del producto mientras le explicas, sin inventar nada que no se vea en ellos.", steps: "1. Explica en una frase lo que va a ver.\n2. El sistema envía lo elegido abajo (elige qué archivos).", media: ["foto"] }),
  blk("variantes", "Colores o variantes", "Color, talla o presentación", "pedido", { name: "Color y cantidad", objective: "Confirmar qué variante y cuántas unidades quiere el cliente.", steps: "1. Pregunta la variante (color, talla o presentación) y la cantidad, uno o dos datos por mensaje.", data: [{ label: "Variante", required: true }, { label: "Cantidad", required: true }] }),
  blk("lima", "Entrega en Lima", "Distrito, dirección y día", "entrega", { name: "Entrega en Lima y Callao", objective: "Recoger los datos de entrega de Lima según tus reglas de envío.", steps: "1. Explica la entrega de Lima como dice tu ficha de envíos.\n2. Pide solo los datos que falten, uno o dos por mensaje.", data: [{ label: "Distrito", required: true }, { label: "Dirección con referencia", required: true }, { label: "Día de entrega", required: true }] }),
  blk("provincia", "Envío a provincia", "Agencia, DNI y ciudad", "entrega", { name: "Envío a provincia", objective: "Explicar el envío a provincia y recoger los datos del destinatario.", steps: "1. Explica el envío a provincia como dice tu ficha de envíos.\n2. Pide solo los datos que falten, uno o dos por mensaje.", data: [{ label: "Nombre y apellido de quien recibe", required: true }, { label: "DNI", required: true }, { label: "Ciudad o agencia de destino", required: true }] }),
  blk("pago", "Pago", "Cómo y cuándo paga", "pedido", { name: "Pago", objective: "Decir cómo paga el cliente, usando solo los medios de pago aprobados.", steps: "1. Explica el medio de pago que corresponde a su entrega.\n2. Pide la captura del pago por este chat si hay adelanto.", extra: "No confirmes un pago como recibido: lo verifica un asesor." }),
  blk("objeciones", "Dudas y objeciones", "Precio, confianza, «lo pienso»", "asesoria", { anywhere: true, name: "Dudas y objeciones", objective: "Responder con hechos aprobados cuando el cliente duda del precio, de la seriedad o dice que lo va a pensar.", steps: "1. Reconoce lo que siente, sin discutir.\n2. Responde con datos reales de la ficha o del proceso de entrega.\n3. Ofrece avanzar solo si muestra interés.", extra: "Nunca digas «garantizamos» ni prometas lo que no está aprobado." }),
  blk("confirmacion", "Resumen y confirmación", "Resume el pedido y pide el sí", "pedido", { name: "Resumen y confirmación", objective: "Resumir el pedido en una línea y pedir que el cliente lo confirme.", steps: "1. Con todos los datos completos, resume el pedido en una línea.\n2. Pregunta si lo confirma.", extra: "No digas que el pedido quedó registrado: lo hace el sistema al confirmar." }),
  blk("cierre", "Cierre de la venta", "Cerrar corto y seguro", "cierre", { name: "Cierre de la venta", objective: "Cerrar corto y seguro cuando el pedido ya quedó registrado, sin preguntas de relleno." }),
  blk("seguimiento", "Seguimiento", "Si deja de responder", "asesoria", { anywhere: true, name: "Seguimiento", objective: "Retomar al cliente que dejó de responder, sin presionar.", steps: "1. Recuerda en una frase lo que le interesó.\n2. Ofrece ayuda para avanzar.", extra: "Respeta las promociones aprobadas y el horario de descanso." }),
  blk("asesor", "Pasar a un asesor", "Reclamos y datos sin confirmar", "cierre", { anywhere: true, name: "Pasar a un asesor", objective: "Si hay un reclamo o un dato que no está aprobado, no vender y pasar a un asesor por el mismo chat.", steps: "1. Explica que un asesor continuará por este chat.\n2. No prometas solución, plazo ni política." }),
  blk("despedida", "Despedida", "Cerrar la conversación", "cierre", { anywhere: true, name: "Despedida", objective: "Cerrar la conversación de forma cálida cuando el cliente se despide." }),
  blk("vacio", "Bloque en blanco", "Empieza desde cero", "asesoria", { name: "Nueva etapa" }),
];
export function stageFromTemplate(t: BlockTemplate, id: string, x: number, y: number): Stage {
  return { ...structuredClone(t.stage), id, x, y };
}

/** ¿Algún bloque del flujo envía multimedia? Solo entonces el flujo controla qué foto o video se envía. */
export const hasFlowMedia = (flow: Flow) => flow.stages.some((s) => (s.media?.length ?? 0) > 0);
