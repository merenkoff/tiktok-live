// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { api } from '@pos/platform';
import { SectionHead } from '@pos/platform/ui';
import { SaleCodeField } from './SaleCodeField';
import {
  addRow,
  codesChanged,
  codesPayload,
  coloursOf,
  rowsFromCodes,
  scopeLabel,
  type CodeRow,
  type CodeVariant,
  type StoredSaleCode,
} from '../lib/saleCodeRows';

interface ServerCode extends StoredSaleCode {
  id: number;
  variant_ids: number[];
}

function errorText(error: unknown): string {
  const data = (error as { response?: { data?: { error?: unknown } } })?.response?.data;
  return typeof data?.error === 'string' ? data.error : 'Не вдалося зберегти коди. Спробуйте ще раз.';
}

/**
 * «Коди продажу» on the product card (track ЕФ, ЕФ1): the short codes the
 * seller says on a broadcast. A code names a SET of the card's variants — by
 * default one per colour (the owner's П1), the buyer writing the size in the
 * comment («A12 98»); the whole model or one variant on demand. Saved by its
 * own button, whole (`PUT /products/:id/sale-codes`), because a code is the
 * card's list, not a field of one variant; the server folds what is typed
 * («а12» → «A12») and refuses a code another card holds, by name.
 */
export function SaleCodesSection({
  productId,
  variants,
  tagIds,
}: {
  productId: number;
  /** The card's saved variants — a new row has no set to name yet. */
  variants: CodeVariant[];
  tagIds: number[];
}) {
  const [stored, setStored] = useState<StoredSaleCode[] | null>(null);
  const [rows, setRows] = useState<CodeRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const live = useMemo(() => variants.filter((v) => v.id > 0), [variants]);

  useEffect(() => {
    let on = true;
    api
      .posRequest<{ codes: ServerCode[] }>('get', `/products/${productId}/sale-codes`)
      .then((answer) => {
        if (!on) return;
        const codes = answer.codes.map(({ code, filter }) => ({ code, filter }));
        setStored(codes);
        setRows(rowsFromCodes(codes, live));
      })
      .catch(() => on && setError('Не вдалося прочитати коди продажу.'));
    return () => {
      on = false;
    };
    // The rows are built once per card; a variant added later is offered by «Додати код для…».
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  const changed = stored !== null && codesChanged(rows, stored, live);
  const colours = coloursOf(live);
  const additions = [
    { value: 'model', label: 'усієї моделі' },
    ...colours.map((c) => ({ value: `colour:${c}`, label: `кольору «${c}»` })),
    ...live.map((v) => ({ value: `variant:${v.id}`, label: `варіанта «${v.label}»` })),
  ].filter((o) => !rows.some((r) => r.key === o.value));

  function add(value: string) {
    const scope =
      value === 'model'
        ? ({ kind: 'model' } as const)
        : value.startsWith('colour:')
          ? ({ kind: 'colour', colour: value.slice('colour:'.length) } as const)
          : ({ kind: 'variant', variantId: Number(value.slice('variant:'.length)) } as const);
    const next = addRow(rows, scope);
    if (next) setRows(next);
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const answer = await api.posRequest<{ codes: ServerCode[] }>('put', `/products/${productId}/sale-codes`, {
        codes: codesPayload(rows, live),
      });
      const codes = answer.codes.map(({ code, filter }) => ({ code, filter }));
      setStored(codes);
      setRows(rowsFromCodes(codes, live));
      setSaved(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3" aria-label="Коди продажу">
      <SectionHead title="Коди продажу (ефір)" count={stored?.filter((c) => c.code).length || undefined} />
      <p className="text-sm text-sq-secondary">
        Код, який ви кажете в ефірі. Покупець пише його в коментарі разом із розміром — «A12 98»; код на колір
        покриває всі розміри цього кольору.
      </p>
      {stored === null && !error ? (
        <p className="text-sm text-sq-muted">Завантаження…</p>
      ) : (
        <>
          <ul className="space-y-3">
            {rows.map((row) => (
              <li key={row.key} className="flex items-end gap-2" data-testid={`sale-code-${row.key}`}>
                <div className="min-w-0 flex-1">
                  <SaleCodeField
                    value={row.code}
                    onChange={(code) => setRows((all) => all.map((r) => (r.key === row.key ? { ...r, code } : r)))}
                    tagIds={tagIds}
                    caption={scopeLabel(row.scope, live)}
                    captionClass="text-sm font-medium text-sq-text"
                  />
                </div>
                <button
                  type="button"
                  className="min-h-9 shrink-0 text-sm text-sq-secondary hover:text-red-600"
                  onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}
                  aria-label={`Прибрати код · ${scopeLabel(row.scope, live)}`}
                >
                  Прибрати
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            {additions.length > 0 && (
              <label className="flex items-center gap-2 text-sm">
                <span className="text-sq-secondary">Додати код для</span>
                <select
                  className="sq-input min-h-9 w-auto"
                  value=""
                  aria-label="Додати код для"
                  onChange={(e) => e.target.value && add(e.target.value)}
                >
                  <option value="">…</option>
                  {additions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className="sq-btn-primary ml-auto min-h-9"
              disabled={!changed || busy}
              onClick={() => void save()}
            >
              {busy ? 'Зберігаю…' : 'Зберегти коди'}
            </button>
          </div>
          {saved && !changed && <p className="text-sm text-green-700" role="status">Коди збережено.</p>}
        </>
      )}
      {error && (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
