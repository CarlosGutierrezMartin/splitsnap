import React from 'react';
import { motion } from 'framer-motion';

interface ButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onAnimationStart' | 'onDragStart' | 'onDragEnd' | 'onDrag'> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  fullWidth?: boolean;
}

const VARIANTS: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-primary text-on-primary hover:opacity-90 focus-visible:ring-primary',
  secondary: 'bg-other text-ink hover:bg-ghost focus-visible:ring-ghost',
  outline: 'border-[1.5px] border-ghost text-ink hover:bg-hair focus-visible:ring-ghost',
  ghost: 'text-ink hover:bg-hair focus-visible:ring-ghost',
  danger: 'bg-warn text-canvas hover:opacity-90 focus-visible:ring-warn',
};

export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'primary',
  fullWidth = false,
  className = '',
  ...props
}) => (
  <motion.button
    whileTap={{ scale: 0.97 }}
    transition={{ type: 'spring', stiffness: 400, damping: 17 }}
    // Pildora de 48px: por encima del minimo tactil de 44px.
    className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 py-3 font-bold transition-[opacity,background-color,border-color] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:ring-offset-canvas ${VARIANTS[variant]} ${fullWidth ? 'w-full' : ''} ${className}`}
    {...props}
  >
    {children}
  </motion.button>
);
