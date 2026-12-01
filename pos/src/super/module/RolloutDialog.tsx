// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../modules/products/components/Dialog';
import { tillsBelow, tillsBelowText } from '../lib/devices';
import { cardChanges } from '../lib/moduleCard';
import {
  inStores,
  isOlderThanCurrent,
  nameMatches,
  pinText,
  planForAll,
  platformWarning,
  reportLines,
  storesCount,
  trialChoices,
  type PlanRow,
} from '../lib/rollout';
import {
  superApi,
  superErrorText,
  type SuperCatalogModule,
  type SuperModuleRelease,
  type SuperRolloutReport,
  type SuperStoreRow,
} from '../superApi';
import { useDeviceFleet } from '../shell/useDeviceFleet';
import { Button } from '../ui/Button';
import { chipClass, INPUT } from '../ui/classes';
import { Field } from '../ui/Field';
import { Pill } from '../ui/Pill';

type Mode = 'trial' | 'all';

const TONE: Record<'ok' | 'warn' | 'danger', string> = {
  ok: 'text-sq-success-ink',
  warn: 'text-sq-secondary',
  danger: 'text-sq-danger',
};

/**
 * «Розкотити…» — move stores onto one release (СА3-Б).
 *
 * Two ways, and the small one is first on purpose: a TRIAL on the stores
 * ticked (the shop's own demos, to begin with), and then EVERYONE — every
 * store that runs the module except the pinned ones, the ones on an address of
 * their own and the ones already there. «На всіх» also makes the release what a
 * tick connects, and wants the module's name typed: one click must not move
 * every till.
 *
 * What it says before the button is the plan read off the rows the page holds
 * (`lib/rollout.ts`); what it shows after is the server's own report.
 */
export function RolloutDialog({
  module,
  release,
  stores,
  onDone,
  onClose,
}: {
  module: SuperCatalogModule;
  release: SuperModuleRelease;
  stores: SuperStoreRow[];
  /** The module as the server now has it, after an act — the page refreshes the rest. */
  onDone: (module: SuperCatalogModule) => void;
  onClose: () => void;
}) {
  const choices = useMemo(() => trialChoices(stores, module.id, release), [stores, module.id, release]);
  const current = module.current;
  const plan = useMemo(() => planForAll(stores, module.id, release, current), [stores, module.id, release, current]);
  // Going out to everyone makes the release current — and the card then takes what the build declares (СА3-В).
  // A release that is current already is not made current again, so its card changes nothing.
  const card = useMemo(() => (module.current?.id === release.id ? [] : cardChanges(module, release)), [module, release]);
  const onTrial = module.trial?.release_id === release.id ? module.trial : null;
  // A release already on trial comes back here for its second step.
  const [mode, setMode] = useState<Mode>(onTrial ? 'all' : 'trial');
  const [picked, setPicked] = useState<Set<number>>(() => new Set(choices.filter((c) => c.preset).map((c) => c.store.id)));
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{ mode: Mode; report: SuperRolloutReport; madeCurrent: boolean } | null>(null);

  const older = isOlderThanCurrent(module, release);
  const moving: PlanRow[] = mode === 'all' ? plan.move : choices.filter((c) => picked.has(c.store.id));
  // Which tills the moving stores really have (СА6). Where the registry knows of
  // tills that would not load this release, the note names them; otherwise —
  // an older server, or no such till on record — it stays the guess in words.
  const fleet = useDeviceFleet((s) => s.fleet);
  const loadFleet = useDeviceFleet((s) => s.load);
  useEffect(() => {
    void loadFleet();
  }, [loadFleet]);
  const below = fleet ? tillsBelow(fleet, moving.map((row) => row.store.id), release.min_host_platform) : [];
  const warning =
    tillsBelowText(below, release.min_host_platform ?? 0, (id) => stores.find((s) => s.id === id)?.name ?? `#${id}`) ??
    platformWarning(module, release, moving);
  const ready = mode === 'trial' ? picked.size > 0 : nameMatches(typed, module.title);

  function toggle(id: number, on: boolean) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function run() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === 'trial'
          ? await superApi.rollOut(module.id, { release_id: release.id, scope: 'stores', store_ids: [...picked] })
          : await superApi.rollOut(module.id, { release_id: release.id, scope: 'all', confirm: typed.trim() });
      setReport({ mode, report: res.report, madeCurrent: res.module.current?.id === release.id });
      onDone(res.module);
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (report) {
    return (
      <Dialog
        title={report.mode === 'trial' ? `${release.version} — на пробі` : `${release.version} — розкочено`}
        onClose={onClose}
        size="lg"
        testId="rollout-dialog"
        footer={
          <Button variant="primary" onClick={onClose}>
            Готово
          </Button>
        }
      >
        <div className="space-y-2 text-[15px]" role="status" aria-label="Звіт розкочування">
          {reportLines(report.report).map((line) => (
            <p key={line.text} className={TONE[line.tone]}>
              {line.text}
            </p>
          ))}
          <p className="pt-1 text-sq-secondary">
            {report.mode === 'trial'
              ? 'Поточний реліз не змінився: нові підключення отримують попередню версію. Подивіться на пробні каси й поверніться сюди — «Розкотити…» → «На всіх», або «Відкотити» в журналі нижче.'
              : report.madeCurrent
                ? `Поточний реліз «${module.title}» тепер ${release.version}. Якщо щось не так — «Відкотити ${release.version}» у журналі поверне кожному магазину його попередню версію.`
                : 'Жоден магазин реліз не прийняв, тож поточним він не став.'}
          </p>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={`Розкотити «${module.title}» ${release.version}`}
      description="Веб-каси побачать «Перезавантажити» після наступного запиту, комп’ютерні підтягнуть нову версію у фоні."
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void run();
      }}
      size="lg"
      testId="rollout-dialog"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={!ready || busy}>
            {busy
              ? 'Розкочую…'
              : mode === 'trial'
                ? `Поставити на пробу ${inStores(picked.size)}`
                : plan.move.length
                  ? `Розкотити ${inStores(plan.move.length)}`
                  : 'Зробити поточним'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Куди розкотити">
          <button type="button" role="tab" aria-selected={mode === 'trial'} className={chipClass(mode === 'trial')} onClick={() => setMode('trial')}>
            Спершу на пробу
          </button>
          <button type="button" role="tab" aria-selected={mode === 'all'} className={chipClass(mode === 'all')} onClick={() => setMode('all')}>
            На всіх
          </button>
        </div>

        {older && (
          <p className="rounded-sq bg-sq-empty/70 px-3 py-2 text-[14px] text-sq-text">
            Це старіша версія, ніж поточна ({module.current?.version}): магазини повернуться назад.
          </p>
        )}
        {onTrial && (
          <p className="text-[14px] text-sq-secondary">
            Реліз уже на пробі {inStores(onTrial.stores)}
            {' — '}
            {choices
              .filter((c) => c.blocked === 'уже на цій версії')
              .map((c) => c.store.name)
              .join(', ') || 'див. журнал'}
            .
          </p>
        )}

        {mode === 'trial' ? (
          <section className="space-y-2" aria-label="Магазини для проби">
            <p className="text-[14px] text-sq-muted">
              Реліз отримають лише позначені магазини. Поточний реліз модуля не зміниться — галочка й далі підключатиме{' '}
              {module.current ? module.current.version : 'те, що було'}.
            </p>
            {choices.length === 0 ? (
              <p className="text-[15px] text-sq-muted">Модуль ще не підключено в жодному магазині — пробувати ніде.</p>
            ) : (
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5 sm:grid-cols-2">
                {choices.map((c) => (
                  <li key={c.store.id} className="min-w-0">
                    <label
                      className={`flex items-center gap-2.5 rounded-sq bg-sq-empty/70 px-3 py-2 ${
                        c.blocked ? 'opacity-60' : 'cursor-pointer hover:bg-sq-empty'
                      }`}
                    >
                      <input
                        type="checkbox"
                        aria-label={c.store.name}
                        disabled={c.blocked !== null}
                        checked={picked.has(c.store.id)}
                        onChange={(e) => toggle(c.store.id, e.target.checked)}
                        className="h-4 w-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] text-sq-text">{c.store.name}</span>
                        {c.blocked && <span className="block truncate text-[13px] text-sq-muted">{c.blocked}</span>}
                      </span>
                      <Pill tone={c.preset ? 'info' : 'neutral'}>{c.preset ? 'демо' : (c.version ?? 'своя адреса')}</Pill>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          <section className="space-y-3" aria-label="Розкотити на всіх">
            <ul className="space-y-1.5 text-[15px]" data-testid="rollout-plan">
              <PlanLine tone="ok" label={`Оновляться: ${storesCount(plan.move.length)}`} rows={plan.move} />
              {plan.already.length > 0 && <PlanLine tone="neutral" label={`Уже на цій версії: ${plan.already.length}`} rows={plan.already} />}
              {plan.pinned.length > 0 && (
                <PlanLine tone="warn" label={`Закріплені — лишаються: ${plan.pinned.length}`} rows={plan.pinned} detail={(r) => pinText(r.reason).replace(/^закріплено:? ?/, '')} />
              )}
              {plan.own.length > 0 && <PlanLine tone="warn" label={`Своя адреса — оновлюються вручну: ${plan.own.length}`} rows={plan.own} />}
              {plan.ahead.length > 0 && (
                <PlanLine
                  tone="warn"
                  label={`На новішій версії — лишаються: ${plan.ahead.length}`}
                  rows={plan.ahead}
                  detail={(r) => r.version ?? ''}
                />
              )}
            </ul>
            {plan.ahead.length > 0 && (
              <p className="text-[14px] text-sq-muted">
                Магазини на новішій версії (проба чи оновлення вручну) не рухаються: щоб повернути пробу, натисніть «Відкотити» в журналі.
              </p>
            )}
            <p className="text-[14px] text-sq-muted">
              {release.version} стане поточним релізом: відтепер галочка підключатиме саме його. Кожному магазину запишеться, на чому він
              був, — «Відкотити» поверне це однією кнопкою.
            </p>
            {card.length > 0 && (
              <p className="text-[14px] text-sq-muted" data-testid="rollout-card-changes">
                Коли реліз стане поточним, картка модуля візьме зі збірки: {card.join('; ')}.
              </p>
            )}
            <Field label={`Введіть назву модуля, щоб підтвердити: ${module.title}`}>
              <input
                aria-label="Назва модуля для підтвердження"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={module.title}
                className={INPUT}
              />
            </Field>
          </section>
        )}

        {warning && (
          <p role="note" className="rounded-sq bg-sq-empty/70 px-3 py-2 text-[14px] text-sq-text" data-testid="rollout-platform-note">
            {warning}
          </p>
        )}
        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function PlanLine({
  tone,
  label,
  rows,
  detail,
}: {
  tone: 'ok' | 'warn' | 'neutral';
  label: string;
  rows: readonly PlanRow[];
  detail?: (row: PlanRow) => string;
}) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <Pill tone={tone}>{label}</Pill>
      <span className="min-w-0 text-[14px] text-sq-secondary">
        {rows
          .map((r) => {
            const extra = detail?.(r);
            return extra ? `${r.store.name} (${extra})` : r.store.name;
          })
          .join(', ')}
      </span>
    </li>
  );
}
