// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import axios from 'axios';
import {
  ACCOUNT_FIELD_WORD,
  AUDIENCE_WORD,
  NOTICE_LIFTED,
  STATE_TONE,
  STATE_WORD,
  accountDraftOf,
  addonPriceText,
  devicesIncluded,
  extraDevicesText,
  methodWord,
  noticeIsStale,
  paidUntilText,
  parseUah,
  rebaseAccountDraft,
  recurringOf,
  uaDay,
  uah,
  uahInput,
  type AccountDraft,
} from '../lib/billing';
import { superApi, superErrorText, type SuperAccountInput, type SuperStoreBilling, type SuperStoreRow } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';
import { Pill } from '../ui/Pill';
import { toast } from '../ui/toast';
import { useConfirm } from '../ui/useConfirm';
import { AddonPriceDialog, SettlePaidDialog, type AddonChoice } from './AddonDialogs';
import { NoticeDialog, NoticePreview } from './NoticeDialog';
import { PaymentDialog } from './PaymentDialog';

/** What a one-time extra's decision is said as on its row (Д22). */
const SETTLED_WORD = { paid: 'оплачено разово', waived: 'власник не платить' } as const;

/**
 * A store's «Білінг» tab (TechDocs/POS_SUPER_ADMIN_V2.md, СА8): the operator's
 * ledger of this store — the tariff with its agreed price, the paid extras on
 * the account, the payments written down by hand — what the store is over, and
 * the one line of text it may be shown.
 *
 * Nothing on this tab blocks, limits or slows the store: an overdue account
 * and a store with six tills on a tariff for four work exactly as before. The
 * server counts; the operator decides whether to say anything.
 *
 * Every write answers the account as it stands after it, so the tab never
 * re-reads — and a write that leaves the store over nothing takes a notice
 * that hung for that reason back by itself, which the tab says out loud.
 */
export function StoreBilling({ store }: { store: SuperStoreRow }) {
  // `undefined` — reading; `null` — the server keeps no ledger (older than СА8).
  const [billing, setBilling] = useState<SuperStoreBilling | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'payment' | 'notice' | null>(null);
  const [priced, setPriced] = useState<AddonChoice | null>(null);
  const [paying, setPaying] = useState<{ module_id: string; title: string; price_cents: number } | null>(null);
  const [confirm, confirmSheet] = useConfirm();
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setError(null);
    try {
      const next = await superApi.storeBilling(store.id);
      if (mine === request.current) setBilling(next);
    } catch (err) {
      if (mine !== request.current) return;
      if (axios.isAxiosError(err) && err.response?.status === 404) setBilling(null);
      else setError(superErrorText(err));
    }
  }, [store.id]);

  useEffect(() => {
    void load();
  }, [load]);

  /** A write's answer becomes the tab; a read that started before it is dropped. */
  const applied = useCallback((next: SuperStoreBilling, said: string) => {
    request.current += 1;
    setBilling(next);
    toast(next.notice_lifted ? `${said} ${NOTICE_LIFTED}` : said);
  }, []);

  async function run(write: () => Promise<SuperStoreBilling>, said: string | ((next: SuperStoreBilling) => string)) {
    if (busy) return;
    setBusy(true);
    try {
      const next = await write();
      applied(next, typeof said === 'function' ? said(next) : said);
    } catch (err) {
      toast(superErrorText(err), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  if (billing === null) {
    return <p className="text-[15px] text-sq-muted">Сервер ще не веде обліку оплат — оновіть API.</p>;
  }
  if (billing === undefined) {
    return error ? (
      <p role="alert" className="text-[15px] text-sq-danger">
        {error}{' '}
        <Button variant="link" onClick={() => void load()}>
          Спробувати ще раз
        </Button>
      </p>
    ) : (
      <p className="text-[15px] text-sq-muted">Завантаження…</p>
    );
  }

  const account = billing.account;

  async function stop() {
    const yes = await confirm({
      title: `Припинити облік «${store.name}»?`,
      message: 'Тариф і допи з обліку зникнуть, записані платежі лишаться. Магазин працюватиме як працював — його просто перестануть порівнювати з тарифом.',
      confirmLabel: 'Припинити облік',
      tone: 'danger',
    });
    if (yes) await run(() => superApi.stopAccount(store.id), 'Облік припинено.');
  }

  async function removePayment(id: number, sum: string) {
    const yes = await confirm({
      title: `Видалити платіж ${sum}?`,
      message: '«Оплачено до» повернеться на день, що був до цього платежу, — якщо з того часу його не змінювали.',
      confirmLabel: 'Видалити',
      tone: 'danger',
    });
    if (!yes) return;
    await run(
      () => superApi.deletePayment(store.id, id),
      (next) =>
        next.paid_until_change === 'restored'
          ? `Платіж видалено, «оплачено до» повернуто${next.account?.paid_until ? ` на ${uaDay(next.account.paid_until)}` : ''}.`
          : next.paid_until_change === 'kept'
            ? 'Платіж видалено. «Оплачено до» з того часу змінювали — його не чіпали.'
            : 'Платіж видалено.'
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="store-billing">
      <Card title="Стан">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={STATE_TONE[billing.state]}>{STATE_WORD[billing.state]}</Pill>
          {account && <span className="text-[15px] text-sq-secondary">{paidUntilText(billing)}</span>}
        </div>
        {account ? (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {billing.state === 'launch' ? (
                <>
                  <Fact label="Зараз" value={uah(0)} />
                  <Fact label="Після запуску" value={`${uah(recurringOf(billing))} / міс`} />
                </>
              ) : (
                <Fact label="На місяць" value={uah(billing.monthly_cents)} />
              )}
              <Fact label="Пристроїв у роботі" value={`${billing.usage.tills + billing.usage.tablets} з ${devicesIncluded(billing)}`} />
              <Fact label="Кас" value={String(billing.usage.tills)} />
              <Fact label="Планшетів" value={String(billing.usage.tablets)} />
            </dl>
            {billing.state === 'launch' && (
              <p className="text-[14px] text-sq-secondary" data-testid="launch-note">
                Поки триває безкоштовний запуск, нічого не нараховується — ні тариф, ні допи. Після{' '}
                {account.launch_until ? uaDay(account.launch_until) : 'кінця запуску (дату ще не вказано)'} — {uah(recurringOf(billing))} на місяць
                за тарифом і допами нижче.
              </p>
            )}
            {(billing.launch_once ?? []).length > 0 && (
              <div className="rounded-sq bg-sq-selected px-3 py-2 text-[14px] text-sq-text" data-testid="launch-once">
                <p className="font-semibold">
                  {billing.state === 'launch'
                    ? 'Разові допи, узяті в запуск: у день платного тарифу власник вирішить, чи платити.'
                    : 'Разові допи, узяті в запуск: власник вирішує, чи платити.'}
                </p>
                <ul className="mt-1 space-y-1">
                  {(billing.launch_once ?? []).map((once) => (
                    <li key={once.module_id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="min-w-0 flex-1">
                        «{once.title}» — {uah(once.price_cents)} разово
                      </span>
                      <Button size="sm" disabled={busy} onClick={() => setPaying(once)}>
                        Заплатить
                      </Button>
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () => superApi.settleStoreAddon(store.id, once.module_id, { outcome: 'waived' }),
                            `«${once.title}»: записано, що власник не платить.`
                          )
                        }
                      >
                        Не платить
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {billing.issues.length > 0 ? (
              <div className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="billing-issues">
                <p className="font-semibold">Магазин використовує більше, ніж оплачено:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {billing.issues.map((issue) => (
                    <li key={`${issue.kind}:${issue.module_id ?? ''}`}>{issue.text}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-[15px] text-sq-secondary">Перевищень немає.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => setDialog('payment')}>
                Записати платіж
              </Button>
              {!billing.notice && (
                <Button onClick={() => setDialog('notice')}>{billing.issues.length > 0 ? 'Натякнути магазину…' : 'Написати магазину…'}</Button>
              )}
            </div>
            <p className="text-[13px] text-sq-muted">
              У тариф рахуються всі пристрої магазину, що виходили на зв’язок за останні 30 днів: комп’ютерні каси, планшети й телефони офіціантів. Веб-кабінет у браузері не рахується. Нічого з цього магазин не блокує.
            </p>
          </>
        ) : (
          <p className="text-[15px] text-sq-secondary">
            Облік цього магазину не ведеться: нічого не рахується й ні з чим не порівнюється. Оберіть тариф праворуч, щоб почати.
          </p>
        )}
      </Card>

      {/* Follows the account after every write, keeping what the operator typed. */}
      <AccountForm
        billing={billing}
        startPlan={store.fiscal.provider === 'cashalot' ? 'cashalot-prro' : 'external-prro'}
        busy={busy}
        onSave={(input) => run(() => superApi.saveAccount(store.id, input), account ? 'Тариф збережено.' : 'Облік розпочато.')}
        onStop={() => void stop()}
      />

      {account && (
        <Card title="Платні допи">
          {billing.addons.length === 0 && billing.unbilled.length === 0 ? (
            <p className="text-[15px] text-sq-muted">Платних модулів у магазину немає.</p>
          ) : (
            <ul className="divide-y divide-sq-divider/70">
              {billing.addons.map((addon) => (
                <li key={addon.module_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0" data-testid={`addon-${addon.module_id}`}>
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold text-sq-text">{addon.title}</span>
                    <span className="block text-[13px] text-sq-muted">
                      {[
                        addonPriceText(addon),
                        listedDiffers(billing, addon) ? `за прайсом ${listedText(billing, addon.module_id)}` : null,
                        extraDevicesText(addon),
                        addon.settled ? SETTLED_WORD[addon.settled] : null,
                        addon.connected ? null : 'модуль зараз не підключено',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  {addon.settled && (
                    <Button
                      variant="link"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void run(() => superApi.settleStoreAddon(store.id, addon.module_id, { outcome: null }), `«${addon.title}»: рішення скасовано.`)
                      }
                    >
                      Скасувати рішення
                    </Button>
                  )}
                  <Button variant="link" size="sm" disabled={busy} onClick={() => setPriced(choiceOf(billing, addon, true))}>
                    Змінити ціну
                  </Button>
                  <Button
                    variant="dangerLink"
                    size="sm"
                    disabled={busy}
                    onClick={() => void run(() => superApi.removeStoreAddon(store.id, addon.module_id), `«${addon.title}» прибрано з тарифу.`)}
                  >
                    Прибрати
                  </Button>
                </li>
              ))}
              {billing.unbilled.map((addon) => (
                <li key={addon.module_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0" data-testid={`unbilled-${addon.module_id}`}>
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold text-sq-text">{addon.title}</span>
                    <span className="block text-[13px] text-sq-danger">
                      підключено, а в тарифі немає{extraDevicesText(addon) ? ` · з ним ${extraDevicesText(addon)}` : ''}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void run(() => superApi.setStoreAddon(store.id, addon.module_id), `«${addon.title}» додано до тарифу.`)}
                  >
                    Додати за {addonPriceText(addon)}
                  </Button>
                  <Button variant="link" size="sm" disabled={busy} onClick={() => setPriced(choiceOf(billing, addon, false))}>
                    Інша ціна…
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[13px] text-sq-muted">
            Ціна допу фіксується за магазином у день, коли його додано: зміна прайсу її не рухає. «Інша ціна…» і «Змінити ціну» — ціна лише для
            цього магазину, 0 ₴ — безкоштовно. Під час безкоштовного запуску допи не нараховуються. Сам модуль підключається на вкладці «Модулі».
          </p>
        </Card>
      )}

      <Card
        title="Платежі"
        aside={
          account && (
            <Button variant="link" size="sm" onClick={() => setDialog('payment')}>
              Записати платіж
            </Button>
          )
        }
      >
        {billing.payments.length === 0 ? (
          <p className="text-[15px] text-sq-muted">Платежів ще не записано.</p>
        ) : (
          <ul className="divide-y divide-sq-divider/70" data-testid="payments">
            {billing.payments.map((payment) => (
              <li key={payment.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0">
                <span className="w-24 shrink-0 tabular-nums text-sq-secondary">{uaDay(payment.paid_on)}</span>
                <span className="min-w-0 flex-1">
                  <span className="font-semibold tabular-nums text-sq-text">{uah(payment.amount_cents)}</span>
                  <span className="block text-[13px] text-sq-muted">
                    {[methodWord(payment.method), payment.paid_until ? `оплачено до ${uaDay(payment.paid_until)}` : 'разовий', payment.note]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <Button variant="dangerLink" size="sm" disabled={busy} onClick={() => void removePayment(payment.id, uah(payment.amount_cents))}>
                  Видалити
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Натяк магазину">
        {billing.notice ? (
          <>
            <NoticePreview text={billing.notice.text} />
            <p className="text-[14px] text-sq-secondary">
              {billing.licence_notice ? 'Надіслано' : 'Магазин бачить цю смугу'} з {new Date(billing.notice.created_at).toLocaleDateString('uk-UA')} ·{' '}
              {AUDIENCE_WORD[billing.notice.audience]}.
            </p>
            {billing.licence_notice && <LicenceNoticeFirst />}
            {noticeIsStale(billing) && (
              <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="notice-stale">
                За обліком магазин зараз нічого не перевищує, а натяк висить. Зніміть його, якщо він був про оплату.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setDialog('notice')}>Змінити</Button>
              <Button variant="danger" disabled={busy} onClick={() => void run(() => superApi.clearStoreNotice(store.id), 'Натяк знято.')}>
                Зняти натяк
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[15px] text-sq-secondary">
              Магазину нічого не показується. Натяк — один рядок тексту смугою вгорі його екранів, яку не можна закрити; більше він нічого не робить.
            </p>
            {billing.licence_notice && <LicenceNoticeFirst />}
            <div>
              <Button onClick={() => setDialog('notice')}>Написати натяк…</Button>
            </div>
          </>
        )}
      </Card>

      {priced && (
        <AddonPriceDialog
          billing={billing}
          addon={priced}
          onDone={(next) => applied(next, priced.onAccount ? `«${priced.title}»: ціну змінено.` : `«${priced.title}» додано до тарифу.`)}
          onClose={() => setPriced(null)}
        />
      )}
      {paying && (
        <SettlePaidDialog
          billing={billing}
          addon={paying}
          onDone={(next) => applied(next, `«${paying.title}»: разову оплату записано.`)}
          onClose={() => setPaying(null)}
        />
      )}
      {dialog === 'payment' && (
        <PaymentDialog billing={billing} onDone={(next) => applied(next, 'Платіж записано.')} onClose={() => setDialog(null)} />
      )}
      {dialog === 'notice' && (
        <NoticeDialog
          billing={billing}
          onDone={(next) =>
            applied(next, next.licence_notice ? 'Натяк збережено. Магазин побачить його, коли копія матиме ліцензійний ключ.' : 'Магазин побачить натяк із наступним входом.')
          }
          onClose={() => setDialog(null)}
        />
      )}
      {confirmSheet}
    </div>
  );
}

/**
 * The tariff: plan, agreed price, tills it includes, the last paid day, the
 * operator's note. The form keeps a draft: when the stored account changes
 * under it (a payment moved «оплачено до»), a field the operator has not
 * touched follows, a typed one stays, and a typed one whose stored value
 * changed meanwhile is named — saving writes the typed value over it.
 */
function AccountForm({
  billing,
  startPlan,
  busy,
  onSave,
  onStop,
}: {
  billing: SuperStoreBilling;
  /** The tariff a new account starts on: the one for the store's own ПРРО. */
  startPlan: string;
  busy: boolean;
  onSave: (input: SuperAccountInput) => void;
  onStop: () => void;
}) {
  const account = billing.account;
  const startPrice = billing.plans.find((p) => p.id === startPlan)?.price_cents ?? 0;
  const stored = accountDraftOf(account, { plan: startPlan, price_cents: startPrice, tills: 4 });
  const storedKey = JSON.stringify(stored);
  const [draft, setDraft] = useState(stored);
  const [base, setBase] = useState(stored);
  const [baseKey, setBaseKey] = useState(storedKey);
  const [conflicts, setConflicts] = useState<Array<keyof AccountDraft>>([]);
  const [error, setError] = useState<string | null>(null);

  // The stored account moved: rebase the draft on it during render, so the
  // form never shows a frame with the old values.
  if (storedKey !== baseKey) {
    const rebased = rebaseAccountDraft(draft, base, stored);
    setBaseKey(storedKey);
    setBase(stored);
    setDraft(rebased.draft);
    setConflicts(rebased.conflicts);
  }

  const set = (field: keyof AccountDraft) => (value: string) => setDraft((d) => ({ ...d, [field]: value }));
  const { plan, price, tills, paidUntil, launchFree, launchUntil, note } = draft;
  const inLaunch = launchFree === 'yes';
  // A tariff no account is put on any more («Період запуску», Д21) still shows what it is.
  const retired = account && !billing.plans.some((p) => p.id === account.plan) ? account : null;

  function pickPlan(next: string) {
    // A tariff with a listed price brings it; «своя домовленість» keeps what is typed.
    const listed = billing.plans.find((p) => p.id === next)?.price_cents;
    setDraft((d) => ({ ...d, plan: next, ...(typeof listed === 'number' ? { price: uahInput(listed) } : {}) }));
  }

  function save() {
    const cents = parseUah(price);
    const count = Number(tills);
    if (cents === null) {
      setError('Ціна — сума в гривнях, наприклад 200 або 199,50.');
      return;
    }
    if (!Number.isInteger(count) || count < 1) {
      setError('Пристроїв у тарифі — ціле число від 1.');
      return;
    }
    setError(null);
    setConflicts([]);
    onSave({
      plan,
      price_cents: cents,
      tills_included: count,
      paid_until: paidUntil || null,
      launch_free: inLaunch,
      launch_until: inLaunch ? launchUntil || null : null,
      note: note.trim() || null,
    });
  }

  return (
    <Card title="Тариф">
      <form
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Тариф" hint={inLaunch ? 'Той, на який магазин перейде після безкоштовного запуску.' : undefined}>
          <select aria-label="Тариф" value={plan} onChange={(e) => pickPlan(e.target.value)} className={INPUT}>
            {retired && retired.plan === plan && <option value={retired.plan}>{retired.plan_title} — оберіть тариф</option>}
            {billing.plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
                {typeof p.price_cents === 'number' ? ` — ${uah(p.price_cents)}` : ''}
              </option>
            ))}
          </select>
        </Field>
        <div className="space-y-2 rounded-sq bg-sq-bg px-3 py-2">
          <label className="flex items-center gap-2 text-[15px] text-sq-text">
            <input
              type="checkbox"
              aria-label="Безкоштовний запуск"
              checked={inLaunch}
              onChange={(e) => set('launchFree')(e.target.checked ? 'yes' : '')}
            />
            Безкоштовний запуск — поки триває, не нараховується нічого, допи теж
          </label>
          {inLaunch && (
            <Field label="Безкоштовно до" hint="Останній безкоштовний день. Порожньо — дату ще не домовлено; запуск триває, доки її не вкажете.">
              <input
                aria-label="Безкоштовно до"
                type="date"
                value={launchUntil}
                onChange={(e) => set('launchUntil')(e.target.value)}
                className={INPUT}
              />
            </Field>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Ціна на місяць, ₴" hint={inLaunch ? 'Після запуску. Зафіксована за цим магазином.' : 'Зафіксована за цим магазином.'}>
            <input aria-label="Ціна тарифу" inputMode="decimal" value={price} onChange={(e) => set('price')(e.target.value)} className={INPUT} />
          </Field>
          <Field label="Пристроїв у тарифі" hint={devicesHint(billing)}>
            <input aria-label="Пристроїв у тарифі" inputMode="numeric" value={tills} onChange={(e) => set('tills')(e.target.value)} className={INPUT} />
          </Field>
          <Field label="Оплачено до" hint={inLaunch ? 'Останній оплачений день після запуску; поки порожньо.' : 'Останній оплачений день.'}>
            <input aria-label="Оплачено до" type="date" value={paidUntil} onChange={(e) => set('paidUntil')(e.target.value)} className={INPUT} />
          </Field>
        </div>
        <Field label="Нотатка" hint="Про домовленість із клієнтом. Магазин її ніколи не бачить.">
          <textarea aria-label="Нотатка про оплату" rows={2} value={note} maxLength={1000} onChange={(e) => set('note')(e.target.value)} className={`${INPUT} resize-y`} />
        </Field>
        {conflicts.length > 0 && (
          <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="account-conflict">
            Поки ви редагували, у записі змінилось:{' '}
            {conflicts.map((field) => `«${ACCOUNT_FIELD_WORD[field]}» — тепер ${storedWord(field, stored, billing.plans)}`).join('; ')}. «Зберегти тариф»
            запише значення з форми.
          </p>
        )}
        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy}>
            {account ? 'Зберегти тариф' : 'Почати облік'}
          </Button>
          {account && (
            <Button variant="dangerLink" size="sm" disabled={busy} onClick={onStop}>
              Припинити облік
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}

/**
 * The copy has no valid licence key and its own notice is due: the session
 * answer carries one strip, that one comes first, and the store's notice
 * waits behind it until the copy has a key.
 */
function LicenceNoticeFirst() {
  return (
    <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="notice-licence-first">
      Зараз магазини бачать у цій смузі попередження копії без ліцензійного ключа, а не натяк: смуга одна, і попередження йде першим. Натяк
      з’явиться, щойно копія матиме дійсний ключ.
    </p>
  );
}

/** A stored value as the conflict line says it. */
function storedWord(field: keyof AccountDraft, stored: AccountDraft, plans: SuperStoreBilling['plans']): string {
  const value = stored[field];
  if (!value.trim()) return field === 'launchFree' ? 'ні' : '—';
  if (field === 'plan') return plans.find((p) => p.id === value)?.title ?? value;
  if (field === 'paidUntil' || field === 'launchUntil') return uaDay(value);
  if (field === 'launchFree') return value === 'yes' ? 'так' : 'ні';
  if (field === 'price') return `${value} ₴`;
  return value;
}

/** The tariff field's hint: what counts, and what the account's extras add on top. */
function devicesHint(billing: SuperStoreBilling): string {
  const adding = billing.addons.filter((a) => (a.extra_devices ?? 0) > 0);
  const base = 'Каси, планшети й телефони разом.';
  if (adding.length === 0) return base;
  return `${base} ${adding.map((a) => `«${a.title}» додає ще ${a.extra_devices}`).join(', ')} — разом ${devicesIncluded(billing)}.`;
}

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3 rounded-card bg-white p-5 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-bold text-sq-blue">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[13px] text-sq-muted">{label}</dt>
      <dd className="text-[17px] font-semibold tabular-nums text-sq-heading">{value}</dd>
    </div>
  );
}

/** The price list's own price of an extra, in words; '' when the list does not price it. */
function listedText(billing: SuperStoreBilling, moduleId: string): string {
  const listed = billing.prices.find((p) => p.module_id === moduleId);
  return listed ? addonPriceText(listed) : '';
}

/** The store pays for this extra otherwise than the price list says. */
function listedDiffers(billing: SuperStoreBilling, addon: { module_id: string; price_cents: number; period: string }): boolean {
  const listed = billing.prices.find((p) => p.module_id === addon.module_id);
  return Boolean(listed) && (listed!.price_cents !== addon.price_cents || listed!.period !== addon.period);
}

/** What the price dialog opens with: the store's own price on the account, else the list's. */
function choiceOf(
  billing: SuperStoreBilling,
  addon: { module_id: string; title: string; price_cents: number; period: AddonChoice['period'] },
  onAccount: boolean
): AddonChoice {
  const listed = billing.prices.find((p) => p.module_id === addon.module_id);
  return {
    module_id: addon.module_id,
    title: addon.title,
    price_cents: addon.price_cents,
    period: addon.period,
    listed: listed ? { price_cents: listed.price_cents, period: listed.period } : null,
    onAccount,
  };
}
