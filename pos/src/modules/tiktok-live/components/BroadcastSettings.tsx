// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// «Ефір з кодами» on `/admin/live` (track ЕФ, ЕФ8, TechDocs/POS_LIVE_DESK.md
// §18): how long the goods are held after the broadcast, the night pause, the
// queue, which ways to the cart the buyers get (Ф16), «беру» for the goods in
// the frame (П3, off by default), «лише після оплати» by a rule, and the
// desk's sound on this device. Saved apart from the Telegram settings around
// it — they live on the LIVE account, these on the store — so it is a section
// with its own button, never a form inside the page's form.

import { useEffect, useState } from 'react';
import { SectionHead } from '@pos/platform/ui';
import { deskApi, deskError, deskStatus } from '../lib/deskApi';
import { HostTooOldError } from '../lib/hostPlatform';
import { useDeskChime } from '../hooks/useDeskChime';
import { hoarderChoiceText, holdChoiceText } from '../lib/settingsWords';
import type { LiveBroadcastSettings } from '../types';

const HOLD_CHOICES = [30, 60, 120, 180, 240, 480, 720, 1440, 2880, 4320];
const QUEUE_CHOICES = [1, 3, 5, 10, 20, 30, 50];
const HOARDER_CHOICES = [0, 1, 2, 3, 5];
/** ЕФ10, Е21: a cart put aside at the till — from an hour to a week (the server's bounds). */
const TILL_HOLD_CHOICES = [60, 180, 360, 720, 1440, 2880, 4320, 7200, 10080];

type Status = 'loading' | 'ready' | 'unavailable' | 'error';

function isBroadcastSettings(s: unknown): s is LiveBroadcastSettings {
  if (!s || typeof s !== 'object') return false;
  const v = s as Partial<LiveBroadcastSettings>;
  const p = v.paths as Partial<LiveBroadcastSettings['paths']> | undefined;
  return (
    typeof v.hold_minutes === 'number' &&
    typeof v.waitlist_limit === 'number' &&
    typeof v.hoarder_lapses === 'number' &&
    typeof v.night_pause === 'boolean' &&
    typeof v.frame_claims === 'boolean' &&
    !!p &&
    typeof p.link === 'boolean' &&
    typeof p.reserves === 'boolean' &&
    typeof p.bot === 'boolean'
  );
}

export function BroadcastSettings() {
  const [status, setStatus] = useState<Status>('loading');
  const [stored, setStored] = useState<LiveBroadcastSettings | null>(null);
  const [draft, setDraft] = useState<LiveBroadcastSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const sound = useDeskChime(null);

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    deskApi
      .settings()
      .then((s) => {
        if (!alive) return;
        // Anything but the settings (a page a static host answered with, an
        // older server's other shape) means the section is not there yet —
        // never a crash of the page around it.
        if (!isBroadcastSettings(s)) {
          setStatus('unavailable');
          return;
        }
        setStored(s);
        setDraft(s);
        setStatus('ready');
      })
      .catch((e) => {
        if (!alive) return;
        // An older shell (no `api.posRequest`) or server (404): the section is
        // simply not there yet. Anything else — no network included — is a
        // failure to read, with «Спробувати ще раз», never a section gone.
        setStatus(e instanceof HostTooOldError || deskStatus(e) === 404 ? 'unavailable' : 'error');
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  if (status === 'unavailable') return null;
  if (status === 'loading' || !draft || !stored) {
    return (
      <section data-testid="broadcast-settings">
        <SectionHead title="Ефір з кодами" />
        {status === 'error' ? (
          <p className="pt-2 text-[15px] text-sq-danger">
            Не вдалося прочитати налаштування ефіру.{' '}
            <button type="button" className="font-semibold text-sq-blue" onClick={() => setAttempt((n) => n + 1)}>
              Спробувати ще раз
            </button>
          </p>
        ) : (
          <p className="pt-2 text-[15px] text-sq-muted">Завантаження…</p>
        )}
      </section>
    );
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(stored);
  const change = (patch: Partial<LiveBroadcastSettings>) => {
    setDraft({ ...draft, ...patch });
    setMessage(null);
  };
  const changePath = (key: keyof LiveBroadcastSettings['paths'], on: boolean) =>
    change({ paths: { ...draft.paths, [key]: on } });

  async function save() {
    if (!draft) return;
    setSaving(true);
    setMessage(null);
    try {
      const saved = await deskApi.saveSettings(draft);
      setStored(saved);
      setDraft(saved);
      setMessage({ ok: true, text: 'Збережено. Діє з наступної заявки — бронь, що вже рахується, не змінюється.' });
    } catch (e) {
      setMessage({ ok: false, text: deskError(e, 'Не вдалося зберегти — спробуйте ще раз.') });
    } finally {
      setSaving(false);
    }
  }

  const noPath = !draft.paths.link && !draft.paths.reserves && !draft.paths.bot;

  return (
    <section data-testid="broadcast-settings">
      <SectionHead title="Ефір з кодами" />
      <div className="space-y-5 pt-2">
        <p className="text-[13px] text-sq-muted">
          Для ефіру, де покупці пишуть код товару й розмір («A12 98»). Діє в магазині для всіх, хто веде ефір.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Бронь після ефіру" hint="Поки ефір іде, речі тримаються без строку; після — ще стільки.">
            <select
              className="sq-input"
              value={draft.hold_minutes}
              onChange={(e) => change({ hold_minutes: Number(e.target.value) })}
              data-testid="hold-minutes"
            >
              {[...new Set([...HOLD_CHOICES, stored.hold_minutes])]
                .sort((a, b) => a - b)
                .map((m) => (
                  <option key={m} value={m}>
                    {holdChoiceText(m)}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Черга на розмір" hint="Скільки людей може чекати, коли розмір закінчився.">
            <select
              className="sq-input"
              value={draft.waitlist_limit}
              onChange={(e) => change({ waitlist_limit: Number(e.target.value) })}
              data-testid="waitlist-limit"
            >
              {[...new Set([...QUEUE_CHOICES, stored.waitlist_limit])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? '1 людина' : `до ${n} людей`}
                  </option>
                ))}
            </select>
          </Field>
        </div>

        <Toggle
          checked={draft.night_pause}
          onChange={(on) => change({ night_pause: on })}
          title="Нічна пауза"
          text="З 23:00 до 7:00 бронь не згорає: ефір о 22:00 з бронню на 2 години тримає речі до 8:00 ранку."
          testId="night-pause"
        />

        <div className="space-y-3">
          <p className="text-[13px] font-semibold text-sq-secondary">Як покупець доходить до кошика</p>
          <Toggle
            checked={draft.paths.link}
            onChange={(on) => changePath('link', on)}
            title="Посилання від продавчині"
            text="У «Розборі» — особисте посилання кожному покупцю й готовий текст для Viber, Telegram чи Instagram."
            testId="path-link"
          />
          <Toggle
            checked={draft.paths.reserves}
            onChange={(on) => changePath('reserves', on)}
            title="Сторінка «Мої резерви»"
            text="Посилання в профілі TikTok: покупець вводить нік і телефон, пише код у чаті ефіру — і бачить свій кошик."
            testId="path-reserves"
          />
          <Toggle
            checked={draft.paths.bot}
            onChange={(on) => changePath('bot', on)}
            title="Бот Telegram"
            text="Покупець надсилає боту свій нік, пише код у чаті — і бот сам шле посилання на кошик, нагадування й «річ звільнилась»."
            testId="path-bot"
          />
          {noPath && (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-800">
              Усі шляхи вимкнено: покупці не отримають посилання на кошик — замовлення доведеться оформлювати вручну.
            </p>
          )}
        </div>

        <Toggle
          checked={draft.frame_claims}
          onChange={(on) => change({ frame_claims: on })}
          title="«Беру» без коду — на товар у кадрі"
          text="Короткий коментар «беру», «моє», «+» з розміром стає заявкою на те, що зараз у кадрі на пульті. Буває, що хтось пише «беру» не тому — тому вимкнено, доки ви не вирішите інакше."
          testId="frame-claims"
        />

        <Field
          label="«Лише після оплати» — автоматично"
          hint="Покупець, чия бронь згоряла стільки разів після останнього замовлення, далі нічого не бронює: заявки видно, але річ дістанеться тому, хто першим оформить. Позначку можна зняти на пульті."
        >
          <select
            className="sq-input"
            value={draft.hoarder_lapses}
            onChange={(e) => change({ hoarder_lapses: Number(e.target.value) })}
            data-testid="hoarder-lapses"
          >
            {[...new Set([...HOARDER_CHOICES, stored.hoarder_lapses])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {hoarderChoiceText(n)}
                </option>
              ))}
          </select>
        </Field>

        {(draft.till_hold_minutes !== undefined || draft.nick_cart !== undefined) && (
          <div className="space-y-4">
            <p className="text-[13px] font-semibold text-sq-secondary">Кошик з каси</p>
            {draft.till_hold_minutes !== undefined && (
              <Field
                label="Строк кошика з каси"
                hint="Скільки тримаються речі, відкладені кнопкою «Відкласти для покупця» на касі чи «Новий кошик» на пульті. Нічна пауза діє і тут."
              >
                <select
                  className="sq-input"
                  value={draft.till_hold_minutes}
                  onChange={(e) => change({ till_hold_minutes: Number(e.target.value) })}
                  data-testid="till-hold-minutes"
                >
                  {[...new Set([...TILL_HOLD_CHOICES, stored.till_hold_minutes ?? 4320])]
                    .sort((a, b) => a - b)
                    .map((m) => (
                      <option key={m} value={m}>
                        {holdChoiceText(m)}
                      </option>
                    ))}
                </select>
              </Field>
            )}
            {draft.nick_cart !== undefined && (
              <Toggle
                checked={draft.nick_cart}
                onChange={(on) => change({ nick_cart: on })}
                title="Кошик за ніком без коду"
                text="На сторінці «Мої резерви» покупець відкриває свій кошик, лише назвавши нік, — без коду в чаті й без ефіру. Хто знає чужий нік, побачить чужий кошик (не телефон і не адресу), тому вимкнено, доки ви не вирішите інакше. Оформити кошик, за яким уже є телефон, можна лише на той самий телефон."
                testId="nick-cart"
              />
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !dirty}
            className="pos-btn-primary min-h-11 rounded-sq px-5 text-[15px] disabled:opacity-50"
            data-testid="broadcast-settings-save"
          >
            {saving ? 'Збереження…' : 'Зберегти налаштування ефіру'}
          </button>
          {message && (
            <span role="status" className={`text-sm ${message.ok ? 'text-sq-success-ink' : 'text-sq-danger'}`}>
              {message.text}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-sq-sidebar px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-sq-heading">Звук нової заявки на цьому пристрої</p>
            <p className="text-[13px] text-sq-muted">
              Тихий дзвіночок на кожну заявку й нижчий — на ту, що чекає дії. Вмикається окремо на кожному ноутбуці й телефоні.
            </p>
          </div>
          <button
            type="button"
            onClick={sound.toggle}
            aria-pressed={sound.on}
            className="sq-btn-quiet"
            data-testid="sound-toggle"
          >
            {sound.on ? 'Звук увімкнено' : 'Звук вимкнено'}
          </button>
        </div>
      </div>
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-semibold text-sq-secondary">{label}</span>
      {children}
      {hint && <span className="text-[13px] text-sq-muted">{hint}</span>}
    </label>
  );
}

function Toggle({
  checked,
  onChange,
  title,
  text,
  testId,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  title: string;
  text: string;
  testId: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        className="mt-1 h-5 w-5 shrink-0 accent-sq-blue"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        data-testid={testId}
      />
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold text-sq-heading">{title}</span>
        <span className="block text-[13px] text-sq-muted">{text}</span>
      </span>
    </label>
  );
}
