// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// One website order: who, where to, what, how it is paid — and the reserve in
// words with its two buttons (Д16: «Зняти резерв» puts the goods back on sale
// and keeps the order; «Повернути резерв» takes them again only while they are
// free). The next step forward is one button; «Продати» is the order's sale;
// «Відправлено» needs the sale first, as the server says.

import { useCallback, useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { formatUah } from '@pos/platform';
import type { SaleDetail } from '@pos/platform';
import { PageHeader, Phone, Printer } from '@pos/platform/ui';
import { Frame, type OrdersFrame } from '../components/Frame';
import { framedBase } from '../lib/paths';
import { PaySheet } from '../components/PaySheet';
import { CancelSheet } from '../components/CancelSheet';
import { StatusPill } from '../components/StatusPill';
import { getOrder, getSale, patchOrder, releaseReserve, restoreReserve } from '../lib/ordersApi';
import { serverMessage } from '../lib/hostPlatform';
import { useReceiptPrint } from '../lib/useReceiptPrint';
import {
  canCancel,
  canRelease,
  canRestore,
  canSell,
  deliveryLine,
  eventText,
  nextStep,
  PAYMENT_WORDS,
  phoneText,
  reserveText,
} from '../lib/words';
import type { OnlineOrder } from '../lib/types';

function when(iso: string): string {
  return new Date(iso).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function OrderPage({ frame }: { frame: OrdersFrame }) {
  const id = Number(useParams().orderId);
  const location = useLocation();
  const [order, setOrder] = useState<OnlineOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [ttn, setTtn] = useState('');
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const receipt = useReceiptPrint();

  const load = useCallback(async () => {
    try {
      const found = await getOrder(id);
      setOrder(found);
      setTtn(found.ttn ?? '');
      setError(null);
    } catch (e) {
      setError(serverMessage(e, 'Не вдалося прочитати замовлення.'));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(work: () => Promise<OnlineOrder>, done?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await work();
      setOrder(next);
      setTtn(next.ttn ?? '');
      if (done) setNotice(done);
    } catch (e) {
      setError(serverMessage(e, 'Не вдалося. Спробуйте ще раз.'));
    } finally {
      setBusy(false);
    }
  }

  async function sold(found: SaleDetail | null, warning: string | null) {
    setPaying(false);
    setSale(found);
    setNotice(warning ?? 'Замовлення продано, товар списано зі складу.');
    if (found) void receipt.print(found);
    await load();
  }

  async function printAgain() {
    if (!order?.sale_id) return;
    const found = sale ?? (await getSale(order.sale_id).catch(() => null));
    if (found) {
      setSale(found);
      void receipt.print(found);
    }
  }

  // Back to the list as it was left: its filter and search ride in the state.
  const fromList = (location.state as { back?: unknown } | null)?.back;
  const base = `${framedBase(frame)}${typeof fromList === 'string' ? fromList : ''}`;
  if (!order) {
    return (
      <Frame frame={frame}>
        <PageHeader title="Замовлення з сайту" back={{ to: base, label: 'Замовлення' }} />
        <p className="text-sq-muted">{error ?? 'Завантаження…'}</p>
      </Frame>
    );
  }

  const step = nextStep(order);
  const shipsByPost = order.delivery.method !== 'pickup';

  return (
    <Frame frame={frame}>
      <PageHeader
        title={`Замовлення ${order.number_text}`}
        subtitle={`Від ${when(order.created_at)} · ${formatUah(order.total_cents)}`}
        back={{ to: base, label: 'Замовлення' }}
        actions={<StatusPill status={order.status} />}
      />

      {error && (
        <p role="alert" className="mb-4 rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mb-4 rounded-xl bg-sq-selected px-3 py-2 text-[14px]">
          {notice}
        </p>
      )}

      <section className="sq-card p-4 mb-4" data-testid="online-order-reserve">
        <p className="font-semibold text-sq-heading">{reserveText(order)}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {canRelease(order) && (
            <button type="button" className="sq-btn-quiet min-h-[44px]" disabled={busy} onClick={() => void act(() => releaseReserve(order.id), 'Резерв знято: товар знову в продажу на касі й на сайті.')}>
              Зняти резерв
            </button>
          )}
          {canRestore(order) && (
            <button type="button" className="sq-btn-quiet min-h-[44px]" disabled={busy} onClick={() => void act(() => restoreReserve(order.id), 'Резерв повернуто.')}>
              Повернути резерв
            </button>
          )}
        </div>
      </section>

      <section className="sq-card p-4 mb-4">
        <p className="text-[17px] font-semibold text-sq-heading">{order.buyer_name}</p>
        <a className="inline-flex items-center gap-1.5 text-sq-blue mt-1" href={`tel:+${order.buyer_phone}`}>
          <Phone size={16} />
          {phoneText(order.buyer_phone)}
        </a>
        <p className="mt-3">{deliveryLine(order)}</p>
        <p className="mt-1 text-sq-secondary">{PAYMENT_WORDS[order.payment]}</p>
        {order.comment && <p className="mt-3 whitespace-pre-line text-sq-secondary">«{order.comment}»</p>}
      </section>

      <section className="sq-card p-4 mb-4">
        <ul className="divide-y divide-sq-divider">
          {order.items.map((item) => (
            <li key={item.id} className="py-2 flex justify-between gap-3">
              <span>
                {item.product_name}
                {item.variant_label && <span className="text-sq-muted"> · {item.variant_label}</span>}
                <span className="text-sq-muted"> × {item.quantity}</span>
                {item.variant_id == null && <span className="block text-[13px] text-sq-danger">Товар вилучено з каталогу</span>}
              </span>
              <span className="shrink-0">{formatUah(item.unit_price_cents * item.quantity)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex justify-between font-semibold text-sq-heading">
          <span>Разом</span>
          <span>{formatUah(order.total_cents)}</span>
        </div>
      </section>

      <div className="flex flex-wrap gap-2 mb-4">
        {canSell(order) && (
          <button type="button" className="pos-btn-primary min-h-[48px] rounded-xl px-5" disabled={busy} onClick={() => setPaying(true)}>
            Продати
          </button>
        )}
        {step && (
          <button
            type="button"
            className={`${canSell(order) ? 'sq-btn-quiet' : 'pos-btn-primary rounded-xl px-5'} min-h-[48px]`}
            disabled={busy}
            onClick={() => void act(() => patchOrder(order.id, { status: step.status }))}
          >
            {step.label}
          </button>
        )}
        {order.sale_id != null && (
          <button type="button" className="sq-btn-quiet min-h-[48px]" disabled={receipt.printing} onClick={() => void printAgain()}>
            <Printer size={18} />
            Чек
          </button>
        )}
        {canCancel(order) && (
          <button type="button" className="sq-btn-quiet min-h-[48px] text-sq-danger" disabled={busy} onClick={() => setCancelling(true)}>
            Скасувати замовлення
          </button>
        )}
      </div>
      {order.status === 'packed' && order.sale_id == null && (
        <p className="mb-4 text-[14px] text-sq-muted">
          {shipsByPost ? 'Відправити можна після продажу — тоді товар списується зі складу.' : 'Видати можна після продажу.'}
        </p>
      )}
      {receipt.status && <p className="mb-4 text-[14px] text-sq-muted">{receipt.status}</p>}

      {shipsByPost && !['cancelled', 'expired'].includes(order.status) && (
        <form
          className="sq-card p-4 mb-4 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => patchOrder(order.id, { ttn: ttn.trim() || null }), 'ТТН записано.');
          }}
        >
          <label className="flex-1 min-w-[200px]">
            <span className="block text-[13px] text-sq-muted mb-1">Номер ТТН Нової Пошти</span>
            <input
              className="sq-input w-full"
              inputMode="numeric"
              value={ttn}
              onChange={(e) => setTtn(e.target.value)}
              placeholder="20450000000000"
            />
          </label>
          <button type="submit" className="sq-btn-quiet min-h-[44px]" disabled={busy || ttn.trim() === (order.ttn ?? '')}>
            Зберегти ТТН
          </button>
        </form>
      )}

      {order.events && order.events.length > 0 && (
        <section className="mb-4">
          <h2 className="text-[15px] font-semibold text-sq-heading mb-2">Історія</h2>
          <ul className="space-y-1 text-[14px]">
            {order.events.map((event, index) => (
              <li key={index} className="flex gap-3">
                <span className="text-sq-muted shrink-0 w-[96px]">{when(event.created_at)}</span>
                <span>
                  {eventText(event.kind, event.details)}
                  {event.staff_name && <span className="text-sq-muted"> · {event.staff_name}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {paying && <PaySheet order={order} onClose={() => setPaying(false)} onSold={(s, w) => void sold(s, w)} />}
      {cancelling && (
        <CancelSheet
          order={order}
          onClose={() => setCancelling(false)}
          onCancelled={(next) => {
            setCancelling(false);
            setOrder(next);
            setNotice('Замовлення скасовано, товар знову в продажу.');
          }}
        />
      )}
      {receipt.printablePortal}
    </Frame>
  );
}
