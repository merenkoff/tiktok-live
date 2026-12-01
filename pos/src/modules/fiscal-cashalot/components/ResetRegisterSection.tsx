// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// pos/src/modules/fiscal-cashalot/components/ResetRegisterSection.tsx
//
// «Скинути стан ПРРО» — `POST /fiscal/register-state/reset`, Cashalot's
// `Cleanup`. The cure its spec gives for `InconsistentRegistrarState`: the
// API module's copy of the register drifted from the tax office, almost
// always because the same ФН is used on another device or in another program
// too (2026-11-30, a partner's register). Destructive at Cashalot, so it
// opens in two steps — what will happen, a tick, then the button — inline
// rather than in a sheet, because a portalled sheet would need the host's
// styles in this bundle.
//
// A third step only when it matters: the server answers 409
// `provider_offline_documents` when Cashalot may still hold receipts of this
// register in its own offline session — the reset would delete them — and
// lists them; the owner ticks once more and the same request goes again with
// `confirm_offline`.

import { useState } from 'react';
import { SectionHead } from '@pos/platform/ui';
import { resetFiscalRegisterState } from '../../fiscal-core/data/fiscalApi';
import { FiscalErrorCard } from '../../fiscal-core/components/FiscalErrorCard';
import { ReportText } from '../../fiscal-core/components/ReportText';
import type { ProviderOfflineRefusal, RegisterResetResponse } from '../../fiscal-core/types';

const uah = (cents: number) => (cents / 100).toFixed(2) + ' ₴';

function offlineRefusal(error: unknown): ProviderOfflineRefusal | null {
  const response = (error as { response?: { status?: number; data?: unknown } } | null)?.response;
  const data = response?.data as Partial<ProviderOfflineRefusal> | undefined;
  return response?.status === 409 && data?.error === 'provider_offline_documents'
    ? {
        error: 'provider_offline_documents',
        message: String(data.message ?? ''),
        count: Number(data.count ?? data.documents?.length ?? 0),
        documents: Array.isArray(data.documents) ? data.documents : [],
      }
    : null;
}

export function ResetRegisterSection({ registerNo = 1, onDone }: { registerNo?: number; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [offline, setOffline] = useState<ProviderOfflineRefusal | null>(null);
  const [offlineUnderstood, setOfflineUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<RegisterResetResponse | null>(null);

  function cancel() {
    setOpen(false);
    setUnderstood(false);
    setOffline(null);
    setOfflineUnderstood(false);
  }

  async function reset() {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      setDone(await resetFiscalRegisterState(registerNo, { confirmOffline: offline !== null && offlineUnderstood }));
      cancel();
      onDone?.();
    } catch (e) {
      const refusal = offlineRefusal(e);
      if (refusal) {
        setOffline(refusal);
        setOfflineUnderstood(false);
      } else {
        setError(e);
        // A reset without an answer may have happened: what the page shows
        // below is read again either way.
        onDone?.();
      }
    } finally {
      setBusy(false);
    }
  }

  const ready = understood && (offline === null || offlineUnderstood) && !busy;

  return (
    <section data-testid="register-reset">
      <SectionHead title="Скинути стан ПРРО" />
      <div className="pt-4 space-y-3">
        <p className="text-[15px] text-sq-secondary">
          Потрібно, коли перевірка зʼєднання або чек відповідає, що стан каси ПРРО розійшовся з податковою (код{' '}
          <code className="font-mono text-[13px]">InconsistentRegistrarState</code>). Cashalot тримає власну копію
          стану каси, і вона розходиться, коли той самий ПРРО працює ще на іншому пристрої чи в іншій програмі.
          Спершу закрийте його там.
        </p>

        {!open && (
          <button
            type="button"
            className="sq-btn-quiet"
            disabled={busy}
            onClick={() => {
              setOpen(true);
              setDone(null);
              setError(null);
            }}
            data-testid="register-reset-open"
          >
            Скинути стан ПРРО…
          </button>
        )}

        {open && (
          <div
            role="group"
            aria-label="Підтвердження скидання стану ПРРО"
            className="rounded-xl bg-amber-50 px-4 py-3 text-[15px] text-amber-900 space-y-3"
          >
            <p className="font-semibold">Що станеться</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                Cashalot видалить чеки, які він зберіг в офлайні й ще не надіслав у податкову, — у податковій їх
                не буде.
              </li>
              <li>Відкриту зміну буде закрито, із Z-звітом, якщо він потрібен.</li>
              <li>
                Чеки, що в нас ще чекають реєстрації в ПРРО, буде знято з цієї зміни — їх видно в «Потребують
                уваги».
              </li>
            </ul>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 w-5 h-5"
                checked={understood}
                onChange={(e) => setUnderstood(e.target.checked)}
                data-testid="register-reset-understood"
              />
              <span>Цю касу закрито на інших пристроях, і я розумію наслідки</span>
            </label>

            {offline && (
              <div className="rounded-lg bg-white/70 px-3 py-2.5 space-y-2" data-testid="register-reset-offline">
                <p className="font-semibold">{offline.message}</p>
                <ul className="space-y-0.5 text-[14px] tabular-nums">
                  {offline.documents.map((doc, i) => (
                    <li key={`${doc.fiscal_code ?? 'doc'}-${i}`}>
                      {doc.receipt_number ?? 'Без номера'} · {uah(doc.total_cents)}
                      {doc.fiscal_code ? ` · ФН ${doc.fiscal_code}` : ''} ·{' '}
                      {new Date(doc.created_at).toLocaleString('uk-UA')}
                    </li>
                  ))}
                  {offline.count > offline.documents.length && (
                    <li>…і ще {offline.count - offline.documents.length}</li>
                  )}
                </ul>
                <p className="text-[14px]">
                  Після скидання вони будуть у «Потребують уваги»: перевірте в кабінеті Cashalot, чи дійшли вони до
                  податкової.
                </p>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 w-5 h-5"
                    checked={offlineUnderstood}
                    onChange={(e) => setOfflineUnderstood(e.target.checked)}
                    data-testid="register-reset-offline-understood"
                  />
                  <span>Я перевірю ці чеки в кабінеті Cashalot</span>
                </label>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="min-h-11 px-4 rounded-sq text-[15px] font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                disabled={!ready}
                onClick={() => void reset()}
                data-testid="register-reset-confirm"
              >
                {busy ? 'Скидаю…' : 'Скинути стан'}
              </button>
              <button type="button" className="sq-btn-quiet" disabled={busy} onClick={cancel}>
                Скасувати
              </button>
            </div>
          </div>
        )}

        {Boolean(error) && <FiscalErrorCard error={error} />}

        {done && (
          <div
            role="status"
            className="rounded-xl bg-sq-success/10 px-4 py-3 text-[15px] text-sq-success-ink"
            data-testid="register-reset-done"
          >
            <p className="font-semibold">Стан ПРРО скинуто</p>
            <p>
              {done.shift_closed
                ? 'Відкриту зміну закрито. Нова відкриється з каси, як завжди.'
                : 'Відкритої зміни не було.'}{' '}
              Тепер натисніть «Перевірити зʼєднання».
            </p>
            {Boolean(done.offline_documents_marked) && (
              <p className="mt-1">
                Офлайн-чеки Cashalot ({done.offline_documents_marked}) — у «Потребують уваги»: перевірте їх у кабінеті
                Cashalot.
              </p>
            )}
          </div>
        )}
        {done?.z_report_text && <ReportText title="Z-звіт" text={done.z_report_text} card />}
      </div>
    </section>
  );
}
