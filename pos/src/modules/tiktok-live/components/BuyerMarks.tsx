// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// A buyer's marks (ЕФ8, TechDocs/POS_LIVE_DESK.md §18): «лише після оплати» —
// whatever they write is seen but holds nothing, the goods go to whoever orders
// first; «заблокувати» — their comments hold nothing at all and their open
// claims close. Behind a quiet «Покупець…» so the busy desk does not trip on it;
// blocking asks once more.

import { useState } from 'react';
import { buyerMarkWords } from '../lib/deskWords';
import type { LiveClaimBuyer } from '../types';

export type MarkBuyer = (buyerId: number, marks: { first_paid?: boolean; blocked?: boolean }) => Promise<string | null>;

/** The marks as pills, drawn beside the buyer's name. */
export function BuyerMarkPills({ buyer }: { buyer: LiveClaimBuyer | null }) {
  const words = buyerMarkWords(buyer);
  if (words.length === 0) return null;
  return (
    <>
      {words.map((w) => (
        <span
          key={w}
          className="rounded-full bg-sq-warning/15 px-2 py-0.5 text-xs font-medium text-[#B35F0C]"
          data-testid="buyer-mark"
        >
          {w}
        </span>
      ))}
    </>
  );
}

export function BuyerMarks({
  buyer,
  onMark,
  large = false,
}: {
  buyer: LiveClaimBuyer;
  onMark: MarkBuyer;
  large?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstPaid = buyer.first_paid === true;
  const blocked = buyer.blocked === true;
  const size = large ? 'min-h-11 px-4 text-[15px]' : 'min-h-8 px-3 text-sm';

  async function mark(marks: { first_paid?: boolean; blocked?: boolean }) {
    setBusy(true);
    setError(null);
    const failed = await onMark(buyer.id, marks);
    setBusy(false);
    if (failed) setError(failed);
    else {
      setConfirmBlock(false);
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`font-medium text-sq-secondary hover:text-sq-heading ${large ? 'min-h-11 text-[15px]' : 'text-sm'}`}
        data-testid="buyer-marks-open"
      >
        Покупець…
      </button>
    );
  }

  return (
    <div className="mt-1 space-y-2 rounded-sq bg-sq-sidebar p-3" data-testid="buyer-marks">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || blocked}
          onClick={() => void mark({ first_paid: !firstPaid })}
          className={`rounded-sq bg-white font-semibold text-sq-heading shadow-card disabled:opacity-50 ${size}`}
        >
          {firstPaid ? 'Знову тримати бронь' : 'Лише після оплати'}
        </button>
        {blocked ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void mark({ blocked: false })}
            className={`rounded-sq bg-white font-semibold text-sq-heading shadow-card disabled:opacity-50 ${size}`}
          >
            Розблокувати
          </button>
        ) : confirmBlock ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void mark({ blocked: true })}
              className={`rounded-sq bg-sq-danger font-semibold text-white disabled:opacity-50 ${size}`}
            >
              Так, заблокувати
            </button>
            <button
              type="button"
              onClick={() => setConfirmBlock(false)}
              className={`rounded-sq font-medium text-sq-secondary ${size}`}
            >
              Ні
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmBlock(true)}
            className={`rounded-sq bg-white font-semibold text-sq-danger shadow-card disabled:opacity-50 ${size}`}
          >
            Заблокувати
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setConfirmBlock(false);
          }}
          className={`ml-auto rounded-sq font-medium text-sq-secondary ${size}`}
        >
          Закрити
        </button>
      </div>
      <p className="text-sm text-sq-secondary">
        {confirmBlock
          ? 'Заявки покупця закриються, речі отримає наступний у черзі. Нові коментарі нічого не бронюватимуть.'
          : firstPaid
            ? 'Заявки покупця видно, але річ ні за ким не тримається — дістанеться тому, хто першим оформить.'
            : '«Лише після оплати»: заявки видно, але броні немає — річ дістанеться тому, хто першим оформить.'}
      </p>
      {error && <p className="text-sm text-sq-danger">{error}</p>}
    </div>
  );
}
