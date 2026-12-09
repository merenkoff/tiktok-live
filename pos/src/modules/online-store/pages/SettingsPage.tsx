// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Інтернет-магазин» — the owner's switch and words for the storefront: the
// store's own catalogue, prices and stock on its website, everything but what
// the product card marks «Не показувати на сайті». Saved whole; the server
// refuses the whole form when one field is wrong, in its own words.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@pos/platform/ui';
import { ContactsSection } from '../components/ContactsSection';
import { getSettings, saveSettings } from '../lib/ordersApi';
import { storefrontUrl } from '../lib/paths';
import { serverMessage } from '../lib/hostPlatform';
import { DELIVERY_WORDS, PAID_ON_HANDOVER, PAYMENT_WORDS } from '../lib/words';
import type { DeliveryMethod, OnlineStoreSettings, PaymentMethod, TextKey } from '../lib/types';

const DELIVERY: DeliveryMethod[] = ['np_warehouse', 'np_postomat', 'pickup'];
const PAYMENT: PaymentMethod[] = ['cod_np', 'pay_on_pickup', 'iban_bank', 'card_or_payment_account'];
const TEXTS: Array<{ key: TextKey; label: string }> = [
  { key: 'delivery', label: 'Доставка' },
  { key: 'payment', label: 'Оплата' },
  { key: 'returns', label: 'Обмін і повернення' },
];

function toggle<T>(list: T[], value: T, on: boolean): T[] {
  return on ? (list.includes(value) ? list : [...list, value]) : list.filter((v) => v !== value);
}

export function SettingsPage() {
  const [saved, setSaved] = useState<OnlineStoreSettings | null>(null);
  const [draft, setDraft] = useState<OnlineStoreSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getSettings()
      .then((s) => {
        setSaved(s);
        setDraft(s);
      })
      .catch((e) => setError(serverMessage(e, 'Не вдалося прочитати налаштування.')));
  }, []);

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await saveSettings({
        enabled: draft.enabled,
        title: draft.title,
        texts: draft.texts,
        delivery_methods: draft.delivery_methods,
        payment_methods: draft.payment_methods,
        prepay_details: draft.prepay_details,
        hold_minutes: draft.hold_minutes,
      });
      setSaved(next);
      setDraft(next);
      setNotice('Збережено.');
    } catch (e) {
      setError(serverMessage(e, 'Не вдалося зберегти.'));
    } finally {
      setBusy(false);
    }
  }

  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  const prepaid = draft?.payment_methods.some((m) => !PAID_ON_HANDOVER.includes(m)) ?? false;

  return (
    <div className="max-w-3xl text-sq-text">
      <PageHeader
        title="Інтернет-магазин"
        subtitle="Ваш каталог, ціни й залишок — на сайті. Замовлення приходять у «Замовлення з сайту»."
      />
      {error && (
        <p role="alert" className="mb-4 rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
          {error}
        </p>
      )}
      {!draft && !error && <p className="text-sq-muted">Завантаження…</p>}
      {draft && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <section className="sq-card p-4">
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
              />
              <span className="font-semibold text-sq-heading">Сайт приймає замовлення</span>
            </label>
            <p className="mt-2 text-[14px] text-sq-muted">
              Адреса сайту: <span className="text-sq-text">{storefrontUrl(draft.store_code)}</span> — запрацює разом із
              вітриною; свій домен підключаємо окремо.
            </p>
            <label className="block mt-3">
              <span className="block text-[13px] text-sq-muted mb-1">Назва на сайті (порожньо — назва магазину)</span>
              <input
                className="sq-input w-full"
                value={draft.title ?? ''}
                maxLength={120}
                onChange={(e) => setDraft({ ...draft, title: e.target.value || null })}
              />
            </label>
          </section>

          <section className="sq-card p-4">
            <h2 className="font-semibold text-sq-heading mb-2">Доставка</h2>
            {DELIVERY.map((method) => (
              <label key={method} className="flex items-center gap-3 py-1">
                <input
                  type="checkbox"
                  checked={draft.delivery_methods.includes(method)}
                  onChange={(e) =>
                    setDraft({ ...draft, delivery_methods: toggle(draft.delivery_methods, method, e.target.checked) })
                  }
                />
                {DELIVERY_WORDS[method]}
              </label>
            ))}
            <p className="mt-2 text-[13px] text-sq-muted">
              Ключ Нової Пошти й відправник для ТТН — на сторінці{' '}
              <Link to="/admin/delivery" className="font-semibold text-sq-blue">
                «Доставка»
              </Link>
              .
            </p>
          </section>

          <section className="sq-card p-4">
            <h2 className="font-semibold text-sq-heading mb-2">Оплата</h2>
            {PAYMENT.map((method) => (
              <label key={method} className="flex items-center gap-3 py-1">
                <input
                  type="checkbox"
                  checked={draft.payment_methods.includes(method)}
                  onChange={(e) =>
                    setDraft({ ...draft, payment_methods: toggle(draft.payment_methods, method, e.target.checked) })
                  }
                />
                {PAYMENT_WORDS[method]}
              </label>
            ))}
            {draft.payment_methods.includes('pay_on_pickup') && !draft.delivery_methods.includes('pickup') && (
              <p className="mt-2 text-[13px] text-sq-danger">
                «Оплата в магазині» працює лише разом із самовивозом — увімкніть його в «Доставці» вище.
              </p>
            )}
            {draft.delivery_methods.some((d) => d !== 'pickup') &&
              !draft.payment_methods.some((m) => m !== 'pay_on_pickup') && (
                <p className="mt-2 text-[13px] text-sq-danger">
                  Для доставки Новою Поштою потрібен ще один спосіб оплати, крім «Оплата в магазині».
                </p>
              )}
            {prepaid && (
              <label className="block mt-3">
                <span className="block text-[13px] text-sq-muted mb-1">
                  Реквізити для переказу — покупець побачить їх після замовлення
                </span>
                <textarea
                  className="sq-input w-full min-h-[72px]"
                  value={draft.prepay_details ?? ''}
                  maxLength={500}
                  onChange={(e) => setDraft({ ...draft, prepay_details: e.target.value || null })}
                />
              </label>
            )}
          </section>

          <section className="sq-card p-4">
            <h2 className="font-semibold text-sq-heading mb-2">Резерв неоплаченого замовлення</h2>
            <label className="flex items-center gap-3">
              <input
                className="sq-input w-[96px]"
                type="number"
                min={1}
                max={168}
                value={Math.round(draft.hold_minutes / 60)}
                onChange={(e) => setDraft({ ...draft, hold_minutes: Math.max(1, Number(e.target.value) || 1) * 60 })}
              />
              <span>годин — потім товар повертається в продаж, якщо замовлення не підтвердили</span>
            </label>
          </section>

          <section className="sq-card p-4 space-y-3">
            <h2 className="font-semibold text-sq-heading">Тексти для покупця</h2>
            {TEXTS.map(({ key, label }) => (
              <label key={key} className="block">
                <span className="block text-[13px] text-sq-muted mb-1">{label}</span>
                <textarea
                  className="sq-input w-full min-h-[72px]"
                  value={draft.texts[key] ?? ''}
                  maxLength={2000}
                  onChange={(e) => setDraft({ ...draft, texts: { ...draft.texts, [key]: e.target.value } })}
                />
              </label>
            ))}
          </section>

          <p className="text-[14px] text-sq-muted">
            Щоб не показувати товар на сайті, відкрийте його картку й позначте «Не показувати на сайті».
          </p>

          {notice && (
            <p role="status" className="rounded-xl bg-sq-selected px-3 py-2 text-[14px]">
              {notice}
            </p>
          )}
          <button type="submit" className="pos-btn-primary min-h-[48px] rounded-xl px-6" disabled={busy || !dirty}>
            {busy ? 'Зберігаємо…' : 'Зберегти'}
          </button>
        </form>
      )}
      {/* Its own form and save: the store's profile, not the shop's settings. */}
      <ContactsSection />
    </div>
  );
}
