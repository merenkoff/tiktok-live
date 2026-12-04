// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Прив'язати до товару» (ЕФ4, §6.3): a claim the chat made without a code the
// store knows — the host finds the product, then taps the size. The server
// holds it then, or queues it when the size is gone, exactly as a claim with
// the right code would have been.

import { useState } from 'react';
import { ProductSearch } from './ProductSearch';
import { SizeChips } from './SizeChips';
import { deskApi, deskError } from '../lib/deskApi';
import type { LiveClaim, LiveFrame } from '../types';

export function BindProduct({
  claim,
  busy,
  onChoose,
}: {
  claim: LiveClaim;
  busy: boolean;
  onChoose: (claimId: number, variantId: number) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [frame, setFrame] = useState<LiveFrame | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-9 items-center rounded-sq bg-sq-blue/10 px-3 text-sm font-semibold text-sq-blue hover:bg-sq-blue/15"
        data-testid="bind-open"
      >
        Прив’язати до товару
      </button>
    );
  }

  return (
    <div className="space-y-2" data-testid="bind-product">
      {frame ? (
        <>
          <p className="text-sm text-sq-secondary">
            <b className="text-sq-heading">{frame.code ?? frame.product.name}</b> — який розмір?{' '}
            <button type="button" onClick={() => setFrame(null)} className="font-medium text-sq-blue hover:underline">
              Інший товар
            </button>
          </p>
          <SizeChips
            variants={frame.variants}
            disabled={busy}
            onPick={(id) =>
              void onChoose(claim.id, id).then((failed) => {
                if (failed) setError(failed);
              })
            }
          />
        </>
      ) : (
        <ProductSearch
          initial={claim.code ?? ''}
          autoFocus
          onPick={(item, code) => {
            setError(null);
            deskApi
              .frame(item.product_id, code)
              .then(setFrame)
              .catch((e) => setError(deskError(e, 'Не вдалося прочитати розміри.')));
          }}
        />
      )}
      {error && <p className="text-sm text-sq-danger">{error}</p>}
      <button type="button" onClick={() => setOpen(false)} className="text-sm font-medium text-sq-secondary hover:text-sq-heading">
        Закрити
      </button>
    </div>
  );
}
