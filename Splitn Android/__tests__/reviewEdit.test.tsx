// @vitest-environment jsdom
import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ReviewView } from '../components/ReviewView';
import { parseNumberInput } from '../components/NumberField';
import { ThemeProvider } from '../contexts/ThemeContext';
import { LanguageProvider } from '../contexts/LanguageContext';
import type { ParsedItem } from '../types';

/** Envuelve la revision con estado real, como hace la app. */
function Harness({ initial, total }: { initial: ParsedItem[]; total: number | null }) {
  const [items, setItems] = useState(initial);
  return (
    <ReviewView
      items={items} detectedTotal={total} receiptName="Ticket"
      onChange={setItems} onRename={() => {}} onContinue={() => {}}
    />
  );
}

function renderReview(initial: ParsedItem[], total: number | null = null) {
  localStorage.setItem('splitn:language', 'es');
  render(
    <ThemeProvider><LanguageProvider><Harness initial={initial} total={total} /></LanguageProvider></ThemeProvider>,
  );
  return screen.getAllByRole('listitem');
}

const item = (id: string, name: string, quantity: number, unitPrice: number, totalPrice = unitPrice * quantity): ParsedItem =>
  ({ id, name, quantity, unitPrice, totalPrice });

/** Simula teclear en un campo: foco, y el valor que va quedando. */
function typeInto(input: HTMLElement, ...steps: string[]) {
  fireEvent.focus(input);
  for (const value of steps) fireEvent.change(input, { target: { value } });
}

describe('leer lo que se teclea en cantidad y precio', () => {
  it.each([
    ['3,50', 3.5], ['3.50', 3.5], ['3', 3], [',5', 0.5], ['1.234,56', 1234.56], ['12,30 €', 12.3],
  ])('%s es %s', (raw, expected) => expect(parseNumberInput(raw)).toBe(expected));

  it.each(['', '3,', ',', 'abc', '3,5,'])('"%s" está a medio escribir y no cuenta', (raw) => {
    expect(parseNumberInput(raw)).toBeNull();
  });

  it('las cantidades solo admiten enteros', () => {
    expect(parseNumberInput('2', true)).toBe(2);
    expect(parseNumberInput('2,5', true)).toBeNull();
  });
});

describe('editar artículos en la revisión', () => {
  it('borrar la cantidad y escribir otra no la pega detrás de un 1', () => {
    const [row] = renderReview([item('a', 'COCA COLA', 1, 3.3)]);
    const qty = within(row!).getByRole('textbox', { name: /cant/i });
    typeInto(qty, '', '2');
    expect((qty as HTMLInputElement).value).toBe('2');
    fireEvent.blur(qty);
    expect(within(row!).getByText(/6,60/)).toBeTruthy();
  });

  it('un precio con coma se lee como decimal', () => {
    const [row] = renderReview([item('a', 'CAÑA', 2, 2)]);
    const price = within(row!).getByRole('textbox', { name: /precio/i });
    typeInto(price, '', '3', '3,', '3,5', '3,50');
    expect((price as HTMLInputElement).value).toBe('3,50');
    fireEvent.blur(price);
    expect((price as HTMLInputElement).value).toBe('3,50');
    expect(within(row!).getByText(/7,00/)).toBeTruthy();
  });

  it('dejar el campo vacío recupera el último valor válido', () => {
    const [row] = renderReview([item('a', 'CAÑA', 2, 2)]);
    const qty = within(row!).getByRole('textbox', { name: /cant/i });
    typeInto(qty, '');
    fireEvent.blur(qty);
    expect((qty as HTMLInputElement).value).toBe('2');
  });

  it('renombrar conserva el importe impreso aunque no sea exacto', () => {
    // 3 x 3,33 se imprime como 10,00: el total manda, no la multiplicacion.
    const [row] = renderReview([item('a', 'MENU', 3, 3.33, 10)], 10);
    fireEvent.change(within(row!).getByRole('textbox', { name: /artículo/i }), { target: { value: 'MENÚ DEL DÍA' } });
    expect(within(row!).getByText(/10,00/)).toBeTruthy();
    expect(screen.getByText(/la suma cuadra/i)).toBeTruthy();
  });

  it('borrar y añadir líneas recalcula el veredicto', () => {
    renderReview([item('a', 'CAÑA', 2, 2), item('b', 'TAPA', 1, 5)], 9);
    expect(screen.getByText(/la suma cuadra/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /TAPA/ }));
    expect(screen.queryByText(/la suma cuadra/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /añadir artículo/i }));
    const rows = screen.getAllByRole('listitem');
    const nueva = rows[rows.length - 1]!;
    const name = within(nueva).getByRole('textbox', { name: /artículo/i });
    expect(document.activeElement).toBe(name);
    fireEvent.change(name, { target: { value: 'TAPA' } });
    typeInto(within(nueva).getByRole('textbox', { name: /precio/i }), '5');
    expect(screen.getByText(/la suma cuadra/i)).toBeTruthy();
  });
});
