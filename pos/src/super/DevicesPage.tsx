// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/ui/Page';
import { Monitor, RefreshCw } from '../platform/glyphs';
import {
  DEVICE_VIEWS,
  STATE_WORD,
  blockedSummary,
  blockedText,
  deviceKind,
  deviceLines,
  isDeviceView,
  seenText,
  shellSummaries,
  versionText,
  viewCounts,
  type ShellSummary,
} from './lib/devices';
import { SUPER_STORES } from './shell/nav';
import { useDeviceFleet } from './shell/useDeviceFleet';
import type { SuperDevice } from './superApi';
import { Button } from './ui/Button';
import { CELL, FIELD, ROW, chipClass } from './ui/classes';
import { Pill, type PillTone } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';

const SHELL_TITLE: Record<ShellSummary['shell'], string> = { cashier: 'Комп’ютерні каси', tablet: 'Планшети й телефони' };
const STATE_TONE: Record<SuperDevice['state'], PillTone> = { current: 'ok', behind: 'warn', silent: 'neutral' };

/**
 * «Пристрої» (TechDocs/POS_SUPER_ADMIN_V2.md, СА6): the tills the stores
 * really run — desktop tills and tablets — with the program each is on, when
 * it was last seen and which of its store's modules it does not load.
 *
 * A module release names the platform it needs, and a till below it shows no
 * error: the section is simply not there, and the shop does not know why.
 * Before this page the operator learned it from a phone call. The view lives
 * in the address (`?view=&q=`), so «the tills to update» can be sent as a link.
 */
export function DevicesPage() {
  const [search, setSearch] = useSearchParams();
  const rawView = search.get('view');
  const view = isDeviceView(rawView) ? rawView : 'active';
  const query = search.get('q') ?? '';
  const { fleet, missing, error, loading, load } = useDeviceFleet();

  useEffect(() => {
    void load(true);
  }, [load]);

  const lines = useMemo(() => (fleet ? deviceLines(fleet, view, query) : []), [fleet, view, query]);
  const counts = useMemo(() => (fleet ? viewCounts(fleet.devices) : null), [fleet]);
  const alarm = fleet ? blockedSummary(fleet.devices) : null;

  function patch(next: Record<string, string | null>) {
    const params = new URLSearchParams(search);
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    setSearch(params, { replace: true });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Пристрої"
        glyph={Monitor}
        subtitle="Комп’ютерні каси й планшети магазинів: на якій версії програми, коли виходили на зв’язок і яких модулів не завантажують."
        actions={
          <Button onClick={() => void load(true)} disabled={loading}>
            <RefreshCw size={20} />
            Оновити
          </Button>
        }
      />

      {missing ? (
        <p className="text-[15px] text-sq-muted">Сервер ще не веде реєстру пристроїв — оновіть API.</p>
      ) : (
        <>
          {error && (
            <p role="alert" className="text-[15px] text-sq-danger">
              {error}
            </p>
          )}
          {!fleet && !error && <p className="text-[15px] text-sq-muted">Завантаження…</p>}

          {fleet && (
            <>
              <div className="grid gap-3 sm:grid-cols-2" data-testid="device-summary">
                {shellSummaries(fleet).map((s) => (
                  <section key={s.shell} className="rounded-card bg-white px-4 py-3.5 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]" aria-label={SHELL_TITLE[s.shell]}>
                    <p className="text-[13px] font-semibold text-sq-muted">{SHELL_TITLE[s.shell]}</p>
                    <p className="mt-0.5 text-[26px] font-semibold leading-tight text-sq-heading tabular-nums">{s.active}</p>
                    <p className="mt-1 text-[14px] text-sq-secondary">
                      {s.newest ? `Остання версія ${s.newest.app_version} (платформа ${s.newest.platform_version})` : 'Версії ще ніхто не повідомив'}
                    </p>
                    {s.active > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {s.current > 0 && <Pill tone="ok">на останній: {s.current}</Pill>}
                        {s.behind > 0 && <Pill tone="warn">старіша: {s.behind}</Pill>}
                        {s.silent > 0 && <Pill>версія невідома: {s.silent}</Pill>}
                      </div>
                    )}
                  </section>
                ))}
              </div>

              {alarm && (
                <p role="note" className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="device-alarm">
                  {alarm}{' '}
                  {view !== 'blocked' && (
                    <button type="button" className="font-semibold underline" onClick={() => patch({ view: 'blocked' })}>
                      Показати
                    </button>
                  )}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Які пристрої показати">
                {DEVICE_VIEWS.map((v) => (
                  <button
                    key={v.value}
                    type="button"
                    aria-pressed={view === v.value}
                    className={chipClass(view === v.value)}
                    onClick={() => patch({ view: v.value === 'active' ? null : v.value })}
                  >
                    {v.label}
                    {counts && <span className="tabular-nums opacity-70">{counts[v.value]}</span>}
                  </button>
                ))}
                <input
                  type="search"
                  aria-label="Магазин"
                  placeholder="Магазин або код"
                  value={query}
                  onChange={(e) => patch({ q: e.target.value || null })}
                  className={`${FIELD} w-56 max-w-full`}
                />
              </div>

              <TableFrame minWidth={880}>
                <thead>
                  <tr>
                    <Th>Магазин</Th>
                    <Th>Пристрій</Th>
                    <Th>Версія програми</Th>
                    <Th>На зв’язку</Th>
                    <Th>Не завантажує</Th>
                  </tr>
                </thead>
                <tbody>
                  {lines.length === 0 ? (
                    <NoteRow colSpan={5}>
                      {fleet.devices.length === 0
                        ? 'Жодна каса ще не виходила на зв’язок після оновлення сервера.'
                        : 'У цьому вигляді пристроїв немає.'}
                    </NoteRow>
                  ) : (
                    lines.map(({ device, store }) => (
                      <tr key={device.id} className={ROW} data-testid={`device-${device.id}`}>
                        <td className={CELL}>
                          {store ? (
                            <Link to={`${SUPER_STORES}/${store.id}`} className="font-semibold text-sq-text hover:text-sq-blue">
                              {store.name}
                            </Link>
                          ) : (
                            <span className="text-sq-muted">#{device.store_id}</span>
                          )}
                          {store && <div className="font-mono text-[13px] text-sq-muted">{store.slug}</div>}
                        </td>
                        <td className={CELL}>
                          <div className="text-sq-text">{deviceKind(device)}</div>
                          {device.last_staff && <div className="text-[13px] text-sq-muted">останній вхід: {device.last_staff}</div>}
                        </td>
                        <td className={CELL}>
                          <div className="text-sq-text">{versionText(device, fleet.silent_max_platform)}</div>
                          <div className="mt-1">
                            <Pill tone={STATE_TONE[device.state]}>{STATE_WORD[device.state]}</Pill>
                          </div>
                        </td>
                        <td className={`${CELL} whitespace-nowrap`}>
                          <span className={device.active ? 'text-sq-text' : 'text-sq-muted'}>{seenText(device.last_seen_at)}</span>
                        </td>
                        <td className={CELL}>
                          {device.blocked.length === 0 ? (
                            <span className="text-sq-muted">—</span>
                          ) : (
                            <ul className="space-y-0.5 text-[14px] text-sq-danger">
                              {blockedText(device).map((line) => (
                                <li key={line}>{line}</li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </TableFrame>

              <p className="text-[13px] text-sq-muted">
                Версію каса повідомляє сама — починаючи з програми, новішої за 2.10.0; старішу видно лише за тим, що вона звертається до сервера, тому її версія
                «невідома». Пристрій, якого не видно {fleet.active_days} днів, не рахується робочим; через пів року запис зникає. Веб-кабінет у браузері сюди не
                потрапляє: він завжди на версії сервера.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
