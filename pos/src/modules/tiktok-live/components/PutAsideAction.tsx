// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Відкласти для покупця» beside «Оплатити» — the host's `checkout.Action`
// slot (ЕФ10, TechDocs/POS_LIVE_DESK.md §21.3, Е17). The till's cart becomes
// the buyer's cart: held on the server for the store's «Строк кошика з каси»
// at the price the till shows (Е22), the link sent through Viber; the buyer
// orders it on the site. Nothing is sold here and no money is taken.
//
// Online only: the holds are the server's. The host draws no checkout action
// in an exchange or a pre-order, and a seller whose «Прямий ефір» is closed
// does not get this module's slots at all.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CheckoutActionProps } from '@host/modules/types';
import { money } from '../lib/deskWords';
import { hasDeskApi, useOnline } from '../lib/hostPlatform';
import { planAside, thingsWord } from '../lib/tillCart';
import { PutAsideForm } from './PutAsideForm';
import { Sheet } from './Sheet';

export default function PutAsideAction({ lines, customer, cartDiscount, onCompleted }: CheckoutActionProps) {
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState(false);
  const [busy, setBusy] = useState(false);
  const plan = useMemo(() => planAside(lines, cartDiscount), [lines, cartDiscount]);
  // Read by an answer that lands after the sheet is gone (the slot unmounted
  // with it, the shell navigated): the goods are the buyer's by then, so the
  // till's cart is emptied all the same.
  const openRef = useRef(false);
  const completedRef = useRef(onCompleted);
  useEffect(() => {
    completedRef.current = onCompleted;
  }, [onCompleted]);
  useEffect(
    () => () => {
      openRef.current = false;
    },
    []
  );

  const show = useCallback(() => {
    openRef.current = true;
    setHeld(false);
    setOpen(true);
  }, []);

  // Closing after the goods were put aside IS «готово»: the host empties the
  // cart. Any way out counts, or a backdrop tap would leave goods on the till
  // that are already the buyer's. While the write is on its way the sheet
  // stays: closing under it would leave its answer nowhere to land.
  const close = useCallback(() => {
    if (busy) return;
    openRef.current = false;
    setOpen(false);
    if (held) {
      setHeld(false);
      onCompleted();
    }
  }, [busy, held, onCompleted]);

  const onHeld = useCallback(() => {
    if (openRef.current) setHeld(true);
    else completedRef.current();
  }, []);

  if (!hasDeskApi() || (lines.length === 0 && !open)) return null;

  // A cart is put aside whole: the host empties it afterwards, so a line that
  // cannot go to the site must leave the cart first, or it would be lost.
  const blocked = !online
    ? 'Потрібна мережа'
    : plan.refused.length > 0
      ? `Не відкласти для сайту: ${plan.refused.join('; ')}. Приберіть з кошика або продайте окремо.`
      : null;
  const pieces = plan.lines.reduce((n, l) => n + l.quantity, 0);

  return (
    <>
      <div data-testid="live-aside-action">
        <button
          type="button"
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-white px-4 text-[16px] font-semibold text-sq-text ring-1 ring-sq-divider disabled:opacity-50"
          disabled={blocked != null}
          onClick={show}
        >
          Відкласти для покупця
        </button>
        {blocked && (
          <p className="mt-1 text-[13px] leading-snug text-sq-muted" data-testid="live-aside-hint">
            {blocked}
          </p>
        )}
      </div>
      {open && (
        <Sheet title={held ? 'Відкладено' : 'Відкласти для покупця'} onClose={close} testId="live-aside-sheet">
          <PutAsideForm
            lines={plan.lines}
            totalCents={plan.totalCents}
            customer={customer ? { id: customer.id, name: customer.name, phone: customer.phone ?? null } : null}
            onHeld={onHeld}
            onBusy={setBusy}
            onClose={close}
            summary={
              <div className="space-y-1 text-[15px]">
                <p>
                  {pieces} {thingsWord(pieces)} на <b className="tabular-nums">{money(plan.totalCents)}</b> — за цінами каси,
                  зі знижками. Покупець оформить доставку й оплату на сайті за посиланням.
                </p>
              </div>
            }
          />
        </Sheet>
      )}
    </>
  );
}
