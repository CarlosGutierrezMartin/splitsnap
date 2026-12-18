import type { OcrLine } from './types';

/**
 * Correccion de la inclinacion del ticket.
 *
 * `groupIntoRows` reconstruye cada linea del ticket agrupando cajas por su
 * coordenada Y. Eso da por supuesto que las filas son horizontales, y en una
 * foto hecha a mano casi nunca lo son.
 *
 * Con el ticket torcido, el nombre del plato y su precio -separados por medio
 * ancho de imagen- acaban con Y muy distintas y caen en filas diferentes. El
 * precio queda huerfano y la linea se pierde, sin ningun error visible.
 *
 * Aqui se estima el angulo y se deshace la rotacion sobre las coordenadas.
 * Es solo aritmetica: no se vuelve a tocar la imagen ni a pasar el OCR.
 */

/** Mas alla de esto no es una foto torcida, es otra cosa: no se toca. */
const MAX_ANGLE_RAD = (12 * Math.PI) / 180;

/**
 * Limite cuando el angulo sale de la geometria del detector. Esa medida no
 * se confunde de fila, asi que se puede fiar de ella en giros mayores; mas
 * alla de 30 grados la foto esta tan mal hecha que lo sensato es repetirla.
 */
const MAX_GEOMETRIC_ANGLE_RAD = (30 * Math.PI) / 180;

/**
 * Una caja solo informa de la inclinacion si es claramente apaisada. En las
 * cajas de un solo caracter (la cantidad "1") el detector devuelve un
 * rectangulo recto aunque el ticket este girado.
 */
const MIN_ASPECT_FOR_ANGLE = 2.5;

/** Cuantas cajas vecinas se miran para estimar la inclinacion local. */
const LOCAL_NEIGHBOURS = 9;

/** Por debajo de esto la correccion no compensa el riesgo de empeorar. */
const MIN_ANGLE_RAD = (0.4 * Math.PI) / 180;

/** Paso de busqueda del angulo. Medio grado basta: por debajo no cambia nada. */
const ANGLE_STEP_RAD = (0.5 * Math.PI) / 180;

/** Centro vertical de una caja tras rotar la nube un angulo dado. */
function rotatedCenterY(box: OcrLine['box'], cx: number, cy: number, sin: number, cos: number): number {
  const px = box.x + box.width / 2 - cx;
  const py = box.centerY - cy;
  return px * sin + py * cos + cy;
}

/**
 * Cuenta cuantas cajas quedan emparejadas en una fila con alguna otra tras
 * rotar un angulo dado.
 *
 * Esta es la medida que de verdad importa: no interesa el angulo "real" del
 * papel, sino el que hace que el nombre y su precio caigan en la misma fila.
 */
function pairedBoxesAt(lines: OcrLine[], angle: number, tolerance: number, cx: number, cy: number): number {
  const sin = Math.sin(-angle);
  const cos = Math.cos(-angle);

  const ys = lines.map((line) => rotatedCenterY(line.box, cx, cy, sin, cos)).sort((a, b) => a - b);

  let paired = 0;
  let groupSize = 1;

  for (let i = 1; i <= ys.length; i++) {
    const continues = i < ys.length && ys[i]! - ys[i - 1]! <= tolerance;
    if (continues) {
      groupSize++;
    } else {
      if (groupSize >= 2) paired += groupSize;
      groupSize = 1;
    }
  }

  return paired;
}

/**
 * Estima el angulo de inclinacion del texto, en radianes.
 *
 * En vez de medir pendientes entre pares -que se contaminan con pares de
 * filas distintas y sesgan la mediana- se prueban angulos en un rango y se
 * elige el que deja mas cajas emparejadas en filas. Optimiza directamente el
 * objetivo, y de paso es inmune a cajas sueltas.
 */
export function estimateSkew(lines: OcrLine[]): number {
  const geometric = skewFromGeometry(lines);
  if (geometric !== null) return Math.abs(geometric) < MIN_ANGLE_RAD ? 0 : geometric;
  return skewFromPairing(lines);
}

/**
 * Estimacion de respaldo para lineas sin poligono: prueba angulos y se queda
 * con el que empareja mas cajas en filas.
 *
 * Tiene un punto ciego que la hace poco fiable en fotos reales: las filas de
 * un ticket son periodicas, asi que un angulo equivocado que desplaza el
 * precio exactamente una fila tambien "empareja" todo. Por eso solo se usa
 * cuando no hay geometria del detector.
 */
function skewFromPairing(lines: OcrLine[]): number {
  if (lines.length < 4) return 0;

  const heights = lines.map((l) => l.box.height).sort((a, b) => a - b);
  const tolerance = (heights[Math.floor(heights.length / 2)] ?? 10) * 0.65;

  const cx = lines.reduce((sum, l) => sum + l.box.x + l.box.width / 2, 0) / lines.length;
  const cy = lines.reduce((sum, l) => sum + l.box.centerY, 0) / lines.length;

  const baseline = pairedBoxesAt(lines, 0, tolerance, cx, cy);

  let bestScore = baseline;
  let plateau: number[] = [];

  for (let angle = -MAX_ANGLE_RAD; angle <= MAX_ANGLE_RAD; angle += ANGLE_STEP_RAD) {
    if (Math.abs(angle) < MIN_ANGLE_RAD) continue;

    const score = pairedBoxesAt(lines, angle, tolerance, cx, cy);
    if (score > bestScore) { bestScore = score; plateau = [angle]; }
    else if (score === bestScore && bestScore > baseline) plateau.push(angle);
  }

  // La puntuacion se satura: en cuanto la rotacion es suficiente, un rango
  // entero de angulos empareja todas las cajas por igual. Quedarse con el
  // primero del rango infracorrige; el centro es la mejor estimacion.
  if (plateau.length === 0) return 0;

  // Se exige ganar al menos una pareja entera. Una mejora de una sola caja
  // suele ser ruido, y en un ticket muy girado -fuera del rango que podemos
  // arreglar- cualquier angulo aporta algo sin arreglar nada.
  if (bestScore < baseline + 2) return 0;

  return plateau[Math.floor(plateau.length / 2)]!;
}

interface BoxGeometry {
  /** Inclinacion de la linea de texto, en radianes. */
  angle: number;
  /** Largo y alto reales del texto, medidos sobre los bordes del poligono. */
  length: number;
  thickness: number;
  centerX: number;
  centerY: number;
}

/** Mide la caja girada que devuelve el detector. */
function geometryOf(line: OcrLine): BoxGeometry | null {
  const poly = line.poly;
  if (!poly || poly.length !== 4) return null;
  const [tl, tr, br, bl] = poly as [[number, number], [number, number], [number, number], [number, number]];

  const topLength = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]);
  const bottomLength = Math.hypot(br[0] - bl[0], br[1] - bl[1]);
  const length = (topLength + bottomLength) / 2;
  const thickness = (Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) + Math.hypot(br[0] - tr[0], br[1] - tr[1])) / 2;
  if (length <= 0 || thickness <= 0) return null;

  // Se promedian los vectores de los dos bordes largos, no sus angulos, para
  // no tener problemas al cruzar el cero.
  const dx = tr[0] - tl[0] + (br[0] - bl[0]);
  const dy = tr[1] - tl[1] + (br[1] - bl[1]);
  const angle = Math.atan2(dy, dx);

  return {
    angle,
    length,
    thickness,
    centerX: (tl[0] + tr[0] + br[0] + bl[0]) / 4,
    centerY: (tl[1] + tr[1] + br[1] + bl[1]) / 4,
  };
}

/** Mediana ponderada: cada caja vota con su longitud. */
function weightedMedian(values: Array<{ value: number; weight: number }>): number {
  const sorted = [...values].sort((a, b) => a.value - b.value);
  const half = sorted.reduce((sum, v) => sum + v.weight, 0) / 2;
  let acc = 0;
  for (const v of sorted) {
    acc += v.weight;
    if (acc >= half) return v.value;
  }
  return sorted[sorted.length - 1]?.value ?? 0;
}

interface AngleSample { centerY: number; angle: number; weight: number }

/** Las cajas apaisadas, que son las unicas que dicen algo de la inclinacion. */
function angleSamples(lines: OcrLine[]): AngleSample[] {
  const samples: AngleSample[] = [];
  for (const line of lines) {
    const g = geometryOf(line);
    if (!g || g.length < g.thickness * MIN_ASPECT_FOR_ANGLE) continue;
    if (Math.abs(g.angle) > MAX_GEOMETRIC_ANGLE_RAD) continue;
    samples.push({ centerY: g.centerY, angle: g.angle, weight: g.length });
  }
  return samples;
}

/**
 * Inclinacion global leida directamente de los poligonos del detector, o
 * null si no hay suficientes para fiarse.
 */
function skewFromGeometry(lines: OcrLine[]): number | null {
  const samples = angleSamples(lines);
  if (samples.length < 3) return null;
  return weightedMedian(samples.map((s) => ({ value: s.angle, weight: s.weight })));
}

/**
 * Inclinacion en una altura concreta del ticket.
 *
 * Una foto rara vez esta hecha perfectamente paralela al papel: por la
 * perspectiva, las lineas de arriba y las de abajo no tienen la misma
 * pendiente, y un ticket arrugado ni siquiera es plano. Una sola correccion
 * global deja desalineadas las filas de los extremos, justo donde suelen
 * estar el primer plato y el total. Por eso se mira solo a las vecinas.
 */
function localAngle(samples: AngleSample[], centerY: number): number {
  const nearest = [...samples]
    .sort((a, b) => Math.abs(a.centerY - centerY) - Math.abs(b.centerY - centerY))
    .slice(0, LOCAL_NEIGHBOURS);
  return weightedMedian(nearest.map((s) => ({ value: s.angle, weight: s.weight })));
}

/**
 * Devuelve las lineas con las coordenadas rotadas para dejar el texto
 * horizontal. Si no hay inclinacion apreciable devuelve el mismo array.
 *
 * Con poligonos del detector cada caja se endereza con la inclinacion de su
 * zona del ticket y recupera su alto real: la caja recta que envuelve un
 * texto girado es mucho mas alta que el texto, y eso confundiria al
 * agrupador de filas.
 */
export function deskew(lines: OcrLine[]): { lines: OcrLine[]; angle: number } {
  const angle = estimateSkew(lines);
  const samples = angleSamples(lines);

  if (samples.length >= 3) {
    if (angle === 0) return { lines, angle: 0 };
    return { lines: straightenLocally(lines, samples), angle };
  }

  if (angle === 0) return { lines, angle: 0 };
  return { lines: rotateAll(lines, angle), angle };
}

function cloudCenter(lines: OcrLine[]): { cx: number; cy: number } {
  return {
    cx: lines.reduce((sum, l) => sum + l.box.x + l.box.width / 2, 0) / lines.length,
    cy: lines.reduce((sum, l) => sum + l.box.centerY, 0) / lines.length,
  };
}

function rotatePoint(x: number, y: number, angle: number, cx: number, cy: number): { x: number; y: number } {
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  const px = x - cx;
  const py = y - cy;
  return { x: px * cos - py * sin + cx, y: px * sin + py * cos + cy };
}

function straightenLocally(lines: OcrLine[], samples: AngleSample[]): OcrLine[] {
  // Se rota alrededor del centro de la nube de cajas para que las
  // coordenadas no se desplacen a territorio negativo.
  const { cx, cy } = cloudCenter(lines);

  return lines.map((line) => {
    const g = geometryOf(line);
    const centerX = g?.centerX ?? line.box.x + line.box.width / 2;
    const centerY = g?.centerY ?? line.box.centerY;
    const local = localAngle(samples, centerY);
    const p = rotatePoint(centerX, centerY, local, cx, cy);
    const width = g ? g.length : line.box.width;
    const height = g ? g.thickness : line.box.height;

    return {
      ...line,
      box: { x: p.x - width / 2, y: p.y - height / 2, width, height, centerY: p.y },
    };
  });
}

function rotateAll(lines: OcrLine[], angle: number): OcrLine[] {
  const { cx, cy } = cloudCenter(lines);

  return lines.map((line) => {
    const { box } = line;
    const p = rotatePoint(box.x + box.width / 2, box.centerY, angle, cx, cy);
    return {
      ...line,
      box: { ...box, x: p.x - box.width / 2, y: p.y - box.height / 2, centerY: p.y },
    };
  });
}
