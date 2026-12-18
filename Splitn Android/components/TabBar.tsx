import React from 'react';
import { Home, Camera, Settings } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

export type Tab = 'home' | 'scan' | 'settings';

interface TabBarProps {
  active: Tab;
  onChange: (tab: Tab) => void;
}

/**
 * Barra inferior de pestañas.
 *
 * Antes la app era una sola columna sin sitios a los que ir: se entraba, se
 * escaneaba y se salia. Las pestañas le dan forma de aplicacion y, sobre
 * todo, un lugar donde vivan los ajustes y el diagnostico.
 */
export const TabBar: React.FC<TabBarProps> = ({ active, onChange }) => {
  const { t } = useLanguage();

  const tabs: Array<{ id: Tab; icon: typeof Home; label: string }> = [
    { id: 'home', icon: Home, label: t.tabs.home },
    { id: 'scan', icon: Camera, label: t.tabs.scan },
    { id: 'settings', icon: Settings, label: t.tabs.settings },
  ];

  return (
    <nav
      aria-label={t.tabs.label}
      className="fixed inset-x-0 bottom-0 z-40 px-4"
      style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
    >
      {/* Barra flotante en pildora: la pestaña activa se marca con un
          relleno gris, no con color. */}
      <ul className="mx-auto flex max-w-sm gap-1 rounded-full bg-surface p-1.5 shadow-[0_10px_30px_-12px_rgba(0,0,0,0.25)] ring-1 ring-line">
        {tabs.map(({ id, icon: Icon, label }) => {
          const current = active === id;
          return (
            <li key={id} className="flex-1">
              <button
                type="button"
                onClick={() => onChange(id)}
                aria-current={current ? 'page' : undefined}
                className={`flex min-h-12 w-full items-center justify-center gap-1.5 rounded-full transition-colors ${
                  current ? 'bg-primary text-on-primary' : 'text-muted hover:text-ink'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                <span className="text-[13px] font-bold">{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};
