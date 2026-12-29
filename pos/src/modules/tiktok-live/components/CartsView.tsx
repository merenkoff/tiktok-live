// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Кошики» on the desk (ЕФ10, TechDocs/POS_LIVE_DESK.md §21.3): every open
// cart — from a broadcast and from the till — with what is in it, until when,
// and where its link and order stand. Here the shop:
//  · makes «Новий кошик» without the till: a product found by code, scan or
//    name, sizes from what is free, a price per piece if it sells cheaper (Е22);
//  · sets «Ціна для покупця» on any open line (Е22) — the cart page and the
//    order take it;
//  · joins two buyers who are one person (Е20 — only the shop's word does it):
//    the server names the pairs (`same_as`), the tap is here;
//  · sends the buyer the message with their link, as from the till.

import { useState } from 'react';
import { deskApi, deskError } from '../lib/deskApi';
import { claimStatusText, money } from '../lib/deskWords';
import { itemText, orderText } from '../lib/reviewWords';
import {
  cartPieces,
  mergeDirection,
  parseUah,
  sourceWords,
  thingsWord,
  uahText,
  untilText,
} from '../lib/tillCart';
import type { Carts } from '../hooks/useCarts';
import type { LiveClaim, LiveFindItem, LiveFrame, TillCartLine, TillCartSummary } from '../types';
import { ProductSearch } from './ProductSearch';
import { PutAsideForm, SendToBuyer } from './PutAsideForm';
import { Sheet } from './Sheet';

/** ЕФ10-Г: an order's line, by how it stands. */
const ORDER_TONE = {
  paid: 'text-sq-success',
  wait: 'text-sq-warning',
  bad: 'text-sq-danger',
  plain: 'text-sq-secondary',
} as const;

export function CartsView({ carts }: { carts: Carts }) {
  const [making, setMaking] = useState(false);
  const list = carts.carts;
  return (
    <div className="space-y-4" data-testid="carts-view">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-sq-secondary">
          Кошики покупців — з ефіру й відкладені на касі. Покупець оформлює доставку й оплату за своїм посиланням.
        </p>
        <button
          type="button"
          onClick={() => setMaking(true)}
          className="pos-btn-primary min-h-11 rounded-sq px-4 text-[15px]"
          data-testid="carts-new"
        >
          Новий кошик
        </button>
      </div>
      {carts.error && <p className="text-sm text-sq-danger">{carts.error}</p>}
      {list === null ? (
        <p className="text-sm text-sq-secondary">Читаю кошики…</p>
      ) : list.length === 0 ? (
        <p className="rounded-card bg-white p-5 text-[15px] text-sq-secondary shadow-card" data-testid="carts-empty">
          Відкритих кошиків немає. Відкладіть товар на касі кнопкою «Відкласти для покупця» або натисніть «Новий кошик».
        </p>
      ) : (
        list.map((cart) => <CartCard key={cart.buyer.id} cart={cart} carts={carts} />)
      )}
      {making && (
        <NewCartSheet
          onClose={() => {
            setMaking(false);
            void carts.reload();
          }}
        />
      )}
    </div>
  );
}

function CartCard({ cart, carts }: { cart: TillCartSummary; carts: Carts }) {
  const [error, setError] = useState<string | null>(null);
  const held = cart.claims.filter((c) => c.status === 'held');
  const queue = cart.claims.filter((c) => c.status === 'waitlist');
  const pieces = cartPieces(cart);
  const contact = [cart.buyer.handle ? `@${cart.buyer.handle}` : null, cart.buyer.phone ? `+${cart.buyer.phone}` : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <section className="rounded-card bg-white p-4 shadow-card md:p-5" data-testid="cart-card">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[17px] font-semibold text-sq-heading">{cart.buyer.name}</h3>
        <span className="text-sm text-sq-secondary">{sourceWords(cart.buyer.source)}</span>
        {contact && <span className="text-sm text-sq-secondary">{contact}</span>}
        <span className="ml-auto text-[17px] font-semibold tabular-nums text-sq-heading" data-testid="cart-total">
          {money(cart.total_cents)}
        </span>
      </div>
      <p className="mt-1 text-sm text-sq-secondary">
        {pieces} {thingsWord(pieces)}
        {cart.hold_until ? ` · тримаємо ${untilText(cart.hold_until)}` : ''}
        {cart.link?.opened_at ? ' · посилання відкрито' : cart.link?.given_at ? ' · посилання надіслано' : ''}
      </p>
      {cart.buyer.claimed_handle && !cart.buyer.handle && (
        <p className="mt-1 text-sm text-sq-secondary">Покупець назвав себе @{cart.buyer.claimed_handle}.</p>
      )}
      <ul className="mt-3 divide-y divide-sq-divider">
        {[...held, ...queue].map((claim) => (
          <ClaimLine key={claim.id} claim={claim} carts={carts} />
        ))}
      </ul>
      {(cart.orders?.length ?? 0) > 0 && (
        <ul className="mt-3 space-y-1" data-testid="cart-orders">
          {cart.orders!.map((o) => {
            const said = orderText(o);
            return (
              <li key={o.id} className={`text-sm ${ORDER_TONE[said.tone]}`} data-tone={said.tone}>
                Замовлення {said.text} · {money(o.total_cents)}
              </li>
            );
          })}
        </ul>
      )}
      {cart.same_as.map((other) => (
        <SameBuyer key={other.id} cart={cart} other={other} carts={carts} onError={setError} />
      ))}
      {error && <p className="mt-2 text-sm text-sq-danger">{error}</p>}
      <div className="mt-3">
        <SendToBuyer
          buyerId={cart.buyer.id}
          claims={cart.claims}
          link={cart.link?.url ?? null}
          reminder={!!cart.link?.given_at}
          card={carts.card}
        />
      </div>
    </section>
  );
}

/** One line of a cart: what, its price for this buyer (Е22), and «Прибрати». */
function ClaimLine({ claim, carts }: { claim: LiveClaim; carts: Carts }) {
  const card = claim.variant?.price_cents ?? 0;
  const agreed = claim.price_cents ?? null;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  async function save(price: number | null) {
    setBusy(true);
    setError(null);
    const failed = await carts.act(() => deskApi.setPrice(claim.id, price), 'Не вдалося змінити ціну.');
    setBusy(false);
    if (failed) setError(failed);
    else setEditing(false);
  }

  async function remove() {
    setBusy(true);
    const failed = await carts.act(() => deskApi.cancel(claim.id), 'Не вдалося прибрати.');
    setBusy(false);
    setAsking(false);
    if (failed) setError(failed);
  }

  const typed = parseUah(text);
  return (
    <li className="py-2.5" data-testid="cart-line">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 flex-1 text-[15px] text-sq-text">
          {itemText(claim)}
          {claim.status === 'waitlist' && <span className="text-sq-secondary"> · {claimStatusText(claim)}</span>}
        </span>
        <span className="tabular-nums text-[15px]" data-testid="cart-line-price">
          {agreed != null && agreed !== card ? (
            <>
              <b>{money(agreed)}</b> <s className="text-sq-muted">{money(card)}</s>
            </>
          ) : (
            money(card)
          )}
          {claim.quantity > 1 ? <span className="text-sq-secondary"> за шт</span> : null}
        </span>
        {!editing && (
          <button
            type="button"
            onClick={() => {
              setText(agreed != null ? uahText(agreed) : '');
              setEditing(true);
            }}
            className="min-h-9 rounded-sq bg-sq-blue/10 px-3 text-sm font-semibold text-sq-blue"
            data-testid="cart-line-price-edit"
          >
            Ціна для покупця
          </button>
        )}
        {!editing &&
          (asking ? (
            <span className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void remove()}
                className="min-h-9 rounded-sq bg-sq-danger/10 px-3 text-sm font-semibold text-sq-danger"
                data-testid="cart-line-remove-yes"
              >
                Так, прибрати
              </button>
              <button type="button" onClick={() => setAsking(false)} className="min-h-9 px-2 text-sm text-sq-secondary">
                Ні
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setAsking(true)}
              className="min-h-9 px-2 text-sm text-sq-secondary hover:text-sq-danger"
              data-testid="cart-line-remove"
            >
              Прибрати
            </button>
          ))}
      </div>
      {editing && (
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed !== undefined) void save(typed);
          }}
        >
          <label className="flex items-center gap-2 text-sm text-sq-secondary">
            За шт, ₴
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              inputMode="decimal"
              autoFocus
              placeholder={uahText(card)}
              className="h-10 w-28 rounded-sq bg-sq-sidebar px-3 text-[15px] tabular-nums text-sq-text outline-none focus:bg-white focus:ring-1 focus:ring-sq-blue"
              data-testid="cart-line-price-input"
            />
          </label>
          <button
            type="submit"
            disabled={busy || typed === undefined}
            className="pos-btn-primary min-h-10 rounded-sq px-3 text-sm disabled:opacity-50"
            data-testid="cart-line-price-save"
          >
            Зберегти
          </button>
          {agreed != null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save(null)}
              className="min-h-10 rounded-sq px-3 text-sm text-sq-blue"
            >
              Ціна картки
            </button>
          )}
          <button type="button" onClick={() => setEditing(false)} className="min-h-10 px-2 text-sm text-sq-secondary">
            Скасувати
          </button>
          {typed === undefined && <span className="w-full text-sm text-sq-danger">Ціна — число, наприклад 450 або 450,50.</span>}
        </form>
      )}
      {error && <p className="mt-1 text-sm text-sq-danger">{error}</p>}
    </li>
  );
}

/** Е20: «Це той самий покупець?» — one tap joins them, after a question. */
function SameBuyer({
  cart,
  other,
  carts,
  onError,
}: {
  cart: TillCartSummary;
  other: TillCartSummary['same_as'][number];
  carts: Carts;
  onError: (text: string | null) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { from, into } = mergeDirection({ id: cart.buyer.id, source: cart.buyer.source }, other);
  async function join() {
    setBusy(true);
    onError(await carts.act(() => deskApi.merge(from, into), 'Не вдалося об’єднати.'));
    setBusy(false);
    setAsking(false);
  }
  return (
    <div className="mt-3 rounded-sq bg-sq-blue/10 px-3 py-2 text-sm text-sq-heading" data-testid="cart-same">
      <p>
        Це той самий покупець, що й <b>{other.name}</b> ({sourceWords(other.source)})?
      </p>
      {asking ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-sq-secondary">
            Броні, телефон і посилання стануть одним кошиком. Старе посилання теж відкриватиме його.
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void join()}
            className="pos-btn-primary min-h-9 rounded-sq px-3"
            data-testid="cart-same-yes"
          >
            {busy ? 'Об’єдную…' : 'Так, об’єднати'}
          </button>
          <button type="button" onClick={() => setAsking(false)} className="min-h-9 px-2 text-sq-secondary">
            Ні
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAsking(true)}
          className="mt-1 min-h-9 font-semibold text-sq-blue"
          data-testid="cart-same-ask"
        >
          Об’єднати
        </button>
      )}
    </div>
  );
}

interface Picked {
  variant_id: number;
  caption: string;
  card: number;
  free: number;
  quantity: number;
  /**
   * The count as typed. A box emptied to type another number is not «none»:
   * the line stays (at its last count) until «Прибрати» takes it away.
   */
  count: string;
  /** The price per piece for this buyer as typed; empty — the card's. */
  price: string;
}

/** «Новий кошик»: goods found on the desk, then the same buyer form as the till's. */
function NewCartSheet({ onClose }: { onClose: () => void }) {
  const [frame, setFrame] = useState<LiveFrame | null>(null);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [step, setStep] = useState<'goods' | 'buyer'>('goods');
  const [error, setError] = useState<string | null>(null);

  async function open(item: LiveFindItem, code: string | null) {
    setError(null);
    try {
      setFrame(await deskApi.frame(item.product_id, code));
    } catch (e) {
      setError(deskError(e, 'Не вдалося відкрити товар.'));
    }
  }

  function add(v: LiveFrame['variants'][number]) {
    if (!frame) return;
    setPicked((list) => {
      const hit = list.find((p) => p.variant_id === v.id);
      if (hit)
        return list.map((p) => (p.variant_id === v.id ? { ...p, quantity: p.quantity + 1, count: String(p.quantity + 1) } : p));
      return [
        ...list,
        {
          variant_id: v.id,
          caption: v.label ? `${frame.product.name} · ${v.label}` : frame.product.name,
          card: v.price_cents,
          free: v.free,
          quantity: 1,
          count: '1',
          price: '',
        },
      ];
    });
  }

  const prices = picked.map((p) => parseUah(p.price));
  const badCount = (p: Picked) => !/^\d+$/.test(p.count.trim()) || Number(p.count) < 1;
  const bad = prices.some((p) => p === undefined) || picked.some(badCount);
  const lines: TillCartLine[] = picked.map((p, i) => {
    const each = prices[i];
    return { variant_id: p.variant_id, quantity: p.quantity, total_cents: each == null ? null : each * p.quantity };
  });
  const total = picked.reduce((sum, p, i) => sum + (prices[i] ?? p.card) * p.quantity, 0);

  return (
    <Sheet title="Новий кошик" onClose={onClose} testId="carts-new-sheet">
      {step === 'buyer' ? (
        <PutAsideForm
          lines={lines}
          totalCents={total}
          onClose={onClose}
          summary={
            <button type="button" onClick={() => setStep('goods')} className="text-sm font-semibold text-sq-blue">
              ← Товари ({picked.length})
            </button>
          }
        />
      ) : (
        <div className="space-y-4">
          <ProductSearch onPick={(item, code) => void open(item, code)} action="Знайти" autoFocus testId="carts-new-search" />
          {error && <p className="text-sm text-sq-danger">{error}</p>}
          {frame && (
            <div>
              <p className="text-[15px] font-semibold text-sq-heading">{frame.product.name}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {frame.variants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    disabled={v.free <= 0}
                    onClick={() => add(v)}
                    className="min-h-10 rounded-sq bg-sq-sidebar px-3 text-sm font-semibold text-sq-text disabled:opacity-40"
                    data-testid="carts-new-variant"
                  >
                    {v.label || 'Додати'} · {v.free > 0 ? `є ${v.free}` : 'немає'}
                  </button>
                ))}
              </div>
            </div>
          )}
          {picked.length > 0 && (
            <ul className="divide-y divide-sq-divider rounded-sq ring-1 ring-sq-divider" data-testid="carts-new-lines">
              {picked.map((p, i) => (
                <li key={p.variant_id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="min-w-0 flex-1 text-[15px]">
                    {p.caption}
                    <span className="text-sq-secondary"> · {money(p.card)}</span>
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, p.free)}
                    value={p.count}
                    onChange={(e) => {
                      const count = e.target.value;
                      const q = Math.floor(Number(count));
                      setPicked((list) =>
                        list.map((x) =>
                          x.variant_id === p.variant_id ? { ...x, count, quantity: /^\d+$/.test(count.trim()) && q >= 1 ? q : x.quantity } : x
                        )
                      );
                    }}
                    onBlur={() =>
                      setPicked((list) => list.map((x) => (x.variant_id === p.variant_id && badCount(x) ? { ...x, count: String(x.quantity) } : x)))
                    }
                    className={`h-10 w-16 rounded-sq bg-sq-sidebar px-2 text-center tabular-nums outline-none ${badCount(p) ? 'ring-1 ring-sq-danger' : ''}`}
                    aria-label="Кількість"
                    data-testid="carts-new-quantity"
                  />
                  <input
                    value={p.price}
                    inputMode="decimal"
                    placeholder="ціна за шт"
                    onChange={(e) =>
                      setPicked((list) => list.map((x) => (x.variant_id === p.variant_id ? { ...x, price: e.target.value } : x)))
                    }
                    className={`h-10 w-28 rounded-sq bg-sq-sidebar px-3 tabular-nums outline-none ${prices[i] === undefined ? 'ring-1 ring-sq-danger' : ''}`}
                    aria-label="Ціна для покупця за штуку"
                    data-testid="carts-new-price"
                  />
                  <button
                    type="button"
                    onClick={() => setPicked((list) => list.filter((x) => x.variant_id !== p.variant_id))}
                    className="min-h-10 px-2 text-sm text-sq-secondary hover:text-sq-danger"
                    aria-label={`Прибрати ${p.caption}`}
                    data-testid="carts-new-remove"
                  >
                    Прибрати
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            disabled={picked.length === 0 || bad}
            onClick={() => setStep('buyer')}
            className="pos-btn-primary min-h-[52px] w-full rounded-xl text-[17px] tabular-nums disabled:opacity-50"
            data-testid="carts-new-next"
          >
            Далі — покупець{picked.length > 0 ? ` · ${money(total)}` : ''}
          </button>
        </div>
      )}
    </Sheet>
  );
}
