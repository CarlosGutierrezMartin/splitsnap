import React, { useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';

/**
 * Lee lo que alguien teclea en un campo de cantidad o de precio.
 *
 * Acepta coma o punto como separador decimal, porque el teclado de un movil
 * en español pone la coma y el de uno en inglés el punto, y la persona no
 * deberia tener que pensar en ello. Si aparecen los dos ("1.234,50"), el
 * ultimo es el decimal y el otro se toma como separador de miles.
 *
 * Devuelve null mientras el texto no sea un numero completo: un campo a medio
 * escribir ("", "3,") no debe tocar el valor guardado.
 */
export function parseNumberInput(raw: string, integer = false): number | null {
  const text = raw.replace(/[\s€]/g, '');
  if (integer) return /^\d+$/.test(text) ? Number(text) : null;

  const lastSeparator = Math.max(text.lastIndexOf(','), text.lastIndexOf('.'));
  const normalized = lastSeparator < 0
    ? text
    : `${text.slice(0, lastSeparator).replace(/[.,]/g, '')}.${text.slice(lastSeparator + 1)}`;
  if (!/^\d*\.?\d+$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100) / 100;
}

interface NumberFieldProps {
  value: number;
  onCommit: (value: number) => void;
  /** Cantidades: solo enteros. Precios: con decimales. */
  integer?: boolean;
  min?: number;
  max?: number;
  className?: string;
}

/**
 * Campo numerico que deja escribir.
 *
 * Un `<input type="number">` controlado directamente por el valor numerico
 * hace imposible corregir un precio: al borrar, el campo vuelve a 0 o a 1 y
 * lo siguiente que tecleas se pega detras ("12" en vez de "2"); y con la coma
 * española el navegador da el texto por invalido y lo vacia. Aqui se guarda
 * lo que se teclea tal cual mientras el campo tiene el foco, se aplica cada
 * vez que forma un numero valido, y al salir se muestra el valor ya limpio.
 */
export const NumberField: React.FC<NumberFieldProps> = ({
  value, onCommit, integer = false, min = 0, max = Infinity, className,
}) => {
  const { language } = useLanguage();
  const [draft, setDraft] = useState<string | null>(null);

  const format = (n: number): string => {
    if (integer) return String(n);
    const fixed = n.toFixed(2);
    return language === 'es' ? fixed.replace('.', ',') : fixed;
  };

  return (
    <input
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      autoComplete="off"
      value={draft ?? format(value)}
      onFocus={(e) => {
        setDraft(format(value));
        // Seleccionar todo al entrar: lo normal es reescribir el numero
        // entero, no editar un digito suelto.
        e.currentTarget.select();
      }}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        const parsed = parseNumberInput(text, integer);
        if (parsed === null || parsed < min) return;
        onCommit(Math.min(max, parsed));
      }}
      onBlur={() => setDraft(null)}
      className={className}
    />
  );
};
