// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { Dialog } from '../../modules/products/components/Dialog';
import { PAYMENT_METHODS, PERIOD_WORD, addonPriceText, parseUah, uah, uahInput } from '../lib/billing';
import { superApi, superErrorText, type SuperAddonPeriod, type SuperStoreBilling } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

/** The extra the dialog is about: on the account already, or only connected. */
export interface AddonChoice {
  module_id: string;
  title: string;
  /** What the store pays for it now, or — for one not on the account — the price list's. */
  price_cents: number;
  period: SuperAddonPeriod;
  /** The price list's, to say what the store's own price differs from. */
  listed?: { price_cents: number; period: SuperAddonPeriod } | null;
  onAccount: boolean;
}

/**
 * «Інша ціна…» / «Змінити ціну» (Д21): an extra at a price of THIS store's —
 * agreed with the client, nothing for a module the client thought up, or paid
 * once rather than by the month. The price list does not move with it, and it
 * does not move with the price list.
 */
export function AddonPriceDialog({
  billing,
  addon,
  onDone,
  onClose,
}: {
  billing: SuperStoreBilling;
  addon: AddonChoice;
  onDone: (next: SuperStoreBilling) => void;
  onClose: () => void;
}) {
  const [price, setPrice] = useState(uahInput(addon.price_cents));
  const [period, setPeriod] = useState<SuperAddonPeriod>(addon.period);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    const cents = parseUah(price);
    if (cents === null) {
      setError('Ціна — сума в гривнях, наприклад 100 або 99,50; 0 — безкоштовно.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDone(await superApi.setStoreAddon(billing.store_id, addon.module_id, { price_cents: cents, period }));
      onClose();
    } catch (err) {
      setError(superErrorText(err));
      setBusy(false);
    }
  }

  const listed = addon.listed ? `За прайсом — ${addonPriceText(addon.listed)}.` : 'Цього модуля немає в прайсі допів.';
  return (
    <Dialog
      title={`«${addon.title}» — ціна для «${billing.name}»`}
      description={`${listed} Ціна тут — лише для цього магазину: прайс вона не змінює, і зміна прайсу її не рухає.`}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      size="sm"
      testId="addon-price-dialog"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {addon.onAccount ? 'Зберегти ціну' : 'Додати до тарифу'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Ціна, ₴" hint="0 — безкоштовно для цього магазину; модуль усе одно рахується на рахунку.">
          <input aria-label="Ціна допу" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className={INPUT} />
        </Field>
        <Field label="Як платиться">
          <select aria-label="Як платиться" value={period} onChange={(e) => setPeriod(e.target.value as SuperAddonPeriod)} className={INPUT}>
            <option value="month">{PERIOD_WORD.month}</option>
            <option value="once">{PERIOD_WORD.once}</option>
          </select>
        </Field>
      </div>
      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}

/**
 * «Заплатить» on a one-time extra taken during the free launch (Д22): the
 * owner decided to pay for it once. The payment is written down with the
 * decision, in one request — the extra's own price, moving no «оплачено до».
 */
export function SettlePaidDialog({
  billing,
  addon,
  onDone,
  onClose,
}: {
  billing: SuperStoreBilling;
  addon: { module_id: string; title: string; price_cents: number };
  onDone: (next: SuperStoreBilling) => void;
  onClose: () => void;
}) {
  const [paidOn, setPaidOn] = useState(billing.today);
  const [method, setMethod] = useState('transfer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await superApi.settleStoreAddon(billing.store_id, addon.module_id, { outcome: 'paid', paid_on: paidOn || undefined, method }));
      onClose();
    } catch (err) {
      setError(superErrorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`«${addon.title}»: власник платить ${uah(addon.price_cents)} разово`}
      description="Платіж запишеться разом із рішенням. «Оплачено до» він не рухає — це не місячна оплата."
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      size="sm"
      testId="settle-dialog"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            Записати {uah(addon.price_cents)}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="День оплати">
          <input aria-label="День оплати" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={INPUT} />
        </Field>
        <Field label="Спосіб">
          <select aria-label="Спосіб оплати" value={method} onChange={(e) => setMethod(e.target.value)} className={INPUT}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
