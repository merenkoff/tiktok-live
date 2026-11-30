// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { Fragment, type ReactNode } from 'react';
import { dishesText, readiness, weekText, weekTone, type KitchenRole, type ReadyItem } from '../lib/kitchenLink';
import type { SuperNetworkLink, SuperNetworkStore } from '../superApi';
import { Button } from '../ui/Button';
import { Pill, type PillTone } from '../ui/Pill';

const STATUS: Record<SuperNetworkLink['status'], { text: string; tone: PillTone }> = {
  active: { text: 'працює', tone: 'ok' },
  paused: { text: 'призупинено', tone: 'warn' },
  revoked: { text: 'відкликано', tone: 'neutral' },
};

/** What an end of a link lacks, each as a pill — with «Підключити» beside one a tap can fix. */
export function ReadyPills({
  items,
  busy,
  onConnect,
}: {
  items: ReadyItem[];
  busy: boolean;
  onConnect?: (modules: string[]) => void;
}) {
  if (items.length === 0) return null;
  // The pill and its button are siblings of the wrapping row, not a pair that
  // must fit on one line: on a phone the pill alone is nearly the card's width.
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
      {items.map((item) => (
        <Fragment key={item.code}>
          <Pill tone={item.tone} wrap>
            {item.text}
          </Pill>
          {item.connect && onConnect && (
            <Button variant="link" size="sm" disabled={busy} onClick={() => onConnect(item.connect!)}>
              Підключити
            </Button>
          )}
        </Fragment>
      ))}
    </span>
  );
}

/**
 * One link, as a row (СА4): the other end, what the cashier sees, the road and
 * the phone, what the store on this row still lacks, the link's week — and
 * what the operator can do with it. The «Кухні» page draws a kitchen's cafes
 * with it; a store's own tab draws its links with it, from either end.
 */
export function LinkRow({
  link,
  store,
  role,
  name,
  busy,
  onConnect,
  onStatus,
  onRevoke,
  onSettings,
}: {
  link: SuperNetworkLink;
  /** The store this row is about — the other end of the link from where it is drawn. */
  store: SuperNetworkStore | null;
  /** What that store is in the link. */
  role: KitchenRole;
  /** The store's name, as a link to its page where the caller has one. */
  name: ReactNode;
  busy: boolean;
  onConnect: (storeId: number, modules: string[]) => void;
  onStatus: (link: SuperNetworkLink, status: 'active' | 'paused') => void;
  onRevoke: (link: SuperNetworkLink) => void;
  onSettings: (link: SuperNetworkLink) => void;
}) {
  const status = STATUS[link.status];
  const items = store ? readiness(store, role, role === 'cafe' ? link : undefined) : [];
  return (
    <li
      data-testid={`kitchen-link-${link.id}`}
      className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-card bg-white px-4 py-3 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]"
    >
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-semibold text-sq-text">
          <span className="font-normal text-sq-muted">{role === 'cafe' ? 'Точка' : 'Кухня'}</span>
          {name}
          <Pill tone={status.tone}>{status.text}</Pill>
        </p>
        <p className="text-[14px] text-sq-secondary">
          касир бачить «{link.kitchen_title}» · дорога {link.transit_minutes} хв
          {link.kitchen_phone ? ` · ${link.kitchen_phone}` : ''}
          {link.dishes > 0 ? ` · ${dishesText(link.dishes)}` : ''}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px]">
          <Pill tone={weekTone(link.week)} wrap>
            {weekText(link.week)}
          </Pill>
          <ReadyPills items={items} busy={busy} onConnect={store ? (modules) => onConnect(store.id, modules) : undefined} />
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy} onClick={() => onSettings(link)}>
          Налаштування
        </Button>
        {link.status === 'active' && (
          <Button size="sm" disabled={busy} onClick={() => onStatus(link, 'paused')}>
            Призупинити
          </Button>
        )}
        {link.status === 'paused' && (
          <Button size="sm" disabled={busy} onClick={() => onStatus(link, 'active')}>
            Відновити
          </Button>
        )}
        <Button size="sm" variant="dangerLink" disabled={busy} onClick={() => onRevoke(link)}>
          Відкликати
        </Button>
      </div>
    </li>
  );
}
