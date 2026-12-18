import React from 'react';

/**
 * Marca de Splitn: un ticket partido en dos mitades.
 *
 * La mitad izquierda va en tinta y la derecha en gris, igual que en el
 * reparto (lo tuyo en tinta, lo de los demas en gris). Los colores salen de
 * los tokens, asi que en modo oscuro se invierte sola.
 */

const LEFT = 'M12 14a8 8 0 0 1 8-8h17v70l-5.5-5-6 5-6-5-5 5-2.5-2.3Z';
const RIGHT = 'M47 6h17a8 8 0 0 1 8 8v59.7l-2.5 2.3-5-5-6 5-6-5-5.5 5Z';

export const LogoMark: React.FC<{ size?: number; className?: string }> = ({ size = 32, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 84 84"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path d={LEFT} className="fill-ink" />
    <path d={RIGHT} className="fill-mark" />
  </svg>
);

/** Marca y nombre juntos, para la cabecera y la presentacion. */
export const Logo: React.FC<{ size?: number; className?: string }> = ({ size = 32, className = '' }) => (
  <span className={`inline-flex items-center gap-2 ${className}`}>
    <LogoMark size={size} />
    <span
      className="font-black leading-none tracking-[-0.04em] text-ink"
      style={{ fontSize: size * 0.9 }}
    >
      Splitn
    </span>
  </span>
);
