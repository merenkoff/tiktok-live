// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Створити ТТН» (ІМ3-Б): the recipient's name as Nova Poshta wants it (first
// and last apart, swappable), the parcel, who pays the delivery and the
// payment on delivery — and nothing else: the sender comes from «Доставка», the
// city and warehouse from the order, the sum from the server.
//
// «Контроль оплати» is offered only where the owner ticked a contract with
// Nova Poshta on «Доставка» (`order.waybill.payment_control`, Ф10): without
// one Nova Poshta refuses it, and the server does too.
//
// A waybill is a paid document. When Nova Poshta did not answer the last time,
// the sheet says so and sends `confirm_retry` only after the clerk ticks that
// they looked in Nova Poshta's cabinet and found none — the server refuses a
// second one without it.

import { useState } from 'react';
import { formatUah } from '@pos/platform';
import { Sheet } from './Sheet';
import { createWaybill } from '../lib/ordersApi';
import { serverCode, serverMessage } from '../lib/hostPlatform';
import { splitBuyerName } from '../lib/words';
import {
  codChoices,
  initialCod,
  readWaybillDefaults,
  sizeOf,
  writeWaybillDefaults,
  type Cod,
  type WaybillDefaults,
} from '../lib/waybillDefaults';
import type { OnlineOrder } from '../lib/types';

interface Props {
  order: OnlineOrder;
  onClose: () => void;
  onMade: (order: OnlineOrder) => void;
}

export function WaybillSheet({ order, onClose, onMade }: Props) {
  const contract = order.waybill?.payment_control === true;
  const choices = codChoices(contract);
  const name = splitBuyerName(order.buyer_name);
  const [first, setFirst] = useState(name.first);
  const [last, setLast] = useState(name.last);
  const [middle, setMiddle] = useState(name.middle);
  const [parcel, setParcel] = useState<WaybillDefaults>(readWaybillDefaults);
  const [seats, setSeats] = useState('1');
  const [cod, setCod] = useState<Cod>(() => initialCod(order.payment, readWaybillDefaults().cod_kind, contract));
  const [declared, setDeclared] = useState('');
  const [doubt, setDoubt] = useState(order.waybill?.uncertain_at != null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patch = (next: Partial<WaybillDefaults>) => setParcel((p) => ({ ...p, ...next }));

  async function make() {
    const size = sizeOf(parcel);
    if (typeof size === 'string') {
      setError(size);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const made = await createWaybill(order.id, {
        first_name: first.trim(),
        last_name: last.trim(),
        middle_name: middle.trim() || undefined,
        weight_kg: parcel.weight_kg.trim(),
        size_cm: size,
        seats: Number(seats) || 1,
        description: parcel.description.trim(),
        payer: parcel.payer,
        cod,
        declared_uah: declared.trim() ? Number(declared.trim()) : null,
        ...(doubt && checked ? { confirm_retry: true } : {}),
      });
      writeWaybillDefaults({ ...parcel, cod_kind: cod === 'payment_control' ? 'payment_control' : parcel.cod_kind });
      onMade(made);
    } catch (e) {
      if (serverCode(e) === 'waybill_uncertain') setDoubt(true);
      setChecked(false);
      setError(serverMessage(e, 'Не вдалося створити накладну. Спробуйте ще раз.'));
    } finally {
      setBusy(false);
    }
  }

  const where = [order.delivery.city_name, order.delivery.warehouse_name].filter(Boolean).join(', ');
  const codHint = choices.find((c) => c.value === cod)?.hint;

  return (
    <Sheet title={`ТТН для ${order.number_text}`} onClose={busy ? () => undefined : onClose} wide testId="online-order-waybill">
      <p className="text-[14px] text-sq-secondary mb-4">
        Нова Пошта: {where || 'адреса із замовлення'} · {order.buyer_name}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-2 items-end mb-2">
        <label className="block">
          <span className="block text-[13px] text-sq-muted mb-1">Імʼя</span>
          <input className="sq-input w-full" value={first} maxLength={50} onChange={(e) => setFirst(e.target.value)} />
        </label>
        <button
          type="button"
          className="sq-btn-quiet min-h-[44px]"
          aria-label="Поміняти імʼя й прізвище місцями"
          onClick={() => {
            setFirst(last);
            setLast(first);
          }}
        >
          ⇄
        </button>
        <label className="block">
          <span className="block text-[13px] text-sq-muted mb-1">Прізвище</span>
          <input className="sq-input w-full" value={last} maxLength={50} onChange={(e) => setLast(e.target.value)} />
        </label>
      </div>
      <label className="block mb-4">
        <span className="block text-[13px] text-sq-muted mb-1">По батькові (необовʼязково)</span>
        <input className="sq-input w-full" value={middle} maxLength={50} onChange={(e) => setMiddle(e.target.value)} />
      </label>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-2">
        <label className="block col-span-2 sm:col-span-1">
          <span className="block text-[13px] text-sq-muted mb-1">Вага, кг</span>
          <input className="sq-input w-full" inputMode="decimal" value={parcel.weight_kg} onChange={(e) => patch({ weight_kg: e.target.value })} />
        </label>
        <label className="block">
          <span className="block text-[13px] text-sq-muted mb-1">Довжина, см</span>
          <input className="sq-input w-full" inputMode="numeric" value={parcel.length} onChange={(e) => patch({ length: e.target.value })} />
        </label>
        <label className="block">
          <span className="block text-[13px] text-sq-muted mb-1">Ширина, см</span>
          <input className="sq-input w-full" inputMode="numeric" value={parcel.width} onChange={(e) => patch({ width: e.target.value })} />
        </label>
        <label className="block">
          <span className="block text-[13px] text-sq-muted mb-1">Висота, см</span>
          <input className="sq-input w-full" inputMode="numeric" value={parcel.height} onChange={(e) => patch({ height: e.target.value })} />
        </label>
        <label className="block">
          <span className="block text-[13px] text-sq-muted mb-1">Місць</span>
          <input className="sq-input w-full" inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value)} />
        </label>
      </div>
      <p className="text-[13px] text-sq-muted mb-3">Розміри можна не вказувати — тоді посилка вважається не більшою за свою вагу.</p>
      <label className="block mb-4">
        <span className="block text-[13px] text-sq-muted mb-1">Що в посилці</span>
        <input className="sq-input w-full" value={parcel.description} maxLength={100} onChange={(e) => patch({ description: e.target.value })} />
      </label>

      <fieldset className="mb-4">
        <legend className="text-[13px] text-sq-muted mb-1">Доставку оплачує</legend>
        <div className="flex flex-wrap gap-2">
          {(['recipient', 'sender'] as const).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={parcel.payer === p}
              className={`${parcel.payer === p ? 'pos-btn-primary rounded-xl px-4' : 'sq-btn-quiet'} min-h-[40px]`}
              onClick={() => patch({ payer: p })}
            >
              {p === 'recipient' ? 'Отримувач' : 'Магазин'}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="mb-2">
        <legend className="text-[13px] text-sq-muted mb-1">Накладений платіж · {formatUah(order.total_cents)}</legend>
        <div className="flex flex-wrap gap-2">
          {choices.map((c) => (
            <button
              key={c.value}
              type="button"
              aria-pressed={cod === c.value}
              className={`${cod === c.value ? 'pos-btn-primary rounded-xl px-4' : 'sq-btn-quiet'} min-h-[40px]`}
              onClick={() => setCod(c.value)}
            >
              {c.label}
            </button>
          ))}
        </div>
        {codHint && <p className="mt-1 text-[13px] text-sq-muted">{codHint}</p>}
        {!contract && (
          <p className="mt-1 text-[13px] text-sq-muted">
            «Контроль оплати» з’явиться тут, коли власник відмітить договір з Новою Поштою на сторінці «Доставка».
          </p>
        )}
      </fieldset>
      <label className="block mb-4">
        <span className="block text-[13px] text-sq-muted mb-1">Оголошена вартість, грн (необовʼязково)</span>
        <input
          className="sq-input w-full"
          inputMode="numeric"
          value={declared}
          placeholder={String(Math.ceil(order.total_cents / 100))}
          onChange={(e) => setDeclared(e.target.value)}
        />
      </label>

      {doubt && (
        <label className="mb-3 flex items-start gap-2 rounded-xl bg-[rgba(255,159,10,.12)] px-3 py-2 text-[14px]">
          <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>
            Минулого разу Нова Пошта не відповіла, і накладна могла створитися. Я перевірив у кабінеті Нової Пошти — її
            там немає.
          </span>
        </label>
      )}
      {error && (
        <p role="alert" className="mb-3 rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
          {error}
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <button type="button" className="sq-btn-quiet flex-1 justify-center min-h-[48px]" onClick={onClose} disabled={busy}>
          Назад
        </button>
        <button
          type="button"
          className="pos-btn-primary flex-1 min-h-[48px] rounded-xl"
          onClick={() => void make()}
          disabled={busy || (doubt && !checked)}
        >
          {busy ? 'Створюємо…' : 'Створити ТТН'}
        </button>
      </div>
    </Sheet>
  );
}
