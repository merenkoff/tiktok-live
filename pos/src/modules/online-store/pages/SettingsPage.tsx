// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Settings, contacts and storefront content are saved independently under one action.

import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@pos/platform/ui';
import { ContactsSection } from '../components/ContactsSection';
import { StorefrontSection } from '../components/StorefrontSection';
import { Sheet } from '../components/Sheet';
import { unsavedParts } from '../lib/contacts';
import { useContacts } from '../lib/useContacts';
import { useStorefrontContent } from '../lib/useStorefrontContent';
import { useLeaveGuard } from '../lib/useLeaveGuard';
import { getSettings, saveSettings } from '../lib/ordersApi';
import { storefrontUrl } from '../lib/paths';
import { serverMessage } from '../lib/hostPlatform';
import { CARD_SETTINGS_HREF, readCardReadiness, type CardReadiness } from '../lib/cardReadiness';
import { DELIVERY_WORDS, PAID_BY_TRANSFER, PAYMENT_WORDS } from '../lib/words';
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
  const navigate = useNavigate();
  const [saved, setSaved] = useState<OnlineStoreSettings | null>(null);
  const [draft, setDraft] = useState<OnlineStoreSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const contacts = useContacts();
  const content = useStorefrontContent(saved?.storefront_supported === true);
  // undefined — still reading; null — could not tell (ОП4-В).
  const [card, setCard] = useState<CardReadiness | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    void readCardReadiness().then((found) => {
      if (live) setCard(found);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    getSettings()
      .then((s) => {
        setSaved(s);
        setDraft(s);
      })
      .catch((e) => setLoadError(serverMessage(e, 'Не вдалося прочитати налаштування.')));
  }, []);

  /** One edit of the settings; the refusal of the last save was about what they held before it. */
  function edit(patch: Partial<OnlineStoreSettings>) {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setSettingsError(null);
  }

  const settingsDirty = saved !== null && draft !== null && JSON.stringify(saved) !== JSON.stringify(draft);
  const contactsDirty = contacts.patch !== null;
  const unsaved = unsavedParts(settingsDirty, contactsDirty, content.dirty);
  // A logo still on its way is an edit too: leaving now would lose it.
  useLeaveGuard(unsaved.length > 0 || contacts.uploading, setLeaveTo);

  /**
   * Every part that changed, one request each, one after the other: a refusal
   * of one does not keep the other from being saved. True when all went.
   */
  async function save(): Promise<boolean> {
    if (busy || contacts.uploading) return false;
    if (unsaved.length === 0) return true;
    setBusy(true);
    setNotice(null);
    setSettingsError(null);
    let ok = true;
    try {
      if (settingsDirty && draft) {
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
          const refreshed = { storefront_supported: saved?.storefront_supported, ...next };
          setSaved(refreshed);
          setDraft(refreshed);
        } catch (e) {
          setSettingsError(serverMessage(e, 'Не вдалося зберегти налаштування.'));
          ok = false;
        }
      }
      if (contactsDirty) ok = (await contacts.save()) && ok;
      if (content.dirty) ok = (await content.save()) && ok;
    } finally {
      setBusy(false);
    }
    if (ok) setNotice(draft?.enabled ? 'Збережено. Зміни на сайті можуть з’явитися із затримкою.' : 'Збережено. Сайт вимкнено.');
    return ok;
  }

  async function saveAndLeave(href: string) {
    setLeaveTo(null);
    if (await save()) navigate(href);
  }

  const prepaid = draft?.payment_methods.some((m) => PAID_BY_TRANSFER.includes(m)) ?? false;
  // Card payment may leave the storefront without this page (the server's
  // rule): it never counts as the one way to pay.
  const steady = draft?.payment_methods.filter((m) => m !== 'card_online') ?? [];
  const cardChosen = draft?.payment_methods.includes('card_online') ?? false;
  const cardConnected = card?.connected === true;
  // «Ready» on test keys is ready for the test link alone: buyers see no card.
  const cardOffered = card != null && card.connected && card.ready && !card.testing;
  const cardTickable = card != null && card.connected && card.ready;

  return (
    <div className="max-w-3xl text-sq-text">
      <PageHeader
        title="Інтернет-магазин"
        subtitle="Ваш каталог, ціни й залишок — на сайті. Замовлення приходять у «Замовлення з сайту»."
      />
      {loadError && (
        <p role="alert" className="mb-4 rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
          {loadError}
        </p>
      )}
      {!draft && !loadError && <p className="text-sq-muted">Завантаження…</p>}
      <form
        // The server checks every field and says what is wrong in words.
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {/* Nothing is typed while a save is on its way: its answer replaces the draft. */}
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {draft && (
            <>
              <section className="sq-card p-4">
                <label className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) => edit({ enabled: e.target.checked })}
                  />
                  <span className="font-semibold text-sq-heading">Сайт приймає замовлення</span>
                </label>
                <p className="mt-2 text-[14px] text-sq-muted">
                  Адреса сайту: <span className="text-sq-text">{storefrontUrl(draft.store_code)}</span> — запрацює разом
                  із вітриною; свій домен підключаємо окремо.
                </p>
                <label className="block mt-3">
                  <span className="block text-[13px] text-sq-muted mb-1">
                    Назва на сайті (порожньо — назва магазину)
                  </span>
                  <input
                    className="sq-input w-full"
                    value={draft.title ?? ''}
                    maxLength={120}
                    onChange={(e) => edit({ title: e.target.value || null })}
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
                        edit({ delivery_methods: toggle(draft.delivery_methods, method, e.target.checked) })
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
                        edit({ payment_methods: toggle(draft.payment_methods, method, e.target.checked) })
                      }
                    />
                    {PAYMENT_WORDS[method]}
                  </label>
                ))}
                {(cardConnected || cardChosen) && (
                  <div data-testid="online-store-card-online">
                    <label className="flex items-center gap-3 py-1">
                      <input
                        type="checkbox"
                        checked={cardChosen}
                        onChange={(e) =>
                          edit({ payment_methods: toggle(draft.payment_methods, 'card_online', e.target.checked) })
                        }
                      />
                      {PAYMENT_WORDS.card_online}
                    </label>
                    {card != null && !cardOffered && (
                      <p className="ml-7 text-[13px] text-sq-muted" data-testid="online-store-card-online-off">
                        {cardChosen || cardTickable ? 'Зараз не пропонується покупцям: ' : 'Спершу підключіть оплату: '}
                        {card.connected ? card.reason : 'модуль «Оплата карткою на сайті» не підключено.'}
                        {card.connected && (
                          <>
                            {' '}
                            <Link to={CARD_SETTINGS_HREF} className="font-semibold text-sq-blue">
                              «Оплата карткою»
                            </Link>
                          </>
                        )}
                      </p>
                    )}
                  </div>
                )}
                {cardChosen && steady.length === 0 && (
                  <p className="mt-2 text-[13px] text-sq-danger">
                    Залиште ще один спосіб оплати, крім картки на сайті: оплата карткою може тимчасово зникнути.
                  </p>
                )}
                {draft.payment_methods.includes('pay_on_pickup') && !draft.delivery_methods.includes('pickup') && (
                  <p className="mt-2 text-[13px] text-sq-danger">
                    «Оплата в магазині» працює лише разом із самовивозом — увімкніть його в «Доставці» вище.
                  </p>
                )}
                {draft.delivery_methods.some((d) => d !== 'pickup') &&
                  !(cardChosen && steady.length === 0) &&
                  !steady.some((m) => m !== 'pay_on_pickup') && (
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
                      onChange={(e) => edit({ prepay_details: e.target.value || null })}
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
                    onChange={(e) => edit({ hold_minutes: Math.max(1, Number(e.target.value) || 1) * 60 })}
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
                      onChange={(e) => edit({ texts: { ...draft.texts, [key]: e.target.value } })}
                    />
                  </label>
                ))}
              </section>

              <p className="text-[14px] text-sq-muted">
                Щоб не показувати товар на сайті, відкрийте його картку й позначте «Не показувати на сайті».
              </p>
            </>
          )}

          <ContactsSection contacts={contacts} />
          {saved?.storefront_supported && (
            <StorefrontSection
              content={content}
              enabled={saved.enabled}
              profile={contacts.draft?.fields.tiktok ?? ''}
              savedProfile={contacts.savedTiktok}
              busy={busy}
            />
          )}
        </fieldset>

        <div
          className="sticky bottom-0 z-10 mt-6 space-y-2 border-t border-sq-divider bg-sq-bg/95 py-3 backdrop-blur"
          data-testid="online-store-save-bar"
        >
          {[settingsError, contacts.saveError, content.error].map(
            (text, i) =>
              text && (
                <p
                  key={i}
                  role="alert"
                  className="rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger"
                >
                  {text}
                </p>
              )
          )}
          <div className="flex flex-wrap items-center gap-3">
            <span role="status" aria-live="polite" className="text-[14px] text-sq-secondary">
              {busy
                ? ''
                : unsaved.length > 0
                  ? `Не збережено: ${unsaved.join(', ')}`
                  : contacts.uploading
                    ? 'Логотип завантажується…'
                    : (notice ?? '')}
            </span>
            <button
              type="submit"
              className="ml-auto pos-btn-primary min-h-[48px] rounded-xl px-6"
              disabled={busy || contacts.uploading || unsaved.length === 0}
            >
              {busy ? 'Зберігаємо…' : 'Зберегти'}
            </button>
          </div>
        </div>
      </form>

      {leaveTo !== null && (
        <Sheet title="Піти без збереження?" onClose={() => setLeaveTo(null)} testId="online-store-leave">
          <p className="mb-5 text-[14px] text-sq-secondary">
            {unsaved.length > 0
              ? `Не збережено: ${unsaved.join(', ')}.`
              : 'Логотип ще завантажується — без збереження його на сайті не буде.'}
          </p>
          <div className="flex flex-col gap-2">
            {unsaved.length > 0 && !contacts.uploading && (
              <button
                type="button"
                className="pos-btn-primary min-h-[48px] rounded-xl px-6"
                onClick={() => void saveAndLeave(leaveTo)}
              >
                Зберегти й піти
              </button>
            )}
            <button
              type="button"
              className="sq-btn-quiet justify-center min-h-[48px] text-sq-danger"
              onClick={() => {
                setLeaveTo(null);
                navigate(leaveTo);
              }}
            >
              Піти без збереження
            </button>
            <button type="button" className="sq-btn-quiet justify-center min-h-[48px]" onClick={() => setLeaveTo(null)}>
              Залишитися
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
