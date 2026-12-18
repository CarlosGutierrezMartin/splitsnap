import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Share2, SplitSquareHorizontal, UserMinus, Check, Pencil } from 'lucide-react';
import { Button } from './Button';
import { Avatar } from './Avatar';
import { useLanguage } from '../contexts/LanguageContext';
import { formatEuros } from '../ocr/money';
import { computeTotals, splitRemainderEvenly } from '../lib/split';
import type { ItemInstance, Receipt } from '../types';

interface SplitViewProps {
  receipt: Receipt;
  onAddParticipant: (name: string) => void;
  onRemoveParticipant: (participantId: string) => void;
  onAssign: (participantId: string) => void;
  onUpdateItemStates: (itemStates: Record<string, ItemInstance[]>) => void;
  onShare: () => void;
}

/** Panel principal del reparto: quién paga qué y cuánto falta por asignar. */
export const SplitView: React.FC<SplitViewProps> = ({
  receipt, onAddParticipant, onRemoveParticipant, onAssign, onUpdateItemStates, onShare,
}) => {
  const { t, language } = useLanguage();
  const [newName, setNewName] = useState('');

  const totals = useMemo(() => computeTotals(receipt), [receipt]);
  const fullyAssigned = totals.remaining <= 0.01 && totals.bill > 0;

  const submitName = () => {
    const name = newName.trim();
    if (!name) return;
    onAddParticipant(name);
    setNewName('');
  };

  return (
    <div className="mx-auto w-full max-w-xl px-4 pb-36 pt-6 animate-fade-in">
      {/* Cabecera sin tarjeta: la cifra manda y la barra cuenta cuanto queda.
          Tinta = repartido, coral = lo que falta. */}
      <section className="mb-8 px-2">
        <p className="text-[15px] font-medium text-muted">{t.split.total}</p>
        <p className="mt-1 text-5xl font-black tracking-[-0.03em] tabular-nums">{formatEuros(totals.bill)}</p>
        <div
          className="mt-5 flex h-2 gap-[3px]"
          role="progressbar"
          aria-valuenow={Math.round(totals.progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={t.split.assigned}
        >
          <motion.div
            className="h-full rounded-full bg-primary"
            animate={{ width: `${totals.progress}%` }}
            transition={{ type: 'spring', stiffness: 120, damping: 20 }}
          />
          {!fullyAssigned && <div className="h-full flex-1 rounded-full bg-warn/30" />}
        </div>
        <div className="mt-3 flex justify-between text-sm font-medium">
          {fullyAssigned ? (
            <span className="flex items-center gap-1.5 text-ok">
              <Check className="h-4 w-4" aria-hidden="true" />
              {t.split.allAssigned}
            </span>
          ) : (
            <>
              <span className="text-muted">{t.split.assigned}: <b className="text-ink">{formatEuros(totals.claimed)}</b></span>
              <span className="text-warn"><b>{formatEuros(Math.max(0, totals.remaining))}</b> {t.split.unassigned.toLowerCase()}</span>
            </>
          )}
        </div>
      </section>

      <div className="mb-3 flex items-baseline justify-between px-2">
        <h3 className="text-lg font-bold">{t.split.people}</h3>
        <span className="text-sm text-muted">
          {t.split.perPerson(receipt.participants.length)}
        </span>
      </div>

      {receipt.participants.length === 0 && (
        <div className="mb-4 rounded-card border-[1.5px] border-dashed border-ghost p-8 text-center">
          <p className="font-semibold">{t.split.noPeople}</p>
          <p className="mt-1 text-sm text-muted">{t.split.noPeopleHint}</p>
        </div>
      )}

      <ul className={`mb-4 rounded-card bg-surface px-4 ${receipt.participants.length === 0 ? 'hidden' : 'py-1'}`}>
        <AnimatePresence initial={false}>
          {receipt.participants.map((participant) => (
            <motion.li
              key={participant.id}
              layout
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, height: 0 }}
              className="flex items-center gap-3 py-3.5 [&+&]:border-t [&+&]:border-line"
            >
              <Avatar name={participant.name} colorSeed={participant.colorSeed} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{participant.name}</p>
                <p className="text-xs text-muted">
                  {t.home.items(Math.round((totals.unitsPerParticipant[participant.id] ?? 0) * 100) / 100)
                    .replace(/(\d)\.(\d)/, language === 'es' ? '$1,$2' : '$1.$2')}
                </p>
              </div>
              <span className="text-[17px] font-bold tabular-nums">{formatEuros(totals.perParticipant[participant.id] ?? 0)}</span>
              <button
                type="button"
                onClick={() => onAssign(participant.id)}
                aria-label={`${t.split.assignItems}: ${participant.name}`}
                className="flex h-10 items-center gap-1 rounded-full bg-other px-3.5 text-sm font-bold text-ink transition-colors hover:bg-ghost"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{t.split.assignItems}</span>
              </button>
              <button
                type="button"
                onClick={() => onRemoveParticipant(participant.id)}
                aria-label={`${t.common.delete}: ${participant.name}`}
                className="flex h-10 w-10 items-center justify-center rounded-full text-faint transition-colors hover:bg-warn-bg hover:text-warn"
              >
                <UserMinus className="h-4 w-4" aria-hidden="true" />
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>

      <div className="flex gap-2">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submitName()}
          placeholder={t.split.personName}
          aria-label={t.split.addPerson}
          className="min-h-12 min-w-0 flex-1 rounded-full border-[1.5px] border-line bg-surface px-5 focus:border-primary focus:outline-none"
        />
        <Button onClick={submitName} disabled={!newName.trim()} aria-label={t.split.addPerson}>
          <Plus className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>

      {/* Atajo para el caso mas comun de todos: lo que nadie reclama se
          reparte entre todos a partes iguales. */}
      {receipt.participants.length > 1 && totals.remaining > 0.01 && (
        <button
          type="button"
          onClick={() => onUpdateItemStates(splitRemainderEvenly(receipt))}
          className="mt-4 flex w-full items-center gap-3 rounded-card bg-surface p-4 text-left transition-colors hover:bg-hair"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-other"><SplitSquareHorizontal className="h-5 w-5 text-ink" aria-hidden="true" /></span>
          <span>
            <span className="block font-semibold">{t.split.splitRest}</span>
            <span className="block text-xs text-muted">{t.split.splitRestHint}</span>
          </span>
        </button>
      )}

      {receipt.participants.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 bg-gradient-to-t from-canvas via-canvas/95 to-canvas/0 px-4 pb-6 pt-8" style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}>
          <div className="mx-auto max-w-xl">
            <Button fullWidth className="min-h-14 text-[17px]" onClick={onShare}>
              <Share2 className="h-5 w-5" aria-hidden="true" />
              {t.split.share}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
