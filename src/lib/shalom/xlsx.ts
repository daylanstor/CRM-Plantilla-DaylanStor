// UN .XLSX ESCRITO A MANO — sin librerías (2026-12-02).
//
// Por qué no una librería: un .xlsx es un ZIP con media docena de XML, y lo que
// piden los reportes (texto, números, fechas, fórmulas con su valor, anchos,
// cabecera con color, desplegables, hojas ocultas, panel congelado y filtro)
// cabe en este archivo. SheetJS en npm está congelado en una versión con
// avisos de seguridad y exceljs arrastra una veintena de paquetes para esto
// mismo. `fflate` está en node_modules solo porque lo trae jspdf: importarlo
// sin declararlo es una dependencia fantasma que se rompe el día que jspdf la
// cambie. Así que: XML a mano y ZIP sin comprimir (método 0, «stored»), que
// Excel, Google Sheets, LibreOffice y los lectores de cargas masivas abren
// igual; los archivos de un día pesan decenas de KB.
//
// Decisiones que protegen el contenido (lo escribe el cliente en el chat):
//  - TODO texto va como cadena compartida (t="s"): nunca se interpreta como
//    fórmula, aunque empiece por «=», «+», «-» o «@». Las fórmulas solo las
//    pone el código, con `f`.
//  - Los caracteres que XML 1.0 no admite (controles, sustitutos sueltos) se
//    quitan; los emojis y las tildes se quedan. Una celda tiene tope de 32.767
//    caracteres en Excel: se recorta sin partir un emoji.
//  - Los documentos y teléfonos van como TEXTO con formato «@»: así un DNI que
//    empieza por 0 no pierde el cero y un número largo no sale en notación
//    científica.
//
// Es puro (sin Node ni navegador): devuelve bytes y quien llama decide si los
// manda por HTTP o los guarda.

/** Los estilos que este escritor sabe pintar. El orden es el de `cellXfs`. */
export const ESTILOS = {
  normal: 0,
  /** Cabecera del formato masivo de Shalom: negrita blanca sobre azul FF0076FA, centrada. */
  cabeceraShalom: 1,
  /** Cabecera de la hoja de ventas: Arial 10 negrita blanca sobre azul FF1F3864, centrada. */
  cabeceraVentas: 2,
  /** Texto (formato «@»). */
  texto: 3,
  /** Texto centrado (formato «@»), como las celdas de datos del formato de Shalom. */
  textoCentrado: 4,
  /** Centrado, formato general (números y fórmulas). */
  centrado: 5,
  /** Texto centrado con relleno ámbar: falta el dato o hay que confirmarlo. */
  revisar: 6,
  /** Texto con relleno ámbar, sin centrar. */
  revisarTexto: 7,
  /** Soles, con el mismo formato que la hoja de ventas: [$S/.]#,##0.00 */
  soles: 8,
  /** Fecha dd/mm/yyyy. */
  fecha: 9,
} as const;
export type Estilo = keyof typeof ESTILOS;

export type Valor = string | number | null | undefined;
/** Una celda: un valor suelto, o con estilo, o una fórmula con su resultado ya calculado. */
export type Celda = Valor | { v?: Valor; f?: string; estilo?: Estilo };

export interface HojaXlsx {
  /** Hasta 31 caracteres, sin : \ / ? * [ ] */
  nombre: string;
  estado?: 'visible' | 'hidden' | 'veryHidden';
  /** Ancho de cada columna desde la A (en «caracteres», como en Excel). */
  anchos?: number[];
  filas: Celda[][];
  /** Panel congelado: cuántas columnas y filas quedan fijas. */
  congelar?: { columnas: number; filas: number };
  /** Filtro en la fila 1 sobre todas las columnas de la cabecera. */
  filtro?: boolean;
  /** Desplegables: `rango` como «F2:F500»; `lista` es la fórmula tal cual («Hoja2!$B$1:$B$517» o «"A,B"»). */
  validaciones?: Array<{ rango: string; lista: string }>;
}

/** Tope de caracteres de una celda en Excel. */
export const TOPE_CELDA = 32767;

/** 0 → A, 25 → Z, 26 → AA. */
export function letraColumna(i: number): string {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** «AAAA-MM-DD» → número de serie de Excel (días desde 1899-12-30). null si no es una fecha. */
export function serieFecha(iso: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(t)) return null;
  return Math.round((t - Date.UTC(1899, 11, 30)) / 86_400_000);
}

/**
 * Lo que XML 1.0 admite. Fuera: controles (menos tab y salto), U+FFFE/U+FFFF y
 * sustitutos sueltos (medio emoji). Luego el tope de Excel, sin partir un par.
 */
export function textoSeguro(v: unknown): string {
  let s = String(v ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
  if (s.length > TOPE_CELDA) {
    s = s.slice(0, TOPE_CELDA);
    if (/[\uD800-\uDBFF]$/.test(s)) s = s.slice(0, -1);
  }
  return s;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NOMBRE_HOJA_INVALIDO = /[:\\/?*[\]]/;

/** El libro entero, listo para descargar. */
export function libroXlsx(hojas: HojaXlsx[]): Uint8Array {
  if (!hojas.length) throw new Error('Un libro necesita al menos una hoja.');
  const vistos = new Set<string>();
  for (const h of hojas) {
    if (!h.nombre || h.nombre.length > 31 || NOMBRE_HOJA_INVALIDO.test(h.nombre)) throw new Error(`Nombre de hoja inválido: «${h.nombre}».`);
    const k = h.nombre.toLowerCase();
    if (vistos.has(k)) throw new Error(`Hoja repetida: «${h.nombre}».`);
    vistos.add(k);
  }
  const activa = hojas.findIndex((h) => (h.estado ?? 'visible') === 'visible');
  if (activa < 0) throw new Error('Un libro necesita al menos una hoja visible.');

  // Cadenas compartidas: cada texto distinto una vez.
  const cadenas: string[] = [];
  const indice = new Map<string, number>();
  const cadena = (s: string) => {
    let i = indice.get(s);
    if (i === undefined) { i = cadenas.length; cadenas.push(s); indice.set(s, i); }
    return i;
  };

  const xmlHojas = hojas.map((h, n) => hojaXml(h, n === activa, cadena));
  const nombresDefinidos = hojas.flatMap((h, n) => {
    if (!h.filtro || !h.filas.length) return [];
    const ultima = letraColumna(Math.max(1, h.filas[0]!.length) - 1);
    return [`<definedName name="_xlnm._FilterDatabase" localSheetId="${n}" hidden="1">'${esc(h.nombre.replace(/'/g, "''"))}'!$A$1:$${ultima}$${Math.max(1, h.filas.length)}</definedName>`];
  });

  const sst = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="${NS}" count="${cadenas.length}" uniqueCount="${cadenas.length}">${
    cadenas.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${NS}" xmlns:r="${NS_R}"><bookViews><workbookView activeTab="${activa}" firstSheet="0"/></bookViews><sheets>${
    hojas.map((h, n) => `<sheet name="${esc(h.nombre)}" sheetId="${n + 1}"${h.estado && h.estado !== 'visible' ? ` state="${h.estado}"` : ''} r:id="rId${n + 1}"/>`).join('')
  }</sheets>${nombresDefinidos.length ? `<definedNames>${nombresDefinidos.join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${NS_PKG_R}">${
    hojas.map((_, n) => `<Relationship Id="rId${n + 1}" Type="${NS_R}/worksheet" Target="worksheets/sheet${n + 1}.xml"/>`).join('')
  }<Relationship Id="rId${hojas.length + 1}" Type="${NS_R}/styles" Target="styles.xml"/><Relationship Id="rId${hojas.length + 2}" Type="${NS_R}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;

  const tipos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${
    hojas.map((_, n) => `<Override PartName="/xl/worksheets/sheet${n + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
  }<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`;

  const raiz = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${NS_PKG_R}"><Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

  const utf8 = new TextEncoder();
  return zipSinComprimir([
    { nombre: '[Content_Types].xml', datos: utf8.encode(tipos) },
    { nombre: '_rels/.rels', datos: utf8.encode(raiz) },
    { nombre: 'xl/workbook.xml', datos: utf8.encode(workbook) },
    { nombre: 'xl/_rels/workbook.xml.rels', datos: utf8.encode(rels) },
    { nombre: 'xl/styles.xml', datos: utf8.encode(ESTILOS_XML) },
    { nombre: 'xl/sharedStrings.xml', datos: utf8.encode(sst) },
    ...xmlHojas.map((x, n) => ({ nombre: `xl/worksheets/sheet${n + 1}.xml`, datos: utf8.encode(x) })),
  ]);
}

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_R = 'http://schemas.openxmlformats.org/package/2006/relationships';

function celdaXml(ref: string, c: Celda, cadena: (s: string) => number): string {
  const rica = c !== null && typeof c === 'object';
  const v = rica ? c.v : c;
  const f = rica ? c.f : undefined;
  const s = rica && c.estilo ? ESTILOS[c.estilo] : 0;
  const sAttr = s ? ` s="${s}"` : '';
  if (f) {
    const formula = `<f>${esc(textoSeguro(f.replace(/^=/, '')))}</f>`;
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${sAttr}>${formula}<v>${v}</v></c>`;
    return `<c r="${ref}"${sAttr} t="str">${formula}<v>${esc(textoSeguro(v ?? ''))}</v></c>`;
  }
  if (typeof v === 'number') {
    return Number.isFinite(v) ? `<c r="${ref}"${sAttr}><v>${v}</v></c>` : (s ? `<c r="${ref}"${sAttr}/>` : '');
  }
  const t = v == null ? '' : textoSeguro(v);
  if (!t) return s ? `<c r="${ref}"${sAttr}/>` : '';
  return `<c r="${ref}"${sAttr} t="s"><v>${cadena(t)}</v></c>`;
}

function hojaXml(h: HojaXlsx, activa: boolean, cadena: (s: string) => number): string {
  const ancho = Math.max(1, ...h.filas.map((f) => f.length), h.anchos?.length ?? 0);
  const alto = Math.max(1, h.filas.length);
  const filas = h.filas.map((fila, i) => {
    const celdas = fila.map((c, j) => celdaXml(`${letraColumna(j)}${i + 1}`, c, cadena)).join('');
    return `<row r="${i + 1}">${celdas}</row>`;
  }).join('');
  const cg = h.congelar && (h.congelar.columnas > 0 || h.congelar.filas > 0) ? h.congelar : null;
  const panel = cg
    ? `<pane${cg.columnas ? ` xSplit="${cg.columnas}"` : ''}${cg.filas ? ` ySplit="${cg.filas}"` : ''} topLeftCell="${letraColumna(cg.columnas)}${cg.filas + 1}" activePane="${cg.columnas && cg.filas ? 'bottomRight' : cg.filas ? 'bottomLeft' : 'topRight'}" state="frozen"/>`
    : '';
  const cols = h.anchos?.length
    ? `<cols>${h.anchos.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const filtro = h.filtro && h.filas.length ? `<autoFilter ref="A1:${letraColumna(Math.max(1, h.filas[0]!.length) - 1)}${alto}"/>` : '';
  const val = h.validaciones?.length
    ? `<dataValidations count="${h.validaciones.length}">${h.validaciones.map((d) =>
      `<dataValidation type="list" errorStyle="information" allowBlank="1" showErrorMessage="0" sqref="${esc(d.rango)}"><formula1>${esc(d.lista)}</formula1></dataValidation>`).join('')}</dataValidations>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS}" xmlns:r="${NS_R}"><dimension ref="A1:${letraColumna(ancho - 1)}${alto}"/><sheetViews><sheetView workbookViewId="0"${activa ? ' tabSelected="1"' : ''}>${panel}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${filas}</sheetData>${filtro}${val}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
}

// Fuentes: 0 Calibri 11 · 1 Calibri 11 negrita blanca · 2 Arial 10 negrita blanca.
// Rellenos: 0 y 1 los obligatorios · 2 azul Shalom · 3 azul de la hoja de ventas · 4 ámbar.
// Formatos propios: 164 soles · 165 fecha.
const ESTILOS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${NS}"><numFmts count="2"><numFmt numFmtId="164" formatCode="[$S/.]#,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts><fonts count="3"><font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/><family val="2"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0076FA"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3864"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE699"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center"/></xf><xf numFmtId="49" fontId="0" fillId="4" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyAlignment="1"><alignment horizontal="center"/></xf><xf numFmtId="49" fontId="0" fillId="4" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

// ---------------------------------------------------------------------------
// ZIP sin comprimir (método 0). Formato: APPNOTE de PKWARE, secciones 4.3.7
// (cabecera local), 4.3.12 (directorio central) y 4.3.16 (fin del directorio).
// ---------------------------------------------------------------------------

const TABLA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (el de ZIP y PNG). */
export function crc32(datos: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < datos.length; i++) c = TABLA_CRC[(c ^ datos[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Empaqueta archivos en un ZIP sin comprimir. Nombres ASCII (los de un .xlsx lo son). */
export function zipSinComprimir(archivos: Array<{ nombre: string; datos: Uint8Array }>): Uint8Array {
  const utf8 = new TextEncoder();
  const locales: Uint8Array[] = [];
  const centrales: Uint8Array[] = [];
  let desplazamiento = 0;
  // Fecha DOS fija (1980-01-01 00:00): el mismo contenido da los mismos bytes.
  const FECHA_DOS = (0 << 9) | (1 << 5) | 1;
  for (const a of archivos) {
    const nombre = utf8.encode(a.nombre);
    const crc = crc32(a.datos);
    const tam = a.datos.length;

    const local = new Uint8Array(30 + nombre.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 10, true);          // versión necesaria: 1.0 (stored)
    l.setUint16(6, 0, true);           // banderas
    l.setUint16(8, 0, true);           // método 0: sin comprimir
    l.setUint16(10, 0, true);          // hora
    l.setUint16(12, FECHA_DOS, true);  // fecha
    l.setUint32(14, crc, true);
    l.setUint32(18, tam, true);
    l.setUint32(22, tam, true);
    l.setUint16(26, nombre.length, true);
    l.setUint16(28, 0, true);
    local.set(nombre, 30);

    const central = new Uint8Array(46 + nombre.length);
    const c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);          // hecho por: 2.0
    c.setUint16(6, 10, true);
    c.setUint16(8, 0, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, 0, true);
    c.setUint16(14, FECHA_DOS, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, tam, true);
    c.setUint32(24, tam, true);
    c.setUint16(28, nombre.length, true);
    c.setUint16(30, 0, true);          // extra
    c.setUint16(32, 0, true);          // comentario
    c.setUint16(34, 0, true);          // disco
    c.setUint16(36, 0, true);          // atributos internos
    c.setUint32(38, 0, true);          // atributos externos
    c.setUint32(42, desplazamiento, true);
    central.set(nombre, 46);

    locales.push(local, a.datos);
    centrales.push(central);
    desplazamiento += local.length + tam;
  }
  const tamCentral = centrales.reduce((s, x) => s + x.length, 0);
  const fin = new Uint8Array(22);
  const f = new DataView(fin.buffer);
  f.setUint32(0, 0x06054b50, true);
  f.setUint16(8, archivos.length, true);
  f.setUint16(10, archivos.length, true);
  f.setUint32(12, tamCentral, true);
  f.setUint32(16, desplazamiento, true);

  const total = new Uint8Array(desplazamiento + tamCentral + 22);
  let p = 0;
  for (const parte of [...locales, ...centrales, fin]) { total.set(parte, p); p += parte.length; }
  return total;
}
