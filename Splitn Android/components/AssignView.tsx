import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, ChevronDown, Split, X } from 'lucide-react';
import { MAX_PARTS } from '../lib/split';
import { Button } from './Button';
import { Avatar } from './Avatar';
import { ConfirmDialog } from './ConfirmDialog';
import { PartPicker } from './PartPicker';
import { useLanguage } from '../contexts/LanguageContext';
import { formatEuros } from '../ocr/money';
import {
  claimedParts, freeParts, isFullyClaimed, minPartsFor, othersParts, ownSlots,
  setInstanceParts, setParticipantParts, takeWholeUnit, togglePart,
} from '../lib/split';
import type { ItemInstance, Receipt } from '../types';

interface AssignViewProps {
  receipt: Receipt;
  participantId: string;
  onSave: (itemStates: Record<string, ItemInstance[]>) => void;
  onCancel: () => void;
}

/**
 * Atajos para partir una unidad. Cubren la mayoria de los casos; para el
 * resto hay un campo libre, porque una tortilla entre 14 es rara pero
 * legitima y no tiene por que ser imposible de expresar.
 */
const SPLIT_OPTIONS = [2, 3, 4, 5];

/**
 * Pantalla donde una persona elige qué ha tomado.
 *
 * Se edita sobre una copia local y solo se persiste al guardar: así se puede
 * cancelar sin dejar el reparto a medias.
 */
export const AssignView: React.FC<AssignViewProps> = ({ receipt, participantId, onSave, onCancel }) => {
  const { t, language } = useLanguage();
  const participant = receipt.participants.find((p) => p.id === participantId);

  const [itemStates, setItemStates] = useState<Record<string, ItemInstance[]>>(() =>
    structuredClone(receipt.itemStates),
  );
  const [expanded, setExpanded] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<{ itemId: string; index: number } | null>(null);
  // Unidad que se quiere entera aunque otra persona ya tiene parte.
  const [taking, setTaking] = useState<{ itemId: string; index: number; names: string } | null>(null);
  const [customParts, setCustomParts] = useState('');
  // Que casillas concretas toco la persona. Es solo presentacion: el reparto
  // guarda cuantas partes, no cuales.
  const [slots, setSlots] = useState<Record<string, number[]>>({});

  const myTotal = useMemo(() => {
    let total = 0;
    for (const item of receipt.items) {
      for (const instance of itemStates[item.id] ?? []) {
        const mine = instance.claims[participantId] ?? 0;
        if (mine > 0) total += (item.unitPrice / Math.max(1, instance.totalParts)) * mine;
      }
    }
    return Math.round(total * 100) / 100;
  }, [itemStates, receipt.items, participantId]);

  if (!participant) return null;

  const mutate = (itemId: string, index: number, next: ItemInstance) => {
    setItemStates((current) => {
      const instances = current[itemId];
      if (!instances?.[index]) return current;
      const updated = [...instances];
      updated[index] = next;
      return { ...current, [itemId]: updated };
    });
  };

  const takeWhole = (target: { itemId: string; index: number }): void => {
    const instance = itemStates[target.itemId]?.[target.index];
    if (instance) mutate(target.itemId, target.index, takeWholeUnit(instance, participantId));
  };

  const splitTarget = splitting ? itemStates[splitting.itemId]?.[splitting.index] : undefined;
  const minParts = splitTarget ? minPartsFor(splitTarget, participantId) : 2;

  /** Un denominador escrito a mano solo vale si es un entero en rango. */
  const isValidParts = (raw: string): boolean => {
    const value = Number(raw);
    return Number.isInteger(value) && value >= minParts && value <= MAX_PARTS;
  };

  const applySplit = (parts: number): void => {
    if (!splitting || !Number.isInteger(parts) || parts < minParts || parts > MAX_PARTS) return;
    const instance = itemStates[splitting.itemId]?.[splitting.index];
    if (instance) {
      mutate(splitting.itemId, splitting.index, setInstanceParts(instance, parts, participantId));
    }
    setSplitting(null);
  };

  /** Nombre de quien ocupa una parte, para que se vea con quién se comparte. */
  const otherHolders = (instance: ItemInstance): string[] =>
    Object.keys(instance.claims)
      .filter((id) => id !== participantId)
      .map((id) => receipt.participants.find((p) => p.id === id)?.name)
      .filter((name): name is string => Boolean(name));

  return (
    <div className="mx-auto w-full max-w-xl px-4 pb-32 animate-fade-in">
      <header className="mb-6 flex items-center gap-3 px-2 pt-6">
        <Avatar name={participant.name} active />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-muted">{t.assign.selectingFor}</p>
          <p className="truncate text-xl font-black leading-tight tracking-[-0.02em]">{participant.name}</p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-11 rounded-full px-3 text-[15px] font-medium text-muted transition-colors hover:text-ink"
        >
          {t.common.cancel}
        </button>
      </header>

      <ul className="rounded-card bg-surface px-2 py-1">
        {receipt.items.map((item) => {
          const instances = itemStates[item.id] ?? [];
          const available = instances.filter((instance) => !isFullyClaimed(instance)).length;
          const mineHere = instances.reduce(
            (sum, instance) => sum + (instance.claims[participantId] ?? 0) / Math.max(1, instance.totalParts),
            0,
          );
          const isOpen = expanded === item.id;
          const exhausted = available === 0 && mineHere === 0;

          return (
            <li
              key={item.id}
              className={`overflow-hidden transition-opacity [&+&]:border-t [&+&]:border-line ${exhausted ? 'opacity-50' : ''}`}
            >
              <button
                type="button"
                onClick={() => setExpanded(isOpen ? null : item.id)}
                aria-expanded={isOpen}
                className="flex min-h-16 w-full items-center gap-3 px-3 py-3.5 text-left"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-bold">{item.name}</p>
                  <p className="mt-0.5 text-sm text-muted">
                    {formatEuros(item.unitPrice)}
                    {item.quantity > 1 && (
                      <span className="ml-2">
                        · {available > 0 ? t.assign.unitsLeft(available) : t.assign.allTaken}
                      </span>
                    )}
                  </p>
                </div>
                {mineHere > 0 && (
                  <span className="flex h-7 min-w-7 items-center justify-center rounded-full bg-primary px-2 text-xs font-bold text-on-primary tabular-nums">
                    {mineHere.toLocaleString(language, { maximumFractionDigits: 2 })}
                  </span>
                )}
                <ChevronDown
                  className={`h-5 w-5 shrink-0 text-faint transition-transform ${isOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>

              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                  >
                    <div className="space-y-2 px-1 pb-3">
                      {instances.map((instance, index) => {
                        const mine = instance.claims[participantId] ?? 0;
                        const others = otherHolders(instance);
                        const free = freeParts(instance);
                        const locked = free === 0 && mine === 0;

                        return (
                          <div
                            key={instance.instanceId}
                            className="rounded-[22px] bg-canvas p-3.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-sm font-semibold">
                                  {item.quantity > 1 ? t.assign.unit(index + 1) : item.name}
                                  {instance.totalParts > 1 && (
                                    <span className="ml-1.5 text-xs font-normal text-muted">
                                      · {t.assign.inParts(instance.totalParts)}
                                    </span>
                                  )}
                                </p>
                                <p className="mt-0.5 truncate text-xs text-muted">
                                  {others.length > 0
                                    ? `${t.assign.takenBy} ${others.join(', ')}`
                                    : claimedParts(instance) === 0
                                      ? t.assign.free
                                      : ''}
                                </p>
                              </div>
                              <span className="shrink-0 text-sm font-bold tabular-nums">
                                {formatEuros(item.unitPrice / Math.max(1, instance.totalParts))}
                              </span>
                            </div>

                            {/* Con la unidad partida se muestran las partes una a
                                una: tocar una libre la reclama y tocar una propia
                                la suelta. Asi se pueden coger 2 de 5, que con un
                                unico boton de si/no era inexpresable. */}
                            {instance.totalParts > 1 && (
                              <div className="mt-3">
                                <PartPicker
                                  total={instance.totalParts}
                                  others={othersParts(instance, participantId)}
                                  mine={ownSlots(instance, participantId, slots[`${item.id}:${index}`])}
                                  onChange={(next) => {
                                    setSlots((current) => ({ ...current, [`${item.id}:${index}`]: next }));
                                    mutate(item.id, index, setParticipantParts(instance, participantId, next.length));
                                  }}
                                />
                              </div>
                            )}

                            <div className="mt-2.5 flex gap-2">
                              {instance.totalParts === 1 && (
                                <button
                                  type="button"
                                  disabled={locked}
                                  onClick={() => mutate(item.id, index, togglePart(instance, participantId))}
                                  className={`flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-bold transition-colors disabled:opacity-40 ${
                                    mine > 0
                                      ? 'bg-primary text-on-primary'
                                      : 'bg-surface text-ink'
                                  }`}
                                >
                                  {mine > 0 && <Check className="h-4 w-4" aria-hidden="true" />}
                                  {t.assign.takeWhole}
                                </button>
                              )}

                              {instance.totalParts > 1 && (
                                <span className="flex min-h-11 flex-1 items-center px-1 text-sm font-semibold text-muted">
                                  {t.assign.yourParts(mine, instance.totalParts)}
                                </span>
                              )}

                              {instance.totalParts === 1 ? (
                                <button
                                  type="button"
                                  onClick={() => { setCustomParts(''); setSplitting({ itemId: item.id, index }); }}
                                  className="flex min-h-11 items-center gap-1.5 rounded-full bg-surface px-4 text-sm font-bold text-ink"
                                >
                                  <Split className="h-4 w-4" aria-hidden="true" />
                                  {t.assign.splitUnit}
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => { setCustomParts(''); setSplitting({ itemId: item.id, index }); }}
                                    aria-label={t.assign.changeParts}
                                    className="flex min-h-11 items-center gap-1.5 rounded-full bg-surface px-3.5 text-sm font-bold text-ink"
                                  >
                                    <Split className="h-4 w-4" aria-hidden="true" />
                                    {t.assign.change}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      // Quedarselo entero borra lo de los demas: se pregunta antes.
                                      if (others.length > 0) setTaking({ itemId: item.id, index, names: others.join(', ') });
                                      else takeWhole({ itemId: item.id, index });
                                    }}
                                    className="flex min-h-11 items-center rounded-full bg-surface px-3.5 text-sm font-bold text-ink"
                                  >
                                    {t.assign.takeWhole}
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={taking !== null}
        title={t.assign.takeWholeTitle}
        description={taking ? t.assign.takeWholeBody(taking.names, participant.name) : undefined}
        confirmLabel={t.assign.takeWholeConfirm}
        destructive
        onConfirm={() => { if (taking) takeWhole(taking); setTaking(null); }}
        onCancel={() => setTaking(null)}
      />

      {/* Selector de en cuántas partes se divide una unidad. */}
      <AnimatePresence>
        {splitting && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-sm sm:items-center"
            onClick={() => setSplitting(null)}
          >
            <motion.div
              initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-hero bg-surface p-6"
            >
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-lg font-bold">{t.assign.howManyParts}</h3>
                <button type="button" onClick={() => setSplitting(null)} aria-label={t.common.close} className="p-1 text-faint">
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {SPLIT_OPTIONS.map((parts) => (
                  <button
                    key={parts}
                    type="button"
                    disabled={parts < minParts}
                    aria-pressed={splitTarget?.totalParts === parts}
                    onClick={() => applySplit(parts)}
                    className={`aspect-square rounded-full text-lg font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
                      splitTarget?.totalParts === parts ? 'bg-primary text-on-primary' : 'bg-other'
                    }`}
                  >
                    {parts}
                  </button>
                ))}

                {/* Quinta casilla: en vez de un numero fijo mas, el campo
                    libre. Asi el atajo cubre lo habitual sin cerrar la puerta
                    a repartos poco corrientes. */}
                <input
                  type="number"
                  inputMode="numeric"
                  min={minParts}
                  max={MAX_PARTS}
                  value={customParts}
                  onChange={(e) => setCustomParts(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applySplit(Number(customParts));
                  }}
                  placeholder="…"
                  aria-label={t.assign.customParts}
                  className="aspect-square w-full rounded-full border-[1.5px] border-dashed border-ghost bg-transparent text-center text-lg font-bold focus:border-primary focus:outline-none"
                />
              </div>

              {splitTarget && otherHolders(splitTarget).length > 0 && (
                <p className="mt-3 text-sm text-muted">
                  {t.assign.othersKeep(otherHolders(splitTarget).join(', '))}
                </p>
              )}

              <Button
                fullWidth
                className="mt-3"
                disabled={!isValidParts(customParts)}
                onClick={() => applySplit(Number(customParts))}
              >
                {isValidParts(customParts)
                  ? t.assign.splitInto(Number(customParts))
                  : t.assign.customParts}
              </Button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Barra flotante: cuanto le toca a quien elige y guardar. */}
      <div className="fixed inset-x-0 bottom-0 z-40 px-4" style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}>
        <div className="mx-auto flex max-w-xl items-center gap-3 rounded-full bg-primary py-2 pl-6 pr-2 text-on-primary shadow-[0_12px_30px_-10px_rgba(0,0,0,0.35)]">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium opacity-60">{t.assign.yourShare}</p>
            <p className="text-2xl font-black tracking-[-0.02em] tabular-nums">{formatEuros(myTotal)}</p>
          </div>
          <button
            type="button"
            onClick={() => onSave(itemStates)}
            className="min-h-12 rounded-full bg-canvas px-6 text-base font-bold text-ink transition-opacity hover:opacity-90"
          >
            {t.assign.saveSelection}
          </button>
        </div>
      </div>
    </div>
  );
};
