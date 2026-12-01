// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check } from '../../platform/glyphs';
import { STATUS_LABEL, healthInfo, providerTitle, statusOf } from '../lib/storeList';
import { superApi, superErrorText, type SuperStoreCard, type SuperStoreRow, type SuperStoreStatus } from '../superApi';
import { Button } from '../ui/Button';
import { FIELD, INPUT } from '../ui/classes';
import { Field } from '../ui/Field';
import { Pill, type PillTone } from '../ui/Pill';
import { toast } from '../ui/toast';
import { OwnerPasswordDialog } from './OwnerPasswordDialog';
import { SupportSessionDialog } from './SupportSessionDialog';
import { StoreDevices } from './StoreDevices';
import { StoreHistory } from './StoreHistory';

const STATUS_ORDER: readonly SuperStoreStatus[] = ['onboarding', 'live', 'paused', 'left', 'demo'];

const ROLE: Record<string, string> = { owner: 'власник', seller: 'продавець', marketer: 'маркетолог' };
const SHIFT: Record<string, { text: string; tone: PillTone }> = {
  open: { text: 'зміна відкрита', tone: 'ok' },
  opening: { text: 'зміна відкривається', tone: 'neutral' },
  closing: { text: 'зміна закривається', tone: 'neutral' },
  error: { text: 'зміна з помилкою', tone: 'danger' },
};
const DOC: Record<string, string> = { sale: 'чек', refund: 'повернення', service_in: 'внесення', service_out: 'винесення', shift_close: 'Z-звіт' };

const when = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'ніколи';
const uah = (cents: number): string => `${Math.round(cents / 100).toLocaleString('uk-UA')} ₴`;

/**
 * «Огляд» on a store's page — its 360 card (TechDocs/POS_SUPER_ADMIN_V2.md,
 * СА2): what support needs when the owner calls, on one screen. How the store
 * is doing and why; its last fortnight; where connecting it stands; its ПРРО;
 * its people, with the login the owner is reached by; its guests; its
 * printers; and the operator's own status, contact and note.
 *
 * Counts and names only — no receipt, no guest's phone, no credential. The
 * status is saved the moment it is picked; the contact and the note have a
 * button of their own, because a half-typed note must not be written.
 *
 * Since СА9 an owner's row has «Увійти як власник» — a thirty-minute visit to
 * the cabinet with a reason, in a tab of its own (`SupportSessionDialog`).
 * Since СА5 an owner's row has «Новий пароль» (for the owner who lost theirs —
 * a reason is asked and the act is journalled), and the card ends with the
 * store's own history: what the super admin did to it, newest first.
 */
export function StoreOverview({ card, onSaved }: { card: SuperStoreCard; onSaved: (row: SuperStoreRow) => void }) {
  const { store } = card;
  const health = healthInfo(store);
  const a = store.activity;
  const peak = Math.max(1, ...card.days.map((d) => d.receipts));
  const required = card.onboarding.filter((s) => !s.optional);
  const doneAll = required.every((s) => s.done);
  const [passwordFor, setPasswordFor] = useState<SuperStoreCard['staff'][number] | null>(null);
  const [supportFor, setSupportFor] = useState<SuperStoreCard['staff'][number] | null>(null);
  // Bumped by an act made on this page, so the history below shows it at once.
  const [historyVersion, setHistoryVersion] = useState(0);
  const saved = (row: SuperStoreRow) => {
    onSaved(row);
    setHistoryVersion((v) => v + 1);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="store-overview">
      <Card title="Стан">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={health.tone}>{health.text}</Pill>
          <span className="text-[15px] text-sq-secondary">{health.reason}</span>
        </div>
        <StatusPicker store={store} onSaved={saved} />
        {card.pin_locked_until && new Date(card.pin_locked_until).getTime() > Date.now() && (
          <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900">
            Вхід за PIN заблоковано до {when(card.pin_locked_until)} — власник знімає це у «Співробітниках».
          </p>
        )}
      </Card>

      <Card title="Останні 14 днів">
        <div className="flex h-24 items-end gap-1" role="img" aria-label={`Чеків за 14 днів: ${card.days.map((d) => d.receipts).join(', ')}`}>
          {card.days.map((d) => (
            <div
              key={d.day}
              title={`${d.day.slice(8)}.${d.day.slice(5, 7)} — ${d.receipts} чеків, ${uah(d.turnover_cents)}`}
              className={`flex-1 rounded-t-[4px] ${d.receipts > 0 ? 'bg-sq-blue' : 'bg-sq-divider'}`}
              style={{ height: `${d.receipts > 0 ? Math.max(8, Math.round((d.receipts / peak) * 100)) : 3}%` }}
            />
          ))}
        </div>
        {a && (
          <dl className="grid grid-cols-3 gap-3 pt-1">
            <Fact label="Сьогодні" value={`${a.receipts_today} чеків`} />
            <Fact label="За 7 днів" value={`${a.receipts_7d} чеків`} note={uah(a.turnover_7d_cents)} />
            <Fact label="Звичний тиждень" value={a.receipts_prev_28d > 0 ? `${Math.round(a.receipts_prev_28d / 4)} чеків` : '—'} />
          </dl>
        )}
      </Card>

      <Card title="Підключення" aside={doneAll ? <Pill tone="ok">готово</Pill> : undefined}>
        <ul className="space-y-2">
          {card.onboarding.map((step) => (
            <li key={step.id} className="flex items-start gap-2.5" data-testid={`step-${step.id}`} data-done={step.done}>
              <span
                aria-hidden
                className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${
                  step.done ? 'bg-sq-success text-white' : 'bg-sq-empty text-transparent shadow-[inset_0_0_0_1.5px_rgb(var(--sq-divider-rgb))]'
                }`}
              >
                <Check size={16} />
              </span>
              <span className="min-w-0 text-[15px]">
                <span className={step.done ? 'text-sq-text' : 'text-sq-secondary'}>{step.label}</span>
                {step.optional && !step.done && <span className="text-sq-muted"> · за потреби</span>}
                {step.detail && <span className="block text-[13px] text-sq-muted">{step.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="ПРРО">
        {!card.fiscal.provider && !card.fiscal.enabled ? (
          <p className="text-[15px] text-sq-muted">Не підключено.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <Pill tone={card.fiscal.enabled ? 'ok' : 'neutral'}>
                {providerTitle(card.fiscal.provider)}
                {card.fiscal.enabled ? '' : ' · вимкнено'}
              </Pill>
              {card.fiscal.registers > 1 && <Pill>кас: {card.fiscal.registers}</Pill>}
              {card.fiscal.offline_mode && <Pill>офлайн-режим</Pill>}
              {card.fiscal.shift ? (
                <Pill tone={SHIFT[card.fiscal.shift.status]?.tone ?? 'neutral'}>{SHIFT[card.fiscal.shift.status]?.text ?? card.fiscal.shift.status}</Pill>
              ) : (
                card.fiscal.enabled && <Pill>зміна закрита</Pill>
              )}
            </div>
            {card.fiscal.stuck.length === 0 ? (
              <p className="text-[15px] text-sq-secondary">Нічого не зависло.</p>
            ) : (
              <ul className="space-y-1.5" data-testid="fiscal-stuck">
                {card.fiscal.stuck.map((doc, index) => (
                  <li key={index} className="rounded-sq bg-sq-danger/[0.07] px-3 py-2 text-[14px]">
                    <span className="font-semibold text-sq-text">
                      {DOC[doc.doc_type] ?? doc.doc_type}
                      {doc.receipt_number ? ` ${doc.receipt_number}` : ''}
                      {doc.register_no > 1 ? ` · каса ${doc.register_no}` : ''}
                    </span>
                    <span className="text-sq-muted"> · {when(doc.created_at)}</span>
                    {doc.error && <span className="block text-sq-secondary">{doc.error}</span>}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[13px] text-sq-muted">Власник розбирає це у своєму кабінеті: «ПРРО» → «Потребують уваги».</p>
          </>
        )}
      </Card>

      <Card title="Люди" aside={<span className="text-[13px] text-sq-muted">останній вхід</span>}>
        <ul className="divide-y divide-sq-divider/70">
          {card.staff.map((person) => (
            <li
              key={person.id}
              className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2 ${person.is_active ? '' : 'opacity-50'}`}
            >
              <span className="min-w-0 flex-1 basis-40">
                <span className="block truncate text-[15px] text-sq-text">
                  {person.name} <span className="text-sq-muted">· {ROLE[person.role] ?? person.role}{person.is_active ? '' : ' · вимкнено'}</span>
                </span>
                {person.login && <span className="block truncate font-mono text-[13px] text-sq-secondary">{person.login}</span>}
                {person.store_group_password && store.store_group && (
                  <span className="block text-[13px] text-sq-secondary" data-testid={`group-password-${person.id}`}>
                    пароль мережі «{store.store_group.name}»
                  </span>
                )}
              </span>
              <span className="shrink-0 text-right text-[13px] tabular-nums text-sq-muted">{when(person.last_login_at)}</span>
              {person.role === 'owner' && person.is_active && (
                // A row of their own on a phone: two buttons beside the date left no room for the name.
                <span className="flex w-full justify-end gap-4 sm:w-auto">
                  <Button variant="link" size="sm" onClick={() => setSupportFor(person)}>
                    Увійти як власник
                  </Button>
                  <Button variant="link" size="sm" onClick={() => setPasswordFor(person)}>
                    Новий пароль
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
        {(card.contacts.phone || card.contacts.email || card.contacts.address) && (
          <p className="text-[14px] text-sq-secondary">
            Із профілю закладу:{' '}
            {[card.contacts.phone, card.contacts.email, card.contacts.address].filter(Boolean).join(' · ')}
          </p>
        )}
        {card.lead && (
          <p className="text-[14px] text-sq-secondary" data-testid="store-lead">
            Прийшов із заявки на сайті:{' '}
            <Link to={`/super/leads?lead=${card.lead.id}`} className="font-semibold text-sq-blue hover:underline">
              {card.lead.name ?? `лід №${card.lead.id}`}
            </Link>
            {card.lead.source ? ` · ${card.lead.source}` : ''}
          </p>
        )}
      </Card>

      {card.guests && (
        <Card title="Гості">
          <div className="flex flex-wrap items-center gap-1.5">
            <Pill tone={card.guests.menu_enabled ? 'ok' : 'neutral'}>QR-меню {card.guests.menu_enabled ? 'опубліковано' : 'вимкнено'}</Pill>
            {card.guests.low_unhandled > 0 && <Pill tone="warn">низьких оцінок без відповіді: {card.guests.low_unhandled}</Pill>}
          </div>
          <dl className="grid grid-cols-3 gap-3">
            <Fact label="Відкриттів за 7 дн." value={card.guests.opens_7d.toLocaleString('uk-UA')} />
            <Fact label="Відгуків за 30 дн." value={String(card.guests.feedback_30d)} />
            <Fact label="Середня оцінка" value={card.guests.score_30d == null ? '—' : card.guests.score_30d.toLocaleString('uk-UA')} />
          </dl>
        </Card>
      )}

      {card.devices !== undefined && <StoreDevices devices={card.devices} />}

      <Card title="Обладнання">
        {card.printers.length === 0 ? (
          <p className="text-[15px] text-sq-muted">Комп’ютерна каса ще не звітувала про принтер.</p>
        ) : (
          <ul className="space-y-1.5">
            {card.printers.map((printer) => (
              <li key={printer.driver} className="flex items-center gap-3 text-[15px]">
                <span className="min-w-0 flex-1 truncate font-mono text-[14px] text-sq-text">{printer.driver}</span>
                <span className="shrink-0 text-[13px] text-sq-muted">
                  {printer.prints} док. · {when(printer.last_reported_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[13px] text-sq-muted">
          Часовий пояс магазину: {card.timezone}. Товарів у каталозі: {a?.products ?? '—'}. Останній вхід у магазин: {when(a?.last_login_at ?? null)}.
        </p>
      </Card>

      <SupportCard store={store} onSaved={saved} />

      <StoreHistory storeId={store.id} version={historyVersion} />

      {supportFor && (
        <SupportSessionDialog
          storeId={store.id}
          storeName={store.name}
          person={supportFor}
          onStarted={() => setHistoryVersion((v) => v + 1)}
          onClose={() => setSupportFor(null)}
        />
      )}
      {passwordFor && (
        <OwnerPasswordDialog
          storeId={store.id}
          storeName={store.name}
          person={passwordFor}
          groupNote={
            passwordFor.store_group_password && store.store_group
              ? `Це пароль мережі «${store.store_group.name}»: він зміниться в усіх її магазинах.`
              : undefined
          }
          onDone={() => setHistoryVersion((v) => v + 1)}
          onClose={() => setPasswordFor(null)}
        />
      )}
    </div>
  );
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

function Fact({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt className="text-[13px] text-sq-muted">{label}</dt>
      <dd className="text-[17px] font-semibold tabular-nums text-sq-heading">{value}</dd>
      {note && <dd className="text-[13px] tabular-nums text-sq-muted">{note}</dd>}
    </div>
  );
}

/**
 * Where the store stands. Saved on the pick, with the previous status one tap
 * away in the toast — a slip of the hand here is undone, not confirmed.
 */
function StatusPicker({ store, onSaved }: { store: SuperStoreRow; onSaved: (row: SuperStoreRow) => void }) {
  const [busy, setBusy] = useState(false);
  const current = statusOf(store);

  async function set(next: SuperStoreStatus, undo?: boolean) {
    if (next === current && !undo) return;
    setBusy(true);
    try {
      onSaved(await superApi.patchStore(store.id, { status: next }));
      if (undo) toast(`Статус повернуто: ${STATUS_LABEL[next]}.`);
      else toast(`${store.name}: ${STATUS_LABEL[next].toLowerCase()}.`, { action: { label: 'Скасувати', run: () => void set(current, true) } });
    } catch (err) {
      toast(superErrorText(err), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <label className="flex flex-wrap items-center gap-2 text-[14px] text-sq-secondary">
      Статус для вас:
      <select
        aria-label="Статус магазину"
        value={current}
        disabled={busy}
        onChange={(e) => void set(e.target.value as SuperStoreStatus)}
        className={`${FIELD} w-auto`}
      >
        {STATUS_ORDER.map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The operator's own contact and note for the store — never shown to the store. */
function SupportCard({ store, onSaved }: { store: SuperStoreRow; onSaved: (row: SuperStoreRow) => void }) {
  const [contact, setContact] = useState(store.contact ?? '');
  const [note, setNote] = useState(store.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = contact.trim() !== (store.contact ?? '') || note.trim() !== (store.note ?? '');

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const row = await superApi.patchStore(store.id, { contact: contact.trim() || null, note: note.trim() || null });
      onSaved(row);
      setContact(row.contact ?? '');
      setNote(row.note ?? '');
      toast('Нотатку збережено.');
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Підтримка" aside={<span className="text-[13px] text-sq-muted">бачите лише ви</span>}>
      <Field label="Контакт" hint="Кому й куди дзвонити: ім’я, телефон, месенджер.">
        <input aria-label="Контакт" value={contact} onChange={(e) => setContact(e.target.value)} maxLength={300} className={INPUT} />
      </Field>
      <Field label="Нотатка">
        <textarea
          aria-label="Нотатка підтримки"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={4}
          maxLength={4000}
          placeholder="Що домовились, що болить, що обіцяли…"
          className={INPUT}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={busy || !dirty} onClick={() => void save()}>
          {busy ? 'Зберігаю…' : 'Зберегти'}
        </Button>
        {error && (
          <span role="alert" className="text-[15px] text-sq-danger">
            {error}
          </span>
        )}
      </div>
    </Card>
  );
}
