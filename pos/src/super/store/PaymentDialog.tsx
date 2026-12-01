// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { Dialog } from '../../modules/products/components/Dialog';
import { PAYMENT_METHODS, nextPaidUntil, paidThroughOf, parseUah, recurringOf, uaDay, uahInput } from '../lib/billing';
import { superApi, superErrorText, type SuperStoreBilling } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

const MONTHS = [1, 3, 6, 12] as const;

/**
 * «Записати платіж» (СА8): the operator writes down money that already came —
 * nothing is charged here. A payment for months moves the account's «оплачено
 * до» (proposed from the day it is paid until today, retypable); a payment for
 * something paid once moves no day. Deleting a mistyped payment puts the day
 * back, so a wrong figure is never a reason to avoid writing one down.
 */
export function PaymentDialog({
  billing,
  onDone,
  onClose,
}: {
  billing: SuperStoreBilling;
  onDone: (next: SuperStoreBilling) => void;
  onClose: () => void;
}) {
  // Paid through «paid until» — or the free launch's last day when that is later: the first paid month starts after it (Д21).
  const current = paidThroughOf(billing.account);
  // A month as it is paid for — during the launch, the month that follows it.
  const monthly = recurringOf(billing);
  const [amount, setAmount] = useState(monthly > 0 ? uahInput(monthly) : '');
  // 0 — the payment moves no day (an extra paid once).
  const [months, setMonths] = useState<number>(monthly > 0 ? 1 : 0);
  const [until, setUntil] = useState(monthly > 0 ? nextPaidUntil(current, billing.today, 1) : '');
  const [paidOn, setPaidOn] = useState(billing.today);
  const [method, setMethod] = useState('transfer');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function pickMonths(next: number) {
    setMonths(next);
    setUntil(next === 0 ? '' : nextPaidUntil(current, billing.today, next));
    if (next > 0 && monthly > 0) setAmount(uahInput(monthly * next));
  }

  async function save() {
    if (busy) return;
    const cents = parseUah(amount);
    if (cents === null || cents <= 0) {
      setError('Вкажіть суму в гривнях, наприклад 200 або 199,50.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDone(
        await superApi.addPayment(billing.store_id, {
          amount_cents: cents,
          paid_on: paidOn || undefined,
          ...(until ? { paid_until: until } : {}),
          method,
          note: note.trim() || null,
        })
      );
      onClose();
    } catch (err) {
      setError(superErrorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Записати платіж"
      description={`«${billing.name}»: гроші вже надійшли — тут вони лише записуються. ${
        current && current !== (billing.account?.paid_until ?? null)
          ? `Безкоштовний запуск до ${uaDay(current)} — перший оплачений місяць почнеться після нього.`
          : current
            ? `Зараз оплачено до ${uaDay(current)}.`
            : 'Дати «оплачено до» ще немає.'
      }`}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      size="sm"
      testId="payment-dialog"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Записую…' : 'Записати'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div role="group" aria-label="За скільки місяців" className="flex flex-wrap gap-1.5">
          {MONTHS.map((m) => (
            <Button key={m} size="sm" variant={months === m ? 'primary' : 'quiet'} aria-pressed={months === m} onClick={() => pickMonths(m)}>
              {m} міс.
            </Button>
          ))}
          <Button size="sm" variant={months === 0 ? 'primary' : 'quiet'} aria-pressed={months === 0} onClick={() => pickMonths(0)}>
            Разовий
          </Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Сума, ₴">
            <input aria-label="Сума платежу" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={INPUT} />
          </Field>
          <Field label="Дата платежу">
            <input aria-label="Дата платежу" type="date" value={paidOn} max={billing.today} onChange={(e) => setPaidOn(e.target.value)} className={INPUT} />
          </Field>
        </div>
        <Field
          label="Оплачено до"
          hint={
            months === 0
              ? 'Разовий платіж дати не рухає. Вкажіть день, якщо все ж треба.'
              : current
                ? `Рахується від ${uaDay(current)}, тож запізнілий платіж не дарує днів. Можна виправити.`
                : 'Перший оплачений день — сьогодні. Можна виправити.'
          }
        >
          <input aria-label="Оплачено до" type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={INPUT} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Як заплатили">
            <select aria-label="Спосіб оплати" value={method} onChange={(e) => setMethod(e.target.value)} className={INPUT}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Нотатка" hint="Номер рахунку, за що. Бачите лише ви.">
            <input aria-label="Нотатка до платежу" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className={INPUT} />
          </Field>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[15px] text-sq-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
