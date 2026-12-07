// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { useMenuOnly } from '../lib/menuOnly';
import type { ArchivedVariant } from '../lib/archivedVariants';
import { stockText } from '../lib/weighedUnit';

/**
 * The card's variants in the archive, folded under the live ones: what each
 * still holds (article, barcode, stock) and «Повернути». Drawn only when there
 * is one — a card that never archived a size looks as it did.
 */
export function ArchivedVariants({
  variants,
  weighedUnits = [],
  onRestore,
}: {
  variants: ArchivedVariant[];
  weighedUnits?: readonly string[];
  /** Brings one back; the page writes it and re-reads the card. */
  onRestore: (id: number) => Promise<void>;
}) {
  // The marketer is sent no stock (track МР) and is shown no article or barcode
  // either (МР5, as in `VariantsTable`): those are the till's and the
  // storeroom's codes, not anything a guest reads.
  const stock = !useMenuOnly();
  const codes = stock;
  const [busy, setBusy] = useState<number | null>(null);
  if (variants.length === 0) return null;
  return (
    <details className="rounded-card bg-sq-sidebar px-4 py-3" data-testid="archived-variants">
      <summary className="cursor-pointer select-none text-[15px] text-sq-secondary">
        Архівні варіанти ({variants.length})
      </summary>
      <p className="mt-2 text-[13px] text-sq-muted">
        {codes
          ? 'Не продаються й не показуються на касі, але тримають свій артикул і штрихкод — новий варіант з тим самим кодом не створити. Поверніть варіант, щоб знову продавати.'
          : 'Не продаються й не показуються на касі. Поверніть варіант, щоб знову продавати.'}
      </p>
      <ul className="mt-2 divide-y divide-sq-divider">
        {variants.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2" data-testid={`archived-variant-${v.id}`}>
            <span className="flex-1 min-w-[8rem] text-[15px] text-sq-text">{v.label}</span>
            {codes && (
              <span className="text-[13px] text-sq-secondary">
                {v.sku ? `арт. ${v.sku}` : 'без артикула'}
                {v.barcode ? ` · ${v.barcode}` : ''}
                {stock && v.quantity !== 0 ? ` · залишок ${stockText(v.quantity, v.unit, weighedUnits.includes(v.unit))}` : ''}
              </span>
            )}
            <button
              type="button"
              className="sq-btn-quiet !min-h-9"
              disabled={busy !== null}
              onClick={async () => {
                setBusy(v.id);
                try {
                  await onRestore(v.id);
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === v.id ? 'Повертаємо…' : 'Повернути'}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
