import { describe, it, expect } from 'vitest';
import { parseReceipt } from '../parseReceipt';
import type { OcrLine } from '../types';
import foto from './fixtures/ocr-foto.json';
import dificil from './fixtures/ocr-dificil.json';
import giro15 from './fixtures/ocr-giro15.json';
import lejos from './fixtures/ocr-lejos.json';

/**
 * Regresion con salida REAL del OCR, no con cajas inventadas.
 *
 * Las fixtures son lo que devolvio PP-OCRv5 en el navegador al leer fotos
 * del mismo ticket que `ticketReal.test.ts`, torcidas y con perspectiva como
 * las haria alguien con el movil en la mano. El OCR leia bien cada texto; lo
 * que fallaba era reconstruir las filas: cada plato acababa con el precio de
 * la fila de al lado y de 16 articulos no salia ni uno con su importe.
 */

const ESPERADO: Array<[string, number, number]> = [
  ['PAN', 8, 12],
  ['CROQUETAS', 1, 13],
  ['MORCILLA', 2, 12.5],
  ['CONSOME', 7, 42],
  ['CHURRASCO', 1, 33],
  ['PATATAS', 1, 13],
  ['MILANESA', 1, 16],
  ['ESCALOPINES', 1, 18],
  ['BELLOTA', 1, 22.5],
  ['ROQUEFORT', 1, 28],
  ['BRASA', 1, 28],
  ['SORBETE', 3, 21],
  ['COCA', 3, 11.25],
  ['AGUA', 3, 12],
  ['TOSTADA', 2, 8],
  ['CAFE', 1, 2.75],
];

// JSON no conserva el tipo tupla de `poly`; los datos son los del OCR tal cual.
const casos = { foto, dificil, giro15, lejos } as unknown as Record<string, { lines: OcrLine[] }>;

describe.each(Object.entries(casos))('foto real del ticket: %s', (_nombre, fixture) => {
  const result = parseReceipt(fixture.lines);

  it('saca los 16 articulos, cada uno con su cantidad y su importe', () => {
    expect(result.items).toHaveLength(16);
    for (const [nombre, cantidad, importe] of ESPERADO) {
      const item = result.items.find((i) => i.name.toUpperCase().includes(nombre));
      expect(item, nombre).toBeDefined();
      expect(item!.quantity, nombre).toBe(cantidad);
      expect(item!.totalPrice, nombre).toBeCloseTo(importe, 2);
    }
  });

  it('cuadra con el total impreso', () => {
    expect(result.detectedTotal).toBe(293);
    expect(result.verdict.level).toBe('balanced');
  });

  it('sin el poligono del detector seria imposible: es lo que lo arregla', () => {
    // Documenta por que se guarda `poly`: sin el, el ticket torcido vuelve
    // al metodo antiguo y el resultado deja de cuadrar.
    const sinPoly = parseReceipt(fixture.lines.map(({ poly: _poly, ...line }) => line));
    expect(sinPoly.verdict.level).not.toBe('balanced');
  });
});
