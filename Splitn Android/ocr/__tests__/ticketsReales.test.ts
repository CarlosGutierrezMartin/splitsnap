import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseReceipt } from '../parseReceipt';
import type { OcrLine } from '../types';

/**
 * Diecinueve tickets reales de bares y restaurantes, fotografiados con el
 * movil. Los doce primeros sirvieron para ajustar el parser; del 13 en
 * adelante llegaron despues y se usaron como prueba a ciegas.
 *
 * Las fixtures son la salida real de PP-OCRv5 en el navegador: la foto tal
 * cual ("foto") y, cuando la app propone recorte, la foto recortada
 * ("recortada"). Para no publicar datos personales solo se guarda el bloque
 * de articulos y totales: sin nombre del local, direccion, NIF, fecha ni
 * camarero.
 *
 * Lo esperado se escribio a mano leyendo cada ticket, y en todos suma el
 * total impreso al centimo.
 */

const DIR = join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures', 'reales');

interface Expected {
  descripcion: string;
  total: number;
  items: Array<[string, number, number]>;
  /**
   * El OCR no llega a ver los numeros de cantidad (papel curvado y al sol):
   * el importe y el total siguen siendo correctos, y la cantidad se corrige a
   * mano en la revision. Se comprueba todo menos la cantidad.
   */
  cantidadesIlegibles?: boolean;
}

const esperado = JSON.parse(readFileSync(join(DIR, 'esperado.json'), 'utf8')) as Record<string, Expected>;

const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Parecido entre nombres: el OCR confunde letras sueltas ("TERCID"). */
function parecido(a: string, b: string): number {
  const x = normalizar(a);
  const y = normalizar(b);
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array<number>(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0]![j] = j;
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
  }
  return 1 - d[x.length]![y.length]! / Math.max(1, x.length, y.length);
}

const casos = readdirSync(DIR)
  .filter((f) => /^ticket-\d+-(foto|recortada)\.json$/.test(f))
  .sort()
  .map((f) => {
    const [, id, modo] = /^(ticket-\d+)-(foto|recortada)\.json$/.exec(f)!;
    const { lines } = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as { lines: OcrLine[] };
    return { nombre: `${id} (${modo}): ${esperado[id!]!.descripcion}`, lines, esperado: esperado[id!]! };
  });

describe.each(casos)('$nombre', ({ lines, esperado: e }) => {
  const result = parseReceipt(lines);

  it('lee el total impreso', () => {
    expect(result.detectedTotal).toBeCloseTo(e.total, 2);
  });

  it('saca cada articulo con su cantidad y su importe, sin sobrantes', () => {
    // Las lineas a 0,00 € (un vaso de agua gratis) no se reparten.
    const cobrados = e.items.filter(([, , importe]) => importe > 0);
    const pendientes = [...result.items];

    for (const [nombre, cantidad, importe] of cobrados) {
      const candidatos = pendientes
        .filter((i) => Math.abs(i.totalPrice - importe) < 0.005)
        .sort((a, b) => parecido(b.name, nombre) - parecido(a.name, nombre));
      const item = candidatos[0];
      expect(item && parecido(item.name, nombre) >= 0.5, `${nombre} ${importe}`).toBe(true);
      if (!e.cantidadesIlegibles) expect(item!.quantity, nombre).toBe(cantidad);
      pendientes.splice(pendientes.indexOf(item!), 1);
    }

    expect(pendientes.map((i) => i.name)).toEqual([]);
  });

  it('cuadra con el total', () => {
    expect(result.verdict.level).toBe('balanced');
  });
});
