import type { OcrOutput } from './types';
import { parseReceipt, type ParseResult } from './parseReceipt';

/**
 * Lectura con segunda oportunidad.
 *
 * El total impreso es una comprobacion gratuita: si la suma de las lineas
 * coincide con el, la lectura es buena. Si no coincide, se vuelve a leer la
 * foto de otra forma y se queda la lectura que cuadre.
 *
 * La otra forma es la foto sin recortar. Con medidas sobre 132 fotos (12
 * tickets reales con 10 tipos de defecto), el recorte automatico acierta casi
 * siempre, pero cuando hay una sombra o un pliegue a veces corta un trozo de
 * papel: el papel en sombra es tan oscuro como la mesa. La foto entera no
 * tiene ese problema. Reintentar solo cuando no cuadra pasa de 94 a 105
 * tickets que cuadran y cuesta una segunda lectura en uno de cada cuatro.
 *
 * Nunca se da por buena una lectura que no cuadra solo por ser la segunda,
 * asi que el reintento no puede empeorar el resultado.
 */

export interface ScanAttempt {
  image: Blob;
  output: OcrOutput;
  parsed: ParseResult;
}

type Scanner = (image: Blob) => Promise<OcrOutput>;

async function attempt(image: Blob, scan: Scanner): Promise<ScanAttempt> {
  const output = await scan(image);
  return { image, output, parsed: parseReceipt(output.lines) };
}

export async function scanWithFallback(
  primary: Blob,
  fallback: Blob | null,
  scan: Scanner,
  onRetry?: () => void,
): Promise<ScanAttempt> {
  const first = await attempt(primary, scan);
  if (first.parsed.verdict.level === 'balanced' || !fallback || fallback === primary) {
    return first;
  }

  onRetry?.();
  let second: ScanAttempt;
  try {
    second = await attempt(fallback, scan);
  } catch {
    // El reintento es un extra: si falla, vale la primera lectura.
    return first;
  }
  return pickBetter(first, second);
}

/** La que cuadra; si ninguna, la primera, salvo que esta no leyera nada. */
export function pickBetter(first: ScanAttempt, second: ScanAttempt): ScanAttempt {
  if (second.parsed.verdict.level === 'balanced') return second;
  if (first.parsed.items.length === 0 && second.parsed.items.length > 0) return second;
  return first;
}
