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
  anywhere: boolean; data: StageData[]; x?: number; y?: number;
};
export type Link = { id: string; from: string; to: string; condition: string };
export type Upsell = { id: string; product: string; when: "durante" | "despues"; instruction: string };
export type Flow = { stages: Stage[]; links: Link[]; upsells?: Upsell[] };

export const FLOW_LIMITS = { stages: 12, links: 30, name: 60, objective: 600, steps: 1200, extra: 1200, example: 600, condition: 400, data: 12, dataLabel: 40, upsells: 6, product: 160, upsell: 400 };

const text = (v: unknown, max: number) => typeof v === "string" ? v.replace(/\r/g, "").trim().slice(0, max) : "";
const coord = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 5000 ? Math.round(v) : null);
const slug = (v: unknown) => text(v, 40).toLowerCase().replace(/[^a-z0-9_-]/g, "");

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
