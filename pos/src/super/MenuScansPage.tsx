// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useState } from 'react';
import { superApi, superErrorText, type MenuScansSummary } from './superApi';
import { formatWhen } from './leadLabels';
import { wallUrl } from './wall/menuWall';
import { PageHeader, SectionHead } from '../components/ui/Page';
import { Monitor, QrCode, RefreshCw } from '../platform/glyphs';
import { Button } from './ui/Button';
import { CELL, ROW } from './ui/classes';
import { Pill } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';
import { toast } from './ui/toast';

/**
 * «QR-меню» — how often guests open the places' menus (TechDocs/POS_MENU_WALL.md):
 * today / 7 days / 30 days / all time per place, and the button that opens the
 * office television's widget. The widget's address carries a read-only key, so
 * the screen never logs in; the key itself is not printed on this page.
 */
export function MenuScansPage() {
  const [summary, setSummary] = useState<MenuScansSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [wallKey, setWallKey] = useState<string | null>(null);
  const [wallError, setWallError] = useState<string | null>(null);
  const [showLink, setShowLink] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSummary(await superApi.menuScans());
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    superApi
      .menuWallKey()
      .then(setWallKey)
      .catch((err) => setWallError(superErrorText(err)));
  }, [load]);

  const link = wallKey ? wallUrl(window.location.origin, wallKey) : null;

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast('Посилання на віджет скопійовано.');
    } catch {
      // No clipboard (an insecure origin, a refused permission): show it to be copied by hand.
      setShowLink(true);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="QR-меню"
        glyph={QrCode}
        subtitle="Кожне відкриття сторінки меню чи страви за QR або посиланням — одне відкриття; прев’ю месенджерів і роботи не рахуються. Доба — київська."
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

      {summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Tile label="Сьогодні" value={summary.today} strong />
          <Tile label="За 7 днів" value={summary.last7d} />
          <Tile label="За 30 днів" value={summary.last30d} />
          <Tile label="Усього" value={summary.total} />
          <Tile label="Сканів столів сьогодні" value={summary.table_today} />
        </div>
      )}

      <section aria-label="Віджет на телевізор" className="rounded-card bg-sq-heading p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <Monitor size={32} className="mt-0.5 shrink-0" />
            <div className="space-y-1">
              <h2 className="text-[19px] font-bold">Віджет на телевізор</h2>
              <p className="max-w-xl text-[14px] leading-relaxed text-white/70">
                Сьогоднішні відкриття QR-меню наживо: усього й по годинах, заклади за популярністю, план залів кожного
                ресторану зі сканами столів — і святкування кожного нового відкриття. Відкрийте на телевізорі й натисніть
                «Почати».
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {link ? (
              <>
                <a
                  href={link}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex min-h-[38px] items-center rounded-sq bg-sq-blue px-4 text-[15px] font-semibold text-white hover:bg-sq-blue-press"
                >
                  Відкрити віджет
                </a>
                <button
                  type="button"
                  className="inline-flex min-h-[38px] items-center rounded-sq px-4 text-[15px] font-semibold text-white ring-1 ring-white/25 hover:bg-white/10"
                  onClick={() => void copyLink()}
                >
                  Скопіювати посилання
                </button>
              </>
            ) : (
              <span className="text-[14px] text-white/70">{wallError ?? 'Отримуємо ключ…'}</span>
            )}
          </div>
        </div>
        {showLink && link && (
          <input
            readOnly
            aria-label="Посилання на віджет"
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-3 w-full rounded-sq bg-white/10 px-3 py-2 font-mono text-[13px] text-white outline-none"
          />
        )}
        <p className="mt-3 text-[13px] text-white/50">
          Посилання несе ключ лише на читання лічильників (назви закладів і столів теж видно) — не публікуйте його. Зміна{' '}
          <code>POS_SUPER_PASSWORD</code> відкликає ключ: тоді відкрийте віджет звідси ще раз.
        </p>
      </section>

      <section className="space-y-3">
        <SectionHead title="За закладами" count={summary?.stores.length} />
        <TableFrame minWidth={820}>
          <thead>
            <tr>
              <Th>Заклад</Th>
              <Th>Меню</Th>
              <Th right>Сьогодні</Th>
              <Th right>7 днів</Th>
              <Th right>30 днів</Th>
              <Th right>Усього</Th>
              <Th right>Столи сьогодні</Th>
              <Th>Останнє відкриття</Th>
            </tr>
          </thead>
          <tbody>
            {summary?.stores.map((s) => (
              <tr key={s.id} className={`${ROW} ${s.today === 0 ? 'text-sq-secondary' : 'text-sq-text'}`}>
                <td className={CELL}>
                  <div className="font-semibold text-sq-text">{s.name}</div>
                  <div className="text-[13px] text-sq-muted">
                    {s.slug} · #{s.id}
                  </div>
                </td>
                <td className={CELL}>{s.menu_enabled ? <Pill tone="ok">опубліковано</Pill> : <Pill>вимкнено</Pill>}</td>
                <td className={`${CELL} text-right font-semibold tabular-nums`}>{s.today}</td>
                <td className={`${CELL} text-right tabular-nums`}>{s.last7d}</td>
                <td className={`${CELL} text-right tabular-nums`}>{s.last30d}</td>
                <td className={`${CELL} text-right tabular-nums`}>{s.total}</td>
                <td className={`${CELL} text-right tabular-nums`}>
                  {s.tables_total > 0 ? `${s.table_today} · столів ${s.tables_total}` : s.table_today}
                </td>
                <td className={`${CELL} whitespace-nowrap text-[14px]`}>{s.last_at ? formatWhen(s.last_at) : '—'}</td>
              </tr>
            ))}
            {summary && summary.stores.length === 0 && <NoteRow colSpan={8}>Жоден заклад ще не опублікував QR-меню.</NoteRow>}
            {!summary && !error && <NoteRow colSpan={8}>Завантаження…</NoteRow>}
          </tbody>
        </TableFrame>
      </section>
    </div>
  );
}

function Tile({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`rounded-card px-4 py-3.5 ${strong ? 'bg-sq-blue/[0.08]' : 'bg-sq-empty/70'}`}>
      <p className="text-[13px] font-semibold text-sq-secondary">{label}</p>
      <p className="mt-1 text-[28px] font-bold leading-none tabular-nums text-sq-heading">{value.toLocaleString('uk-UA')}</p>
    </div>
  );
}
