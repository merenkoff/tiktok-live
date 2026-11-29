// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'quiet' | 'danger' | 'link' | 'dangerLink';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
}

const BOX: Record<NonNullable<Props['size']>, string> = {
  md: 'min-h-[38px] px-3.5 text-[15px]',
  sm: 'min-h-[30px] px-2.5 text-[13px]',
};
const TEXT: Record<NonNullable<Props['size']>, string> = { md: 'text-[15px]', sm: 'text-[13px]' };

const LOOK: Record<ButtonVariant, string> = {
  primary: 'sq-btn-primary',
  quiet: 'bg-white text-sq-text shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))] hover:bg-sq-sidebar disabled:opacity-50',
  danger: 'bg-sq-danger text-white hover:brightness-95 disabled:opacity-50',
  link: 'text-sq-blue hover:underline disabled:opacity-50',
  dangerLink: 'text-sq-danger hover:underline disabled:opacity-50',
};

/**
 * Every button of the super admin. Five looks instead of the five hand-typed
 * class strings the pages used to carry: the blue one that commits, the white
 * one beside it, the red one that throws something away, and the two that read
 * as a link inside a row.
 */
export function Button({ variant = 'quiet', size = 'md', className = '', type = 'button', ...rest }: Props) {
  const flat = variant === 'link' || variant === 'dangerLink';
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 rounded-sq font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed ${
        flat ? TEXT[size] : BOX[size]
      } ${LOOK[variant]} ${className}`}
      {...rest}
    />
  );
}
