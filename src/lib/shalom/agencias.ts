// Agencias Shalom: buscador, reconocimiento de la agencia que dijo el cliente y nombres de la carga masiva.
// Puro (sin base ni red). Datos: lista pública de Shalom (agencias-data.ts) y listas de su Excel masivo (masivo-listas.ts),
// traídos de Flacore. El `id` es el ter_id de Shalom y une las tres listas.
import { AGENCIAS_SHALOM, type AgenciaShalom } from "./agencias-data";
import { DESTINOS_MASIVO, ORIGENES_MASIVO } from "./masivo-listas";

export type { AgenciaShalom };
export const key = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
const contains = (text: string, phrase: string) => !!phrase && ` ${text} `.includes(` ${phrase} `);

export const sedeOf = (a: AgenciaShalom) => a.nombre.split("/").pop()!.trim();
export const agencyLabel = (a: AgenciaShalom) => `${sedeOf(a)} (${a.dist === a.prov ? a.prov : `${a.dist}, ${a.prov}`})`;
export const agencyById = (id: number | null | undefined) => AGENCIAS_SHALOM.find((a) => a.id === Number(id)) ?? null;
export const RECEIVING = AGENCIAS_SHALOM.filter((a) => a.recibe !== false);

// Palabras que no distinguen una sede de otra.
const COMMON = new Set(["AGENCIA", "SHALOM", "SEDE", "CALLE", "AV", "AVENIDA", "JR", "JIRON", "DE", "DEL", "LA", "LAS", "LOS", "EL", "Y",
  "PARA", "POR", "CON", "EN", "A", "AL", "LIMA", "PERU", "CO", "PRO", "CRUCE", "CDRA", "CUADRA", "MZ", "LT", "URB", "PSJE"]);
// Sedes de una palabra que también son palabras de todos los días: no deciden solas.
const SEDE_WORDS = new Set(["MALA", "SUPE", "SANTA", "CHAO", "PRO", "CHOTA", "LAMAS", "TACALA", "CENTRO", "TERMINAL", "PLAZA"]);

const INDEX = RECEIVING.map((a) => {
  const sede = key(sedeOf(a)).replace(/ CO$/, "");
  return { a, sede, dist: key(a.dist), prov: key(a.prov), dep: key(a.dep), dir: key(a.dir) };
});

/** Buscador: "arequipa ejercito", "chiclayo", "huancayo real". Devuelve las agencias que reciben envíos. */
export function searchAgencies(query: string, limit = 8): AgenciaShalom[] {
  const words = key(query).split(" ").filter((w) => w.length >= 2 && !COMMON.has(w));
  if (!words.length) return [];
  const scored = INDEX.map((x) => {
    let score = 0;
    for (const w of words) {
      if (contains(x.sede, w)) score += 4;
      else if (x.sede.includes(w)) score += 2;
      if (contains(x.dist, w)) score += 3;
      if (contains(x.prov, w)) score += 2;
      if (contains(x.dep, w)) score += 1;
      if (w.length >= 4 && x.dir.includes(w)) score += 1;
    }
    return { a: x.a, score, all: words.every((w) => `${x.sede} ${x.dist} ${x.prov} ${x.dep} ${x.dir}`.includes(w)) };
  }).filter((s) => s.score > 0);
  scored.sort((p, q) => Number(q.all) - Number(p.all) || q.score - p.score || p.a.nombre.localeCompare(q.a.nombre));
  return scored.slice(0, limit).map((s) => s.a);
}

export type AgencyMatch = { agency: AgenciaShalom | null; sure: boolean; suggestions: AgenciaShalom[] };

/**
 * ¿Qué agencia dijo el cliente? Solo es "segura" si:
 *  1. nombró una sede de la lista (y, si dijo ciudad, la sede es de esa ciudad), o
 *  2. su distrito o provincia tiene UNA sola agencia que recibe.
 * Si no, no se adivina: se devuelven sugerencias para que el asesor elija.
 */
export function matchAgency(agencyText: string | null | undefined, city?: string | null): AgencyMatch {
  const text = key(`${agencyText ?? ""} ${city ?? ""}`);
  if (!text) return { agency: null, sure: false, suggestions: [] };
  const inZone = (x: (typeof INDEX)[number]) => contains(text, x.dist) || contains(text, x.prov) || contains(text, x.dep);
  const zoneNamed = INDEX.some(inZone);

  const named = INDEX.filter((x) => x.sede.length >= 4 && !SEDE_WORDS.has(x.sede) && contains(text, x.sede));
  // La sede más larga gana ("SANTA ROSA" sobre "ROSA"); si dijo ciudad, tiene que coincidir.
  const namedOk = named.filter((x) => !zoneNamed || inZone(x));
  const longest = Math.max(0, ...namedOk.map((x) => x.sede.length));
  const best = namedOk.filter((x) => x.sede.length === longest);
  if (best.length === 1) return { agency: best[0].a, sure: true, suggestions: [] };

  // Por zona solo es segura si TODO lo que coincide (distrito o provincia) es una sola agencia ("Cusco" tiene varias).
  const byDist = INDEX.filter((x) => contains(text, x.dist));
  const byProv = INDEX.filter((x) => contains(text, x.prov));
  const zone = new Set([...byDist, ...byProv]);
  if (zone.size === 1) return { agency: [...zone][0].a, sure: true, suggestions: [] };

  const pool = best.length ? best : byDist.length ? byDist : byProv.length ? byProv : INDEX.filter((x) => contains(text, x.dep));
  const suggestions = (pool.length ? pool.map((x) => x.a) : searchAgencies(text, 6)).slice(0, 8);
  return { agency: null, sure: false, suggestions };
}

// ── Carga masiva (Formato-Pro-Masivo de Shalom) ────────────────────────────────
const NAME_BY_ID = new Map<number, string>(ORIGENES_MASIVO.map(([id, n]) => [id, n]));
const DESTINOS = new Set(DESTINOS_MASIVO);
const uniqueByKey = (list: readonly string[], k: string) => {
  const found = list.filter((n) => key(n) === k);
  return found.length === 1 ? found[0] : null;
};
/** Nombre EXACTO que acepta la columna ORIGEN. */
export function originName(id: number | null | undefined) {
  const a = agencyById(id);
  if (!a) return null;
  return NAME_BY_ID.get(a.id) ?? uniqueByKey(ORIGENES_MASIVO.map(([, n]) => n), key(sedeOf(a)));
}
/** Nombre EXACTO que acepta la columna DESTINO (null si esa sede no recibe por carga masiva). */
export function destinationName(id: number | null | undefined) {
  const a = agencyById(id);
  if (!a) return null;
  const byId = NAME_BY_ID.get(a.id);
  if (byId && DESTINOS.has(byId)) return byId;
  return uniqueByKey(DESTINOS_MASIVO, key(sedeOf(a)));
}
/** Agencias que pueden ser ORIGEN (para elegir desde dónde despachas). */
export const ORIGIN_AGENCIES = AGENCIAS_SHALOM.filter((a) => a.despacha !== false && NAME_BY_ID.has(a.id));

export const PACKAGES: Array<[string, number, number, number, number]> = [
  ["SOBRE", 0.1, 0.1, 0.15, 0],
  ["PAQUETE XXS", 0.15, 0.1, 0.1, 0.25],
  ["PAQUETE XS", 0.2, 0.15, 0.12, 0.5],
  ["PAQUETE S", 0.3, 0.3, 0.12, 2],
  ["PAQUETE M", 0.3, 0.24, 0.2, 5],
  ["PAQUETE L", 0.42, 0.3, 0.23, 10],
];
export const isPackage = (value: unknown) => PACKAGES.some((p) => p[0] === value);

export type MassRow = { customer: string; document: string | null; phone: string | null; agencyId: number | null; quantity: number };
export type MassCheck = { ok: true; document: string; phone: string; destination: string } | { ok: false; reasons: string[] };

/** ¿El pedido puede ir en la carga masiva? Una fila a medias hace rechazar todo el archivo. */
export function checkMassRow(row: MassRow): MassCheck {
  const reasons: string[] = [];
  const document = String(row.document ?? "").replace(/\D/g, "");
  if (!/^\d{8}$/.test(document)) reasons.push("falta DNI (8 dígitos)");
  const digits = String(row.phone ?? "").replace(/\D/g, "");
  const phone = digits.length === 11 && digits.startsWith("51") ? digits.slice(2) : digits;
  if (!/^9\d{8}$/.test(phone)) reasons.push("celular no válido");
  const destination = destinationName(row.agencyId);
  if (!row.agencyId) reasons.push("falta elegir la agencia");
  else if (!destination) reasons.push("esa agencia no recibe por carga masiva");
  return reasons.length ? { ok: false, reasons } : { ok: true, document, phone, destination: destination! };
}

// ── Ofrecer agencias al cliente por WhatsApp ───────────────────────────────────
export type AgencyChoice =
  | { kind: "one"; agency: AgenciaShalom }
  | { kind: "list"; place: string; agencies: AgenciaShalom[] }
  | { kind: "districts"; place: string; districts: string[] };

const isLimaMetro = (x: (typeof INDEX)[number]) => x.dep === "CALLAO" || (x.dep === "LIMA" && x.prov === "LIMA");
const title = (s: string) => s.toLowerCase().replace(/(^|[\s(/-])([a-záéíóúñ])/g, (_, p: string, c: string) => p + c.toUpperCase());

// Distritos de Lima Metropolitana y Callao: ahí se entrega contra entrega, no por Shalom
// (y varios se llaman igual que distritos de provincia: Independencia, San Martín…).
const LIMA_METRO = ["ANCON", "ATE", "VITARTE", "BARRANCO", "BRENA", "CARABAYLLO", "CHACLACAYO", "CHORRILLOS", "CIENEGUILLA", "COMAS", "EL AGUSTINO",
  "INDEPENDENCIA", "JESUS MARIA", "LA MOLINA", "LA VICTORIA", "LINCE", "LOS OLIVOS", "LURIGANCHO", "CHOSICA", "LURIN", "MAGDALENA", "MIRAFLORES",
  "PACHACAMAC", "PUCUSANA", "PUEBLO LIBRE", "PUENTE PIEDRA", "PUNTA HERMOSA", "PUNTA NEGRA", "RIMAC", "SAN BARTOLO", "SAN BORJA", "SAN ISIDRO",
  "SAN JUAN DE LURIGANCHO", "SJL", "SAN JUAN DE MIRAFLORES", "SJM", "SAN LUIS", "SAN MARTIN DE PORRES", "SMP", "SAN MIGUEL", "SANTA ANITA",
  "SANTA MARIA DEL MAR", "SANTIAGO DE SURCO", "SURCO", "SURQUILLO", "VILLA EL SALVADOR", "VES", "VILLA MARIA DEL TRIUNFO", "VMT", "CERCADO DE LIMA",
  "CALLAO", "BELLAVISTA", "CARMEN DE LA LEGUA", "LA PERLA", "LA PUNTA", "VENTANILLA", "MI PERU"];
export const isLimaMetroText = (text: string) => { const t = key(text); return LIMA_METRO.some((d) => contains(t, d)); };

/** ¿Qué agencias Shalom hay donde dijo el cliente? Lima y Callao no van por Shalom: null. Máx. 8 agencias; si hay más, se pide el distrito. */
export function agencyChoicesFor(text: string): AgencyChoice | null {
  const t = key(text);
  if (!t || isLimaMetroText(text)) return null;
  const sure = matchAgency(text);
  if (sure.sure && sure.agency) {
    const x = INDEX.find((i) => i.a.id === sure.agency!.id);
    return x && !isLimaMetro(x) ? { kind: "one", agency: sure.agency } : null;
  }
  const byDist = INDEX.filter((x) => x.dist.length >= 4 && contains(t, x.dist) && !isLimaMetro(x));
  const byProv = INDEX.filter((x) => x.prov.length >= 4 && contains(t, x.prov) && !isLimaMetro(x));
  const pool = byDist.length ? byDist : byProv;
  if (!pool.length) return null;
  if (pool.length === 1) return { kind: "one", agency: pool[0].a };
  const place = title(byDist.length ? pool[0].a.dist : pool[0].a.prov);
  if (pool.length <= 8) return { kind: "list", place, agencies: pool.map((x) => x.a) };
  return { kind: "districts", place, districts: [...new Set(pool.map((x) => title(x.a.dist)))].slice(0, 12) };
}

const NUMS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣"];
export const agencyShort = (a: AgenciaShalom) => title(sedeOf(a).replace(/\s+CO\s+/, " ").trim());
export const agencyAddress = (a: AgenciaShalom) => title(a.dir.split(/REF/i)[0].replace(/[,\s–-]+$/, "").trim()).slice(0, 90);

/** Mensaje de WhatsApp con las opciones. */
export function agencyOptionsText(choice: AgencyChoice) {
  if (choice.kind === "one") return `📍 En ${title(choice.agency.dist)} tenemos la agencia Shalom *${agencyShort(choice.agency)}* — ${agencyAddress(choice.agency)}.\n¿Te lo enviamos ahí? 😊 Responde *sí* o dime otra agencia.`;
  if (choice.kind === "districts") return `🚚 En ${choice.place} hay varias agencias Shalom. ¿En qué distrito te queda mejor recoger?\n${choice.districts.map((d) => `• ${d}`).join("\n")}`;
  return [`🚚 Estas son las agencias Shalom en ${choice.place}:`, "",
    ...choice.agencies.map((a, i) => `${NUMS[i]} *${agencyShort(a)}* — ${agencyAddress(a)}`), "",
    "¿En cuál quieres recoger tu pedido? Responde con el número 😊"].join("\n");
}

/** Lo que respondió el cliente: "2", "la 2", "opción 2", "2️⃣", "sí" (si era una sola) o parte del nombre o la dirección. */
export function pickAgency(reply: string, offered: AgenciaShalom[]): AgenciaShalom | null {
  const t = key(reply.replace(/\uFE0F|\u20E3/g, ""));
  if (!t || !offered.length) return null;
  const n = t.match(/^(?:(?:LA|EL|OPCION|NUMERO|NRO|N)\s+)?([1-8])(?:\s+(?:POR FAVOR|PORFA|GRACIAS))?$/);
  if (n) return offered[Number(n[1]) - 1] ?? null;
  if (offered.length === 1 && /^(SI|SII|OK|DALE|YA|CLARO|SI POR FAVOR|SI AHI|AHI|ESA|PERFECTO|LISTO)\b/.test(t)) return offered[0];
  const words = t.split(" ").filter((w) => w.length >= 4 && !COMMON.has(w));
  if (!words.length) return null;
  const hits = offered.filter((a) => words.some((w) => contains(key(`${sedeOf(a)} ${a.dir}`), w)));
  return hits.length === 1 ? hits[0] : null;
}
