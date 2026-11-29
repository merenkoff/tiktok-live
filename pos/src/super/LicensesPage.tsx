// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useState } from 'react';
import { superApi, superErrorText, type SuperLicenseSummary } from './superApi';
import { formatWhen } from './leadLabels';
import { LicenseCard } from './LicenseCard';
import { LicenseNoticeSettings } from './LicenseNoticeSettings';
import { DEV_HINT, devLabel, licenseTitle } from './licenseLabels';
import { PageHeader } from '../components/ui/Page';
import { KeyRound, RefreshCw } from '../platform/glyphs';
import { Button } from './ui/Button';
import { CELL, ROW } from './ui/classes';
import { Pill } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';

/**
 * «Ліцензії» — the copies that phoned home (TechDocs/POS_LICENSING.md, phase
 * 2F): who runs the software, how many copies, which are over the contract's
 * copy-count limit or look cloned, and the origin to contact. Read only — this
 * surface counts and shows, it never disables anyone.
 */
export function LicensesPage() {
  const [rows, setRows] = useState<SuperLicenseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await superApi.listLicenses());
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ліцензії"
        glyph={KeyRound}
        subtitle="Копії надсилають сигнал сумісності (без даних користувачів). Тут видно, скільки їх і де — для контролю ліцензійного договору, а не для вимкнення."
        actions={
          <Button onClick={() => void load()} disabled={loading}>
            <RefreshCw size={20} />
            Оновити
          </Button>
        }
      />

      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}

      <TableFrame minWidth={820}>
        <thead>
          <tr>
            <Th>Востаннє</Th>
            <Th>Ліцензія</Th>
            <Th>План</Th>
            <Th>Копій</Th>
            <Th>Сигнали</Th>
            <Th right>Пінгів</Th>
          </tr>
        </thead>
        <tbody>
          {rows?.map((lic) => {
            const key = lic.fingerprint || 'none';
            return (
              <tr
                key={key}
                className={`${ROW} cursor-pointer focus:outline-none focus-visible:bg-sq-blue/[0.06]`}
                tabIndex={0}
                onClick={() => setOpen(key)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setOpen(key);
                  }
                }}
                data-testid={`license-row-${key}`}
              >
                <td className={`${CELL} whitespace-nowrap text-sq-secondary`}>{formatWhen(lic.last_seen)}</td>
                <td className={CELL}>
                  <div className="font-semibold text-sq-text">{licenseTitle(lic)}</div>
                  {lic.fingerprint && <div className="text-[13px] tabular-nums text-sq-muted">{lic.fingerprint.slice(0, 16)}…</div>}
                </td>
                <td className={`${CELL} text-sq-text`}>{lic.plan ?? '—'}</td>
                <td className={`${CELL} tabular-nums`}>
                  <span className={lic.over_limit ? 'font-semibold text-sq-danger' : 'text-sq-text'}>
                    {lic.installs}
                    {lic.instance_limit != null && ` / ${lic.instance_limit}`}
                  </span>
                </td>
                <td className={CELL}>
                  <div className="flex flex-wrap gap-1">
                    {lic.over_limit && <Pill tone="danger">понад ліміт</Pill>}
                    {lic.cloned && <Pill tone="warn">клон?</Pill>}
                    {!lic.verified && <Pill>не підтверджено</Pill>}
                    {devLabel(lic) && (
                      <Pill tone="info" title={DEV_HINT}>
                        {devLabel(lic)}
                      </Pill>
                    )}
                  </div>
                </td>
                <td className={`${CELL} text-right tabular-nums text-sq-secondary`}>{lic.total_pings}</td>
              </tr>
            );
          })}
          {!rows && !error && <NoteRow colSpan={6}>Завантаження…</NoteRow>}
          {rows && rows.length === 0 && <NoteRow colSpan={6}>Жодна копія ще не надсилала сигнал.</NoteRow>}
        </tbody>
      </TableFrame>

      <LicenseNoticeSettings />

      {open != null && (
        <LicenseCard
          fingerprint={open}
          onClose={() => setOpen(null)}
          onDeleted={() => {
            setOpen(null);
            void load();
          }}
        />
      )}
    </div>
  );
}
