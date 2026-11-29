// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useState } from 'react';
import { encodingTitle } from '../lib/printerEncoding';
import {
  superApi,
  superErrorText,
  type SuperPrinterProfile,
  type SuperPrinterProfiles,
  type SuperPrinterReport,
} from './superApi';
import { formatWhen } from './leadLabels';
import { PageHeader, SectionHead } from '../components/ui/Page';
import { PrinterColor, RefreshCw } from '../platform/glyphs';
import { Button } from './ui/Button';
import { CELL, INPUT, ROW } from './ui/classes';
import { Pill } from './ui/Pill';
import { TableFrame, Th } from './ui/Table';
import { toast } from './ui/toast';
import { useConfirm } from './ui/useConfirm';

/**
 * «Принтери» — shared printer profiles (TechDocs/POS_PRINTER_PROFILES.md).
 *
 * A desktop till reports the Cyrillic profile its owner picked for a printer
 * once three documents printed with it, keyed by the printer's DRIVER (the
 * operating system's name for it). Approving a report under a readable name
 * makes it what every till prints with on a printer of that driver whose
 * owner has not picked a profile. One approved profile per driver: approving
 * another replaces it.
 */
export function PrintersPage() {
  const [data, setData] = useState<SuperPrinterProfiles | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirm, confirmSheet] = useConfirm();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await superApi.printerProfiles());
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: () => Promise<unknown>, done?: string) {
    setError(null);
    try {
      await action();
      await load();
      if (done) toast(done);
    } catch (err) {
      setError(superErrorText(err));
    }
  }

  async function removeProfile(p: SuperPrinterProfile) {
    const yes = await confirm({
      title: `Прибрати «${p.title}»?`,
      message: 'Каси без власного вибору повернуться до кодування за замовчуванням.',
      confirmLabel: 'Прибрати',
      tone: 'danger',
    });
    if (yes) await run(() => superApi.removePrinterProfile(p.id), `«${p.title}» прибрано.`);
  }

  async function removeReport(r: SuperPrinterReport) {
    const yes = await confirm({
      title: 'Видалити цей звіт?',
      message: 'Затверджене кодування це не змінить.',
      confirmLabel: 'Видалити',
      tone: 'danger',
    });
    if (yes) await run(() => superApi.removePrinterReport(r.id));
  }

  const byDriver = new Map<string, SuperPrinterProfile>();
  for (const p of data?.profiles ?? []) byDriver.set(p.driver, p);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Принтери"
        glyph={PrinterColor}
        subtitle="Каса надсилає кодування, яке власник вибрав для принтера, після трьох надрукованих документів. Затверджене кодування отримують усі каси з таким самим драйвером, доки власник не вибере своє."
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
      {!data && !error && <p className="text-[15px] text-sq-muted">Завантаження…</p>}

      <section aria-label="Затверджені" className="space-y-3">
        <SectionHead title="Затверджені для всіх" count={data?.profiles.length} />
        {data && data.profiles.length === 0 && <p className="text-[15px] text-sq-muted">Поки жодного.</p>}
        {data && data.profiles.length > 0 && (
          <TableFrame minWidth={720}>
            <thead>
              <tr>
                <Th>Назва</Th>
                <Th>Драйвер</Th>
                <Th>Кодування</Th>
                <Th>Запропонував</Th>
                <Th>Затверджено</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {data.profiles.map((p) => (
                <ProfileRow
                  key={p.id}
                  profile={p}
                  onRename={(title) => run(() => superApi.renamePrinterProfile(p.id, title), 'Назву змінено.')}
                  onRemove={() => void removeProfile(p)}
                />
              ))}
            </tbody>
          </TableFrame>
        )}
      </section>

      <section aria-label="Від кас" className="space-y-3">
        <SectionHead title="Надіслали каси" count={data?.reports.length} />
        {data && data.reports.length === 0 && <p className="text-[15px] text-sq-muted">Поки жодного звіту.</p>}
        {data && data.reports.length > 0 && (
          <TableFrame minWidth={860}>
            <thead>
              <tr>
                <Th>Драйвер</Th>
                <Th>Кодування</Th>
                <Th>Магазин</Th>
                <Th right>Документів</Th>
                <Th>Останній звіт</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {data.reports.map((r) => (
                <ReportRow
                  key={r.id}
                  report={r}
                  current={byDriver.get(r.driver) ?? null}
                  onApprove={(title) => run(() => superApi.approvePrinterReport(r.id, title), `«${title}» затверджено для всіх кас.`)}
                  onRemove={() => void removeReport(r)}
                />
              ))}
            </tbody>
          </TableFrame>
        )}
      </section>
      {confirmSheet}
    </div>
  );
}

const profileText = (p: { table: SuperPrinterReport['table']; esc_t: number }) =>
  encodingTitle({ table: p.table, esc_t: p.esc_t });

function ProfileRow({
  profile,
  onRename,
  onRemove,
}: {
  profile: SuperPrinterProfile;
  onRename: (title: string) => Promise<void>;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(profile.title);

  return (
    <tr className={ROW}>
      <td className={CELL}>
        {editing ? (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void onRename(title).then(() => setEditing(false));
            }}
          >
            <input
              className={INPUT}
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="Нова назва"
              autoFocus
            />
            <Button type="submit" disabled={!title.trim()}>
              Зберегти
            </Button>
          </form>
        ) : (
          <span className="font-semibold text-sq-text">{profile.title}</span>
        )}
      </td>
      <td className={`${CELL} font-mono text-[13px]`}>{profile.driver}</td>
      <td className={CELL}>{profileText(profile)}</td>
      <td className={CELL}>{profile.source_store_code ?? '—'}</td>
      <td className={`${CELL} whitespace-nowrap`}>{formatWhen(profile.approved_at)}</td>
      <td className={`${CELL} whitespace-nowrap text-right`}>
        {!editing && (
          <Button variant="link" onClick={() => setEditing(true)}>
            Перейменувати
          </Button>
        )}
        <Button variant="dangerLink" className="ml-4" onClick={onRemove}>
          Прибрати
        </Button>
      </td>
    </tr>
  );
}

function ReportRow({
  report,
  current,
  onApprove,
  onRemove,
}: {
  report: SuperPrinterReport;
  current: SuperPrinterProfile | null;
  onApprove: (title: string) => Promise<void>;
  onRemove: () => void;
}) {
  const [approving, setApproving] = useState(false);
  const [title, setTitle] = useState(current?.title ?? report.driver);

  return (
    <tr className={ROW}>
      <td className={`${CELL} font-mono text-[13px]`}>{report.driver}</td>
      <td className={CELL}>
        {profileText(report)}
        {report.paper_width_mm ? <span className="block text-[13px] text-sq-muted">{report.paper_width_mm} мм</span> : null}
      </td>
      <td className={CELL}>
        <span className="font-mono">{report.store_code}</span>
        <span className="block text-[13px] text-sq-muted">{report.store_name}</span>
      </td>
      <td className={CELL}>{report.prints}</td>
      <td className={`${CELL} whitespace-nowrap`}>{formatWhen(report.last_reported_at)}</td>
      <td className={`${CELL} text-right`}>
        {report.approved ? (
          <Pill tone="ok">Затверджено</Pill>
        ) : approving ? (
          <form
            className="flex justify-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void onApprove(title).then(() => setApproving(false));
            }}
          >
            <input
              className={INPUT}
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="Назва для всіх"
              autoFocus
            />
            <Button type="submit" variant="primary" disabled={!title.trim()}>
              {current ? 'Замінити' : 'Затвердити'}
            </Button>
          </form>
        ) : (
          <span className="whitespace-nowrap">
            <Button variant="link" onClick={() => setApproving(true)}>
              {current ? 'Затвердити замість поточного' : 'Затвердити для всіх'}
            </Button>
            <Button variant="dangerLink" className="ml-4" onClick={onRemove}>
              Видалити
            </Button>
          </span>
        )}
      </td>
    </tr>
  );
}
