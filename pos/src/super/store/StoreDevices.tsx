// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { Link } from 'react-router-dom';
import { STATE_WORD, blockedText, deviceKind, seenText, versionText } from '../lib/devices';
import type { SuperDevice } from '../superApi';
import { Pill, type PillTone } from '../ui/Pill';

const STATE_TONE: Record<SuperDevice['state'], PillTone> = { current: 'ok', behind: 'warn', silent: 'neutral' };

/**
 * A store's tills on its card (TechDocs/POS_SUPER_ADMIN_V2.md, СА6): what the
 * owner is on when they call — «the tables have vanished from the till by the
 * door» is answered here, by the line that says which module that till does
 * not load and which platform it would need. The one seen last comes first;
 * a till nobody has seen for a month is greyed, not hidden. `null` — the
 * server could not read the registry this time; the rest of the card stands.
 */
export function StoreDevices({ devices }: { devices: SuperDevice[] | null }) {
  return (
    <section aria-label="Каси й планшети" className="space-y-3 rounded-card bg-white p-5 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-bold text-sq-blue">Каси й планшети</h3>
        <Link to="/super/devices" className="text-[14px] font-semibold text-sq-blue">
          Усі пристрої
        </Link>
      </div>
      {devices === null ? (
        <p className="text-[15px] text-sq-muted">Не вдалося прочитати пристрої магазину. Оновіть сторінку трохи згодом.</p>
      ) : devices.length === 0 ? (
        <p className="text-[15px] text-sq-muted">
          Жодна комп’ютерна каса чи планшет цього магазину ще не виходили на зв’язок. Веб-кабінет у браузері тут не рахується.
        </p>
      ) : (
        <ul className="divide-y divide-sq-divider/70">
          {devices.map((device) => (
            <li key={device.id} className={`py-2.5 first:pt-0 last:pb-0 ${device.active ? '' : 'opacity-60'}`} data-testid={`store-device-${device.id}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-semibold text-sq-text">{deviceKind(device)}</span>
                <span className="min-w-0 flex-1 text-[15px] text-sq-secondary">{versionText(device)}</span>
                <Pill tone={STATE_TONE[device.state]}>{STATE_WORD[device.state]}</Pill>
              </div>
              <p className="text-[13px] text-sq-muted">
                на зв’язку {seenText(device.last_seen_at)}
                {device.last_staff ? ` · останній вхід: ${device.last_staff}` : ''}
                {device.active ? '' : ' · давно не видно'}
              </p>
              {device.blocked.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-[14px] text-sq-danger">
                  {blockedText(device).map((line) => (
                    <li key={line}>Не завантажує {line}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
