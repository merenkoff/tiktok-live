// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, SectionHead } from '../components/ui/Page';
import { Puzzle, RefreshCw } from '../platform/glyphs';
import { RepointPanel } from './RepointPanel';
import { buildModuleMatrix } from './lib/moduleMatrix';
import { useSuperStores } from './shell/useSuperStores';
import { Button } from './ui/Button';
import { CELL, ROW } from './ui/classes';
import { Pill } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';

/**
 * «Модулі та релізи» (TechDocs/POS_SUPER_ADMIN_V2.md, СА1): what follows a
 * Module Release. On top — moving the stores to the new release address, which
 * used to sit, always open, above the list of stores; under it — the table the
 * operator had to keep in their head: which store runs which version of which
 * module, and which ones are behind the newest some store already has.
 */
export function ModulesPage() {
  const { stores, error, loading, load } = useSuperStores();
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const matrix = useMemo(() => buildModuleMatrix(stores ?? []), [stores]);
  const moduleId = picked && matrix.modules.some((m) => m.id === picked) ? picked : matrix.modules[0]?.id ?? '';

  return (
    <div className="space-y-8">
      <PageHeader
        title="Модулі та релізи"
        glyph={Puzzle}
        subtitle="Після кожного Module Release: перевести магазини на нову адресу релізу й побачити, хто на якій версії."
        actions={
          <Button onClick={() => void load(true)} disabled={loading}>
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
      {!stores && !error && <p className="text-[15px] text-sq-muted">Завантаження…</p>}

      {stores && <RepointPanel stores={stores} moduleId={moduleId} onModule={setPicked} onDone={() => void load(true)} />}

      {stores && matrix.modules.length > 0 && (
        <section className="space-y-3" aria-label="Версії за магазинами">
          <SectionHead title="Версії за магазинами" count={matrix.rows.length} />
          <p className="max-w-3xl text-[14px] text-sq-muted">
            «Відстає» — версія старіша за найновішу, що вже працює хоч в одному магазині. Натисніть назву модуля, щоб оновити
            саме його.
          </p>
          <TableFrame minWidth={Math.max(640, 240 + matrix.modules.length * 150)}>
            <thead>
              <tr>
                <Th>Магазин</Th>
                {matrix.modules.map((m) => (
                  <Th key={m.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setPicked(m.id);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      aria-pressed={m.id === moduleId}
                      title={m.title ?? undefined}
                      className={`font-semibold hover:text-sq-blue ${m.id === moduleId ? 'text-sq-blue' : ''}`}
                    >
                      {m.id}
                    </button>
                    <span className="block font-normal">
                      {m.latest ? `остання ${m.latest}` : 'без версії'}
                      {m.behind > 0 ? ` · відстає ${m.behind}` : ''}
                    </span>
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.rows.map(({ store, cells }) => (
                <tr key={store.id} className={ROW} data-testid={`matrix-row-${store.id}`}>
                  <td className={CELL}>
                    <Link to={`/super/stores/${store.id}`} className="font-semibold text-sq-text hover:text-sq-blue hover:underline">
                      {store.name}
                    </Link>
                    <div className="text-[13px] text-sq-muted">{store.slug}</div>
                  </td>
                  {matrix.modules.map((m) => {
                    const cell = cells[m.id];
                    return (
                      <td key={m.id} className={CELL}>
                        {!cell ? (
                          <span className="text-sq-muted">—</span>
                        ) : (
                          <Pill
                            tone={cell.behind ? 'warn' : cell.version ? 'ok' : 'neutral'}
                            title={`${cell.url}${cell.own ? ' — власне джерело вбудованого модуля' : ''}`}
                          >
                            {cell.version ?? (cell.own ? 'власне джерело' : 'без версії')}
                            {cell.behind ? ' · відстає' : ''}
                          </Pill>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {matrix.rows.length === 0 && <NoteRow colSpan={matrix.modules.length + 1}>Немає магазинів з онлайн-модулями.</NoteRow>}
            </tbody>
          </TableFrame>
        </section>
      )}
    </div>
  );
}
