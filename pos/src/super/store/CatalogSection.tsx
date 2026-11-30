// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState, type ReactNode } from 'react';
import type { CatalogGroups, CatalogRow } from '../lib/catalogView';
import type { SuperStoreRow } from '../superApi';
import { Button } from '../ui/Button';
import { FIELD } from '../ui/classes';
import { Pill } from '../ui/Pill';

/** Pinning, where the server knows pins and for modules the store has SAVED. */
export interface CatalogPins {
  of: (id: string) => NonNullable<SuperStoreRow['module_pins']>[string] | undefined;
  /** The module is in the store as saved — an unsaved entry has nothing to pin yet. */
  saved: (id: string) => boolean;
  onPin: (id: string) => void;
  onUnpin: (id: string) => void;
}

/**
 * The module catalog on a store's «Модулі» tab (СА3-А): a tick per module the
 * store can have. A café that buys «Столи» gets them by one tick and
 * «Зберегти» — the address, the name and the place in the menu come from the
 * module's card and its current release, not from the operator's clipboard.
 *
 * A connected module keeps its tick; taking it off disconnects it (the save
 * bar asks first). What the store cannot have is greyed with the reason beside
 * it, and a module of another type of business is not listed at all.
 *
 * A connected module can be PINNED (СА3-Б): the store stays on the version it
 * runs and every mass update passes it by. Unlike the ticks, a pin is written
 * at once — it is the operator's note about this store, not a part of what the
 * store runs — so it is no line of the save bar.
 */
export function CatalogSection({
  groups,
  verticalTitle,
  onTick,
  onUntick,
  onVersion,
  source,
  pins,
}: {
  groups: CatalogGroups;
  verticalTitle: string;
  onTick: (id: string) => void;
  onUntick: (id: string) => void;
  /** Another registered release for a connected module: its address. */
  onVersion: (id: string, url: string) => void;
  /** A connected module's address, its check and «Змінити» — shown on demand. */
  source: (id: string) => ReactNode;
  /** Absent on a server older than СА3-Б: no pins are offered. */
  pins?: CatalogPins;
}) {
  const sections: Array<[string, CatalogRow[]]> = [
    [`Для типу «${verticalTitle}»`, groups.forType],
    ['Додаткові', groups.extra],
    ['ПРРО', groups.fiscal],
  ];
  const empty = sections.every(([, rows]) => rows.length === 0);
  return (
    <div className="space-y-5">
      {empty && <p className="text-[15px] text-sq-muted">У каталозі немає модулів для цього магазину.</p>}
      {sections.map(([title, rows]) =>
        rows.length === 0 ? null : (
          <div key={title} role="group" aria-label={title} className="space-y-2">
            <p className="text-[13px] font-semibold text-sq-secondary">{title}</p>
            <div className="grid gap-2 lg:grid-cols-2">
              {rows.map((row) => (
                <CatalogCard key={row.module.id} row={row} onTick={onTick} onUntick={onUntick} onVersion={onVersion} source={source} pins={pins} />
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
}

function CatalogCard({
  row,
  onTick,
  onUntick,
  onVersion,
  source,
  pins,
}: {
  row: CatalogRow;
  onTick: (id: string) => void;
  onUntick: (id: string) => void;
  onVersion: (id: string, url: string) => void;
  source: (id: string) => ReactNode;
  pins?: CatalogPins;
}) {
  const { module, state } = row;
  const [open, setOpen] = useState(false);
  const checked = state === 'on' || state === 'ticked';
  const disabled = state === 'blocked' || row.locked;
  const current = module.current;
  // The release the store runs, when it is one of the registered ones.
  const running = state === 'on' ? module.releases.find((r) => r.version === row.version) : undefined;
  const pin = state === 'on' ? pins?.of(module.id) : undefined;
  const canPin = Boolean(pins && state === 'on' && pins.saved(module.id));

  return (
    <div
      data-testid={`catalog-${module.id}`}
      className={`rounded-card px-4 py-3 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))] ${
        checked ? 'bg-sq-blue/[0.05]' : state === 'blocked' ? 'bg-sq-empty/50' : 'bg-white'
      }`}
    >
      <label className={`flex items-start gap-3 ${disabled ? '' : 'cursor-pointer'}`}>
        <input
          type="checkbox"
          aria-label={`Модуль ${module.title}`}
          checked={checked}
          disabled={disabled}
          onChange={(e) => (e.target.checked ? onTick(module.id) : onUntick(module.id))}
          className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]"
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className={`text-[15px] font-semibold ${state === 'blocked' ? 'text-sq-secondary' : 'text-sq-text'}`}>{module.title}</span>
            <span className="font-mono text-[12px] text-sq-muted">{module.id}</span>
          </span>
          {module.description && <span className="block text-[14px] text-sq-muted">{module.description}</span>}
          {row.reason && (
            <span className={`block text-[13px] ${row.warn ? 'text-amber-800' : 'text-sq-secondary'}`}>
              {state === 'blocked' ? 'Недоступний: ' : ''}
              {row.reason}
            </span>
          )}
        </span>
        <span className="shrink-0 pt-0.5">
          {state === 'on' && (
            <Pill tone={pin ? 'neutral' : row.behind || row.warn ? 'warn' : 'ok'}>
              {row.version ? `версія ${row.version}` : 'своя адреса'}
              {pin ? ' · закріплено' : row.behind ? ' · відстає' : ''}
            </Pill>
          )}
          {state === 'ticked' && <Pill tone="info">підключиться{current ? ` · ${current.version}` : ''}</Pill>}
          {state === 'off' && current && <span className="text-[13px] text-sq-muted">версія {current.version}</span>}
        </span>
      </label>

      {state === 'on' && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 pl-7">
          {module.releases.length > 0 && !pin && (
            <select
              aria-label={`Версія модуля ${module.title}`}
              value={running ? String(running.id) : ''}
              onChange={(e) => {
                const picked = module.releases.find((r) => String(r.id) === e.target.value);
                if (picked) onVersion(module.id, picked.url);
              }}
              className={`${FIELD} w-auto py-1.5 text-[14px]`}
            >
              {!running && <option value="">{row.version ? `${row.version} — не з реєстру` : 'своя адреса'}</option>}
              {module.releases.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.version}
                  {current?.id === r.id ? ' — поточна' : ''}
                </option>
              ))}
            </select>
          )}
          {row.behind && current && !pin && (
            <Button variant="link" size="sm" onClick={() => onVersion(module.id, current.url)}>
              Оновити до {current.version}
            </Button>
          )}
          {pin && (
            <span className="text-[14px] text-sq-secondary" data-testid={`pin-${module.id}`}>
              Закріплено{row.version ? ` на ${row.version}` : ''}
              {pin.reason ? ` · ${pin.reason}` : ''}
            </span>
          )}
          {pin && pins && (
            <Button variant="link" size="sm" onClick={() => pins.onUnpin(module.id)}>
              Зняти закріплення
            </Button>
          )}
          {!pin && canPin && pins && (
            <Button variant="link" size="sm" onClick={() => pins.onPin(module.id)}>
              Закріпити версію
            </Button>
          )}
          <Button variant="link" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Сховати джерело' : 'Джерело'}
          </Button>
        </div>
      )}
      {state === 'on' && open && <div className="mt-3 pl-7">{source(module.id)}</div>}
    </div>
  );
}
