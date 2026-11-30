// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { SectionHead } from '../../components/ui/Page';
import { actCounts, KIND_TEXT, reportLines, revertable, revertCardText, revertSummary, type Revertable } from '../lib/rollout';
import { superApi, superErrorText, type SuperCatalogModule, type SuperRollout, type SuperRolloutReport } from '../superApi';
import { Button } from '../ui/Button';
import { Pill, type PillTone } from '../ui/Pill';
import { toast } from '../ui/toast';
import { useConfirm } from '../ui/useConfirm';

const when = (iso: string): string =>
  new Date(iso).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const KIND_TONE: Record<SuperRollout['kind'], PillTone> = { trial: 'info', all: 'ok', rollback: 'warn' };

const TONE: Record<'ok' | 'warn' | 'danger', string> = {
  ok: 'text-sq-success-ink',
  warn: 'text-sq-secondary',
  danger: 'text-sq-danger',
};

/**
 * «Розкочування» — what was moved, when, and the way back (СА3-Б).
 *
 * Every act kept the address each store had before it, so «Відкотити» is one
 * button per release with something to undo: the stores go back to what they
 * ran, and the release that was current becomes current again. The question
 * before it says exactly that, with the numbers.
 */
export function RolloutJournal({
  module,
  rollouts,
  error = null,
  onRetry,
  onDone,
}: {
  module: SuperCatalogModule;
  /** Newest first; null — still loading (or failed: see `error`). */
  rollouts: SuperRollout[] | null;
  /**
   * The journal did not load. Said out loud: an empty journal would read as
   * «nothing to roll back» — exactly when the operator came here to roll back.
   */
  error?: string | null;
  onRetry?: () => void;
  /** After a rollback: the module as the server now has it. */
  onDone: (module: SuperCatalogModule) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [report, setReport] = useState<{
    version: string;
    report: SuperRolloutReport;
    restored: string | null;
    cleared: boolean;
    card: string | null;
  } | null>(null);
  const [confirm, confirmSheet] = useConfirm();
  const targets = rollouts ? revertable(rollouts) : [];

  async function revert(target: Revertable) {
    const yes = await confirm({
      title: `Відкотити ${target.version} модуля «${module.title}»?`,
      message: revertSummary(target, module),
      confirmLabel: `Відкотити ${target.version}`,
      tone: 'danger',
    });
    if (!yes) return;
    setBusy(target.release_id);
    setReport(null);
    try {
      const res = await superApi.revertRelease(module.id, target.release_id);
      setReport({
        version: target.version,
        report: res.report,
        restored: res.current_restored,
        cleared: res.current_cleared === true,
        card: revertCardText(res.card),
      });
      toast(
        res.report.failed.length
          ? `Відкочено ${res.report.updated.length}, не вдалося ${res.report.failed.length}.`
          : `${target.version} відкочено.`,
        res.report.failed.length ? { tone: 'error' } : {}
      );
      onDone(res.module);
    } catch (err) {
      toast(superErrorText(err), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-3" aria-label="Розкочування">
      <SectionHead title="Розкочування" count={rollouts?.length} />
      {targets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" data-testid="revert-actions">
          {targets.map((t) => (
            <Button key={t.release_id} variant="danger" size="sm" disabled={busy !== null} onClick={() => void revert(t)}>
              {busy === t.release_id ? 'Відкочую…' : `Відкотити ${t.version}`}
            </Button>
          ))}
          <span className="text-[13px] text-sq-muted">Кожен магазин повернеться на версію, що була до розкочування.</span>
        </div>
      )}

      {report && (
        <div className="space-y-1 rounded-card bg-sq-empty/70 px-4 py-3 text-[15px]" role="status" aria-label="Звіт відкату">
          {reportLines(report.report).map((line) => (
            <p key={line.text} className={TONE[line.tone]}>
              {line.text}
            </p>
          ))}
          {report.restored && <p className="text-sq-secondary">Поточний реліз знову {report.restored}.</p>}
          {report.cleared && (
            <p className="text-sq-secondary">
              Поточного релізу тепер немає: галочка не підключатиме модуль, доки ви не зробите поточним інший реліз.
            </p>
          )}
          {report.card && (
            <p className="text-sq-secondary" data-testid="revert-card">
              {report.card}
            </p>
          )}
        </div>
      )}

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] text-sq-danger">
          <span>Журнал розкочувань не завантажився: {error}. «Відкотити» недоступне, доки його не видно.</span>
          {onRetry && (
            <Button variant="link" size="sm" onClick={onRetry}>
              Спробувати ще раз
            </Button>
          )}
        </div>
      ) : rollouts === null ? (
        <p className="text-[15px] text-sq-muted">Завантаження…</p>
      ) : rollouts.length === 0 ? (
        <p className="text-[15px] text-sq-muted">
          Ще жодного. «Розкотити…» біля релізу — спершу на кілька магазинів, потім на всіх; усе, що зміниться, з’явиться тут.
        </p>
      ) : (
        <ul className="divide-y divide-sq-divider/70 rounded-card border border-sq-divider/70">
          {rollouts.map((act) => (
            <li key={act.id} data-testid={`rollout-${act.id}`} className="px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
                <span className="w-32 shrink-0 text-[13px] text-sq-muted">{when(act.created_at)}</span>
                <Pill tone={KIND_TONE[act.kind]}>{KIND_TEXT[act.kind]}</Pill>
                <span className="font-semibold text-sq-text">{act.version}</span>
                <span className="text-sq-secondary">{actCounts(act)}</span>
                {act.made_current && <span className="text-[13px] text-sq-muted">став поточним{act.previous_version ? ` замість ${act.previous_version}` : ''}</span>}
                {act.reverted_at && <Pill tone="neutral">відкочено {when(act.reverted_at)}</Pill>}
                {act.stores.length > 0 && (
                  <Button variant="link" size="sm" className="ml-auto" aria-expanded={open === act.id} onClick={() => setOpen(open === act.id ? null : act.id)}>
                    {open === act.id ? 'Згорнути' : 'Магазини'}
                  </Button>
                )}
              </div>
              {open === act.id && (
                <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-1 text-[14px] sm:grid-cols-2">
                  {act.stores.map((s) => (
                    <li key={s.store_id} className={s.outcome === 'failed' ? 'text-sq-danger' : 'text-sq-text'}>
                      {s.name}: {s.from_version ?? 'своя адреса'} → {s.to_version ?? 'своя адреса'}
                      {s.outcome === 'failed' ? ` — не вдалося${s.error ? `: ${s.error}` : ''}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {confirmSheet}
    </section>
  );
}
