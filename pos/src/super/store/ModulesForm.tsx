// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SectionHead } from '../../components/ui/Page';
import { VERTICAL_OPTIONS } from '../../lib/vertical';
import { useLeaveGuard } from '../../modules/products/lib/useLeaveGuard';
import { MODULES } from '../../modules/registry';
import { Plus } from '../../platform/glyphs';
import type { ModuleRemoteEntry, VerticalId } from '../../types';
import { probeRemoteUrl, type ProbeState } from '../probe';
import { superApi, superErrorText, type SuperStoreRow } from '../superApi';
import { catalogGroups, outsideCatalog, tickModule, untickModule, withVertical } from '../lib/catalogView';
import { describeChanges, draftOf, type StoreDraft } from '../lib/storeDraft';
import { setLeaveAsk } from '../shell/leave';
import { useModuleCatalog } from '../shell/useModuleCatalog';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';
import { toast } from '../ui/toast';
import { useConfirm } from '../ui/useConfirm';
import { parseVersionFromUrl, remoteUrlOf } from '../../lib/moduleRemoteForm';
import { CatalogSection } from './CatalogSection';
import { PinDialog } from './PinDialog';
import { OnlineModuleDialog } from './OnlineModuleDialog';
import { SourceRow } from './SourceRow';

const toggleable = MODULES.filter((m) => !m.core);
const TITLES = new Map<string, string>(MODULES.map((m) => [m.id, m.title]));
const titleOf = (id: string) => TITLES.get(id) ?? id;

const VERTICAL_PREFIX = 'vertical-';

/**
 * «Модулі» on a store's page: what the store sells, which modules it runs and
 * where their code comes from — saved through `PATCH /super/stores/:id`, which
 * validates exactly like the owner's route. The vertical is the one field that
 * exists only here: it decides the attribute schema of a catalogue the owner
 * has already filled in, so it is not theirs to flip.
 *
 * One draft, one «Зберегти». The bar at the foot of the page appears only when
 * something differs from what is saved and says what, in words; leaving with
 * it on screen asks first; and a change that cannot be shrugged off — another
 * type of business, a module taken away — is confirmed before it is written.
 *
 * An online module is connected with a TICK in the catalog (СА3-А): the draft
 * keeps only the module's id, and the server composes the entry from the
 * module's card and its current release. Typing an address by hand stays for a
 * module the catalog does not list, and is the whole section on a server older
 * than the catalog.
 */
export function ModulesForm({ store, onSaved }: { store: SuperStoreRow; onSaved: (row: SuperStoreRow) => void }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<StoreDraft>(() => draftOf(store));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [probes, setProbes] = useState<Record<string, ProbeState>>({});
  const [dialog, setDialog] = useState<{ editing?: { id: string; entry: ModuleRemoteEntry } } | null>(null);
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [confirm, confirmSheet] = useConfirm();
  const { catalog, missing: noCatalog, error: catalogError, load: loadCatalog } = useModuleCatalog();
  const modules = useMemo(() => catalog?.modules ?? [], [catalog]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const changes = useMemo(() => describeChanges(store, draft, titleOf, modules), [store, draft, modules]);
  const dirty = changes.length > 0;

  // Two ways out of a dirty page — a link (`useLeaveGuard`) and a `navigate()`
  // from the sidebar search (`leaveVia`) — and one question for both.
  const askLeave = useCallback(
    (proceed: () => void) => {
      void confirm({
        title: 'Вийти без збереження?',
        message: `Незбережені зміни: ${changes.map((c) => c.text).join('; ')}.`,
        confirmLabel: 'Вийти',
        tone: 'danger',
      }).then((yes) => {
        if (yes) proceed();
      });
    },
    [confirm, changes]
  );
  useLeaveGuard(dirty, (href) => askLeave(() => navigate(href)));
  useEffect(() => {
    if (!dirty) return undefined;
    setLeaveAsk(askLeave);
    return () => setLeaveAsk(null);
  }, [dirty, askLeave]);

  function setRemote(id: string, value: string | ModuleRemoteEntry | null) {
    setDraft((d) => {
      const remotes = { ...d.remotes };
      if (value === null) delete remotes[id];
      else remotes[id] = value;
      return { ...d, remotes };
    });
  }

  function setUrl(id: string, url: string) {
    const current = draft.remotes[id];
    if (current === undefined) return;
    setRemote(id, typeof current === 'string' ? url : { ...current, url });
  }

  async function probe(id: string) {
    const current = draft.remotes[id];
    if (current === undefined) return;
    setProbes((p) => ({ ...p, [id]: { state: 'busy' } }));
    const res = await probeRemoteUrl(typeof current === 'string' ? current : current.url, id);
    setProbes((p) => ({ ...p, [id]: res }));
  }

  function toggle(id: string, on: boolean) {
    setDraft((d) => ({ ...d, enabled: on ? [...new Set([...d.enabled, id])] : d.enabled.filter((x) => x !== id) }));
  }

  async function save() {
    const risky = changes.filter((c) => c.risky);
    if (risky.length > 0) {
      const typeChanged = draft.vertical !== store.vertical;
      const yes = await confirm({
        title: 'Зберегти ці зміни?',
        message: `${risky.map((c) => c.text).join('. ')}.${
          typeChanged ? ' Підписи варіантів товарів буде перебудовано під нову схему атрибутів.' : ''
        } Каси побачать це після наступного входу.`,
        confirmLabel: 'Зберегти',
        tone: 'danger',
      });
      if (!yes) return;
    }
    setBusy(true);
    setError(null);
    try {
      const sent = draft.remotes;
      const row = await superApi.patchStore(store.id, {
        vertical: draft.vertical,
        enabled_modules: draft.enabled,
        module_remotes: sent,
        attribution: draft.attribution,
        // Only when something is ticked: the body of an ordinary save stays
        // what it always was.
        ...(draft.connect.length > 0 ? { connect: draft.connect } : {}),
      });
      onSaved(row);
      setDraft(draftOf(row));
      // The counters on «Модулі та релізи» moved with this save.
      if (draft.connect.length > 0) void loadCatalog(true);
      const dropped = [...Object.keys(sent), ...draft.connect].filter((id) => !(id in row.module_remotes));
      toast(
        dropped.length ? `Збережено. Сервер відкинув записи: ${dropped.join(', ')}.` : `Збережено: ${row.name}.`,
        dropped.length ? { tone: 'error' } : {}
      );
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  // A pin is written at once and is no part of the draft: it says nothing
  // about what the store runs, only that mass updates leave it alone.
  const pinned = (row: SuperStoreRow, text: string) => {
    onSaved(row);
    void loadCatalog(true);
    toast(text);
  };
  async function unpin(id: string) {
    try {
      pinned(await superApi.unpinModule(store.id, id), `Закріплення знято: «${modules.find((m) => m.id === id)?.title ?? id}» знову оновлюється з усіма.`);
    } catch (err) {
      toast(superErrorText(err), { tone: 'error' });
    }
  }

  const own = Object.entries(draft.remotes).filter(([, v]) => typeof v === 'string') as Array<[string, string]>;
  const online = Object.entries(draft.remotes).filter(([, v]) => typeof v !== 'string') as Array<[string, ModuleRemoteEntry]>;
  const taken = new Set([...MODULES.map((m) => m.id), ...Object.keys(draft.remotes)]);

  const verticalRemoteId = [...Object.keys(draft.remotes), ...draft.connect].find((id) => id.startsWith(VERTICAL_PREFIX));
  // `vertical-clothing` ships with the app; every other vertical needs its
  // module connected below, or the till falls back to the generic catalog.
  const verticalNeedsRemote = draft.vertical !== 'clothing' && verticalRemoteId === undefined;

  // The catalog is the section once the server has one; until it answers the
  // section waits, and without one it is the form it always was.
  const groups = useMemo(
    () => (catalog ? catalogGroups(modules, draft, store.fiscal.provider) : null),
    [catalog, modules, draft, store.fiscal.provider]
  );
  const outside = catalog ? outsideCatalog(draft, modules) : [];
  const waiting = !catalog && !noCatalog && !catalogError;
  // A pinned module keeps its address here too (the server refuses a change):
  // its source is shown read-only, and taking the pin off is one tap above it.
  const lockedText = (id: string): string | null =>
    store.module_pins && Object.prototype.hasOwnProperty.call(store.module_pins, id)
      ? 'Версію закріплено — адресу не змінити, доки закріплення не знято.'
      : null;

  const sourceRow = (id: string, entry: ModuleRemoteEntry, plain = false) => (
    <SourceRow
      key={id}
      id={id}
      title={entry.title}
      note={`${id} · ${entry.routePath}`}
      url={entry.url}
      probe={probes[id]}
      onUrl={(u) => setUrl(id, u)}
      onProbe={() => void probe(id)}
      onEdit={() => setDialog({ editing: { id, entry } })}
      onRemove={() => setRemote(id, null)}
      removeLabel="Відключити"
      plain={plain}
      locked={lockedText(id)}
    />
  );

  return (
    <div className={`space-y-8 ${dirty ? 'pb-36 sm:pb-28' : ''}`}>
      <section className="space-y-3">
        <SectionHead title="Тип бізнесу" />
        <Field
          label="Що продає магазин"
          hint="Визначає схему атрибутів товару, одиниці й екран продажу. Зміна перебудовує підписи варіантів — власник цього поля не має."
          className="max-w-md"
        >
          <select
            aria-label="Тип бізнесу"
            className={INPUT}
            value={draft.vertical}
            onChange={(e) => setDraft((d) => withVertical(d, e.target.value as VerticalId, modules))}
          >
            {VERTICAL_OPTIONS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title}
              </option>
            ))}
          </select>
        </Field>
        {verticalNeedsRemote && (
          <p className="max-w-2xl rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900">
            Модуль <span className="font-mono">{VERTICAL_PREFIX}{draft.vertical}</span> не підключено — каса продаватиме на
            загальному екрані. {catalog ? 'Позначте його в «Онлайн-модулях» нижче.' : 'Підключіть його в «Онлайн-модулях» нижче.'}
          </p>
        )}
      </section>

      <section className="space-y-3">
        <SectionHead title="Вбудовані модулі" count={draft.enabled.filter((id) => toggleable.some((m) => m.id === id)).length} />
        <p className="text-[14px] text-sq-muted">Є в застосунку; тут вмикаються й вимикаються для цього магазину.</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {toggleable.map((m) => {
            const on = draft.enabled.includes(m.id);
            return (
              <label
                key={m.id}
                className={`flex cursor-pointer items-center gap-3 rounded-sq px-3 py-2.5 transition-colors ${
                  on ? 'bg-sq-blue/[0.07]' : 'bg-sq-empty/70 hover:bg-sq-empty'
                }`}
              >
                <input type="checkbox" checked={on} onChange={(e) => toggle(m.id, e.target.checked)} className="h-4 w-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]" />
                <span className="min-w-0">
                  <span className="block truncate text-[15px] font-medium text-sq-text">{m.title}</span>
                  <span className="block truncate font-mono text-[12px] text-sq-muted">{m.id}</span>
                </span>
              </label>
            );
          })}
        </div>
      </section>

      {groups ? (
        <section className="space-y-4" aria-label="Онлайн-модулі">
          <SectionHead
            title="Онлайн-модулі"
            count={online.length + draft.connect.length}
            action={
              <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => setDialog({})}>
                <Plus size={20} />
                Інше джерело
              </button>
            }
          />
          <p className="max-w-3xl text-[14px] text-sq-muted">
            Позначте модуль — магазин отримає його поточний реліз; адресу, назву й місце в меню підставить каталог. Версію для
            багатьох магазинів одразу й нові релізи — у «Модулі та релізи».
          </p>
          <CatalogSection
            groups={groups}
            verticalTitle={VERTICAL_OPTIONS.find((v) => v.id === draft.vertical)?.title ?? draft.vertical}
            onTick={(id) => setDraft((d) => tickModule(d, id, modules))}
            onUntick={(id) => setDraft((d) => untickModule(d, id))}
            onVersion={setUrl}
            source={(id) => {
              const entry = draft.remotes[id];
              return entry && typeof entry !== 'string' ? sourceRow(id, entry, true) : null;
            }}
            pins={
              store.module_pins
                ? {
                    of: (id) => store.module_pins?.[id],
                    saved: (id) => id in store.module_remotes,
                    onPin: setPinFor,
                    onUnpin: (id) => void unpin(id),
                  }
                : undefined
            }
          />
          {outside.length > 0 && (
            <div className="space-y-2">
              <p className="text-[13px] font-semibold text-sq-secondary">Поза каталогом</p>
              {outside.map((id) => sourceRow(id, draft.remotes[id] as ModuleRemoteEntry))}
            </div>
          )}
        </section>
      ) : (
        <section className="space-y-3" aria-label="Онлайн-модулі">
          <SectionHead
            title="Онлайн-модулі"
            count={online.length}
            action={
              waiting ? undefined : (
                <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => setDialog({})}>
                  <Plus size={20} />
                  Підключити модуль
                </button>
              )
            }
          />
          {catalogError && (
            <p role="alert" className="text-[14px] text-sq-danger">
              Каталог модулів не завантажився ({catalogError}) — модуль можна підключити адресою релізу.
            </p>
          )}
          <p className="text-[14px] text-sq-muted">
            Модулі, яких немає в застосунку: каса завантажує їх із джерела й перевіряє підпис. Версію для багатьох магазинів
            одразу міняють у «Модулі та релізи».
          </p>
          {waiting && <p className="text-[15px] text-sq-muted">Завантаження каталогу…</p>}
          {!waiting && online.length === 0 && <p className="text-[15px] text-sq-muted">Не підключено жодного.</p>}
          <div className="space-y-2">{online.map(([id, entry]) => sourceRow(id, entry))}</div>
        </section>
      )}

      <section className="space-y-3">
        <SectionHead title="Власні джерела вбудованих модулів" count={own.length} />
        <p className="text-[14px] text-sq-muted">
          Магазин запускає іншу збірку модуля, який і так є в застосунку, — на вебі й на комп’ютерній касі.
        </p>
        {own.length === 0 && <p className="text-[15px] text-sq-muted">Немає — усі модулі з застосунку.</p>}
        <div className="space-y-2">
          {own.map(([id, url]) => (
            <SourceRow
              key={id}
              id={id}
              title={titleOf(id)}
              note={id}
              url={url}
              probe={probes[id]}
              onUrl={(u) => setUrl(id, u)}
              onProbe={() => void probe(id)}
              onRemove={() => setRemote(id, null)}
              removeLabel="Прибрати"
              locked={lockedText(id)}
            />
          ))}
        </div>
        <AddOwnSource taken={draft.remotes} onAdd={(id, url) => setRemote(id, url)} />
      </section>

      <section className="space-y-3">
        <SectionHead title="Атрибуція The Live Shop" />
        <label className="flex max-w-3xl cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={draft.attribution}
            onChange={(e) => setDraft((d) => ({ ...d, attribution: e.target.checked }))}
            className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]"
          />
          <span className="text-[15px] text-sq-text">
            Друкувати «Каса: The Live Shop / the-live.shop» останніми рядками чеків, передчеків і квитанцій, «the-live.shop»
            під цінником і логотип у підвалі QR-меню.
            <span className="mt-0.5 block text-[14px] text-sq-muted">
              Каса підхоплює зміну з наступним запуском або входом (на комп’ютері — з версії 2.9.2); QR-меню — одразу.
            </span>
          </span>
        </label>
      </section>

      {dirty && (
        <div
          role="region"
          aria-label="Незбережені зміни"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-sq-divider bg-white/95 px-5 py-3 backdrop-blur md:left-[256px] md:px-10"
          data-testid="store-save-bar"
        >
          <div className="mx-auto flex max-w-[1180px] flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1 basis-full sm:basis-0">
              <p className="text-[15px] font-semibold text-sq-text">Незбережені зміни: {changes.length}</p>
              <p className="truncate text-[14px] text-sq-secondary" title={changes.map((c) => c.text).join('\n')}>
                {changes.map((c) => c.text).join(' · ')}
              </p>
              {error && (
                <p role="alert" className="text-[14px] text-sq-danger">
                  {error}
                </p>
              )}
            </div>
            <Button disabled={busy} className="flex-1 sm:flex-none" onClick={() => setDraft(draftOf(store))}>
              Скасувати зміни
            </Button>
            <Button variant="primary" disabled={busy} className="flex-1 sm:flex-none" onClick={() => void save()}>
              {busy ? 'Зберігаю…' : 'Зберегти'}
            </Button>
          </div>
        </div>
      )}

      {dialog && (
        <OnlineModuleDialog
          editing={dialog.editing}
          takenIds={taken}
          onClose={() => setDialog(null)}
          onDone={(id, entry) => {
            setRemote(id, entry);
            setDialog(null);
          }}
        />
      )}
      {confirmSheet}
      {pinFor && pinFor in store.module_remotes && (
        <PinDialog
          store={store}
          moduleId={pinFor}
          moduleTitle={modules.find((m) => m.id === pinFor)?.title ?? pinFor}
          version={parseVersionFromUrl(remoteUrlOf(store.module_remotes[pinFor]))}
          onDone={(row) => pinned(row, 'Версію закріплено: розкочування «на всіх» оминатиме цей магазин.')}
          onClose={() => setPinFor(null)}
        />
      )}
    </div>
  );
}

/**
 * «Додати власне джерело»: a bundled module that has none yet, and the address
 * of its build. The module offered is always the first FREE one — the form
 * this replaced kept the id it had just used in state while the list showed
 * the next, so a second «add» silently overwrote the first entry.
 */
function AddOwnSource({ taken, onAdd }: { taken: Record<string, unknown>; onAdd: (id: string, url: string) => void }) {
  const free = toggleable.filter((m) => !(m.id in taken));
  const [picked, setPicked] = useState('');
  const [url, setUrl] = useState('');
  if (free.length === 0) return null;
  // What was picked may have just been added: fall back to what is still free.
  const id = free.some((m) => m.id === picked) ? picked : free[0].id;
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-card border border-dashed border-sq-divider px-4 py-3">
      <Field label="Модуль" className="w-full sm:w-56">
        <select aria-label="Модуль із власним джерелом" value={id} onChange={(e) => setPicked(e.target.value)} className={INPUT}>
          {free.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title} ({m.id})
            </option>
          ))}
        </select>
      </Field>
      <Field label="Джерело" className="min-w-0 flex-1">
        <input
          aria-label="Нове власне джерело"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          spellCheck={false}
          placeholder="https://…/remote-entry.js"
          className={`${INPUT} font-mono text-[13px]`}
        />
      </Field>
      <Button
        disabled={!url.trim()}
        onClick={() => {
          onAdd(id, url.trim());
          setUrl('');
          setPicked('');
        }}
      >
        Додати джерело
      </Button>
    </div>
  );
}
