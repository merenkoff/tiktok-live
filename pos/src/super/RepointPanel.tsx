// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { SectionHead } from '../components/ui/Page';
import { parseVersionFromUrl, remoteUrlOf } from '../lib/moduleRemoteForm';
import { superApi, superErrorText, type RepointReport, type SuperStoreRow } from './superApi';
import { ProbeNote } from './ProbeNote';
import { useProbe } from './probe';
import { compareVersions } from './lib/moduleMatrix';
import { pinText } from './lib/rollout';
import { Button } from './ui/Button';
import { INPUT } from './ui/classes';
import { Field } from './ui/Field';
import { Pill } from './ui/Pill';
import { toast } from './ui/toast';
import { useConfirm } from './ui/useConfirm';

/**
 * «Оновити версію модуля» — put module X's new release address into these
 * stores; the reason `/super` exists. A release address pins one version
 * (TechDocs/prro/checkbox/POS_FISCAL_CHECKBOX_SETUP.md), so every release used
 * to mean editing every store by hand.
 *
 * One click here changes many stores, so the click is confirmed with the list
 * of them, and the choice starts small on purpose: «лише ті, що відстають» and
 * a single store are one tap away.
 *
 * Since СА3-Б this is the form for an address OUTSIDE the registry — a release
 * of the registry is rolled out from the module's own page, as a trial and
 * then for everyone, with a journal and a rollback. A store whose module is
 * pinned is not offered here either: the server would refuse it.
 */
export function RepointPanel({
  stores,
  moduleId,
  onModule,
  onDone,
  presetUrl,
}: {
  stores: SuperStoreRow[];
  /** The module being updated — chosen here or by a tap on the versions table. */
  moduleId: string;
  /** Absent on a module's own page: the module is that page's and is not chosen here. */
  onModule?: (id: string) => void;
  onDone: () => void;
  /** The address to start from — a module's current release (СА3-А). */
  presetUrl?: string;
}) {
  const moduleIds = useMemo(() => [...new Set(stores.flatMap((s) => Object.keys(s.module_remotes)))].sort(), [stores]);
  const [url, setUrl] = useState(presetUrl ?? '');
  const [selected, setSelected] = useState<Set<number>>(() => withModule(stores, moduleId));
  const [probe, runProbe] = useProbe();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<RepointReport | null>(null);
  const [confirm, confirmSheet] = useConfirm();

  // Another module is another set of stores; the last report is about the old one.
  useEffect(() => {
    setSelected(withModule(stores, moduleId));
    setReport(null);
    setError(null);
    // The stores change with every save; only a new module resets the choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId]);
  // Another current release is another address to offer.
  useEffect(() => {
    if (presetUrl !== undefined) setUrl(presetUrl);
  }, [presetUrl]);

  const version = parseVersionFromUrl(url);
  const rows = useMemo(
    () =>
      stores.map((s) => {
        const has = moduleId in s.module_remotes;
        const current = has ? parseVersionFromUrl(remoteUrlOf(s.module_remotes[moduleId])) : null;
        return { store: s, has, current, pin: s.module_pins?.[moduleId] ?? null };
      }),
    [stores, moduleId]
  );
  const withIt = rows.filter((r) => r.has);
  // «Behind» is against the address typed, once it names a version.
  const free = withIt.filter((r) => !r.pin);
  const behind = version ? free.filter((r) => !r.current || compareVersions(r.current, version) < 0) : [];

  const chosen = free.filter((r) => selected.has(r.store.id)).length;

  function toggle(id: number, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function apply() {
    const targets = free.filter((r) => selected.has(r.store.id));
    const yes = await confirm({
      title: `Оновити «${moduleId}»${version ? ` до ${version}` : ''} у ${targets.length} ${plural(targets.length)}?`,
      message: `${targets.map((r) => r.store.name).join(', ')}. Веб-каси побачать «Перезавантажити» після наступного запиту, комп’ютерні підтягнуть нову версію у фоні.`,
      confirmLabel: 'Оновити',
    });
    if (!yes) return;
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const res = await superApi.repoint({ module_id: moduleId, url: url.trim(), store_ids: targets.map((r) => r.store.id) });
      setReport(res);
      toast(
        res.failed.length ? `Оновлено ${res.updated.length}, не вдалося ${res.failed.length}.` : `«${moduleId}» оновлено в ${res.updated.length} ${plural(res.updated.length)}.`,
        res.failed.length ? { tone: 'error' } : {}
      );
      onDone();
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!onModule && withIt.length === 0) {
    return <p className="text-[15px] text-sq-muted">Цей модуль ще не підключено в жодному магазині — оновлювати нічого.</p>;
  }
  if (moduleIds.length === 0) {
    return (
      <p className="text-[15px] text-sq-muted">
        Жоден магазин ще не має онлайн-модулів. Підключіть модуль на сторінці магазину — тоді його версію можна буде міняти тут
        для всіх одразу.
      </p>
    );
  }

  return (
    <section className="space-y-4" aria-label="Оновити версію модуля">
      <SectionHead title="Оновити версію модуля" />
      <p className="max-w-3xl text-[14px] text-sq-muted">
        Нова адреса релізу підставляється у вибрані магазини, де цей модуль уже є; назва, сторінка й місце в меню лишаються.
        Магазини без модуля й ті, де версію закріплено, пропускаються. Реліз із реєстру зручніше розкотити на сторінці модуля —
        там є проба на кількох магазинах і відкат.
      </p>

      <div className={`grid gap-4 ${onModule ? 'lg:grid-cols-[220px_1fr]' : ''}`}>
        {onModule && (
          <Field label="Модуль">
            <select aria-label="Модуль" value={moduleId} onChange={(e) => onModule(e.target.value)} className={INPUT}>
              {moduleIds.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Адреса нового релізу" hint="Посилання на remote-entry.js із тегу релізу або зі сховища модулів.">
          <span className="flex gap-2">
            <input
              aria-label="Адреса нового релізу"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              spellCheck={false}
              placeholder="https://cdn.jsdelivr.net/gh/…@module-<id>-v<версія>/<id>/remote-entry.js"
              className={`${INPUT} min-w-0 flex-1 font-mono text-[13px]`}
            />
            <Button disabled={!url.trim()} onClick={() => void runProbe(url, moduleId)}>
              Перевірити джерело
            </Button>
          </span>
        </Field>
      </div>
      <div className="flex min-h-[20px] flex-wrap items-center gap-3 text-[14px]">
        {version && <span className="text-sq-secondary">Версія з адреси: {version}</span>}
        <ProbeNote probe={probe} />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="text-[13px] font-semibold text-sq-secondary">
            Магазини з цим модулем: {withIt.length} · вибрано {chosen}
          </p>
          <Button variant="link" size="sm" onClick={() => setSelected(new Set(free.map((r) => r.store.id)))}>
            Усі
          </Button>
          {version && (
            <Button variant="link" size="sm" onClick={() => setSelected(new Set(behind.map((r) => r.store.id)))}>
              Лише ті, що відстають ({behind.length})
            </Button>
          )}
          <Button variant="link" size="sm" onClick={() => setSelected(new Set())}>
            Жодного
          </Button>
        </div>
        <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {withIt.map(({ store, current, pin }) => (
            <li key={store.id}>
              <label
                title={pin ? pinText(pin.reason) : undefined}
                className={`flex items-center gap-2.5 rounded-sq bg-sq-empty/70 px-3 py-2 ${pin ? 'opacity-60' : 'cursor-pointer hover:bg-sq-empty'}`}
              >
                <input
                  type="checkbox"
                  disabled={Boolean(pin)}
                  checked={!pin && selected.has(store.id)}
                  onChange={(e) => toggle(store.id, e.target.checked)}
                  className="h-4 w-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]"
                />
                <span className="min-w-0 flex-1 truncate text-[15px] text-sq-text">{store.name}</span>
                <Pill tone={!pin && version && current && compareVersions(current, version) >= 0 ? 'ok' : 'neutral'}>
                  {current ?? 'без версії'}
                  {pin ? ' · закріплено' : ''}
                </Pill>
              </label>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={busy || !url.trim() || chosen === 0} onClick={() => void apply()}>
          {busy ? 'Оновлюю…' : `Оновити в ${chosen} ${plural(chosen)}`}
        </Button>
        {error && (
          <span role="alert" className="text-[15px] text-sq-danger">
            {error}
          </span>
        )}
      </div>

      {report && (
        <div className="space-y-1 rounded-card bg-sq-empty/70 px-4 py-3 text-[15px]" role="status">
          <p className="text-sq-success-ink">
            Оновлено: {report.updated.length}
            {report.updated.length ? ` (${report.updated.map((s) => s.slug).join(', ')})` : ''}
          </p>
          {report.skipped.length > 0 && (
            <p className="text-sq-secondary">Пропущено (модуля немає): {report.skipped.map((s) => s.slug).join(', ')}</p>
          )}
          {report.failed.length > 0 && (
            <p className="text-sq-danger">Не вдалося: {report.failed.map((f) => `${f.slug} — ${f.error}`).join('; ')}</p>
          )}
        </div>
      )}
      {confirmSheet}
    </section>
  );
}

function withModule(stores: SuperStoreRow[], moduleId: string): Set<number> {
  return new Set(stores.filter((s) => moduleId in s.module_remotes).map((s) => s.id));
}

/** «в 1 магазині», «у 3 магазинах». */
function plural(n: number): string {
  return n % 10 === 1 && n % 100 !== 11 ? 'магазині' : 'магазинах';
}
