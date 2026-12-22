// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { AssignView } from '../components/AssignView';
import { LanguageProvider } from '../contexts/LanguageContext';
import type { ItemInstance, Receipt } from '../types';

function abrir(claims: Record<string, number>, totalParts = 5) {
  const onSave = vi.fn<(states: Record<string, ItemInstance[]>) => void>();
  const receipt: Receipt = {
    id: 'r', name: 'Bar', detectedTotal: null, createdAt: 0, updatedAt: 0,
    items: [{ id: 'i', name: 'CROQUETAS', quantity: 1, unitPrice: 10, totalPrice: 10 }],
    participants: [
      { id: 'carlos', name: 'Carlos', colorSeed: 0 },
      { id: 'yo', name: 'Yo', colorSeed: 1 },
    ],
    itemStates: { i: [{ instanceId: 0, totalParts, claims }] },
  };
  render(
    <LanguageProvider>
      <AssignView receipt={receipt} participantId="yo" onSave={onSave} onCancel={() => {}} />
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /CROQUETAS/ }));
  const guardar = () => {
    fireEvent.click(screen.getByRole('button', { name: /^(save|guardar)$/i }));
    return onSave.mock.calls[0]![0].i![0]!;
  };
  return { guardar };
}

const parte = (n: number, total = 5) =>
  screen.getByRole('button', { name: new RegExp(`^(part|parte) ${n} (of|de) ${total}$`, 'i') });
const pulsada = (n: number) => parte(n).getAttribute('aria-pressed') === 'true';

describe('partes de una unidad compartida', () => {
  it('tocar la primera casilla libre coge una sola parte', () => {
    // Con la primera ocupada por otra persona, tocar la segunda cogia dos.
    const { guardar } = abrir({ carlos: 1 });
    expect(parte(1).hasAttribute('disabled')).toBe(true);
    fireEvent.click(parte(2));
    expect([2, 3, 4, 5].map(pulsada)).toEqual([true, false, false, false]);
    expect(guardar().claims).toEqual({ carlos: 1, yo: 1 });
  });

  it('cada casilla se marca y se suelta por separado', () => {
    const { guardar } = abrir({ carlos: 1 });
    fireEvent.click(parte(5));
    fireEvent.click(parte(3));
    fireEvent.click(parte(5));
    expect([2, 3, 4, 5].map(pulsada)).toEqual([false, true, false, false]);
    expect(guardar().claims).toEqual({ carlos: 1, yo: 1 });
  });

  it('deja cambiar el número de partes sin tocar lo de los demás', () => {
    const { guardar } = abrir({ carlos: 1, yo: 2 });
    fireEvent.click(screen.getByRole('button', { name: /change how many|cambiar en cuántas/i }));
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    expect(guardar()).toMatchObject({ totalParts: 4, claims: { carlos: 1, yo: 2 } });
  });

  const entero = () => fireEvent.click(screen.getByRole('button', { name: /^(whole|entero)$/i }));

  it('pregunta antes de quitar a otra persona su parte', async () => {
    const { guardar } = abrir({ carlos: 1, yo: 1 });
    entero();
    const aviso = await screen.findByRole('dialog');
    expect(aviso.textContent).toContain('Carlos');
    fireEvent.click(within(aviso).getByRole('button', { name: /cancel/i }));
    expect(guardar()).toMatchObject({ totalParts: 5, claims: { carlos: 1, yo: 1 } });
  });

  it('lo asigna entero al confirmar', async () => {
    const { guardar } = abrir({ carlos: 1 });
    entero();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /assign whole|asignar entero/i }));
    expect(guardar()).toMatchObject({ totalParts: 1, claims: { yo: 1 } });
  });

  it('no pregunta si nadie más tiene parte', () => {
    const { guardar } = abrir({ yo: 1 });
    entero();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(guardar()).toMatchObject({ totalParts: 1, claims: { yo: 1 } });
  });
});
