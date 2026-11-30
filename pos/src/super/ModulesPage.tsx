// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader, SectionHead } from '../components/ui/Page';
import { Plus, Puzzle, RefreshCw } from '../platform/glyphs';
import { RepointPanel } from './RepointPanel';
import { awaitsFirstRelease, KIND_LABEL } from './lib/moduleCard';
import { buildModuleMatrix } from './lib/moduleMatrix';
import { inStores, pinText } from './lib/rollout';
import { NewModuleDialog } from './module/NewModuleDialog';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { useSuperStores } from './shell/useSuperStores';
import type { SuperCatalogModule } from './superApi';
import { Button } from './ui/Button';
import { CELL, ROW } from './ui/classes';
import { Pill } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';

/**
 * «Модулі та релізи» (TechDocs/POS_SUPER_ADMIN_V2.md, СА1 and СА3-А). On top —
 * the catalog: every online module, its current release and how many stores
 * run it, each a link to the module's own page (releases, «зробити поточним»,
 * its card). Under it — moving stores to a release address by hand, and the
 * table the operator used to keep in their head: which store runs which
 * version of which module, and which ones are behind the current release.
 */
export function ModulesPage() {
  const navigate = useNavigate();
  const { stores, error, loading, load } = useSuperStores();
  const { catalog, error: catalogError, load: loadCatalog, upsert } = useModuleCatalog();
  const [picked, setPicked] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ presetId?: string } | null>(null);

  useEffect(() => {
    void load();
    void loadCatalog();
  }, [load, loadCatalog]);

  const known = useMemo(
    () => new Map((catalog?.modules ?? []).map((m) => [m.id, { title: m.title, current: m.current?.version ?? null }])),
    [catalog]
  );
  const matrix = useMemo(() => buildModuleMatrix(stores ?? [], known), [stores, known]);
  const moduleId = picked && matrix.modules.some((m) => m.id === picked) ? picked : matrix.modules[0]?.id ?? '';

  return (
    <div className="space-y-8">
      <PageHeader
        title="Модулі та релізи"
        glyph={Puzzle}
        subtitle="Каталог модулів і їхні релізи: що підключає галочка, хто на якій версії, і як перевести магазини на нову."
        actions={
          <Button
            onClick={() => {
              void load(true);
              void loadCatalog(true);
            }}
            disabled={loading}
          >
            <RefreshCw size={20} />
            Оновити
          </Button>
        }
      />

      {catalogError && (
        <p role="alert" className="text-[15px] text-sq-danger">
          Каталог модулів: {catalogError}
        </p>
      )}
      {catalog && (
        <section className="space-y-3" aria-label="Каталог модулів">
          <SectionHead
            title="Каталог"
            count={catalog.modules.length}
            action={
              <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => setCreating({})}>
                <Plus size={20} />
                Новий модуль
              </button>
            }
          />
          <p className="max-w-3xl text-[14px] text-sq-muted">
            Модуль підключають магазину галочкою на його сторінці — він отримує поточний реліз. Новий реліз лише реєструється;
            до кас він доходить, коли ви розкочуєте його на сторінці модуля — спершу на пробу, потім на всіх.
          </p>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {catalog.modules.map((m) => (
              <li key={m.id}>
                <CatalogCard module={m} />
              </li>
            ))}
          </ul>
          {catalog.unlisted.map((u) => (
            <p key={u.module_id} className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900">
              Є релізи модуля <span className="font-mono">{u.module_id}</span> ({u.releases.map((r) => r.version).join(', ')}), а
              картки в каталозі немає.{' '}
              <button type="button" className="font-semibold underline" onClick={() => setCreating({ presetId: u.module_id })}>
                Додати картку
              </button>
            </p>
          ))}
        </section>
      )}

      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}
      {!stores && !error && <p className="text-[15px] text-sq-muted">Завантаження…</p>}

      {stores && (
        <RepointPanel
          stores={stores}
          moduleId={moduleId}
          onModule={setPicked}
          // The address to offer is the picked module's current release, where the catalog has one.
          presetUrl={catalog ? catalog.modules.find((m) => m.id === moduleId)?.current?.url ?? '' : undefined}
          onDone={() => {
            void load(true);
            void loadCatalog(true);
          }}
        />
      )}

      {stores && matrix.modules.length > 0 && (
        <section className="space-y-3" aria-label="Версії за магазинами">
          <SectionHead title="Версії за магазинами" count={matrix.rows.length} />
          <p className="max-w-3xl text-[14px] text-sq-muted">
            «Відстає» — версія старіша за поточний реліз модуля в каталозі (а де каталог його не знає — за найновішу, що вже
            працює хоч в одному магазині); закріплений магазин не відстає — його тримають на версії навмисно. Натисніть назву
            модуля, щоб оновити саме його.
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
                      {m.latest ? `${m.fromCatalog ? 'поточна' : 'остання'} ${m.latest}` : 'без версії'}
                      {m.behind > 0 ? ` · відстає ${m.behind}` : ''}
                      {m.pinned > 0 ? ` · закріплено ${m.pinned}` : ''}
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
                            tone={cell.pinned ? 'neutral' : cell.behind ? 'warn' : cell.version ? 'ok' : 'neutral'}
                            title={`${cell.url}${cell.own ? ' — власне джерело вбудованого модуля' : ''}${
                              cell.pinned ? ` — ${pinText(cell.pinReason)}` : ''
                            }`}
                          >
                            {cell.version ?? (cell.own ? 'власне джерело' : 'без версії')}
                            {cell.pinned ? ' · закріплено' : cell.behind ? ' · відстає' : ''}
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

      {creating && (
        <NewModuleDialog
          presetId={creating.presetId}
          onClose={() => setCreating(null)}
          onCreated={(module) => {
            upsert(module);
            setCreating(null);
            navigate(`/super/modules/${module.id}`);
          }}
        />
      )}
    </div>
  );
}

function CatalogCard({ module }: { module: SuperCatalogModule }) {
  return (
    <Link
      to={`/super/modules/${module.id}`}
      data-testid={`catalog-card-${module.id}`}
      className={`block h-full rounded-card px-4 py-3 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))] transition-colors hover:bg-sq-blue/[0.04] ${
        module.is_active ? 'bg-white' : 'bg-sq-empty/60'
      }`}
    >
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[15px] font-semibold text-sq-text">{module.title}</span>
        <span className="font-mono text-[12px] text-sq-muted">{module.id}</span>
      </span>
      <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <Pill tone="neutral">{KIND_LABEL[module.kind]}</Pill>
        {module.current ? (
          <Pill tone="info">версія {module.current.version}</Pill>
        ) : awaitsFirstRelease(module) ? (
          <Pill tone="warn" title="Картку приніс реліз; поточний реліз обираєте ви">
            новий — оберіть реліз
          </Pill>
        ) : (
          <Pill tone="warn">немає релізу</Pill>
        )}
        {!module.is_active && <Pill tone="neutral">не пропонується</Pill>}
      </span>
      <span className="mt-1.5 block text-[13px] text-sq-muted">
        {module.stores === 0 ? 'ще не підключено' : `магазинів: ${module.stores}`}
        {module.behind > 0 ? ` · відстає ${module.behind}` : ''}
        {module.pinned ? ` · закріплено ${module.pinned}` : ''}
      </span>
      {module.trial && (
        <span className="mt-1 block text-[13px] text-sq-text">
          На пробі: {module.trial.version} {inStores(module.trial.stores)}
        </span>
      )}
    </Link>
  );
}
