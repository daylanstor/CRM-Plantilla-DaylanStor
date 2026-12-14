// Automatizaciones fáciles: "si pasa X, créame un seguimiento". Solo crean tareas internas; nunca le escriben al cliente.

export type AutomationKind = "LIMA_NOT_DISPATCHED" | "DELIVERY_FAILED" | "ADVANCE_WAITING" | "AGENCY_WAITING" | "HOT_UNANSWERED" | "COLD_FOLLOWUP";

export type AutomationDef = {
  kind: AutomationKind;
  icon: string;
  when: string;   // "Si…" con {n}
  then: string;   // "Entonces…"
  unit: "hora del día" | "horas" | "días" | "minutos";
  value: number;  // valor por defecto
  min: number;
  max: number;
  priority: "NORMAL" | "HIGH";
};

export const AUTOMATIONS: AutomationDef[] = [
  { kind: "LIMA_NOT_DISPATCHED", icon: "🛵", when: "Son las {n}:00 y un pedido de Lima para hoy (o atrasado) todavía no sale", then: "Crea el seguimiento “Despachar pedido”", unit: "hora del día", value: 11, min: 6, max: 20, priority: "HIGH" },
  { kind: "DELIVERY_FAILED", icon: "↩", when: "Una entrega de Lima falló hace {n} horas y no se volvió a despachar", then: "Crea el seguimiento “Reprogramar entrega”", unit: "horas", value: 2, min: 0, max: 72, priority: "HIGH" },
  { kind: "ADVANCE_WAITING", icon: "💳", when: "Un pedido de provincia lleva {n} horas sin adelanto", then: "Crea el seguimiento “Recordar el adelanto”", unit: "horas", value: 12, min: 1, max: 168, priority: "NORMAL" },
  { kind: "AGENCY_WAITING", icon: "🏪", when: "Un pedido lleva {n} días en la agencia sin recoger", then: "Crea el seguimiento “Llamar para que recoja”", unit: "días", value: 2, min: 1, max: 30, priority: "HIGH" },
  { kind: "HOT_UNANSWERED", icon: "🔥", when: "Un cliente caliente o por pagar escribió y lleva {n} minutos sin respuesta", then: "Crea el seguimiento “Responder ya”", unit: "minutos", value: 15, min: 5, max: 720, priority: "HIGH" },
  { kind: "COLD_FOLLOWUP", icon: "🧊", when: "Un interesado o potencial no responde hace {n} días", then: "Crea el seguimiento “Volver a escribirle o llamar”", unit: "días", value: 3, min: 1, max: 30, priority: "NORMAL" },
];

export const automationDef = (kind: string) => AUTOMATIONS.find((a) => a.kind === kind) ?? null;

export function clampAutomationValue(kind: string, value: unknown) {
  const def = automationDef(kind);
  const n = Number(value);
  if (!def || !Number.isInteger(n)) return null;
  return Math.min(def.max, Math.max(def.min, n));
}

export function automationSentence(def: AutomationDef, value: number) {
  return def.when.replace("{n}", String(value));
}

// Texto de la tarea que se crea (lo ve el asesor en Seguimientos).
export function automationNote(kind: AutomationKind, name: string | null) {
  const who = name?.trim() || "el cliente";
  switch (kind) {
    case "LIMA_NOT_DISPATCHED": return `[Automático] Despachar el pedido de ${who}: la entrega es hoy o está atrasada.`;
    case "DELIVERY_FAILED": return `[Automático] Reprogramar la entrega de ${who} (no se pudo entregar).`;
    case "ADVANCE_WAITING": return `[Automático] Recordar a ${who} el adelanto de su pedido de provincia.`;
    case "AGENCY_WAITING": return `[Automático] Llamar a ${who}: su pedido está en la agencia y no lo recoge.`;
    case "HOT_UNANSWERED": return `[Automático] Responder ya a ${who}: cliente caliente esperando respuesta.`;
    case "COLD_FOLLOWUP": return `[Automático] Volver a escribir o llamar a ${who}: no responde hace días.`;
  }
}
