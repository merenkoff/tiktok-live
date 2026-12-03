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
}

export function SizeChips({ variants, onPick, disabled, testId }: SizeChipsProps) {
  const rows = frameRows({ variants });
  if (variants.length === 0) {
    return <p className="text-sm text-sq-muted">У товару немає розмірів у продажу.</p>;
  }
  return (
    <div className="space-y-1.5" data-testid={testId}>
      {rows.map((row) => (
        <div key={row.colour ?? '—'} className="flex flex-wrap items-center gap-1.5">
          {row.colour && <span className="mr-1 text-xs font-medium text-sq-secondary">{row.colour}</span>}
          {row.variants.map((v) => (
            <button
              key={v.id}
              type="button"
              disabled={disabled}
              onClick={() => onPick(v.id)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-sq px-3 text-sm font-semibold ring-1 ring-inset transition-colors disabled:opacity-50 ${
                v.free > 0
                  ? 'bg-white text-sq-heading ring-sq-divider hover:bg-sq-sidebar'
                  : 'bg-sq-empty text-sq-secondary ring-transparent hover:bg-sq-selected'
              }`}
            >
              {cellLabel(v)}
              <span className={`text-xs font-medium ${v.free > 0 ? 'text-sq-success-ink' : 'text-sq-muted'}`}>
                {v.free > 0 ? v.free : 'черга'}
              </span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
