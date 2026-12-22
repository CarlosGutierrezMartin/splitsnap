import React from 'react';
import { Check } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

interface PartPickerProps {
  total: number;
  /** Partes de otras personas: ocupan las primeras casillas, bloqueadas. */
  others: number;
  /** Casillas propias. */
  mine: number[];
  onChange: (mine: number[]) => void;
}

/**
 * Casillas de una unidad partida.
 *
 * Cada casilla vale una parte y solo se cambia a si misma: tocar una libre la
 * coge y tocar una propia la suelta, este donde este.
 */
export const PartPicker: React.FC<PartPickerProps> = ({ total, others, mine, onChange }) => {
  const { t } = useLanguage();

  return (
    <div className="flex flex-wrap gap-1.5">
      {Array.from({ length: total }, (_, slot) => {
        const taken = slot < others;
        const isMine = mine.includes(slot);
        return (
          <button
            key={slot}
            type="button"
            disabled={taken}
            onClick={() => onChange(isMine ? mine.filter((s) => s !== slot) : [...mine, slot])}
            aria-label={t.assign.part(slot + 1, total)}
            aria-pressed={isMine}
            className={`flex h-11 min-w-11 flex-1 items-center justify-center rounded-full text-sm font-bold transition-colors disabled:cursor-not-allowed ${
              isMine
                ? 'bg-primary text-on-primary'
                : taken
                  ? 'bg-other text-other-ink'
                  : 'border-[1.5px] border-dashed border-ghost text-faint'
            }`}
          >
            {isMine ? <Check className="h-4 w-4" aria-hidden="true" /> : taken ? '·' : '+'}
          </button>
        );
      })}
    </div>
  );
};
