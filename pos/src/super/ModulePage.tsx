// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PageHeader, SectionHead } from '../components/ui/Page';
import { parseVersionFromUrl, remoteUrlOf, shortUrl } from '../lib/moduleRemoteForm';
import { verticalTitle } from '../lib/vertical';
import { Puzzle } from '../platform/glyphs';
import { ProbeNote } from './ProbeNote';
import { RepointPanel } from './RepointPanel';
import {
  awaitsFirstRelease,
  cardChanges,
  cardDraftOf,
  cardInputOf,
  cardSourceText,
  KIND_LABEL,
  SOURCE_LABEL,
  type CardDraft,
} from './lib/moduleCard';
import { compareVersions } from './lib/moduleMatrix';
import { pinText, releaseState, stateText } from './lib/rollout';
import { ModuleCardFields } from './module/ModuleCardFields';
import { RolloutDialog } from './module/RolloutDialog';
import { RolloutJournal } from './module/RolloutJournal';
import { useProbe } from './probe';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { useSuperStores } from './shell/useSuperStores';
import {
  superApi,
  superErrorText,
  type SuperCatalogModule,
  type SuperModuleRelease,
  type SuperRollout,
  type SuperStoreRow,
} from './superApi';
import { Button } from './ui/Button';
import { CELL, INPUT, ROW } from './ui/classes';
import { Field } from './ui/Field';
import { Pill } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';
import { toast } from './ui/toast';
import { useConfirm } from './ui/useConfirm';

const day = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

/**
 * A module's own page (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-А): its releases —
 * which is current, registering a new one — the stores that run it, and its
 * catalog card.
 *
 * A new release only registers — nothing reaches a till by itself. Moving the
 * stores is «Розкотити…» (СА3-Б): a trial on a few, then everyone who is not
 * pinned, each act kept in the journal below with the way back. «Зробити
 * поточним» stays for the narrower wish — what a tick connects from now on,
 * with no store moved.
 *
 * On a server older than СА3-Б (its rollouts answer 404) the page is what it
 * was: the address form that moves the stores the operator ticks.
 */
export function ModulePage() {
  const { id = '' } = useParams();
  const { catalog, missing, error, load, upsert } = useModuleCatalog();
  const stores = useSuperStores((s) => s.stores);
  const loadStores = useSuperStores((s) => s.load);

  useEffect(() => {
    void load();
    void loadStores();
  }, [load, loadStores]);

  const module = catalog?.modules.find((m) => m.id === id);

  // The journal of rollouts. `legacy` — a server that has none. A failed read
  // is said as such, never shown as an empty journal: «nothing to roll back»
  // read off a 500 is the worst thing this page could say during an incident.
  const [rollouts, setRollouts] = useState<SuperRollout[] | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [journalError, setJournalError] = useState<string | null>(null);
  // Only the newest request may fill the page: an answer for the module the
  // operator has just left would put its releases under another module's «Відкотити».
  const journalSeq = useRef(0);
  const loadRollouts = useCallback(async () => {
    const seq = ++journalSeq.current;
    try {
      const list = await superApi.rollouts(id);
      if (seq !== journalSeq.current) return;
      setRollouts(list);
      setJournalError(null);
      setLegacy(false);
    } catch (err) {
      if (seq !== journalSeq.current) return;
      if ((err as { response?: { status?: number } })?.response?.status === 404) setLegacy(true);
      else {
        setRollouts(null);
        setJournalError(superErrorText(err));
      }
    }
  }, [id]);
  const known = Boolean(module);
  useEffect(() => {
    setRollouts(null);
    setJournalError(null);
    if (known) void loadRollouts();
  }, [known, loadRollouts]);

  if (missing) {
    return <Note>Сервер ще не має каталогу модулів — оновіть API.</Note>;
  }
  if (error) return <Note alert>{error}</Note>;
  if (!catalog) return <Note>Завантаження…</Note>;
  if (!module) {
    return (
      <Note>
        Модуля «{id}» немає в каталозі.{' '}
        <Link to="/super/modules" className="text-sq-blue hover:underline">
          До списку модулів
        </Link>
      </Note>
    );
  }

  const saved = (next: SuperCatalogModule) => upsert(next);
  /** After a rollout or a rollback: the stores moved, the journal grew. */
  const moved = (next: SuperCatalogModule) => {
    upsert(next);
    void loadStores(true);
    void loadRollouts();
  };

  return (
    <div className="space-y-8">
      <div>
        <Link to="/super/modules" className="text-[14px] text-sq-blue hover:underline">
          ← Модулі та релізи
        </Link>
      </div>
      <PageHeader
        title={module.title}
        glyph={Puzzle}
        subtitle={module.description ?? undefined}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            <Link to={`/super/audit?module=${module.id}`} className="text-[14px] font-semibold text-sq-blue hover:underline">
              Журнал дій
            </Link>
            <span className="font-mono text-[13px] text-sq-muted">{module.id}</span>
            <Pill tone="neutral">{KIND_LABEL[module.kind]}</Pill>
            {!module.is_active && <Pill tone="warn">не пропонується</Pill>}
          </span>
        }
      />

      {awaitsFirstRelease(module) && (
        <p role="status" className="max-w-3xl rounded-card bg-sq-blue/[0.06] px-4 py-3 text-[15px] text-sq-text" data-testid="card-from-release">
          Цей модуль потрапив у каталог сам — його картку приніс реліз. Поточного релізу в нього ще немає, тож галочкою його не
          підключити: оберіть реліз нижче й натисніть «Зробити поточним».
        </p>
      )}

      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-[15px]">
        <Fact label="Поточний реліз">{module.current ? module.current.version : 'немає'}</Fact>
        <Fact label="Магазинів">{module.stores}</Fact>
        <Fact label="Відстає">{module.behind}</Fact>
        <Fact label="Для бізнесу">{module.verticals.length ? module.verticals.map(verticalTitle).join(', ') : 'будь-якого'}</Fact>
        {module.requires.length > 0 && (
          <Fact label="Потребує">{module.requires.map((r) => catalog.modules.find((m) => m.id === r)?.title ?? r).join(', ')}</Fact>
        )}
      </dl>

      <Releases module={module} onSaved={saved} onMoved={moved} stores={stores} rollouts={legacy ? null : rollouts} />

      <section className="space-y-3" aria-label="Магазини з модулем">
        <SectionHead title="Магазини" count={module.stores} />
        {!stores ? (
          <p className="text-[15px] text-sq-muted">Завантаження…</p>
        ) : (
          <>
            <StoresWithModule module={module} />
            {legacy && module.current && (
              <RepointPanel
                stores={stores}
                moduleId={module.id}
                presetUrl={module.current.url}
                onDone={() => {
                  void loadStores(true);
                  void load(true);
                }}
              />
            )}
          </>
        )}
      </section>

      {!legacy && (
        <RolloutJournal
          module={module}
          rollouts={rollouts}
          error={journalError}
          onRetry={() => void loadRollouts()}
          onDone={moved}
        />
      )}

      <CardForm key={module.id} module={module} onSaved={saved} />
    </div>
  );
}

function Note({ children, alert = false }: { children: React.ReactNode; alert?: boolean }) {
  return (
    <p role={alert ? 'alert' : undefined} className={`text-[15px] ${alert ? 'text-sq-danger' : 'text-sq-muted'}`}>
      {children}
    </p>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[13px] text-sq-muted">{label}</dt>
      <dd className="font-semibold text-sq-text">{children}</dd>
    </div>
  );
}

function Releases({
  module,
  onSaved,
  onMoved,
  stores,
  rollouts,
}: {
  module: SuperCatalogModule;
  onSaved: (m: SuperCatalogModule) => void;
  onMoved: (m: SuperCatalogModule) => void;
  stores: SuperStoreRow[] | null;
  /** Null — the server has no rollouts: no «Розкотити…», the address form below moves the stores. */
  rollouts: SuperRollout[] | null;
}) {
  const [rolling, setRolling] = useState<number | null>(null);
  const [url, setUrl] = useState('');
  const [version, setVersion] = useState('');
  const [probe, runProbe] = useProbe();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, confirmSheet] = useConfirm();

  const named = parseVersionFromUrl(url.trim());

  async function register(e: FormEvent) {
    e.preventDefault();
    setError(null);
    // The same check a till makes before it runs the bundle: the signed
    // manifest, read from the address a till of this copy would get.
    const res = await runProbe(url, module.id);
    if (res.state !== 'ok') return;
    setBusy(true);
    try {
      const done = await superApi.registerRelease(module.id, {
        url: url.trim(),
        version: named ?? (version.trim() || res.info.version),
        ...(res.info.minHostPlatform > 0 ? { min_host_platform: res.info.minHostPlatform } : {}),
        key_id: res.info.keyId,
        built_at: res.info.builtAt,
        // The card the signed manifest declares — kept with the release, and
        // brought to the catalog's card when you make the release current.
        ...(res.info.presentation ? { presentation: res.info.presentation } : {}),
      });
      onSaved(done.module);
      toast(done.status === 'already' ? `Реліз ${done.release.version} уже був у реєстрі.` : `Реліз ${done.release.version} зареєстровано. Поточним його робите ви.`);
      setUrl('');
      setVersion('');
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function makeCurrent(release: SuperModuleRelease) {
    const older = module.current && compareVersions(release.version, module.current.version) < 0;
    const card = cardChanges(module, release);
    const yes = await confirm({
      title: `Зробити ${release.version} поточним релізом «${module.title}»?`,
      message: `Відтепер галочка підключатиме ${release.version}.${older ? ' Це старіша версія, ніж поточна.' : ''} Магазини, де модуль уже є (${module.stores}), лишаються на своїх версіях — їх рухає «Розкотити…».${
        card.length ? ` Картка модуля візьме зі збірки: ${card.join('; ')}.` : ''
      }`,
      confirmLabel: 'Зробити поточним',
      ...(older ? { tone: 'danger' as const } : {}),
    });
    if (!yes) return;
    try {
      const next = await superApi.setCurrentRelease(module.id, release.id);
      onSaved(next);
      toast(`Поточний реліз «${next.title}» — ${release.version}.${card.length ? ' Картку оновлено з релізу.' : ''}`);
    } catch (err) {
      toast(superErrorText(err), { tone: 'error' });
    }
  }

  return (
    <section className="space-y-3" aria-label="Релізи">
      <SectionHead title="Релізи" count={module.releases.length} />
      <p className="max-w-3xl text-[14px] text-sq-muted">
        Новий реліз лише реєструється — сам, щойно Module Release його опублікував, або адресою нижче. До кас він доходить, коли
        ви його розкочуєте: спершу на кілька магазинів, потім на всіх.
      </p>
      <TableFrame minWidth={720}>
        <thead>
          <tr>
            <Th>Версія</Th>
            <Th>Звідки</Th>
            <Th>Каса від</Th>
            <Th>Зібрано</Th>
            <Th>Адреса</Th>
            <Th> </Th>
          </tr>
        </thead>
        <tbody>
          {module.releases.map((r) => {
            const isCurrent = module.current?.id === r.id;
            const state = releaseState(module, r, rollouts ?? []);
            const stateWords = stateText(state);
            const card = isCurrent ? [] : cardChanges(module, r);
            return (
              <tr key={r.id} className={ROW} data-testid={`release-${r.version}`}>
                <td className={`${CELL} font-semibold`}>
                  {r.version}{' '}
                  {stateWords && <Pill tone={state.kind === 'current' ? 'ok' : state.kind === 'trial' ? 'info' : 'neutral'}>{stateWords}</Pill>}
                  {card.length > 0 && (
                    <div className="mt-0.5 max-w-xs text-[12px] font-normal text-sq-muted">Поточним — змінить картку: {card.join('; ')}</div>
                  )}
                </td>
                <td className={CELL}>{SOURCE_LABEL[r.source]}</td>
                <td className={CELL}>{r.min_host_platform ? `платформа ${r.min_host_platform}` : '—'}</td>
                <td className={CELL}>{day(r.built_at ?? r.created_at)}</td>
                <td className={`${CELL} font-mono text-[12px] text-sq-muted`} title={r.url}>
                  {shortUrl(r.url, 34)}
                </td>
                <td className={`${CELL} text-right`}>
                  <span className="inline-flex flex-wrap justify-end gap-x-3 gap-y-1">
                    {rollouts && stores && (
                      <Button variant="link" size="sm" onClick={() => setRolling(r.id)}>
                        Розкотити…
                      </Button>
                    )}
                    {!isCurrent && (
                      <Button variant="link" size="sm" onClick={() => void makeCurrent(r)}>
                        Зробити поточним
                      </Button>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
          {module.releases.length === 0 && <NoteRow colSpan={6}>Жодного релізу — зареєструйте перший, інакше модуль не підключити.</NoteRow>}
        </tbody>
      </TableFrame>

      <form onSubmit={(e) => void register(e)} className="space-y-2 rounded-card border border-dashed border-sq-divider px-4 py-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Адреса релізу" hint="Посилання на remote-entry.js із тегу релізу або зі сховища модулів." className="min-w-0 flex-1 basis-80">
            <input
              aria-label="Адреса релізу"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              spellCheck={false}
              placeholder={`https://cdn.jsdelivr.net/gh/…@module-${module.id}-v<версія>/${module.id}/remote-entry.js`}
              className={`${INPUT} font-mono text-[13px]`}
            />
          </Field>
          {url.trim() && !named && (
            <Field label="Версія" hint="Адреса її не називає." className="w-32">
              <input aria-label="Версія релізу" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="2.9.3" className={INPUT} />
            </Field>
          )}
          <Button type="submit" disabled={busy || !url.trim()}>
            {busy ? 'Реєструю…' : 'Перевірити й зареєструвати'}
          </Button>
        </div>
        <div className="flex min-h-[20px] flex-wrap items-center gap-3 text-[14px]">
          {named && <span className="text-sq-secondary">Версія з адреси: {named}</span>}
          <ProbeNote probe={probe} />
          {error && (
            <span role="alert" className="text-sq-danger">
              {error}
            </span>
          )}
        </div>
      </form>
      {confirmSheet}
      {rolling !== null && stores && module.releases.some((r) => r.id === rolling) && (
        <RolloutDialog
          module={module}
          release={module.releases.find((r) => r.id === rolling)!}
          stores={stores}
          onDone={onMoved}
          onClose={() => setRolling(null)}
        />
      )}
    </section>
  );
}

function StoresWithModule({ module }: { module: SuperCatalogModule }) {
  const stores = useSuperStores((s) => s.stores);
  const rows = useMemo(
    () =>
      (stores ?? [])
        .filter((s) => module.id in s.module_remotes)
        .map((s) => ({
          store: s,
          version: parseVersionFromUrl(remoteUrlOf(s.module_remotes[module.id])),
          pin: s.module_pins?.[module.id] ?? null,
        })),
    [stores, module.id]
  );
  if (rows.length === 0) return <p className="text-[15px] text-sq-muted">Модуль ще не підключено в жодному магазині.</p>;
  return (
    <ul className="flex flex-wrap gap-2">
      {rows.map(({ store, version, pin }) => {
        const behind = Boolean(!pin && version && module.current && compareVersions(version, module.current.version) < 0);
        return (
          <li key={store.id}>
            <Link
              to={`/super/stores/${store.id}?tab=modules`}
              className="inline-flex items-center gap-2 rounded-sq bg-sq-empty/70 px-3 py-1.5 text-[14px] text-sq-text hover:bg-sq-empty"
            >
              {store.name}
              <Pill tone={pin ? 'neutral' : behind ? 'warn' : version ? 'ok' : 'neutral'} title={pin ? pinText(pin.reason) : undefined}>
                {version ?? 'своя адреса'}
                {pin ? ' · закріплено' : behind ? ' · відстає' : ''}
              </Pill>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The card's form. When the card changes on the server under it — a release
 * made current brought its own card (СА3-В) — an untouched form follows the new
 * card, and one with the operator's unsaved typing keeps that typing and says
 * so: dropping it silently would lose their work, and keeping it silently would
 * save the old card back over the release's.
 */
function CardForm({ module, onSaved }: { module: SuperCatalogModule; onSaved: (m: SuperCatalogModule) => void }) {
  const fresh = cardDraftOf(module);
  const freshKey = JSON.stringify(fresh);
  // The card the draft was started from.
  const [base, setBase] = useState(freshKey);
  const [draft, setDraft] = useState<CardDraft>(fresh);
  const [replaced, setReplaced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (freshKey !== base) {
    setBase(freshKey);
    const typed = JSON.stringify(draft);
    if (typed === base || typed === freshKey) {
      setDraft(fresh);
      setReplaced(false);
    } else {
      setReplaced(true);
    }
  }
  const dirty = JSON.stringify(draft) !== freshKey;
  const source = cardSourceText(module);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const res = cardInputOf(draft, module);
    if (!res.ok) return setError(res.error);
    setBusy(true);
    setError(null);
    try {
      const next = await superApi.patchModule(module.id, res.input);
      onSaved(next);
      setDraft(cardDraftOf(next));
      setReplaced(false);
      toast(`Картку «${next.title}» збережено.`);
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3" aria-label="Картка модуля">
      <SectionHead title="Картка модуля" />
      <p className="max-w-3xl text-[14px] text-sq-muted">
        З картки складається запис магазину при підключенні. Зміни стосуються нових підключень — магазини, де модуль уже є,
        тримають свій запис, а завантажений модуль малює себе сам.
      </p>
      {source && (
        <p className="max-w-3xl text-[14px] text-sq-muted" data-testid="card-source">
          {source} Коли поточним стає реліз зі своєю карткою, назва, сторінка, пункт меню, іконка, типи бізнесу й модулі, поверх яких
          він працює, беруться з нього; опис, порядок у каталозі й «пропонувати» лишаються вашими.
        </p>
      )}
      {replaced && dirty && (
        <p role="status" className="max-w-3xl rounded-card bg-sq-warning/10 px-4 py-3 text-[15px] text-sq-text" data-testid="card-replaced">
          Поки ви редагували, картку змінено — реліз став поточним і приніс свою. У формі лишилися ваші незбережені правки поверх старої
          картки: «Зберегти картку» запише форму як є, «Скасувати зміни» покаже нову картку.
        </p>
      )}
      <form onSubmit={(e) => void submit(e)} className="max-w-3xl space-y-4">
        <ModuleCardFields draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} isNew={false} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy || !dirty}>
            {busy ? 'Зберігаю…' : 'Зберегти картку'}
          </Button>
          {dirty && (
            <Button
              disabled={busy}
              onClick={() => {
                setDraft(cardDraftOf(module));
                setReplaced(false);
              }}
            >
              Скасувати зміни
            </Button>
          )}
          {error && (
            <span role="alert" className="text-[15px] text-sq-danger">
              {error}
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
