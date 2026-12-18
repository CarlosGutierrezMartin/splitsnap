import React, { useMemo } from 'react';

interface AvatarProps {
  name: string;
  /** Se conserva por compatibilidad: el avatar ya no lleva color propio. */
  colorSeed?: number;
  /** Quien esta reclamando ahora: va en tinta en vez de gris. */
  active?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZES = {
  // xs es el de la pila solapada del historial, donde solo hace falta
  // reconocer de un vistazo cuanta gente hay en cada ticket.
  xs: 'w-[26px] h-[26px] text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-lg',
};

/**
 * Inicial en un circulo, sin color por persona: se distingue a la gente por
 * su nombre, y el color se reserva para lo que significa algo. "active"
 * marca a quien esta reclamando ahora (en tinta); el resto va en gris.
 */
export const Avatar: React.FC<AvatarProps> = ({ name, size = 'md', active = false, className = '' }) => {
  const initials = useMemo(() => {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    return parts.slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();
  }, [name]);

  return (
    <div
      aria-hidden="true"
      className={`${SIZES[size]} shrink-0 rounded-full ${active ? 'bg-primary text-on-primary' : 'bg-other text-other-ink'} flex select-none items-center justify-center font-bold ${className}`}
    >
      {initials}
    </div>
  );
};
