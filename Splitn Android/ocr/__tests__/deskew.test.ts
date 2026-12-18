import { describe, it, expect } from 'vitest';
import { estimateSkew, deskew } from '../deskew';
import { groupIntoRows } from '../parseReceipt';
import type { OcrLine } from '../types';

function box(text: string, x: number, y: number): OcrLine {
  const height = 20;
  return { text, score: 0.95, box: { x, y, width: text.length * 10, height, centerY: y + height / 2 } };
}

/**
 * Genera un ticket rotando las coordenadas un ángulo dado, como saldría de
 * una foto hecha a pulso.
 */
function tilted(degrees: number): OcrLine[] {
  const flat: Array<[string, number, number]> = [
    ['CERVEZA', 10, 100], ['5,00', 300, 100],
    ['TORTILLA', 10, 140], ['8,50', 300, 140],
    ['PULPO', 10, 180], ['14,00', 300, 180],
    ['TOTAL', 10, 240], ['27,50', 300, 240],
  ];

  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = 200;
  const cy = 170;

  return flat.map(([text, x, y]) => {
    const width = text.length * 10;
    const px = x + width / 2 - cx;
    const py = y + 10 - cy;
    const centerX = px * cos - py * sin + cx;
    const centerY = px * sin + py * cos + cy;
    return {
      text, score: 0.95,
      box: { x: centerX - width / 2, y: centerY - 10, width, height: 20, centerY },
    };
  });
}

describe('estimateSkew', () => {
  it('no ve inclinación en un ticket recto', () => {
    expect(estimateSkew(tilted(0))).toBe(0);
  });

  it('mide la inclinación de un ticket torcido', () => {
    const angle = (estimateSkew(tilted(6)) * 180) / Math.PI;
    expect(angle).toBeCloseTo(6, 0);
  });

  it('mide también la inclinación en el otro sentido', () => {
    const angle = (estimateSkew(tilted(-5)) * 180) / Math.PI;
    expect(angle).toBeCloseTo(-5, 0);
  });

  it('ignora inclinaciones ínfimas que no compensa corregir', () => {
    expect(estimateSkew(tilted(0.2))).toBe(0);
  });

  it('nunca corrige más allá del rango que puede arreglar', () => {
    // Un ticket a 40° no tiene arreglo por software: habría que rehacer la
    // foto. Lo que sí se garantiza es que la corrección se queda dentro del
    // rango soportado y no empeora el emparejado de filas.
    const muyTorcido = tilted(40);
    const grados = (estimateSkew(muyTorcido) * 180) / Math.PI;
    expect(Math.abs(grados)).toBeLessThanOrEqual(12);

    const antes = groupIntoRows(muyTorcido).filter((f) => f.length >= 2).length;
    const despues = groupIntoRows(deskew(muyTorcido).lines).filter((f) => f.length >= 2).length;
    expect(despues).toBeGreaterThanOrEqual(antes);
  });

  it('no revienta con muy pocas cajas', () => {
    expect(estimateSkew([box('SOLO', 10, 10)])).toBe(0);
    expect(estimateSkew([])).toBe(0);
  });
});

describe('deskew', () => {
  it('devuelve el mismo array cuando no hay que corregir nada', () => {
    const lines = tilted(0);
    expect(deskew(lines).lines).toBe(lines);
  });

  it('el caso que de verdad importa: un ticket torcido rompe las filas', () => {
    // Sin corregir, nombre y precio de la misma línea caen en filas
    // distintas porque sus coordenadas Y se separan. Este es el fallo
    // silencioso: el precio queda huérfano y la línea se pierde.
    const torcido = tilted(7);
    const filasSinCorregir = groupIntoRows(torcido);
    const emparejadasSin = filasSinCorregir.filter((f) => f.length >= 2).length;

    const filasCorregidas = groupIntoRows(deskew(torcido).lines);
    const emparejadasCon = filasCorregidas.filter((f) => f.length >= 2).length;

    expect(emparejadasSin).toBeLessThan(4);
    expect(emparejadasCon).toBe(4);
  });

  it('deja cada nombre junto a su precio tras corregir', () => {
    const filas = groupIntoRows(deskew(tilted(7)).lines);
    const textos = filas.map((f) => f.map((l) => l.text).join(' '));
    expect(textos).toContain('CERVEZA 5,00');
    expect(textos).toContain('TORTILLA 8,50');
    expect(textos).toContain('PULPO 14,00');
  });
});

/**
 * Caja con poligono girado, como la devuelve el detector. `angleAt` da la
 * inclinacion segun la altura, para simular la perspectiva de una foto.
 */
function withPoly(rows: Array<[string, number][]>, angleAt: (row: number) => number): OcrLine[] {
  const out: OcrLine[] = [];
  rows.forEach((cells, r) => {
    const rad = (angleAt(r) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (const [text, x] of cells) {
      // Las cajas de un caracter salen rectas aunque el texto no lo este.
      const single = text.length === 1;
      const w = text.length * 12;
      const h = 22;
      const cx = x + w / 2;
      const cy = 100 + r * 30 + cx * Math.tan(rad);
      const corners: Array<[number, number]> = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
      const poly = corners.map(([px, py]) =>
        single ? [cx + px, cy + py] : [cx + px * cos - py * sin, cy + px * sin + py * cos],
      ) as Array<[number, number]>;
      const xs = poly.map((p) => p[0]);
      const ys = poly.map((p) => p[1]);
      const bx = Math.min(...xs);
      const by = Math.min(...ys);
      const bh = Math.max(...ys) - by;
      out.push({ text, score: 0.95, poly, box: { x: bx, y: by, width: Math.max(...xs) - bx, height: bh, centerY: by + bh / 2 } });
    }
  });
  return out;
}

const PLATOS: Array<[string, number][]> = Array.from({ length: 12 }, (_, i) => [
  ['1', 10],
  [`PLATO NUMERO ${i + 1}`, 40],
  [`${10 + i},50`, 520],
]);

describe('deskew con la geometria del detector', () => {
  it('lee el angulo de los poligonos e ignora las cajas de un caracter', () => {
    const grados = (estimateSkew(withPoly(PLATOS, () => 7)) * 180) / Math.PI;
    expect(grados).toBeCloseTo(7, 0);
  });

  it('no se confunde de fila aunque el giro desplace el precio una fila entera', () => {
    // A 3,4° el precio, 500 px a la derecha, cae justo a la altura de la
    // fila siguiente: el metodo de emparejar cajas no lo distingue.
    const filas = groupIntoRows(deskew(withPoly(PLATOS, () => 3.4)).lines);
    for (const fila of filas) {
      const textos = fila.map((l) => l.text);
      const n = Number(/NUMERO (\d+)/.exec(textos.join(' '))?.[1]);
      expect(textos).toContain(`${9 + n},50`);
    }
  });

  it('sigue la perspectiva: arriba y abajo con inclinaciones distintas', () => {
    const filas = groupIntoRows(deskew(withPoly(PLATOS, (r) => 2 + r * 0.6)).lines);
    expect(filas).toHaveLength(12);
    for (const fila of filas) expect(fila).toHaveLength(3);
  });
});
