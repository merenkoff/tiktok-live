// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Продати замовлення»: the order's sale, priced by the server from the order
// (the till never sends a price). Cash or card — what came in: the courier's
// cash-on-delivery money is the shop's cash, a transfer reads as card. The
// receipt is the host's own and is printed after the sale.
//
// The `client_uuid` is made when the sheet opens and kept until a definite
// answer, so «Спробувати ще раз» after no answer replays the same sale.
//
// An order the buyer already paid by card on the website (ОП4-В) has nothing
// to choose: the money is on the account, the server sells it as that card
// payment whatever the till sends (`acquiring/order-payment.ts`), so the sheet
// says what was paid and sends exactly that — one card payment, no rounding.
// A card order with NO such payment says so and preselects nothing: the clerk
// names how the money came before a receipt for it can be made.

import { useMemo, useState } from 'react';
import { formatUah, saleRoundingCents, storeCashRounding, useAuthStore } from '@pos/platform';
import type { SaleDetail } from '@pos/platform';
import { Banknote, CreditCard, Segmented } from '@pos/platform/ui';
import { Sheet } from './Sheet';
import { getSale, sellOrder } from '../lib/ordersApi';
import { classifySellError } from '../lib/sell';
import { newUuid } from '../lib/uuid';
import { PAYMENT_RECEIPT_HINT, cardMaskText, paidCardAttempt, unpaidCardText } from '../lib/words';
import type { OnlineOrder } from '../lib/types';

type Method = 'cash' | 'card';

interface Props {
  order: OnlineOrder;
  onClose: () => void;
  /** The sale stands (fully or with a fiscal warning); the card re-reads the order. */
  onSold: (sale: SaleDetail | null, warning: string | null) => void;
}

export function PaySheet({ order, onClose, onSold }: Props) {
  const step = storeCashRounding(useAuthStore((s) => s.auth?.store.cash_rounding));
  const paidOnline = paidCardAttempt(order);
  const unpaidCard = order.payment === 'card_online' && !paidOnline;
  // '' — not chosen yet, an unpaid card order only.
  const [method, setMethod] = useState<Method | ''>(
    unpaidCard ? '' : order.payment === 'cod_np' || order.payment === 'pay_on_pickup' ? 'cash' : 'card'
  );
  const [uuid, setUuid] = useState(() => newUuid());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(false);

  const due = useMemo(() => {
    if (paidOnline) return paidOnline.amount_cents;
    if (!method) return order.total_cents;
    const payments = [{ method, amount_cents: order.total_cents }];
    return order.total_cents + saleRoundingCents(order.total_cents, payments, step);
  }, [method, order.total_cents, step, paidOnline]);

  async function sell() {
    if (!paidOnline && !method) return;
    setBusy(true);
    setError(null);
    try {
      const sale = paidOnline
        ? await sellOrder(order.id, [{ method: 'card', amount_cents: paidOnline.amount_cents }], uuid, 0)
        : await sellOrder(order.id, [{ method: method as Method, amount_cents: due }], uuid, method === 'cash' ? step : 0);
      onSold(sale, null);
    } catch (e) {
      const failure = classifySellError(e);
      if (failure.kind === 'kept') {
        const sale = await getSale(failure.saleId).catch(() => null);
        onSold(sale, failure.message);
        return;
      }
      setError(failure.message);
      setRetry(failure.kind === 'no_answer');
      // A definite refusal: the next attempt is a new sale.
      if (failure.kind !== 'no_answer') setUuid(newUuid());
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={`Продати ${order.number_text}`} onClose={busy ? () => undefined : onClose} testId="online-order-pay">
      {paidOnline ? (
        <div className="mb-4" data-testid="online-order-paid-online">
          <p className="text-[15px] font-semibold text-sq-heading">
            Сплачено карткою на сайті: {formatUah(paidOnline.amount_cents)}
          </p>
          <p className="mt-1 text-[14px] text-sq-muted">
            Гроші вже на рахунку
            {cardMaskText(paidOnline.card_mask) ? ` (${cardMaskText(paidOnline.card_mask)})` : ''} — каса візьме ту
            саму оплату й пробʼє чек. З покупця нічого не беріть.
          </p>
        </div>
      ) : (
        <>
          {unpaidCard && (
            <p
              className="mb-2 rounded-xl bg-[rgba(255,159,10,.12)] px-3 py-2 text-[14px] font-semibold text-sq-heading"
              data-testid="online-order-card-unpaid"
            >
              {unpaidCardText(order)}
            </p>
          )}
          <p className="text-[14px] text-sq-muted mb-4">{PAYMENT_RECEIPT_HINT[order.payment]}</p>
          <Segmented<Method | ''>
            value={method}
            onChange={(m) => setMethod(m)}
            ariaLabel="Як надійшли гроші"
            className="w-full mb-4"
            options={[
              { value: 'cash', label: <span className="inline-flex items-center gap-1.5"><Banknote size={18} />Готівка / післяплата</span> },
              { value: 'card', label: <span className="inline-flex items-center gap-1.5"><CreditCard size={18} />Картка / переказ</span> },
            ]}
          />
        </>
      )}
      <div className="flex items-baseline justify-between mb-1">
        <span className="text-[15px]">{paidOnline ? 'Сума чека' : 'До сплати'}</span>
        <span className="text-[24px] font-bold text-sq-heading" data-testid="online-order-due">{formatUah(due)}</span>
      </div>
      {!paidOnline && due !== order.total_cents && (
        <p className="text-[13px] text-sq-muted mb-2">
          Сума товарів {formatUah(order.total_cents)}, заокруглення готівки {formatUah(due - order.total_cents)}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
          {error}
        </p>
      )}
      <button
        type="button"
        className="pos-btn-primary mt-5 w-full min-h-[52px] rounded-xl text-[17px] disabled:opacity-50"
        onClick={() => void sell()}
        disabled={busy || (!paidOnline && !method)}
      >
        {busy
          ? 'Продаємо…'
          : retry
            ? 'Спробувати ще раз'
            : paidOnline
              ? 'Продати й пробити чек'
              : `Продати за ${formatUah(due)}`}
      </button>
    </Sheet>
  );
}
