import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, Check, Pencil, Plus, ShieldCheck, Split } from 'lucide-react';
import { Avatar } from './Avatar';
import { Button } from './Button';
import { PartPicker } from './PartPicker';
import { useLanguage } from '../contexts/LanguageContext';
import { formatEuros } from '../ocr/money';

const STEPS = ['scan', 'review', 'people', 'pick', 'split'] as const;
export type GuideStep = (typeof STEPS)[number];

interface OnboardingViewProps {
  onDone: () => void;
  initialStep?: GuideStep;
  /** Abierta desde el boton de ayuda: se cierra en vez de saltarse. */
  asHelp?: boolean;
}

/** Desplazamiento minimo, en px, para contar como pasar de pagina. */
const SWIPE = 60;

/**
 * Guia de uso: la primera vez y desde el boton de ayuda.
 *
 * Cada paso enseña la pantalla de verdad en pequeño, con las mismas piezas.
 * Los dos ultimos se pueden tocar, porque elegir y dividir se entiende antes
 * probandolo que leyendolo.
 */
export const OnboardingView: React.FC<OnboardingViewProps> = ({ onDone, initialStep = 'scan', asHelp = false }) => {
  const { t } = useLanguage();
  const [step, setStep] = useState(STEPS.indexOf(initialStep));
  const touch = useRef<{ x: number; y: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // El foco entra al abrir y vuelve a donde estaba al cerrar.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus();
    return () => before?.focus?.();
  }, []);

  const content: Record<GuideStep, { title: string; body: string; demo: React.ReactNode }> = {
    scan: { title: t.onboarding.scanTitle, body: t.onboarding.scanBody, demo: <ScanDemo /> },
    review: { title: t.onboarding.reviewTitle, body: t.onboarding.reviewBody, demo: <ReviewDemo /> },
    people: { title: t.onboarding.peopleTitle, body: t.onboarding.peopleBody, demo: <PeopleDemo /> },
    pick: { title: t.onboarding.pickTitle, body: t.onboarding.pickBody, demo: <PickDemo /> },
    split: { title: t.onboarding.splitTitle, body: t.onboarding.splitBody, demo: <SplitDemo /> },
  };

  const id = STEPS[step]!;
  const current = content[id];
  const last = step === STEPS.length - 1;
  const go = (delta: number) => setStep((s) => Math.max(0, Math.min(STEPS.length - 1, s + delta)));

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={t.onboarding.label}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onDone();
        else if (e.key === 'ArrowRight') go(1);
        else if (e.key === 'ArrowLeft') go(-1);
      }}
      onTouchStart={(e) => { touch.current = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY }; }}
      onTouchEnd={(e) => {
        if (!touch.current) return;
        const dx = e.changedTouches[0]!.clientX - touch.current.x;
        const dy = e.changedTouches[0]!.clientY - touch.current.y;
        touch.current = null;
        if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
      }}
      className="fixed inset-0 z-[60] overflow-y-auto overflow-x-hidden overscroll-contain bg-canvas focus:outline-none"
    >
      <div
        className="mx-auto flex min-h-full w-full max-w-md flex-col px-6"
        style={{
          paddingTop: 'max(1rem, env(safe-area-inset-top))',
          paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))',
        }}
      >
        <div className="flex h-12 shrink-0 items-center justify-between">
          <p className="text-sm font-medium text-muted" aria-live="polite">
            {t.onboarding.step(step + 1, STEPS.length)}
          </p>
          <button
            type="button"
            onClick={onDone}
            className="-mr-3 min-h-11 rounded-full px-3 text-[15px] font-bold text-ink"
          >
            {asHelp ? t.common.close : t.onboarding.skip}
          </button>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="flex flex-1 flex-col py-4"
          >
            <div className="flex flex-1 items-center justify-center">
              <div className="w-full">{current.demo}</div>
            </div>
            <h2 className="mt-7 text-[28px] font-black leading-8 tracking-[-0.02em]">{current.title}</h2>
            <p className="mt-2.5 min-h-[4.5rem] text-base leading-6 text-muted">{current.body}</p>
          </motion.div>
        </AnimatePresence>

        <div className="shrink-0">
          <div className="mb-5 flex gap-1.5" aria-hidden="true">
            {STEPS.map((s, i) => (
              <span key={s} className={`h-1 flex-1 rounded-full transition-colors ${i <= step ? 'bg-primary' : 'bg-ghost'}`} />
            ))}
          </div>
          <div className="flex gap-2.5">
            {step > 0 && (
              <Button variant="secondary" className="min-h-14 w-14 shrink-0 !px-0" onClick={() => go(-1)} aria-label={t.common.back}>
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </Button>
            )}
            <Button className="min-h-14 flex-1 text-[17px]" onClick={() => (last ? onDone() : go(1))}>
              {last ? (asHelp ? t.common.done : t.onboarding.start) : t.common.next}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

/** Articulos de ejemplo, los mismos en todos los pasos: 3,00 + 9,00 + 12,00. */
const PRICES = { beer: 3, omelette: 9, croquettes: 12 };

const TryIt: React.FC = () => {
  const { t } = useLanguage();
  return <p className="mb-3 text-center text-sm font-medium text-muted">{t.onboarding.tryIt}</p>;
};

/** El ticket encuadrado, como en la pantalla de recorte. */
const ScanDemo: React.FC = () => {
  const { t } = useLanguage();
  const lines = [
    [t.onboarding.demoBeer, PRICES.beer],
    [t.onboarding.demoOmelette, PRICES.omelette],
    [t.onboarding.demoCroquettes, PRICES.croquettes],
  ] as const;
  const corner = 'absolute h-7 w-7 border-primary';

  return (
    <div aria-hidden="true">
      <div className="relative mx-auto w-60 p-5">
        <span className={`${corner} left-0 top-0 rounded-tl-2xl border-l-4 border-t-4`} />
        <span className={`${corner} right-0 top-0 rounded-tr-2xl border-r-4 border-t-4`} />
        <span className={`${corner} bottom-0 left-0 rounded-bl-2xl border-b-4 border-l-4`} />
        <span className={`${corner} bottom-0 right-0 rounded-br-2xl border-b-4 border-r-4`} />
        <div className="rounded-xl bg-surface px-4 py-5 text-sm">
          <p className="mb-4 text-center font-bold">{t.onboarding.demoPlace}</p>
          {lines.map(([name, price]) => (
            <p key={name} className="flex justify-between py-1 text-muted">
              <span>{name}</span><span>{formatEuros(price)}</span>
            </p>
          ))}
          <p className="mt-3 flex justify-between border-t border-dashed border-ghost pt-3 font-black">
            <span>{t.split.total}</span><span>{formatEuros(24)}</span>
          </p>
        </div>
      </div>
      <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-xs text-muted">
        <ShieldCheck className="h-4 w-4 shrink-0" />
        {t.onboarding.privacy}
      </p>
    </div>
  );
};

const ReviewDemo: React.FC = () => {
  const { t } = useLanguage();
  const row = 'flex items-center justify-between py-3.5 [&+&]:border-t [&+&]:border-line';
  return (
    <div aria-hidden="true">
      <div className="mb-3 flex items-center gap-2 rounded-full bg-ok-bg px-5 py-3 text-sm font-bold text-ok">
        <Check className="h-4 w-4 shrink-0" />
        {t.review.verdictBalanced}
      </div>
      <div className="rounded-card bg-surface px-5 py-1">
        <p className={row}><b>{t.onboarding.demoBeer}</b><span>{formatEuros(PRICES.beer)}</span></p>
        <p className={row}>
          <b>{t.onboarding.demoOmelette}</b>
          <span className="flex items-center gap-2 rounded-full bg-canvas px-3 py-1.5 font-bold ring-2 ring-primary">
            {formatEuros(PRICES.omelette)}<Pencil className="h-3.5 w-3.5" />
          </span>
        </p>
        <p className={row}><b>{t.onboarding.demoCroquettes}</b><span>{formatEuros(PRICES.croquettes)}</span></p>
      </div>
    </div>
  );
};

const PeopleDemo: React.FC = () => {
  const { t } = useLanguage();
  return (
    <div aria-hidden="true">
      <div className="rounded-card bg-surface px-4 py-1">
        {['Ana', 'Luis', 'Marta'].map((name, i) => (
          <div key={name} className="flex items-center gap-3 py-3 [&+&]:border-t [&+&]:border-line">
            <Avatar name={name} />
            <span className="flex-1 font-bold">{name}</span>
            <span className={`flex h-10 w-11 items-center justify-center rounded-full ${i === 0 ? 'bg-primary text-on-primary' : 'bg-other text-ink'}`}>
              <Pencil className="h-3.5 w-3.5" />
            </span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <span className="flex min-h-12 flex-1 items-center rounded-full border-[1.5px] border-line bg-surface px-5 text-faint">
          {t.split.personName}
        </span>
        <span className="flex h-12 w-14 items-center justify-center rounded-full bg-primary text-on-primary">
          <Plus className="h-5 w-5" />
        </span>
      </div>
    </div>
  );
};

/** Barra de lo que le toca, igual que la de la pantalla de elegir. */
const Dock: React.FC<{ amount: number }> = ({ amount }) => {
  const { t } = useLanguage();
  return (
    <div className="mt-3 flex items-center justify-between rounded-full bg-primary px-6 py-3 text-on-primary">
      <span className="text-sm font-medium opacity-60">{t.assign.yourShare}</span>
      <span className="text-xl font-black tabular-nums">{formatEuros(amount)}</span>
    </div>
  );
};

const PickDemo: React.FC = () => {
  const { t } = useLanguage();
  const [picked, setPicked] = useState({ beer: true, omelette: false });
  const items = [
    { id: 'beer', name: t.onboarding.demoBeer },
    { id: 'omelette', name: t.onboarding.demoOmelette },
  ] as const;

  return (
    <div>
      <TryIt />
      <div className="rounded-card bg-surface px-5 py-1">
        {items.map(({ id, name }) => (
          <div key={id} className="flex items-center gap-3 py-3.5 [&+&]:border-t [&+&]:border-line">
            <div className="flex-1">
              <p className="font-bold">{name}</p>
              <p className="text-sm text-muted">{formatEuros(PRICES[id])}</p>
            </div>
            <button
              type="button"
              aria-pressed={picked[id]}
              aria-label={`${t.assign.takeWhole}: ${name}`}
              onClick={() => setPicked((p) => ({ ...p, [id]: !p[id] }))}
              className={`flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-bold transition-colors ${
                picked[id] ? 'bg-primary text-on-primary' : 'bg-canvas text-ink'
              }`}
            >
              {picked[id] && <Check className="h-4 w-4" aria-hidden="true" />}
              {t.assign.takeWhole}
            </button>
          </div>
        ))}
      </div>
      <Dock amount={(picked.beer ? PRICES.beer : 0) + (picked.omelette ? PRICES.omelette : 0)} />
    </div>
  );
};

const SplitDemo: React.FC = () => {
  const { t } = useLanguage();
  const [total, setTotal] = useState(4);
  const [mine, setMine] = useState<number[]>([1]);

  return (
    <div>
      <TryIt />
      <div className="rounded-card bg-surface p-5">
        <div className="mb-3 flex items-baseline justify-between">
          <p className="font-bold">
            {t.onboarding.demoCroquettes}
            <span className="ml-1.5 text-sm font-normal text-muted">· {t.assign.inParts(total)}</span>
          </p>
          <span className="font-bold tabular-nums">{formatEuros(PRICES.croquettes)}</span>
        </div>
        <PartPicker total={total} others={1} mine={mine} onChange={setMine} />
        <p className="mt-2.5 text-sm text-muted">{t.onboarding.demoTaken}</p>

        <div className="mt-4 border-t border-line pt-4">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <Split className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t.onboarding.splitChange}
          </p>
          <div className="mt-3 flex gap-2">
            {[2, 3, 4, 5].map((parts) => (
              <button
                key={parts}
                type="button"
                aria-label={t.assign.splitInto(parts)}
                aria-pressed={parts === total}
                onClick={() => { setTotal(parts); setMine((m) => m.filter((slot) => slot < parts)); }}
                className={`h-11 flex-1 rounded-full font-bold transition-colors ${parts === total ? 'bg-primary text-on-primary' : 'bg-other text-ink'}`}
              >
                {parts}
              </button>
            ))}
          </div>
        </div>
      </div>
      <Dock amount={(PRICES.croquettes / total) * mine.length} />
    </div>
  );
};
