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
export function Pill({ tone = 'neutral', title, children }: { tone?: PillTone; title?: string; children: ReactNode }) {
  const dot = DOT[tone];
  return (
    <span
      title={title}
      data-tone={tone}
      className="inline-flex items-center gap-1.5 rounded-full bg-sq-empty px-2 py-0.5 text-[13px] font-medium text-sq-text whitespace-nowrap"
    >
      {dot && <i aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />}
      {children}
    </span>
  );
}
