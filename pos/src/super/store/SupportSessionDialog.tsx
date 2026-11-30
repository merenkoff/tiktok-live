// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { Dialog } from '../../modules/products/components/Dialog';
import { openSupportTab } from '../../lib/sessionKeys';
import type { AuthResponse } from '../../types';
import { superApi, superErrorText } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

/** What the visit may do — the server's list (`core/support.ts`), in the operator's words. */
const MAY = 'товари й меню, склад, налаштування, зали і столи, QR-меню, співробітники (новий, PIN, роль), ключі ПРРО';
const MAY_NOT = 'продажі, повернення, оплата рахунків і боргів, зміни й службові чеки ПРРО, реквізити QR-оплати, перевипуск адреси QR-меню';

const hhmm = (iso: string): string => new Date(iso).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });

/**
 * «Увійти як власник» (TechDocs/POS_SUPER_ADMIN_V2.md, СА9): the operator opens
 * a store's cabinet as its owner, for thirty minutes, to do what would
 * otherwise be dictated over the phone.
 *
 * Two steps, because a browser opens a new tab only from a click: the first
 * asks for the reason and gets the session from the server, the second is the
 * click that opens the cabinet. The session goes straight into that tab
 * (`openSupportTab`) — this page keeps it only while the dialog is open, so it
 * can be opened again if the browser blocked the first try.
 *
 * The reason is required and lands in the journal with everything the visit
 * then changes; the store's owner is not told.
 */
export function SupportSessionDialog({
  storeId,
  storeName,
  person,
  onStarted,
  onClose,
}: {
  storeId: number;
  storeName: string;
  person: { id: number; name: string; login: string | null };
  /** After the session was given — the page re-reads the store's history. */
  onStarted: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<AuthResponse | null>(null);
  const [opened, setOpened] = useState(false);

  const ready = reason.trim().length >= 3;

  async function begin() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await superApi.startSupportSession(storeId, person.id, { reason: reason.trim() });
      setSession(res.auth);
      onStarted();
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  function open() {
    if (!session) return;
    setError(null);
    if (openSupportTab(session, '/admin')) setOpened(true);
    else setError('Браузер не відкрив вкладку. Дозвольте цьому сайту спливні вікна й натисніть ще раз.');
  }

  if (session) {
    return (
      <Dialog
        title="Сесію відкрито"
        onClose={onClose}
        size="sm"
        testId="support-session-dialog"
        footer={
          <>
            <Button onClick={onClose}>{opened ? 'Готово' : 'Закрити'}</Button>
            <Button variant="primary" onClick={open}>
              {opened ? 'Відкрити ще раз' : 'Відкрити кабінет у новій вкладці'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[15px]" role="status" aria-label="Сесія підтримки">
          <p className="text-sq-text">
            Кабінет «{storeName}» відкриється в новій вкладці — як власник, до {hhmm(session.expires_at)}. Сесія не
            подовжується: щоб зайти знову, знадобиться нова причина.
          </p>
          <p className="text-[14px] text-sq-secondary">
            У вкладці вгорі весь час буде смуга з відліком і кнопкою «Завершити». Усе, що ви там зміните, запишеться в
            журнал дій.
          </p>
          {opened && <p className="text-[14px] text-sq-secondary">Кабінет відкрито. Цю вкладку супер-адміна можна не закривати.</p>}
          {error && (
            <p role="alert" className="rounded-sq bg-red-50 px-3 py-2 text-[14px] text-red-800">
              {error}
            </p>
          )}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={`Увійти як власник: ${person.name}`}
      description={`«${storeName}»${person.login ? ` · ${person.login}` : ''}. Сесія на 30 хвилин у новій вкладці.`}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void begin();
      }}
      size="sm"
      testId="support-session-dialog"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={!ready || busy}>
            {busy ? 'Відкриваю…' : 'Почати сесію'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <dl className="space-y-1.5 rounded-sq bg-sq-empty/70 px-3 py-2 text-[14px]" data-testid="support-rules">
          <div>
            <dt className="font-semibold text-sq-text">Можна</dt>
            <dd className="text-sq-secondary">{MAY}.</dd>
          </div>
          <div>
            <dt className="font-semibold text-sq-text">Не можна</dt>
            <dd className="text-sq-secondary">{MAY_NOT}.</dd>
          </div>
        </dl>
        <Field label="Причина" hint="Хто попросив і що треба зробити. Потрапить у журнал разом з усім, що ви зміните.">
          <textarea
            aria-label="Причина"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            maxLength={500}
            className={`${INPUT} resize-y`}
          />
        </Field>
        {error && (
          <p role="alert" className="rounded-sq bg-red-50 px-3 py-2 text-[14px] text-red-800">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
