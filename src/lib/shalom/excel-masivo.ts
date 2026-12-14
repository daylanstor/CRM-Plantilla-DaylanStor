// El Excel de carga masiva de Shalom Pro («Formato-Pro-Masivo.xlsx»): mismas 13 columnas, cabecera, desplegables,
// fórmulas de medidas y hojas ocultas que la plantilla oficial, para subirlo tal cual. Lógica traída de Flacore.
import { libroXlsx, type Celda } from "./xlsx";
import { DESTINOS_MASIVO, ORIGENES_MASIVO } from "./masivo-listas";
import { PACKAGES } from "./agencias";

export const HEADERS = ["DESTINATARIO (DOC)", "TELF. DESTINATARIO", "CONTACTO (DOC)", "TELF. CONTACTO", "NRO GRR", "ORIGEN", "DESTINO",
  "MERCADERIA", "ALTO", "ANCHO", "LARGO", "PESO", "CANTIDAD"] as const;
const WIDTHS = [20, 25, 20, 25, 20, 30, 30, 15, 10, 10, 10, 10, 11];
const PACKAGE_LIST = `"${PACKAGES.map((p) => p[0]).join(",")}"`;

function measure(i: 1 | 2 | 3 | 4, row: number, pkg: string): Celda {
  let f = '""';
  for (let k = PACKAGES.length - 1; k >= 0; k--) f = `IF(H${row}="${PACKAGES[k][0]}",${PACKAGES[k][i]},${f})`;
  const m = PACKAGES.find((p) => p[0] === pkg);
  return { f, v: m ? m[i] : "", estilo: "centrado" };
}

export type MassLine = { document: string; phone: string; origin: string; destination: string; pkg: string; quantity: number };

export function massExcel(lines: MassLine[]): Uint8Array {
  const rows: Celda[][] = [HEADERS.map((h) => ({ v: h, estilo: "cabeceraShalom" as const }))];
  for (const l of lines) {
    const r = rows.length + 1;
    rows.push([
      { v: l.document, estilo: "textoCentrado" }, { v: l.phone, estilo: "textoCentrado" },
      { v: null, estilo: "textoCentrado" }, { v: null, estilo: "textoCentrado" }, { v: null, estilo: "textoCentrado" },
      { v: l.origin, estilo: "textoCentrado" }, { v: l.destination, estilo: "textoCentrado" }, { v: l.pkg, estilo: "textoCentrado" },
      measure(1, r, l.pkg), measure(2, r, l.pkg), measure(3, r, l.pkg), measure(4, r, l.pkg),
      { v: Math.max(1, Math.round(l.quantity) || 1), estilo: "centrado" },
    ]);
  }
  const last = Math.max(500, rows.length);
  const size = Math.max(ORIGENES_MASIVO.length, DESTINOS_MASIVO.length + 1);
  const sheet2: Celda[][] = Array.from({ length: size }, (_, i) => {
    const o = ORIGENES_MASIVO[i];
    return [o?.[0] ?? null, o?.[1] ?? null, i >= 1 ? (DESTINOS_MASIVO[i - 1] ?? null) : null];
  });
  return libroXlsx([
    { nombre: "Hoja1", anchos: WIDTHS, filas: rows, validaciones: [
      { rango: `F2:F${last}`, lista: `Hoja2!$B$1:$B$${ORIGENES_MASIVO.length}` },
      { rango: `G2:G${last}`, lista: `Hoja2!$C$2:$C$${DESTINOS_MASIVO.length + 1}` },
      { rango: `H2:H${last}`, lista: PACKAGE_LIST },
    ] },
    { nombre: "Medidas", estado: "hidden", filas: [] },
    { nombre: "Hoja2", estado: "veryHidden", anchos: [13, 40, 40], filas: sheet2 },
  ]);
}
