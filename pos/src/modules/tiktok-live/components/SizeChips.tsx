// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// The sizes of a frame as buttons — how the desk picks a variant for a claim
// in one tap (ЕФ3): a size that is free says how many, one that is gone says
// «черга», because the server queues a claim for it rather than refusing.

import type { LiveFrameVariant } from '../types';
import { cellLabel, frameRows } from '../lib/deskWords';

interface SizeChipsProps {
  variants: LiveFrameVariant[];
  onPick: (variantId: number) => void;
  disabled?: boolean;
  testId?: string;
  /** The phone's size (ЕФ3-Б): a thumb, not a mouse. */
  large?: boolean;
}

export function SizeChips({ variants, onPick, disabled, testId, large }: SizeChipsProps) {
  const rows = frameRows({ variants });
  if (variants.length === 0) {
    return <p className="text-sm text-sq-muted">У товару немає розмірів у продажу.</p>;
  }
  return (
    <div className="space-y-1.5" data-testid={testId}>
      {rows.map((row) => (
        <div key={row.colour ?? '—'} className={`flex flex-wrap items-center ${large ? 'gap-2' : 'gap-1.5'}`}>
          {row.colour && (
            <span className={`mr-1 font-medium text-sq-secondary ${large ? 'text-sm' : 'text-xs'}`}>{row.colour}</span>
          )}
          {row.variants.map((v) => (
            <button
              key={v.id}
              type="button"
              disabled={disabled}
              onClick={() => onPick(v.id)}
              className={`inline-flex items-center gap-1.5 rounded-sq font-semibold ${
                large ? 'min-h-12 min-w-[64px] justify-center px-4 text-[17px]' : 'min-h-9 px-3 text-sm'
              } ring-1 ring-inset transition-colors disabled:opacity-50 ${
                v.free > 0
                  ? 'bg-white text-sq-heading ring-sq-divider hover:bg-sq-sidebar'
                  : 'bg-sq-empty text-sq-secondary ring-transparent hover:bg-sq-selected'
              }`}
            >
              {cellLabel(v)}
              <span className={`font-medium ${large ? 'text-sm' : 'text-xs'} ${v.free > 0 ? 'text-sq-success-ink' : 'text-sq-muted'}`}>
                {v.free > 0 ? v.free : 'черга'}
              </span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
