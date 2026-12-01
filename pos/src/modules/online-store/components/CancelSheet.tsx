// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Скасувати замовлення»: asked once, with an optional reason that stays in
// the order's history. Cancelling puts the goods back on sale at once.

import { useState } from 'react';
import { Sheet } from './Sheet';
import { cancelOrder } from '../lib/ordersApi';
import { serverMessage } from '../lib/hostPlatform';
import type { OnlineOrder } from '../lib/types';

const REASONS = ['Покупець передумав', 'Не відповідає на дзвінки', 'Товару немає в наявності'];

interface Props {
  order: OnlineOrder;
  onClose: () => void;
  onCancelled: (order: OnlineOrder) => void;
}

export function CancelSheet({ order, onClose, onCancelled }: Props) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      onCancelled(await cancelOrder(order.id, reason.trim()));
    } catch (e) {
      setError(serverMessage(e, 'Не вдалося скасувати замовлення.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={`Скасувати ${order.number_text}?`} onClose={busy ? () => undefined : onClose} testId="online-order-cancel">
      <p className="text-[14px] text-sq-secondary mb-3">Товар одразу повернеться в продаж на касі й на сайті.</p>
      <div className="flex flex-wrap gap-2 mb-3">
        {REASONS.map((r) => (
          <button key={r} type="button" className="sq-btn-quiet min-h-[40px]" onClick={() => setReason(r)}>
            {r}
          </button>
        ))}
      </div>
      <label className="block">
        <span className="block text-[13px] text-sq-muted mb-1">Причина (необовʼязково)</span>
        <input className="sq-input w-full" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
          {error}
        </p>
      )}
      <div className="mt-5 flex gap-2">
        <button type="button" className="sq-btn-quiet flex-1 justify-center min-h-[48px]" onClick={onClose} disabled={busy}>
          Не скасовувати
        </button>
        <button type="button" className="pos-btn-primary flex-1 min-h-[48px] rounded-xl" onClick={() => void cancel()} disabled={busy}>
          {busy ? 'Скасовуємо…' : 'Скасувати'}
        </button>
      </div>
    </Sheet>
  );
}
