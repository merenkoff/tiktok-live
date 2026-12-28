// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Замовлення з сайту»: the orders, newest first, filtered by where they are
// (the filter and the search live in the address, so «назад» from a card
// comes back to the same view), and the reserve of each in words. Read again
// every 30 s while the page is open — a new order appears without a reload.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { formatUah } from '@pos/platform';
import { PageHeader, Segmented } from '@pos/platform/ui';
import { Frame, type OrdersFrame } from '../components/Frame';
import { framedBase } from '../lib/paths';
import { StatusPill } from '../components/StatusPill';
import { listOrders } from '../lib/ordersApi';
import { serverMessage } from '../lib/hostPlatform';
import { cardBadge, itemsCount, reserveText } from '../lib/words';
import type { ListFilter, OnlineOrder } from '../lib/types';

type FilterChoice = Exclude<ListFilter, ''> | 'all';

const FILTERS: ReadonlyArray<{ value: FilterChoice; label: string }> = [
  { value: 'active', label: 'В роботі' },
  { value: 'new', label: 'Нові' },
  { value: 'shipped', label: 'Відправлені' },
  { value: 'done', label: 'Виконані' },
  { value: 'cancelled', label: 'Скасовані' },
  // Д16: an unpaid order whose 24 hours ran out — the goods went back on sale.
  { value: 'expired', label: 'Протерміновані' },
  { value: 'all', label: 'Усі' },
  // Д27: sold at a till without a network after the order was closed. Shown
  // only while there is such an order (or the tab is the one chosen).
  { value: 'attention', label: 'Потребують уваги' },
];

const POLL_MS = 30_000;
const PAGE = 50;

/** «Сплачено карткою» / «Гроші повернуто» / «Чекає оплати карткою» beside a card order (ОП4-В); nothing for any other. */
function CardBadge({ order }: { order: OnlineOrder }) {
  const badge = cardBadge(order);
  if (!badge) return null;
  const tone = badge.tone === 'paid' ? 'bg-sq-sidebar text-sq-success-ink' : 'bg-sq-selected text-sq-heading';
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${tone}`} data-testid="online-order-card-badge">
      {badge.text}
    </span>
  );
}

function filterOf(raw: string | null): FilterChoice {
  const found = FILTERS.find((f) => f.value === (raw ?? 'active'));
  return found ? found.value : 'active';
}

export function OrdersPage({ frame }: { frame: OrdersFrame }) {
  const [params, setParams] = useSearchParams();
  const status = filterOf(params.get('status'));
  const q = params.get('q') ?? '';
  const [typed, setTyped] = useState(q);
  const [orders, setOrders] = useState<OnlineOrder[] | null>(null);
  const [total, setTotal] = useState(0);
  const [shown, setShown] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [attention, setAttention] = useState(0);
  // Only the newest read may fill the list: a slow answer for the filter the
  // cashier just left must not land over the one they chose.
  const readSeq = useRef(0);

  // The first `shown` orders, read a page of at most 100 at a time (the
  // server's cap), so «Показати ще» and the 30-second re-read agree.
  const load = useCallback(async () => {
    const seq = ++readSeq.current;
    try {
      const filter: ListFilter = status === 'all' ? '' : status;
      const got: OnlineOrder[] = [];
      let all = 0;
      while (got.length < shown) {
        const page = await listOrders({ status: filter, q, limit: Math.min(100, shown - got.length), offset: got.length });
        got.push(...page.orders);
        all = page.total;
        if (page.orders.length === 0 || got.length >= page.total) break;
      }
      // How many wait for «Зрозуміло» (Д27): one row is enough to know.
      const flagged = await listOrders({ status: 'attention', limit: 1, offset: 0 })
        .then((page) => page.total)
        .catch(() => 0);
      if (seq !== readSeq.current) return;
      setOrders(got);
      setTotal(all);
      setAttention(flagged);
      setError(null);
    } catch (e) {
      if (seq !== readSeq.current) return;
      setError(serverMessage(e, 'Не вдалося прочитати замовлення.'));
    }
  }, [status, q, shown]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setShown(PAGE);
  }

  const base = framedBase(frame);
  const back = `${params.toString() ? `?${params.toString()}` : ''}`;

  return (
    <Frame frame={frame}>
      <PageHeader
        title="Замовлення з сайту"
        subtitle="Що замовили на сайті магазину: резерв, продаж, відправлення."
        actions={
          <Link className="sq-btn-quiet min-h-[40px]" to={`${base}/reserved`}>
            Зарезервовано
          </Link>
        }
      />
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Segmented
          value={status}
          onChange={(value) => setParam('status', value === 'active' ? '' : value)}
          ariaLabel="Які замовлення показати"
          options={FILTERS.filter((f) => f.value !== 'attention' || attention > 0 || status === 'attention').map((f) => ({
            value: f.value,
            label: f.value === 'attention' && attention > 0 ? `${f.label} · ${attention}` : f.label,
          }))}
        />
        <form
          className="flex-1 min-w-[200px]"
          onSubmit={(e) => {
            e.preventDefault();
            setParam('q', typed.trim());
          }}
        >
          <input
            className="sq-input w-full"
            type="search"
            value={typed}
            placeholder="Номер, імʼя або телефон"
            onChange={(e) => setTyped(e.target.value)}
            aria-label="Пошук замовлення"
          />
        </form>
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
          {error}
        </p>
      )}
      {orders && orders.length === 0 && (
        <div className="sq-card p-6 text-center text-[15px] text-sq-secondary">
          {q ? 'Нічого не знайдено.' : 'Тут поки порожньо: замовлення з сайту з’являться самі.'}
        </div>
      )}
      {orders && orders.length > 0 && (
        <ul className="space-y-2" data-testid="online-orders">
          {orders.map((order) => (
            <li key={order.id}>
              <Link
                to={`${base}/${order.id}`}
                state={{ back }}
                className="sq-card p-4 flex flex-wrap items-center gap-x-4 gap-y-1 hover:bg-sq-selected"
              >
                <span className="font-semibold text-sq-heading w-[72px]">{order.number_text}</span>
                <StatusPill status={order.status} />
                <span className="flex-1 min-w-[160px]">
                  {order.buyer_name}
                  <span className="text-sq-muted"> · {itemsCount(order)}</span>
                  {order.source === 'live' && <span className="text-sq-blue"> · з ефіру</span>}
                </span>
                <span className="font-semibold">{formatUah(order.total_cents)}</span>
                <CardBadge order={order} />
                <span className="basis-full text-[13px] text-sq-muted">{reserveText(order)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {orders && orders.length < total && (
        <button type="button" className="sq-btn-quiet mt-4 min-h-[44px]" onClick={() => setShown((n) => n + PAGE)}>
          Показати ще
        </button>
      )}
    </Frame>
  );
}
