import type { OcrLine } from './types';

import { analyzeLayout, findKeyword, moneyCellsOf, normalize, rowPriceIn, type Column, type Layout, type MoneyCell } from './layout';
import { deskew } from './deskew';
import { buildVerdict, type Verdict } from './verdict';
import type { ParsedItem } from '../types';

/**
 * Convierte lineas sueltas de OCR en articulos con cantidad y precio.
 *
 * Esto es lo que antes hacia el LLM. La decision de "esto es un articulo" se
 * apoya en tres cosas, de mas fiable a menos:
 *
 *  1. La maquetacion (ocr/layout.ts): el ticket es una tabla, y los importes
 *     de linea se alinean en una columna dentro de una franja concreta.
 *  2. La aritmetica del propio ticket: las lineas buenas suman el total
 *     impreso.
 *  3. El vocabulario: una lista de palabras de pie e impuestos.
 *
 * El orden importa. La lista de palabras era antes el criterio principal y
 * es el mas fragil de los tres: falla con el primer local que escribe "SUMA"
 * o que vende algo llamado "Tarta Total".
 */

export interface ParseResult {
  items: ParsedItem[];
  detectedTotal: number | null;
  warnings: ParseWarning[];
  /** Diagnostico por fila, para la pantalla de revision y el banco de pruebas. */
  diagnostics: RowDiagnostic[];
  /** Si el ticket se ha leido entero y bien. */
  verdict: Verdict;
  /** Inclinacion corregida, en grados. 0 si el ticket estaba recto. */
  skewDegrees: number;
}

export type ParseWarning =
  | { kind: 'no-items' }
  | { kind: 'total-mismatch'; sum: number; detectedTotal: number }
  | { kind: 'no-total' }
  | { kind: 'no-layout' };

/** Por que se acepto o rechazo una fila. */
export interface RowDiagnostic {
  text: string;
  score: number;
  accepted: boolean;
  reasons: string[];
}

const NON_ITEM_KEYWORDS = [
  'TOTAL', 'SUBTOTAL', 'SUB TOTAL', 'BASE IMPONIBLE', 'IMPONIBLE',
  'IVA', 'I.V.A', 'TAX', 'VAT', 'CUOTA', 'REDONDEO',
  'EFECTIVO', 'CASH', 'CAMBIO', 'CHANGE', 'TARJETA', 'CARD', 'VISA',
  'MASTERCARD', 'CONTACTLESS', 'ENTREGADO', 'A DEVOLVER', 'DEVOLUCION',
  'PAGADO', 'FORMA DE PAGO',
  // "SERVICIO" no esta: "PAN Y SERVICIOS" o "SERVICIO DE PAN" son
  // articulos que se cobran y hay que repartir.
  'PROPINA', 'TIP', 'PENDIENTE', 'COBRO', 'COMENSAL', 'COMENSALES',
  'DESCUENTO', 'PROMOCION', 'CUPON',
  'DESCRIPCION', 'CONCEPTO', 'CANTIDAD', 'PRECIO', 'IMPORTE', 'UNIDADES',
  'P.V.P', 'PVP',
  'FACTURA', 'TICKET', 'SIMPLIFICADA', 'NIF', 'CIF', 'TELEFONO',
  'FECHA', 'CAMARERO', 'CAJERO', 'EMPLEADO', 'ATENDIDO', 'ATENDIO', 'TURNO', 'CLIENTE',
  'GRACIAS', 'THANK', 'VISITA', 'VUELVA', 'RESUMEN', 'COPIA',
  'INCLUIDO', 'INCLUIDOS', 'INCL',
  'DIRECCION', 'AVENIDA', 'WWW', 'HTTP',
];

/**
 * Cantidad al principio de la linea: "2", "2x", "2 x", "2 ud", "2uds".
 *
 * El espacio final es opcional a proposito: el OCR se come con frecuencia el
 * hueco estrecho entre la columna de unidades y el nombre, y devuelve
 * "3COCA COLA" de una pieza. Que se pegue no puede costar la cantidad.
 */
const QUANTITY_PATTERN = /^(\d{1,3}(?:[.,]\d{1,3})?)(\s*)(?:[xX*×]|UDS?|UNIDS?)?[\s.)-]*/;

/**
 * Lee la cantidad del texto. Algunos TPV la imprimen con decimales ("7,000")
 * y otros cobran medias raciones ("0,5"). La app reparte unidades enteras,
 * asi que una fraccion cuenta como una unidad al precio impreso.
 */
function readQuantity(raw: string): { value: number; fractional: boolean } | null {
  const value = Number(raw.replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0 || value > 99) return null;
  if (Number.isInteger(value)) return { value, fractional: false };
  return { value: 1, fractional: true };
}

/**
 * La primera cifra con forma de importe es en realidad la cantidad cuando va
 * al principio de la linea, delante del nombre, es un entero ("2,00",
 * "4,000") y detras queda otro importe que hace de precio.
 */
function leadingQuantityCell(text: string, cells: MoneyCell[]): MoneyCell | null {
  if (cells.length < 2) return null;
  const first = cells[0]!;
  const at = text.indexOf(first.raw);
  if (at < 0) return null;
  const hasLetters = (s: string) => /[A-Za-zÀ-ÿ]/.test(s);
  if (hasLetters(text.slice(0, at))) return null;
  if (!hasLetters(text.slice(at + first.raw.length))) return null;
  if (!Number.isInteger(first.value) || first.value < 1 || first.value > 99) return null;
  return first;
}

/** Texto que queda entre los importes de la fila, sin los importes. */
function textBetweenMoney(text: string, cells: MoneyCell[], priceCell: MoneyCell): string {
  const firstAt = text.indexOf(cells[0]!.raw);
  const priceAt = text.lastIndexOf(priceCell.raw);
  if (firstAt < 0 || priceAt <= firstAt) return '';
  let middle = text.slice(firstAt, priceAt);
  for (const cell of cells) if (cell !== priceCell) middle = middle.replace(cell.raw, ' ');
  return middle.replace(/\s+/g, ' ').trim();
}

/** Tolerancia al comprobar si importe/precio da un entero, en centimos. */
const RATIO_TOLERANCE_CENTS = 2;

/**
 * Deduce la cantidad dividiendo el importe de linea entre el precio unitario.
 *
 * Los tickets de restaurante espanoles llevan columnas PRECIO e IMPORTE, y
 * eso es una comprobacion gratis: si 11,25 / 3,75 da 3 exacto, hay 3
 * unidades. Funciona aunque el OCR lea mal el digito de la cantidad o lo
 * pegue al nombre, que es justo lo que falla con "3COCA COLA".
 */
function quantityFromArithmetic(unitPrice: number, lineTotal: number): number | null {
  const unitCents = Math.round(unitPrice * 100);
  const totalCents = Math.round(lineTotal * 100);
  if (unitCents <= 0 || totalCents < unitCents) return null;

  const ratio = totalCents / unitCents;
  const rounded = Math.round(ratio);
  if (rounded < 1 || rounded > 99) return null;

  // Se compara en centimos para no arrastrar el error del coma flotante.
  if (Math.abs(rounded * unitCents - totalCents) > RATIO_TOLERANCE_CENTS) return null;
  return rounded;
}

/** Umbral de aceptacion de la puntuacion combinada. */
const ACCEPT_THRESHOLD = 0.5;

/** Por debajo de esto la fila se acepta pero se marca como dudosa. */
const UNCERTAIN_THRESHOLD = 0.7;

function rowText(row: OcrLine[]): string {
  return row.map((line) => line.text).join(' ').replace(/\s+/g, ' ').trim();
}

function rowScore(row: OcrLine[]): number {
  if (row.length === 0) return 0;
  return row.reduce((sum, line) => sum + line.score, 0) / row.length;
}

/**
 * Agrupa las cajas del OCR en filas visuales.
 *
 * El detector devuelve el nombre del producto y su precio como cajas
 * distintas porque los separa el hueco de la columna. Reconstruir la fila es
 * imprescindible: sin esto cada precio queda huerfano de su articulo.
 */
export function groupIntoRows(lines: OcrLine[]): OcrLine[][] {
  if (lines.length === 0) return [];

  const heights = lines.map((l) => l.box.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] ?? 10;
  const tolerance = medianHeight * 0.65;

  const sorted = [...lines].sort((a, b) => a.box.centerY - b.box.centerY);
  const rows: OcrLine[][] = [];
  let current: OcrLine[] = [];
  let anchorY = Number.NaN;

  for (const line of sorted) {
    if (current.length === 0 || Math.abs(line.box.centerY - anchorY) <= tolerance) {
      if (current.length === 0) anchorY = line.box.centerY;
      current.push(line);
    } else {
      rows.push(current);
      current = [line];
      anchorY = line.box.centerY;
    }
  }
  if (current.length > 0) rows.push(current);

  return rows.map((row) => row.sort((a, b) => a.box.x - b.box.x));
}

interface TotalCandidate {
  value: number;
  /** Mayor es mas fiable como total del ticket. */
  rank: number;
}

/** Fila sin letras, solo importes: lo que queda cuando el total salta de linea. */
function isBareAmountRow(row: OcrLine[] | undefined): boolean {
  if (!row) return false;
  const text = rowText(row).replace(/EUROS?|EUR|€/gi, '');
  return !/[A-Za-zÀ-ÿ]/.test(text) && moneyCellsOf(row).length > 0;
}

/**
 * Recoge todas las lineas que pueden ser el total impreso.
 *
 * Los TPV espanoles imprimen varios "Total": el del desglose de IVA
 * ("Total: 215,95 €  Total: 21,60 €", que son base y cuota), el subtotal y
 * el de verdad ("Total (Impuestos Incl.)"). Elegir el primero que aparece
 * daba como total la cuota del IVA en la mitad de los tickets reales.
 */
function totalCandidates(rows: OcrLine[][], column: Column | null): TotalCandidate[] {
  const out: TotalCandidate[] = [];

  rows.forEach((row, index) => {
    const text = normalize(rowText(row));
    const isSubtotal = /\bSUB\s?TOTAL\b/.test(text);
    const isTotal = /\bTOTAL\b/.test(text) || /\bTOTAL(?=[:.(])/.test(text);
    const toPay = /\bA PAGAR\b/.test(text);
    if (!isSubtotal && !isTotal && !toPay) return;

    let cells = moneyCellsOf(row);
    // "Total (Impuestos Incl.)" y el importe en la linea de abajo.
    if (cells.length === 0 && isBareAmountRow(rows[index + 1])) cells = moneyCellsOf(rows[index + 1]!);
    if (cells.length === 0) return;

    const occurrences = (text.match(/TOTAL/g) ?? []).length;
    const breakdown =
      occurrences >= 2 || /\b(BASE|CUOTA|IMPONIBLE)\b/.test(text) || /COMENSAL/.test(text);
    const included = /\bINCL/.test(text);

    let rank: number;
    if (breakdown) rank = 0;
    else if (included || toPay) rank = 4;
    else if (isSubtotal) rank = 1;
    else if (/\b(IVA|IMP)\b/.test(text)) rank = 0;
    else rank = 3;

    const inColumn = column ? rowPriceIn(row, column) : null;
    const value = inColumn?.value ?? cells[cells.length - 1]!.value;
    if (value > 0) out.push({ value, rank });
  });

  return out;
}

/**
 * Elige el total del ticket.
 *
 * Si alguno de los candidatos coincide al centimo con la suma de los
 * articulos leidos, es ese: la coincidencia es demasiado improbable para ser
 * casualidad. Si no, el de mas rango y, a igualdad, el mayor, porque base y
 * cuota siempre son menores que el total con impuestos.
 */
function chooseTotal(candidates: TotalCandidate[], itemsSum: number): number | null {
  const usable = candidates.filter((c) => c.rank > 0);
  const matching = usable.find((c) => Math.abs(c.value - itemsSum) <= 0.02);
  if (matching) return matching.value;
  if (usable.length === 0) return null;
  return usable.reduce((best, c) =>
    c.rank > best.rank || (c.rank === best.rank && c.value > best.value) ? c : best,
  ).value;
}

/**
 * Linea con solo cantidad y precio unitario, cuyo nombre e importe van en la
 * linea siguiente:
 *
 *     7,000     2,20 €
 *       Tercio con alcohol      15,40 €
 */
interface SplitPrefix {
  quantityText: string;
  unitPrice: number | null;
}

function splitPrefixOf(row: OcrLine[] | undefined, column: Column | null): SplitPrefix | null {
  if (!row || !column) return null;
  const text = rowText(row);
  if (/[A-Za-zÀ-ÿ]/.test(text.replace(/EUROS?|EUR|€/gi, ''))) return null;
  const quantity = /^\s*(\d{1,3}(?:[.,]\d{1,3})?)(?=\s|$)/.exec(text);
  if (!quantity) return null;
  const cells = moneyCellsOf(row);
  // Si lleva importe en la columna es una fila normal, no media fila.
  if (rowPriceIn(row, column)) return null;
  // La cantidad "7,000" no es dinero, pero "2,20" si: el ultimo es el unitario.
  const unit = cells.filter((c) => c.raw !== quantity[1]);
  return { quantityText: quantity[1]!, unitPrice: unit.length > 0 ? unit[unit.length - 1]!.value : null };
}

/**
 * Una fila de solo texto justo debajo de un articulo es la segunda linea de
 * su nombre ("6 TANQUE ... 19,80" / "CERVEZA"). No vale si empieza por una
 * cantidad: eso es otro articulo al que no se le ha leido el precio.
 */
function isNameContinuation(row: OcrLine[], above?: OcrLine[], lineHeight?: number): boolean {
  // Pegada a la fila de arriba: "IVA incluido" tras una linea en blanco no
  // es la segunda linea del ultimo plato.
  if (above && lineHeight && lineHeight > 0) {
    const centre = (r: OcrLine[]) => r.reduce((acc, l) => acc + l.box.centerY, 0) / r.length;
    if (centre(row) - centre(above) > lineHeight * 2.2) return false;
  }
  const text = rowText(row);
  if (!/[A-Za-zÀ-ÿ]{2,}/.test(text)) return false;
  if (/^\s*\d/.test(text)) return false;
  if (moneyCellsOf(row).length > 0) return false;
  return !findKeywordLoose(normalize(text), NON_ITEM_KEYWORDS);
}

/**
 * Como `findKeyword`, pero tolerando las confusiones tipicas del lector
 * entre L e I y entre 0 y O: "IVA IncIuido" sigue siendo "IVA INCLUIDO".
 * Solo se usa para decidir si una linea es continuacion de un nombre, donde
 * equivocarse por exceso cuesta poco.
 */
function findKeywordLoose(normalized: string, keywords: readonly string[]): string | undefined {
  const fold = (t: string) => t.replace(/L/g, 'I').replace(/0/g, 'O').replace(/^T(?=VA\b)/, 'I');
  return findKeyword(fold(normalized), keywords.map(fold));
}

/**
 * Quita del nombre el numero de la columna de unidades.
 *
 * Solo se recorta cuando es seguro: o bien venia separado por un espacio, o
 * bien coincide con una cantidad mayor que uno ya deducida. Sin esa cautela,
 * un producto como "7UP" o "1906" perderia parte de su nombre.
 */
function stripLeadingQuantity(
  label: string,
  match: RegExpExecArray | null,
  quantity: number,
): string {
  if (!match) return label;

  // Un separador de unidades ("2x", "1×", "3 UDS") tambien marca que el
  // numero es la cantidad y no parte del nombre.
  const hadSpace = (match[2] ?? '').length > 0 || /[.,]/.test(match[1] ?? '') || /[xX*×]|UD/.test(match[0].slice((match[1] ?? '').length));
  const matchesQuantity = Number(match[1]) === quantity && quantity > 1;
  // Un numero de tres cifras pegado no es una cantidad, es una referencia,
  // y tampoco forma parte del nombre.
  const looksLikeCode = (match[1] ?? '').length === 3;

  if (hadSpace || matchesQuantity || looksLikeCode) return label.slice(match[0].length);
  return label;
}

/**
 * Corrige confusiones tipicas del reconocedor entre letras y cifras, solo
 * donde el contexto no deja dudas:
 *  - un cero entre dos letras es una O ("M0RCILLA");
 *  - una O o una theta griega dentro de una cifra con decimales es un cero
 *    ("DOBLE O,O" o "DOBLE θ,0" es la cerveza 0,0).
 */
function fixLookalikes(raw: string): string {
  return raw
    .replace(/(?<=[A-Za-zÀ-ÿ])0(?=[A-Za-zÀ-ÿ])/g, 'O')
    .replace(/(?<![A-Za-zÀ-ÿ])[0OθΘ][.,][0OθΘ](?![A-Za-zÀ-ÿ0-9])/g, (m) => m.replace(/[OθΘ]/g, '0'));
}

function cleanName(raw: string): string {
  return fixLookalikes(raw)
    .replace(/[.…]{2,}/g, ' ')
    .replace(/^[\s|:/*-]+|[\s|:/*-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Candidate {
  item: ParsedItem;
  score: number;
  reasons: string[];
}

/**
 * Evalua una fila como posible articulo.
 *
 * Devuelve una puntuacion en vez de un si/no: las señales se suman y una sola
 * no decide. Asi una linea con buena pinta de producto pero el precio fuera
 * de columna sigue teniendo opciones, y una con precio en columna pero nombre
 * ilegible no entra solo por eso.
 */
function evaluateRow(
  row: OcrLine[],
  index: number,
  layout: Layout,
  inItemZone: boolean,
  prefix: SplitPrefix | null = null,
  nameBelow: string | null = null,
): { candidate: Candidate | null; diagnostic: RowDiagnostic } {
  const base = prefix ? `${prefix.quantityText} ${rowText(row)}` : rowText(row);
  const text = nameBelow ? `${base} | ${nameBelow}` : base;
  const reasons: string[] = [];
  const reject = (reason: string): { candidate: null; diagnostic: RowDiagnostic } => {
    reasons.push(reason);
    return { candidate: null, diagnostic: { text, score: 0, accepted: false, reasons } };
  };

  if (!text) return reject('fila vacia');

  const normalized = normalize(text);
  const keyword = findKeyword(normalized, NON_ITEM_KEYWORDS);
  if (keyword) return reject(`palabra de pie: ${keyword}`);

  if (nameBelow && findKeyword(normalize(nameBelow), NON_ITEM_KEYWORDS)) return reject('nombre de abajo no es un articulo');

  const cells = moneyCellsOf(row);
  // Hay TPV que imprimen la cantidad como un importe ("2,00 Tinto Verano
  // 6,00"). Ese "2,00" no es un precio: es la cantidad, y tratarlo como
  // precio dejaba la linea sin nombre y el ticket entero sin articulos.
  const leading = leadingQuantityCell(base, cells);
  const allMoney = leading ? cells.filter((c) => c !== leading) : cells;
  if (allMoney.length === 0) return reject('sin importe');
  if (leading) reasons.push('cantidad impresa con decimales');

  const columnCell = layout.priceColumn ? rowPriceIn(row, layout.priceColumn) : null;
  // Sin columna detectada (tickets muy cortos) se cae al ultimo importe de la
  // fila, que es la heuristica de toda la vida.
  let priceCell = columnCell ?? allMoney[allMoney.length - 1]!;

  // La columna detectada puede ser la de precios unitarios: en impresoras de
  // agujas la de importes sale peor ("290" sin coma) y pierde la votacion.
  // Si a la derecha hay otro importe que es un multiplo exacto de este, ese
  // es el importe de la linea: "7 DOBLE CERVEZA 2,90 20,30".
  const rightOf = allMoney.filter((c) => c.rightX > priceCell.rightX);
  for (const cell of rightOf) {
    const times = quantityFromArithmetic(priceCell.value, cell.value);
    if (times !== null && times >= 2) { priceCell = cell; reasons.push('importe de linea a la derecha del precio'); break; }
  }

  let score = 0;
  if (columnCell) { score += 0.45; reasons.push('precio en la columna'); }
  else { score += 0.1; reasons.push('precio fuera de la columna'); }

  if (!inItemZone) {
    // Limite duro, no un matiz de puntuacion: por debajo del total solo hay
    // formas de pago y despedidas. Un "PENDIENTE DE COBRO 293,00" tiene
    // importe en columna y nombre con pinta de texto, asi que por puntuacion
    // entraba como articulo y duplicaba el total del ticket.
    return reject('fuera de la zona de articulos');
  }
  score += 0.15;
  reasons.push('dentro de la zona de articulos');

  // Todo lo anterior al primer importe es la etiqueta: cantidad + nombre.
  const labelFrom = leading ? base.indexOf(leading.raw) + leading.raw.length : 0;
  let label = base.slice(0, base.indexOf(allMoney[0]!.raw, labelFrom)) + (nameBelow ? ` ${nameBelow}` : '');

  const lineTotal = priceCell.value;
  if (lineTotal <= 0) return reject('importe no positivo');

  // Los importes a la izquierda del de linea son candidatos a precio unitario.
  const before = allMoney.filter((c) => c.rightX < priceCell.rightX);
  const unitCandidate =
    before.length > 0 ? before[before.length - 1]!.value : (prefix?.unitPrice ?? null);

  // 1) La aritmetica manda: importe / precio da la cantidad exacta.
  const arithmeticQuantity =
    unitCandidate !== null ? quantityFromArithmetic(unitCandidate, lineTotal) : null;

  // Basura antes de la cantidad: el texto vertical del margen del papel
  // ("ESPECIALIDAD EN ASADOS...") cae a veces en la fila como "adSE 2 AGUA".
  // Si la aritmetica dice 2 y la etiqueta trae un "2" tras un trozo corto,
  // ese trozo sobra.
  if (arithmeticQuantity !== null) {
    const junk = new RegExp(`^\\S{1,6}\\s+(?=${arithmeticQuantity}\\s*[A-Za-zÀ-ÿ])`).exec(label);
    if (junk && !/^\d/.test(label)) label = label.slice(junk[0].length);
  }

  // 2) El texto, como respaldo y para contrastar.
  const quantityMatch = QUANTITY_PATTERN.exec(label);
  const textQuantityRead = quantityMatch ? readQuantity(quantityMatch[1]!) : null;
  const textQuantity = textQuantityRead?.value ?? null;
  if (textQuantityRead?.fractional) reasons.push('fraccion de unidad: cuenta como una');

  let quantity = 1;
  let unitPrice: number;

  if (arithmeticQuantity !== null && unitCandidate !== null) {
    quantity = arithmeticQuantity;
    unitPrice = unitCandidate;
    reasons.push(`cantidad ${quantity} deducida del importe`);
    score += 0.2;
    if (textQuantity === arithmeticQuantity) {
      // Texto y aritmetica coinciden: no hay margen de duda en esta linea.
      score += 0.1;
      reasons.push('la cantidad del texto coincide');
    }
  } else if (textQuantity !== null) {
    quantity = textQuantity;
    unitPrice = textQuantityRead?.fractional ? lineTotal : lineTotal / quantity;
    score += 0.1;
    reasons.push(`cantidad ${quantity} del texto`);
  } else {
    unitPrice = lineTotal;
  }

  let name = cleanName(stripLeadingQuantity(label, quantityMatch, quantity));
  // Formato "2 x 5,75 ARROZ CON TERNERA 11,50": el nombre va DESPUES del
  // precio unitario. Si delante no hay nombre, se busca entre los importes.
  if (!/[A-Za-zÀ-ÿ]{2}/.test(name)) {
    const between = textBetweenMoney(base, allMoney, priceCell);
    if (between) name = cleanName(`${name} ${between}`.trim());
  }
  const letters = (name.match(/[A-Za-zÀ-ÿ]/g) ?? []).length;
  if (name.length < 2 || letters === 0) return reject('sin nombre legible');

  // Un nombre de producto es mayoritariamente letras. Una referencia como
  // "8412345678905" o "REF 22/A" no lo es.
  const letterRatio = letters / name.length;
  if (letterRatio >= 0.5) { score += 0.3; reasons.push('nombre con pinta de producto'); }
  else { reasons.push(`nombre poco alfabetico (${Math.round(letterRatio * 100)}%)`); }

  score += rowScore(row) * 0.1;
  const confidence = rowScore(row);

  if (!Number.isFinite(unitPrice) || unitPrice <= 0) return reject('precio unitario invalido');

  const rounded = Math.round(unitPrice * 100) / 100;
  const item: ParsedItem = {
    id: `item-${index}-${Math.round(rounded * 100)}`,
    name,
    quantity,
    unitPrice: rounded,
    // El importe impreso manda: 10,00 entre 3 da 3,33, y 3,33 x 3 no
    // devuelve los 10,00 que hay que repartir.
    totalPrice: Math.round(lineTotal * 100) / 100,
    confidence,
    score: Math.round(Math.min(1, score) * 100) / 100,
  };

  const accepted = score >= ACCEPT_THRESHOLD;
  return {
    candidate: accepted ? { item, score, reasons } : null,
    diagnostic: { text, score: Math.round(score * 100) / 100, accepted, reasons },
  };
}

/**
 * Separa dos importes de la misma columna que han caido en una sola fila.
 *
 * Con el papel curvado las ultimas lineas se apretan y el agrupado por altura
 * mete en una fila el precio de esa linea y el de la siguiente:
 *
 *     CREPES CHOCO    4,00 €
 *     CAFE CORTADO    1,30 €   <- acaba en la fila de arriba
 *
 * Dos importes alineados en la misma columna no pueden ser de la misma linea
 * (uno esta encima del otro), asi que el de mas abajo pasa a la fila
 * siguiente si esa fila tiene nombre y ningun importe.
 */
function unstackColumnPrices(rows: OcrLine[][], column: Column | null): OcrLine[][] {
  if (!column) return rows;
  const out = rows.map((row) => [...row]);
  for (let i = 0; i < out.length - 1; i++) {
    const inColumn = out[i]!.filter((line) =>
      moneyCellsOf([line]).some((c) => Math.abs(c.rightX - column.center) <= column.tolerance));
    if (inColumn.length < 2) continue;
    const next = out[i + 1]!;
    if (moneyCellsOf(next).length > 0 || !/[A-Za-zÀ-ÿ]{2}/.test(rowText(next))) continue;
    const lowest = inColumn.reduce((a, b) => (b.box.centerY > a.box.centerY ? b : a));
    out[i] = out[i]!.filter((line) => line !== lowest);
    out[i + 1] = [...next, lowest].sort((a, b) => a.box.x - b.box.x);
  }

  // Segundo caso: "1× 0,15 BOLSA" trae el precio unitario pero no el importe,
  // y el importe se lo ha quedado la fila de arriba, que es el final de un
  // nombre partido ("NERA"). Si el importe esta mas cerca de la fila de abajo
  // y arriba no queda ningun otro importe, baja.
  const centerOf = (lines: OcrLine[]) => lines.reduce((acc, l) => acc + l.box.centerY, 0) / lines.length;
  for (let i = 0; i < out.length - 1; i++) {
    const row = out[i]!;
    const priced = row.filter((line) =>
      moneyCellsOf([line]).some((c) => Math.abs(c.rightX - column.center) <= column.tolerance));
    if (priced.length !== 1) continue;
    const price = priced[0]!;
    const rest = row.filter((line) => line !== price);
    if (rest.length === 0 || moneyCellsOf(rest).length > 0) continue;
    const next = out[i + 1]!;
    const nextCells = moneyCellsOf(next);
    if (nextCells.length === 0) continue;
    if (nextCells.some((c) => Math.abs(c.rightX - column.center) <= column.tolerance)) continue;
    const cy = price.box.centerY;
    if (Math.abs(cy - centerOf(next)) >= Math.abs(cy - centerOf(rest))) continue;
    out[i] = rest;
    out[i + 1] = [...next, price].sort((a, b) => a.box.x - b.box.x);
  }
  return out;
}

interface Placement {
  row: number;
  left: number;
  leadingDigit: boolean;
}

function sumsTo(list: Candidate[], total: number): boolean {
  const sum = list.reduce((acc, c) => acc + c.item.totalPrice, 0);
  return Math.abs(Math.round(sum * 100) / 100 - total) <= 0.02;
}

/**
 * Une al articulo de arriba las segundas lineas de nombre que se han llevado
 * un precio que no era suyo.
 *
 *     3 x 5,85 22A.TALLARINES FRITOS CON TER   17,55
 *                 NERA                          0,15   <- precio de la fila de abajo
 *     1 x 0,15 BOLSA G 80%RECICLA
 *
 * Si casi todos los articulos empiezan por su cantidad, una fila sin cantidad,
 * metida hacia dentro y justo debajo de otro articulo es la continuacion de
 * su nombre. Solo se aplica si con ello el ticket cuadra con su total.
 */
function mergeIndentedContinuations(
  candidates: Candidate[],
  placement: Map<Candidate, Placement>,
  lineHeight: number,
): Candidate[] {
  const withQuantity = candidates.filter((c) => placement.get(c)?.leadingDigit).length;
  if (candidates.length < 3 || withQuantity / candidates.length < 0.7) return candidates;

  const kept: Candidate[] = [];
  for (const candidate of candidates) {
    const here = placement.get(candidate);
    const prev = kept[kept.length - 1];
    const there = prev ? placement.get(prev) : undefined;
    const continuation =
      here && there && prev && !here.leadingDigit && here.row === there.row + 1 &&
      here.left - there.left > lineHeight * 1.5 &&
      /^[A-Za-zÀ-ÿ]+(?: [A-Za-zÀ-ÿ]+)?$/.test(candidate.item.name);
    if (continuation) {
      const joined = { ...prev.item, name: cleanName(`${prev.item.name}${candidate.item.name}`) };
      kept[kept.length - 1] = { ...prev, item: joined };
      placement.set(kept[kept.length - 1]!, there);
      continue;
    }
    kept.push(candidate);
  }
  return kept;
}

/**
 * Busca el subconjunto de candidatos que suma exactamente el total impreso.
 *
 * El ticket trae su propia comprobacion: si las lineas buenas suman el total,
 * un descuadre significa que sobra o falta alguna. Cuando quitando una o dos
 * lineas dudosas la suma cuadra al centimo, esas lineas sobraban.
 *
 * Se limita a quitar candidatos, nunca a inventarlos, y solo prueba con los
 * de peor puntuacion: eliminar a ciegas podria "cuadrar" el ticket borrando
 * articulos buenos.
 */
function reconcileWithTotal(candidates: Candidate[], total: number): Candidate[] {
  const sum = (list: Candidate[]) =>
    Math.round(list.reduce((acc, c) => acc + c.item.totalPrice, 0) * 100) / 100;

  if (Math.abs(sum(candidates) - total) <= 0.02) return candidates;

  // Solo se consideran sospechosos los de puntuacion mas baja, y como mucho
  // cuatro: mas que eso deja de ser una correccion y pasa a ser adivinar.
  const suspects = [...candidates]
    .sort((a, b) => a.score - b.score)
    .slice(0, 4)
    .filter((c) => c.score < UNCERTAIN_THRESHOLD);

  for (let size = 1; size <= suspects.length; size++) {
    for (const combo of combinations(suspects, size)) {
      const kept = candidates.filter((c) => !combo.includes(c));
      if (kept.length > 0 && Math.abs(sum(kept) - total) <= 0.02) return kept;
    }
  }

  return candidates;
}

function* combinations<T>(items: T[], size: number): Generator<T[]> {
  if (size === 0) { yield []; return; }
  for (let i = 0; i <= items.length - size; i++) {
    for (const rest of combinations(items.slice(i + 1), size - 1)) {
      yield [items[i]!, ...rest];
    }
  }
}

/**
 * Separa las cantidades que el detector junta en vertical.
 *
 * En la columna de unidades los numeros son cortos y quedan uno encima de
 * otro; el detector a veces los mete en una sola caja alta y estrecha, y el
 * "6" de una fila y el "3" de la siguiente salen como "63" en la de abajo.
 * Una caja de solo cifras, mas alta que ancha y del alto de varias lineas,
 * se parte en una caja por cifra.
 */
function splitStackedDigits(lines: OcrLine[]): OcrLine[] {
  // Alto real del texto: con el ticket girado, la caja recta que lo envuelve
  // es mas alta que la letra y la mediana saldria inflada.
  const thickness = (l: OcrLine): number => {
    const p = l.poly;
    if (!p || p.length !== 4) return l.box.height;
    const edge = (a: [number, number], b: [number, number]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    return Math.min(l.box.height, (edge(p[0]!, p[3]!) + edge(p[1]!, p[2]!)) / 2);
  };
  const heights = lines.filter((l) => l.text.trim().length >= 3).map(thickness).sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)] ?? 0;
  if (median <= 0) return lines;

  return lines.flatMap((line) => {
    const text = line.text.trim();
    const { box } = line;
    const stacked =
      /^\d{2,3}$/.test(text) && box.height >= box.width * 1.6 && box.height >= median * 1.2;
    if (!stacked) return [line];

    const n = text.length;
    const poly = line.poly;
    return Array.from(text, (digit, k) => {
      const top = box.y + (box.height * k) / n;
      const height = box.height / n;
      const piece: OcrLine = {
        text: digit,
        score: line.score,
        box: { x: box.x, y: top, width: box.width, height, centerY: top + height / 2 },
      };
      if (poly && poly.length === 4) {
        const [tl, tr, br, bl] = poly as Array<[number, number]>;
        const lerp = (a: [number, number], b: [number, number], t: number): [number, number] =>
          [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        piece.poly = [lerp(tl!, bl!, k / n), lerp(tr!, br!, k / n), lerp(tr!, br!, (k + 1) / n), lerp(tl!, bl!, (k + 1) / n)];
      }
      return piece;
    });
  });
}

/** Punto de entrada: lineas de OCR -> articulos del ticket. */
export function parseReceipt(lines: OcrLine[]): ParseResult {
  // Enderezar antes de agrupar no es opcional: `groupIntoRows` reparte por
  // coordenada Y, asi que en un ticket torcido el nombre y su precio caen en
  // filas distintas y la linea se pierde sin que salte ningun error.
  const { lines: straight, angle } = deskew(splitStackedDigits(lines));
  const grouped = groupIntoRows(straight);
  const layout = analyzeLayout(grouped);
  const rows = unstackColumnPrices(grouped, layout.priceColumn);

  const lastRow = layout.footerStart >= 0 ? layout.footerStart : rows.length;

  const candidates: Candidate[] = [];
  const diagnostics: RowDiagnostic[] = [];
  let previous: { index: number; candidate: Candidate } | null = null;
  const namedFromBelow = new Set<number>();
  const placement = new Map<Candidate, Placement>();

  rows.forEach((row, index) => {
    const inItemZone = index >= layout.itemsStart && index < lastRow;
    const prefix = splitPrefixOf(rows[index - 1], layout.priceColumn);
    let { candidate, diagnostic } = evaluateRow(row, index, layout, inItemZone, prefix);

    // La fila "cantidad + precio" deja la cabecera de los articulos una fila
    // mas arriba de lo que dice la columna: se reevalua como dentro de zona.
    if (!candidate && prefix && index === layout.itemsStart) {
      ({ candidate, diagnostic } = evaluateRow(row, index, layout, true, prefix));
    }

    // Fila con cantidad e importes pero sin nombre: el nombre va debajo.
    //     7,000     2,20 €      15,40 €
    //       Tercio con alcohol
    const below = rows[index + 1];
    if (
      !candidate && below && diagnostic.reasons.includes('sin nombre legible') &&
      diagnostic.reasons.includes('precio en la columna') && isNameContinuation(below, row, layout.medianHeight)
    ) {
      const retry = evaluateRow(row, index, layout, true, null, rowText(below));
      if (retry.candidate) {
        ({ candidate, diagnostic } = retry);
        namedFromBelow.add(index + 1);
      }
    }

    if (namedFromBelow.has(index)) {
      diagnostic = { ...diagnostic, reasons: ['nombre del articulo de arriba'] };
    } else if (!candidate && previous && previous.index === index - 1 && inItemZone && isNameContinuation(row, rows[index - 1], layout.medianHeight)) {
      const item = previous.candidate.item;
      item.name = cleanName(`${item.name} ${rowText(row)}`);
      diagnostic = { ...diagnostic, reasons: ['continuacion del nombre anterior'] };
      previous = { index, candidate: previous.candidate };
    } else if (candidate) {
      previous = { index, candidate };
    }

    diagnostics.push(diagnostic);
    if (candidate) {
      candidates.push(candidate);
      placement.set(candidate, {
        row: index,
        left: Math.min(...row.map((l) => l.box.x)),
        leadingDigit: /^\s*\d/.test(rowText(row)),
      });
    }
  });

  const roughSum = candidates.reduce((acc, c) => acc + c.item.totalPrice, 0);
  const detectedTotal = chooseTotal(totalCandidates(rows, layout.priceColumn), roughSum);

  let pool = candidates;
  if (detectedTotal !== null && !sumsTo(pool, detectedTotal)) {
    const merged = mergeIndentedContinuations(candidates, placement, layout.medianHeight);
    if (sumsTo(merged, detectedTotal)) pool = merged;
  }

  const reconciled = detectedTotal !== null ? reconcileWithTotal(pool, detectedTotal) : pool;
  const items = reconciled.map((c) => c.item);

  const warnings: ParseWarning[] = [];
  if (items.length === 0) warnings.push({ kind: 'no-items' });
  if (!layout.priceColumn && items.length > 0) warnings.push({ kind: 'no-layout' });

  const sum = Math.round(items.reduce((acc, item) => acc + item.totalPrice, 0) * 100) / 100;

  if (detectedTotal === null) {
    if (items.length > 0) warnings.push({ kind: 'no-total' });
  } else if (Math.abs(sum - detectedTotal) > 0.02) {
    warnings.push({ kind: 'total-mismatch', sum, detectedTotal });
  }

  return {
    items,
    detectedTotal,
    warnings,
    diagnostics,
    verdict: buildVerdict(items, detectedTotal),
    skewDegrees: Math.round(((angle * 180) / Math.PI) * 10) / 10,
  };
}
