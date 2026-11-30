// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { ReactNode } from 'react';

export type PillTone = 'ok' | 'warn' | 'danger' | 'info' | 'neutral';

const DOT: Record<PillTone, string | null> = {
  ok: 'bg-sq-success',
  warn: 'bg-sq-warning',
  danger: 'bg-sq-danger',
  info: 'bg-sq-blue',
  neutral: null,
};

/**
 * A state in a word: the text stays dark on grey — readable on a cheap laptop
 * panel — and only the dot carries the colour, so a table of them never
 * becomes a wall of red and green.
 */
export function Pill({
  tone = 'neutral',
  title,
  wrap = false,
  children,
}: {
  tone?: PillTone;
  title?: string;
  /**
   * A sentence rather than a word («12 замовлень за тиждень · вчасно 83 %»):
   * it may break onto a second line instead of pushing a phone's page sideways.
   */
  wrap?: boolean;
  children: ReactNode;
}) {
  const dot = DOT[tone];
  return (
    <span
      title={title}
      data-tone={tone}
      className={`inline-flex items-center gap-1.5 bg-sq-empty px-2 py-0.5 text-[13px] font-medium text-sq-text ${
        wrap ? 'max-w-full rounded-xl' : 'rounded-full whitespace-nowrap'
      }`}
    >
      {dot && <i aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />}
      {children}
    </span>
  );
}
