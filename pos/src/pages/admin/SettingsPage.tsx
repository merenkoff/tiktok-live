// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { FormEvent, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, useAuthStore, sameRemoteMap, useVertical } from '@pos/platform';
import { AboutCard } from '../../components/AboutCard';
import { ProductPhotoField } from '../../components/ProductPhotoField';
import { PageHeader, SectionHead, Segmented } from '../../components/ui/Page';
import { Settings } from '../../platform/glyphs';
import { FiscalSettingsCard } from './FiscalSettingsCard';
import { MODULES } from '../../modules/registry';
import { reportModuleEvent } from '../../modules/telemetry';
import { useModuleSlots } from '../../modules/featureSlots';
import { ModuleSlots } from '../../modules/ModuleSlots';
import type { ModuleRemoteEntry, QrPaymentMode, StoreConfig } from '../../types';
import { parseVersionFromUrl } from '../../lib/moduleRemoteForm';

type CashRoundingChoice = '0' | '10' | '50';

export function SettingsPage() {
  const auth = useAuthStore((s) => s.auth);
  const [name, setName] = useState(auth?.store.name ?? '');
  const [slug, setSlug] = useState(auth?.store.slug ?? '');
  const vertical = useVertical();
  // Whatever this kind of shop has to configure and the others do not — first
  // of them is the florist's assembly charge, which used to be on this page
  // for every store (see `modules/verticals.ts`) — and, since phase Г2, what a
  // feature module of the store configures (`modules/featureSlots.ts`).
  const settingsCards = useModuleSlots('settings.Card');
  const [qrEnabled, setQrEnabled] = useState(false);
  const [qrMode, setQrMode] = useState<QrPaymentMode>('static');
  const [qrImageUrl, setQrImageUrl] = useState<string | null>(null);
  const [qrIban, setQrIban] = useState('');
  const [qrEdrpou, setQrEdrpou] = useState('');
  const [qrRecipient, setQrRecipient] = useState('');
  const [qrPurposeTemplate, setQrPurposeTemplate] = useState('');
  // GTIN column default is TRUE — init checked so it doesn't flash "off" before getStore().
  const [gtinLookupEnabled, setGtinLookupEnabled] = useState(true);
  const [autoPrintReceipt, setAutoPrintReceipt] = useState(false);
  const [actOnRoll, setActOnRoll] = useState(false);
  // «Покупцю є 18 років?» once per receipt with excise goods (migration 102).
  const [ageCheck, setAgeCheck] = useState(false);
  // НБУ № 25: the step a cash total is rounded to (TechDocs/POS_CASH_ROUNDING.md).
  // A string for the segmented control; a number on the wire.
  const [cashRounding, setCashRounding] = useState<CashRoundingChoice>('0');
  // Percent in the field, basis points on the wire — the owner thinks in
  // percent and the column is exact.
  const [enabledModules, setEnabledModules] = useState<Set<string>>(new Set());
  // TikTok LIVE account this store broadcasts from. Setting it is what lets the
  // `tiktok-live` module mint LIVE tokens for staff — see the backend
  // `POST /api/pos/live/session-token`.
  const [liveTiktokUsername, setLiveTiktokUsername] = useState('');
  // Where a module's code comes from is shown here and edited nowhere on this
  // page: which online modules a store runs, and from which release, is the
  // support's to set (the super admin's module catalog, СА3-А). The owner sees
  // what is connected; `PATCH /store` ignores the map.
  const [moduleRemotes, setModuleRemotes] = useState<Record<string, string>>({});
  const [remoteObjects, setRemoteObjects] = useState<Record<string, ModuleRemoteEntry>>({});
  const [remotesChanged, setRemotesChanged] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  function hydrate(store: StoreConfig) {
    setName(store.name);
    setSlug(store.slug);
    setQrEnabled(store.qr_payment_enabled);
    setQrMode(store.qr_payment_mode);
    setQrImageUrl(store.qr_static_image_url);
    setQrIban(store.qr_iban ?? '');
    setQrEdrpou(store.qr_edrpou ?? '');
    setQrRecipient(store.qr_recipient ?? '');
    setQrPurposeTemplate(store.qr_purpose_template ?? '');
    setGtinLookupEnabled(store.gtin_lookup_enabled);
    setAutoPrintReceipt(store.auto_print_receipt);
    setActOnRoll(store.refund_act_on_receipt_printer === true);
    setAgeCheck(store.age_check === true);
    // A backend older than migration 071 sends nothing: off, as it always was.
    setCashRounding(String(store.cash_rounding ?? 0) as CashRoundingChoice);
    setEnabledModules(new Set(store.enabled_modules));
    setLiveTiktokUsername(store.live_tiktok_username ?? '');
    const strings: Record<string, string> = {};
    const objects: Record<string, ModuleRemoteEntry> = {};
    for (const [id, value] of Object.entries(store.module_remotes ?? {})) {
      if (typeof value === 'string') strings[id] = value;
      else objects[id] = value;
    }
    setModuleRemotes(strings);
    setRemoteObjects(objects);
  }

  useEffect(() => {
    void api.getStore().then(hydrate);
  }, []);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const store = await api.updateStore({
        name,
        qr_payment_enabled: qrEnabled,
        qr_payment_mode: qrMode,
        qr_static_image_url: qrImageUrl,
        qr_iban: qrIban || null,
        qr_edrpou: qrEdrpou || null,
        qr_recipient: qrRecipient || null,
        qr_purpose_template: qrPurposeTemplate || null,
        gtin_lookup_enabled: gtinLookupEnabled,
        auto_print_receipt: autoPrintReceipt,
        refund_act_on_receipt_printer: actOnRoll,
        cash_rounding: Number(cashRounding),
        age_check: ageCheck,
        enabled_modules: [...enabledModules],
        live_tiktok_username: liveTiktokUsername.trim() || null,
      });
      // The support may have connected or updated a module since this tab
      // loaded: flag a reload when the map now differs from the one it booted
      // with (same check as the app-wide banner).
      setRemotesChanged(!sameRemoteMap(store.module_remotes));
      hydrate(store);
      // Refresh this tab's session so the sidebar reflects the new module set now.
      void useAuthStore.getState().bootstrap();
      setMessage('Збережено');
    } catch {
      setMessage('Помилка збереження');
    }
  }

  return (
    <div className="space-y-8 animate-fade-up max-w-2xl text-sq-text">
      <PageHeader glyph={Settings} title="Налаштування" subtitle="Базові параметри магазину." />

      <form onSubmit={onSave} className="space-y-9">
        <section>
          <SectionHead title="Магазин" />
          <div className="pt-4 space-y-4">
            <Field label="Назва магазину">
              <input className="sq-input" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2 items-start">
              <Field
                label="Код магазину"
                hint="Вводить власник при першому вході на пристрої; далі продавці входять лише PIN-ом."
              >
                <input className="sq-input" value={slug} disabled />
              </Field>
              <Field
                label="Тип магазину"
                hint="Визначає поля товару та екран продажу. Змінює адміністратор платформи."
              >
                <input className="sq-input" value={vertical.title} disabled />
              </Field>
            </div>
            <p className="text-[15px] text-sq-secondary">Валюта: грн (UAH)</p>
          </div>
        </section>

        {/* Whatever this kind of shop configures and the others do not. It sits
            here because «Тип магазину» is directly above it, and it carries its
            own «Зберегти»: the card is the module's, the form is the host's.
            A module that never loaded adds nothing — this page is the host's
            and a failing CDN must not be able to take it down. */}
        <ModuleSlots
          slots={settingsCards}
          slot="settings.Card"
          props={{}}
          placeholder={<div className="h-28" />}
          onError={(moduleId, err) =>
            reportModuleEvent({ type: 'settings_card_error', moduleId, vertical: vertical.id, error: err })
          }
        />

        <section>
          <SectionHead title="QR-код оплата" />
          <div className="pt-3 space-y-4">
            <SectionLead>
              Каса приймає оплату по QR без автоматичного підтвердження — касир перевіряє успішність
              у застосунку покупця.
            </SectionLead>

            <Toggle checked={qrEnabled} onChange={setQrEnabled}>
              Показувати «QR-код» на екрані оплати
            </Toggle>

            <Field label="Режим">
              <select
                className="sq-input"
                value={qrMode}
                onChange={(e) => setQrMode(e.target.value as QrPaymentMode)}
              >
                <option value="static">Статичний — завантажене зображення QR</option>
                <option value="dynamic">Динамічний — QR з точною сумою (Opendatabot)</option>
              </select>
            </Field>

            <ProductPhotoField
              label="Зображення QR (статичний режим)"
              value={qrImageUrl}
              onChange={setQrImageUrl}
            />

            {qrMode === 'dynamic' && (
              <div className="grid gap-4 sm:grid-cols-2 pt-1">
                <Field label="IBAN отримувача">
                  <input
                    className="sq-input"
                    value={qrIban}
                    onChange={(e) => setQrIban(e.target.value)}
                    placeholder="UA…"
                  />
                </Field>
                <Field label="ЄДРПОУ / РНОКПП">
                  <input className="sq-input" value={qrEdrpou} onChange={(e) => setQrEdrpou(e.target.value)} />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Отримувач">
                    <input
                      className="sq-input"
                      value={qrRecipient}
                      onChange={(e) => setQrRecipient(e.target.value)}
                    />
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field
                    label="Призначення платежу (шаблон)"
                    hint={<>Плейсхолдери: {'{ref}'} — номер чека, {'{store}'} — назва магазину.</>}
                  >
                    <input
                      className="sq-input"
                      value={qrPurposeTemplate}
                      onChange={(e) => setQrPurposeTemplate(e.target.value)}
                      placeholder="Оплата, чек {ref}, {store}"
                    />
                  </Field>
                </div>
              </div>
            )}
          </div>
        </section>

        <section>
          <SectionHead title="Штрихкоди (GTIN)" />
          <div className="pt-3 space-y-3">
            <SectionLead>
              Під час приймання товару каса підтягує назву та бренд за штрихкодом із відкритих
              баз Open Food/Products/Beauty Facts і UPCitemdb. На роботу касира не впливає.
              Виправити чи прибрати конкретний запис — на сторінці «GTIN-довідник».
            </SectionLead>

            <Toggle checked={gtinLookupEnabled} onChange={setGtinLookupEnabled}>
              Шукати товар за штрихкодом
            </Toggle>
          </div>
        </section>

        <section>
          <SectionHead title="Друк чеків" />
          <div className="pt-3 space-y-3">
            <SectionLead>
              Працює лише на робочому місці каси з налаштованим чековим принтером
              (десктоп-застосунок). У браузері та без принтера чек не друкується автоматично.
            </SectionLead>

            <Toggle checked={autoPrintReceipt} onChange={setAutoPrintReceipt}>
              Автоматично друкувати чек після продажу
            </Toggle>

            {/* Migration 114: the refund act on the roll, for a shop with no
                office printer. The A4 sheet stays the default. */}
            <Toggle checked={actOnRoll} onChange={setActOnRoll}>
              Акт про видачу коштів при поверненні — на принтері чеків, а не на А4
            </Toggle>
            <p className="text-[13px] text-sq-muted" data-testid="act-on-roll-hint">
              Акт потрібен, коли покупцю повертають понад 100 ₴. Якщо увімкнено, каса на комп'ютері друкує
              його на стрічці принтера чеків. Термопапір з часом вицвітає, а акт зберігають разом із касовими
              документами — сфотографуйте або зробіть копію. У браузері й на телефоні акт, як і раніше,
              друкується на А4. На касі зміниться після наступного входу.
            </p>
          </div>
        </section>

        <section>
          <SectionHead title="Вік покупця" />
          <div className="pt-3 space-y-3">
            <SectionLead>
              Алкоголь, пиво й тютюн не продають особам до 18 років. Коли увімкнено, каса один раз на чек
              питає «Покупцю є 18 років?», якщо в чеку є підакцизний товар — сам по собі, у техкарті
              (порція з пляшки, коктейль, сет) чи в модифікаторі («+ коньяк»). «Ні» прибирає ці товари з
              чека, а «Так» записується в продаж.
            </SectionLead>
            <Toggle checked={ageCheck} onChange={setAgeCheck}>
              Питати вік покупця для алкоголю й тютюну
            </Toggle>
            <p className="text-[13px] text-sq-muted">На касі зміниться після наступного входу.</p>
          </div>
        </section>

        <section>
          <SectionHead title="Заокруглення готівки" />
          <div className="pt-3 space-y-3">
            <SectionLead>
              Коли в касі немає дрібних монет, суму до сплати готівкою заокруглюють за постановою НБУ
              № 25: до 10 копійок, а без монет по 10 копійок — до 50 (з 1 жовтня 2025 року НБУ їх
              більше не випускає). Картку й QR не заокруглюють ніколи. У чеку з'являються рядки
              «Заокруглення» і «До сплати»; повернення готівкою заокруглюється так само.
            </SectionLead>
            <Segmented<CashRoundingChoice>
              value={cashRounding}
              onChange={setCashRounding}
              ariaLabel="Заокруглення готівки"
              options={[
                { value: '0', label: 'Не заокруглювати', testId: 'cash-rounding-0' },
                { value: '10', label: 'До 10 коп.', testId: 'cash-rounding-10' },
                { value: '50', label: 'До 50 коп.', testId: 'cash-rounding-50' },
              ]}
            />
            <p className="text-[13px] text-sq-muted">
              {cashRounding === '50'
                ? '1–24 коп. — вниз до 00, 25–49 — вгору до 50, 51–74 — вниз до 50, 75–99 — вгору до 00.'
                : cashRounding === '10'
                  ? '1–4 коп. — вниз, 5–9 — вгору до найближчих 10 копійок.'
                  : 'Готівку приймають до копійки — як зараз.'}{' '}
              На касі зміниться після наступного входу.
            </p>
          </div>
        </section>

        {/* Its own endpoint and its own save button — see the card's header for
            why it must not join this page's single all-fields form. The guard
            keeps an older `@pos/platform` (or a test double) from crashing the
            whole settings screen on a method it does not have. */}
        {typeof api.fiscalSettings === 'function' && <FiscalSettingsCard />}

        {/* The guest's QR menu and the place's profile moved to their own page,
            «QR-меню», which the café's marketer reaches too (track МР, М10). */}
        {vertical.id === 'cafe' && (
          <section>
            <SectionHead title="QR-меню для гостей" />
            <div className="pt-3 space-y-3">
              <SectionLead>
                Публікація меню, QR для друку, відгуки гостей, логотип, адреса, години й корковий збір — на
                окремій сторінці.
              </SectionLead>
              <Link to="/admin/qr-menu" className="sq-btn-quiet inline-flex">
                Відкрити «QR-меню»
              </Link>
            </div>
          </section>
        )}

        <section>
          <SectionHead title="TikTok LIVE" />
          <div className="pt-3 space-y-4">
            <SectionLead>
              Нікнейм акаунта, з якого ви ведете прямі ефіри. Після збереження екран «Прямий
              ефір» працює і в касі, і тут — окремий вхід не потрібен.
            </SectionLead>

            <Field label="Нікнейм TikTok" hint="Без «@». Порожнє поле — магазин від’єднано від TikTok LIVE.">
              <input
                className="sq-input"
                value={liveTiktokUsername}
                onChange={(e) => setLiveTiktokUsername(e.target.value)}
                placeholder="my_shop"
                autoComplete="off"
              />
            </Field>
          </div>
        </section>

        <section>
          <SectionHead title="Модулі магазину" />
          <div className="pt-3 space-y-3">
            <SectionLead>
              Вимкнений модуль зникає з меню й стає недоступним у касі та адмінці. Каси
              підхоплять зміни після наступного входу. Назву, порядок та іконку пунктів
              меню змінюють на сторінці <Link to="/admin/appearance" className="sq-link">
              «Вигляд меню»</Link>.
            </SectionLead>

            <ul>
              {/*
                A vertical module is not something an owner chooses here — the sell
                screen renders whichever one matches «Тип магазину» above, and the
                bundled clothing catalog is the fallback. Listing it as "always on"
                would invite the question of how to turn it off.
              */}
              {MODULES.filter((m) => m.core && !m.id.startsWith('vertical-')).map((m) => (
                <li key={m.id} className="sq-row">
                  <label className="min-h-11 py-1.5 flex items-center gap-3">
                    <input type="checkbox" checked disabled className={`${CHECKBOX} opacity-50`} />
                    <span className="flex-1 min-w-0 text-[15px] text-sq-secondary">{m.title}</span>
                    <span className="h-[22px] px-2 rounded-md ring-1 ring-inset ring-sq-divider text-xs font-medium text-sq-secondary inline-flex items-center shrink-0">
                      завжди увімкнено
                    </span>
                  </label>
                </li>
              ))}

              {MODULES.filter((m) => !m.core && m.id !== 'live-selling').map((m) => (
                <li key={m.id} className="sq-row">
                  <label className="min-h-11 py-1.5 flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={enabledModules.has(m.id)}
                      onChange={(e) =>
                        setEnabledModules((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(m.id);
                          else next.delete(m.id);
                          return next;
                        })
                      }
                      className={CHECKBOX}
                    />
                    <span className="flex-1 min-w-0 text-[15px] text-sq-text">{m.title}</span>
                  </label>
                  {enabledModules.has(m.id) && moduleRemotes[m.id] && (
                    <p className="pl-8 pb-3 text-[13px] text-sq-muted">
                      Окрема збірка від підтримки
                      {parseVersionFromUrl(moduleRemotes[m.id]) ? ` · версія ${parseVersionFromUrl(moduleRemotes[m.id])}` : ''}
                    </p>
                  )}
                </li>
              ))}
            </ul>

          </div>
        </section>

        <section>
          <SectionHead title="Онлайн-модулі" />
          <div className="pt-3 space-y-4">
            <SectionLead>
              Модулі, яких немає в самому застосунку каси, — «Столи», «Борги», «Прямий ефір» та інші. Їх
              підключає й оновлює підтримка The Live Shop: напишіть нам, якщо потрібен ще один.
            </SectionLead>

            {Object.keys(remoteObjects).length === 0 ? (
              <p className="text-[15px] text-sq-muted">Поки не підключено жодного.</p>
            ) : (
              <ul data-testid="online-modules">
                {Object.entries(remoteObjects).map(([id, entry]) => {
                  const version = parseVersionFromUrl(entry.url);
                  return (
                    <li key={id} className="sq-row">
                      <div className="min-h-11 py-1.5 flex items-center gap-3">
                        <span className="flex-1 min-w-0 text-[15px] text-sq-text">{entry.title}</span>
                        <span className="h-[22px] px-2 rounded-md ring-1 ring-inset ring-sq-divider text-xs font-medium text-sq-secondary inline-flex items-center shrink-0">
                          {version ? `версія ${version}` : 'підключено'}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <div className="space-y-4 pt-1">
          {remotesChanged && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-4 py-3 text-[15px] text-amber-800">
              <span className="flex-1 min-w-0">Джерело модулів змінилося.</span>
              <button type="button" className="sq-btn-quiet" onClick={() => window.location.reload()}>
                Перезавантажити
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="pos-btn-primary min-h-11 px-5 rounded-sq text-[15px]">
              Зберегти
            </button>
            {message && (
              <p
                className={`text-[15px] font-medium ${
                  message === 'Збережено' ? 'text-sq-success-ink' : 'text-red-600'
                }`}
              >
                {message}
              </p>
            )}
          </div>
        </div>
      </form>

      {/* Who makes the program and on what terms — the same card the till
          shows on «Обладнання»; outside the form, so its links are not
          form content. */}
      <section>
        <SectionHead title="Про програму" />
        <AboutCard />
      </section>
    </div>
  );
}

/** Native checkbox in the accent colour, sized to sit on a 15 px text line. */
const CHECKBOX = 'w-5 h-5 shrink-0 accent-[rgb(var(--sq-blue-rgb))]';

/** A label over its control, the way every owner form reads. */
function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-semibold text-sq-secondary">{label}</span>
      {children}
      {hint && <span className="text-[13px] text-sq-muted">{hint}</span>}
    </label>
  );
}

/** A checkbox row: the box, then the sentence it switches. */
function Toggle({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="min-h-11 flex items-center gap-3 text-[15px] text-sq-text">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className={CHECKBOX}
      />
      <span>{children}</span>
    </label>
  );
}

/** The quiet sentence under a section head that says what the section is for. */
function SectionLead({ children }: { children: ReactNode }) {
  return <p className="text-[15px] leading-relaxed text-sq-secondary">{children}</p>;
}
