// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { Dialog } from '../../modules/products/components/Dialog';
import { generatePassword, MIN_OWNER_PASSWORD as MIN_LENGTH } from '../lib/password';
import { superApi, superErrorText } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

/**
 * «Новий пароль» for a store's owner who lost theirs (СА5) — there is no
 * e-mail to send a link to, so support sets one and tells it to the owner.
 *
 * The password exists in the clear in this dialog and nowhere else: the server
 * keeps its hash, writes none of it to the journal and never sends it back. So
 * the dialog stays open after the save, with the password to copy — closing it
 * is the last time it can be read. A reason is required: this opens somebody's
 * cabinet, and the journal should say who asked.
 *
 * An owner tied to a group of stores (СК1) has one password for every store of
 * the group: `groupNote` says so before the save, and from the group's own page
 * `send` replaces the store's request with the group's.
 */
export function OwnerPasswordDialog({
  storeId,
  storeName,
  person,
  groupNote,
  send,
  onDone,
  onClose,
}: {
  storeId: number;
  storeName: string;
  person: { id: number; name: string; login: string | null };
  /** One more sentence before the save: whose password this really is. */
  groupNote?: string;
  /** The request that changes the password; answers how many sessions ended. Default — the store owner's. */
  send?: (body: { password: string; reason: string }) => Promise<number>;
  /** After the password was changed — the page re-reads the store's history. */
  onDone: () => void;
  onClose: () => void;
}) {
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ sessions: number } | null>(null);
  const [copied, setCopied] = useState(false);

  const ready = password.length >= MIN_LENGTH && reason.trim().length >= 3;

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const body = { password, reason: reason.trim() };
      const sessions = send
        ? await send(body)
        : (await superApi.resetOwnerPassword(storeId, person.id, body)).sessions_ended;
      setDone({ sessions });
      onDone();
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (done) {
    return (
      <Dialog
        title="Пароль змінено"
        onClose={onClose}
        size="sm"
        testId="owner-password-dialog"
        footer={
          <Button variant="primary" onClick={onClose}>
            Готово
          </Button>
        }
      >
        <div className="space-y-3 text-[15px]" role="status" aria-label="Новий пароль власника">
          <p className="text-sq-text">
            Передайте власникові — більше цей пароль ніде не показується: сервер зберігає лише його відбиток.
          </p>
          <dl className="space-y-1 rounded-sq bg-sq-empty/70 px-3 py-2">
            {person.login && (
              <div className="flex gap-2">
                <dt className="w-16 shrink-0 text-sq-secondary">Логін</dt>
                <dd className="break-all font-mono text-sq-text">{person.login}</dd>
              </div>
            )}
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-sq-secondary">Пароль</dt>
              <dd className="break-all font-mono text-sq-text" data-testid="new-password">
                {password}
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => void copy()}>{copied ? 'Скопійовано' : 'Скопіювати пароль'}</Button>
          </div>
          <p className="text-[14px] text-sq-secondary">
            {done.sessions > 0
              ? `Власника виведено з кабінету на всіх пристроях (сеансів: ${done.sessions}) — він увійде з новим паролем.`
              : 'Відкритих сеансів у власника не було.'}{' '}
            Дію записано в журнал із вашою причиною.
          </p>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={`Новий пароль: ${person.name}`}
      description={`«${storeName}»${person.login ? ` · ${person.login}` : ''}. ${groupNote ? `${groupNote} ` : ''}Старий пароль перестане діяти, а власника виведе з кабінету на всіх пристроях.`}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      size="sm"
      testId="owner-password-dialog"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={!ready || busy}>
            {busy ? 'Змінюю…' : 'Змінити пароль'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Новий пароль" hint={`Щонайменше ${MIN_LENGTH} символів. Його бачите лише ви, тут і зараз.`}>
          <span className="flex gap-2">
            <input
              aria-label="Новий пароль"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className={`${INPUT} min-w-0 flex-1 font-mono`}
            />
            <Button onClick={() => setPassword(generatePassword())}>Згенерувати</Button>
          </span>
        </Field>
        <Field label="Причина" hint="Хто попросив і як ви переконалися, що це власник. Потрапить у журнал.">
          <input
            aria-label="Причина"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Олена забула пароль, дзвонила зі свого номера"
            className={INPUT}
          />
        </Field>
        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
