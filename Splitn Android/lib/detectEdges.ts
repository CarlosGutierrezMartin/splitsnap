import type { CropRect } from './imageCrop';

/**
 * Deteccion automatica del papel dentro de la foto.
 *
 * Se hace con aritmetica sobre los pixeles y no con OpenCV, que viene dentro
 * del paquete del motor de OCR: tirar de el aqui obligaria a descargar 10 MB
 * antes de poder recortar, que es justo lo contrario de lo que se busca.
 *
 * El metodo aprovecha que un ticket es una mancha clara y compacta sobre un
 * fondo mas oscuro (mesa, mantel, bandeja): se queda con la mayor mancha
 * clara y conexa. No resuelve perspectiva, pero no
 * hace falta: el resultado es una PROPUESTA que la persona ajusta, y para eso
 * un rectangulo bien puesto vale tanto como un cuadrilatero perfecto.
 */

/** Margen que se deja alrededor del papel detectado, en fraccion del lado. */
const PADDING = 0.015;

/** Por debajo de esta area la deteccion se considera un error. */
const MIN_AREA = 0.08;

/** Por encima de esta area no aporta nada: seria recortar casi nada. */
const MAX_AREA = 0.97;

/**
 * Umbral de Otsu: separa la imagen en claro y oscuro buscando el corte que
 * mas separa ambos grupos. Se usa este y no un valor fijo porque la luz de
 * una foto de bar cambia muchisimo de una a otra.
 */
export function otsuThreshold(gray: Uint8Array): number {
  const histogram = new Uint32Array(256);
  for (const value of gray) histogram[value]!++;

  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * histogram[i]!;

  let sumBackground = 0;
  let weightBackground = 0;
  let best = 0;
  let bestVariance = -1;

  for (let t = 0; t < 256; t++) {
    weightBackground += histogram[t]!;
    if (weightBackground === 0) continue;

    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;

    sumBackground += t * histogram[t]!;
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sum - sumBackground) / weightForeground;

    const variance =
      weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      best = t;
    }
  }

  return best;
}

/**
 * Tramo contiguo mas largo del perfil que supera la cobertura minima.
 *
 * Se busca el tramo mas largo y no simplemente el primero y el ultimo pixel
 * claro: un reflejo suelto en la mesa desplazaria los extremos y el recorte
 * saldria enorme.
 */
export function longestSpan(profile: Float32Array, minCoverage: number): [number, number] | null {
  let bestStart = -1;
  let bestLength = 0;
  let start = -1;

  for (let i = 0; i <= profile.length; i++) {
    const inside = i < profile.length && profile[i]! >= minCoverage;
    if (inside) {
      if (start === -1) start = i;
    } else if (start !== -1) {
      const length = i - start;
      if (length > bestLength) { bestLength = length; bestStart = start; }
      start = -1;
    }
  }

  return bestLength > 0 ? [bestStart, bestStart + bestLength] : null;
}

/**
 * Cierra los huecos oscuros pequeños de la mascara (el texto impreso) para
 * que el papel quede como una sola mancha. Dilatar y luego erosionar con el
 * mismo radio no mueve los bordes del papel.
 */
function closeMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const pass = (src: Uint8Array, keep: 0 | 1): Uint8Array => {
    // keep=1 dilata (basta un vecino claro); keep=0 erosiona (basta uno oscuro).
    const out = new Uint8Array(src.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let value = keep === 1 ? 0 : 1;
        for (let dy = -radius; dy <= radius && value !== keep; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -radius; dx <= radius; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            if (src[yy * width + xx] === keep) { value = keep; break; }
          }
        }
        out[y * width + x] = value;
      }
    }
    return out;
  };
  return pass(pass(mask, 1), 0);
}

/** Etiqueta la mayor mancha conexa y devuelve su caja y su area. */
function largestComponent(
  mask: Uint8Array,
  width: number,
  height: number,
): { minX: number; minY: number; maxX: number; maxY: number; area: number } | null {
  const seen = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  let best: { minX: number; minY: number; maxX: number; maxY: number; area: number } | null = null;

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    const box = { minX: width, minY: height, maxX: -1, maxY: -1, area: 0 };

    while (top > 0) {
      const p = stack[--top]!;
      const x = p % width;
      const y = (p - x) / width;
      box.area++;
      if (x < box.minX) box.minX = x;
      if (x > box.maxX) box.maxX = x;
      if (y < box.minY) box.minY = y;
      if (y > box.maxY) box.maxY = y;
      const neighbours = [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, y > 0 ? p - width : -1, y < height - 1 ? p + width : -1];
      for (const q of neighbours) {
        if (q >= 0 && mask[q] && !seen[q]) { seen[q] = 1; stack[top++] = q; }
      }
    }

    if (!best || box.area > best.area) best = box;
  }

  return best;
}

/**
 * Propone el recorte del papel a partir de una imagen en escala de grises.
 *
 * Se busca la mayor mancha clara y conexa, que es el papel, y se recorta a su
 * caja envolvente. La version anterior medía filas y columnas por separado y
 * se quedaba con las que cubrian al menos la mitad: con el ticket torcido o
 * curvado, las esquinas del papel no llegan a esa mitad y el recorte se
 * comia justo la columna de cantidades y la palabra "Total". La caja de la
 * mancha entera nunca corta papel, este como este de girado.
 *
 * Devuelve null cuando no hay una deteccion en la que confiar, que es mejor
 * que proponer un recorte malo: un recorte equivocado destroza la lectura y
 * encima parece que la app ha hecho algo inteligente.
 */
export function detectDocumentBounds(
  gray: Uint8Array,
  width: number,
  height: number,
): CropRect | null {
  if (width < 8 || height < 8 || gray.length !== width * height) return null;

  const threshold = otsuThreshold(gray);
  const bright = new Uint8Array(gray.length);
  let anyBright = false;
  for (let i = 0; i < gray.length; i++) {
    if (gray[i]! > threshold) { bright[i] = 1; anyBright = true; }
  }
  if (!anyBright) return null;

  const paper = largestComponent(closeMask(bright, width, height, 1), width, height);
  if (!paper) return null;

  const boxWidth = paper.maxX - paper.minX + 1;
  const boxHeight = paper.maxY - paper.minY + 1;
  // Una mancha que ocupa poco de su propia caja no es una hoja de papel:
  // suele ser un reflejo alargado o el borde de un plato.
  if (paper.area / (boxWidth * boxHeight) < 0.3) return null;

  const crop: CropRect = {
    x: Math.max(0, paper.minX / width - PADDING),
    y: Math.max(0, paper.minY / height - PADDING),
    width: 0,
    height: 0,
  };
  crop.width = Math.min(1 - crop.x, (paper.maxX + 1) / width + PADDING - crop.x);
  crop.height = Math.min(1 - crop.y, (paper.maxY + 1) / height + PADDING - crop.y);

  const area = crop.width * crop.height;
  if (area < MIN_AREA || area > MAX_AREA) return null;

  return crop;
}

/**
 * Reduce la foto a una escala de grises pequeña y detecta el papel.
 *
 * Se trabaja sobre una version diminuta a proposito: la deteccion no gana
 * nada con mas resolucion y una foto de 12 megapixeles en memoria es justo lo
 * que no conviene con el motor de OCR al lado.
 */
export async function detectDocumentInImage(source: Blob): Promise<CropRect | null> {
  const ANALYSIS_SIDE = 240;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }

  try {
    const scale = ANALYSIS_SIDE / Math.max(bitmap.width, bitmap.height);
    const width = Math.max(8, Math.round(bitmap.width * Math.min(1, scale)));
    const height = Math.max(8, Math.round(bitmap.height * Math.min(1, scale)));

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(bitmap, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);

    const gray = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      // Coeficientes de luminancia de Rec. 601.
      gray[p] = (data[i]! * 299 + data[i + 1]! * 587 + data[i + 2]! * 114) / 1000;
    }

    return detectDocumentBounds(gray, width, height);
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}
