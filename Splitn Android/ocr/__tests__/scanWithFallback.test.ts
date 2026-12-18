import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanWithFallback } from '../scanWithFallback';
import type { OcrLine, OcrOutput } from '../types';

const DIR = join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures', 'reales');

function output(lines: OcrLine[]): OcrOutput {
  return { lines, image: { width: 1000, height: 2000 }, elapsedMs: 1 };
}

/** Una lectura real que cuadra con su total impreso. */
const buena = output(
  (JSON.parse(readFileSync(join(DIR, 'ticket-01-foto.json'), 'utf8')) as { lines: OcrLine[] }).lines,
);

/** La misma lectura sin la linea de un plato: ya no cuadra. */
const cortada = output(buena.lines.filter((l) => !/CALAMAR/i.test(l.text)));

const recorte = new Blob(['recorte']);
const original = new Blob(['original']);

function scanner(map: Map<Blob, OcrOutput>) {
  return vi.fn(async (image: Blob) => {
    const out = map.get(image);
    if (!out) throw new Error('foto inesperada');
    return out;
  });
}

describe('scanWithFallback', () => {
  it('no repite la lectura si la primera cuadra', async () => {
    const scan = scanner(new Map([[recorte, buena]]));
    const onRetry = vi.fn();
    const result = await scanWithFallback(recorte, original, scan, onRetry);
    expect(result.parsed.verdict.level).toBe('balanced');
    expect(result.image).toBe(recorte);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('repite con la foto entera y se queda la que cuadra', async () => {
    const scan = scanner(new Map([[recorte, cortada], [original, buena]]));
    const onRetry = vi.fn();
    const result = await scanWithFallback(recorte, original, scan, onRetry);
    expect(onRetry).toHaveBeenCalledOnce();
    expect(result.image).toBe(original);
    expect(result.parsed.verdict.level).toBe('balanced');
  });

  it('si ninguna cuadra se queda la primera, la que la persona encuadro', async () => {
    const scan = scanner(new Map([[recorte, cortada], [original, cortada]]));
    const result = await scanWithFallback(recorte, original, scan);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(result.image).toBe(recorte);
    expect(result.parsed.verdict.level).not.toBe('balanced');
  });

  it('si la primera no leyo nada, vale la segunda aunque no cuadre', async () => {
    const scan = scanner(new Map([[recorte, output([])], [original, cortada]]));
    const result = await scanWithFallback(recorte, original, scan);
    expect(result.image).toBe(original);
    expect(result.parsed.items.length).toBeGreaterThan(0);
  });

  it('un fallo en el reintento no tira la primera lectura', async () => {
    const scan = scanner(new Map([[recorte, cortada]]));
    const result = await scanWithFallback(recorte, original, scan);
    expect(result.image).toBe(recorte);
  });

  it('sin foto alternativa hace una sola lectura', async () => {
    const scan = scanner(new Map([[recorte, cortada]]));
    await scanWithFallback(recorte, null, scan);
    await scanWithFallback(recorte, recorte, scan);
    expect(scan).toHaveBeenCalledTimes(2);
  });
});
