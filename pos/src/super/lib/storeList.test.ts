// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Магазини»: the view in the address, what a search finds and in what order
// the rows come (TechDocs/POS_SUPER_ADMIN_V2.md, СА1).

import { describe, expect, it } from 'vitest';
import { onlineModule, releaseUrl, storeRow } from '../testing/storeRow';
import {
  DEFAULT_STORE_PARAMS,
  countByVertical,
  countByView,
  healthInfo,
  inView,
  needsAttention,
  filterStores,
  fiscalInfo,
  lastSaleInfo,
  readStoreParams,
  remoteVersions,
  sortStores,
  writeStoreParams,
} from './storeList';

const stores = [
  storeRow({ id: 1, name: 'Шабля', slug: 'shablya', vertical: 'cafe', fiscal: { enabled: true, provider: 'cashalot' }, last_sale_at: '2026-11-28T18:00:00Z' }),
  storeRow({ id: 2, name: 'Evelin', slug: 'evelin', vertical: 'clothing', created_at: '2026-11-01T00:00:00Z', last_sale_at: '2026-11-29T09:00:00Z' }),
  storeRow({ id: 12, name: 'П’ятниця', slug: 'demo-12', vertical: 'cafe', created_at: '2026-11-20T00:00:00Z', live_tiktok_username: 'friday.shop' }),
];

describe('the list’s view in the address', () => {
  it('leaves defaults out, so the plain address stays plain', () => {
    expect(writeStoreParams(DEFAULT_STORE_PARAMS)).toBe('');
    expect(readStoreParams(new URLSearchParams(''))).toEqual(DEFAULT_STORE_PARAMS);
  });

  it('round-trips a search, a type, the ПРРО filter and the order', () => {
    const view = { q: 'шаб', vertical: 'cafe' as const, fiscal: 'on' as const, sort: 'name' as const, view: 'clients' as const };
    const text = writeStoreParams(view);
    expect(text).toBe('?view=clients&q=%D1%88%D0%B0%D0%B1&type=cafe&prro=on&sort=name');
    expect(readStoreParams(new URLSearchParams(text))).toEqual(view);
  });

  it('reads junk as the default rather than as a filter nothing matches', () => {
    expect(readStoreParams(new URLSearchParams('type=pharmacy&prro=maybe&sort=random&view=secret'))).toEqual(DEFAULT_STORE_PARAMS);
  });
});

describe('filterStores', () => {
  const find = (q: string) => filterStores(stores, { ...DEFAULT_STORE_PARAMS, q }).map((s) => s.id);

  it('finds a store by a piece of its name, its code or its TikTok account', () => {
    expect(find('шаб')).toEqual([1]);
    expect(find('eve')).toEqual([2]);
    expect(find('friday')).toEqual([12]);
  });

  it('ignores the apostrophe the owner typed one way and the operator another', () => {
    expect(find('пятниця')).toEqual([12]);
    expect(find('п\'ятниця')).toEqual([12]);
  });

  it('takes a bare number as the store’s own number, and still finds it inside a code', () => {
    expect(find('12')).toEqual([12]);
    expect(find('#2')).toEqual([2]);
  });

  it('needs every word', () => {
    expect(find('demo пят')).toEqual([12]);
    expect(find('demo шабля')).toEqual([]);
  });

  it('narrows by type of business and by ПРРО', () => {
    expect(filterStores(stores, { ...DEFAULT_STORE_PARAMS, vertical: 'cafe' }).map((s) => s.id)).toEqual([1, 12]);
    expect(filterStores(stores, { ...DEFAULT_STORE_PARAMS, fiscal: 'on' }).map((s) => s.id)).toEqual([1]);
    expect(filterStores(stores, { ...DEFAULT_STORE_PARAMS, fiscal: 'off' }).map((s) => s.id)).toEqual([2, 12]);
  });

  it('counts the stores of each type for the chips', () => {
    expect(countByVertical(stores)).toEqual({ cafe: 2, clothing: 1 });
  });
});

describe('sortStores', () => {
  it('puts the store that sold last first and one that never sold last', () => {
    expect(sortStores(stores, 'sale').map((s) => s.id)).toEqual([2, 1, 12]);
  });

  it('orders by when the store was opened, newest first', () => {
    expect(sortStores(stores, 'created').map((s) => s.id)).toEqual([12, 2, 1]);
  });

  it('orders by name the Ukrainian way — Cyrillic names before Latin ones', () => {
    expect(sortStores(stores, 'name').map((s) => s.name)).toEqual(['П’ятниця', 'Шабля', 'Evelin']);
  });

  it('does not reorder the list it was given', () => {
    const before = stores.map((s) => s.id);
    sortStores(stores, 'name');
    expect(stores.map((s) => s.id)).toEqual(before);
  });
});

describe('lastSaleInfo', () => {
  const now = new Date(2026, 10, 29, 16, 0);
  const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h, 30).toISOString();

  it('says a store has not sold yet without calling it a problem', () => {
    expect(lastSaleInfo(null, now)).toEqual({ text: 'ще не продавав', tone: 'neutral' });
  });

  it('is green today and yesterday', () => {
    expect(lastSaleInfo(at(2026, 10, 29, 9), now)).toMatchObject({ tone: 'ok' });
    expect(lastSaleInfo(at(2026, 10, 29, 9), now).text).toMatch(/^сьогодні, /);
    expect(lastSaleInfo(at(2026, 10, 28, 23), now).text).toMatch(/^учора, /);
  });

  it('counts days quietly for a week, then asks for a look — and is never red', () => {
    expect(lastSaleInfo(at(2026, 10, 26), now)).toEqual({ text: '3 дн. тому', tone: 'neutral' });
    expect(lastSaleInfo(at(2026, 10, 10), now)).toEqual({ text: '19 дн. тому', tone: 'warn' });
    expect(lastSaleInfo(at(2026, 5, 1), now).tone).toBe('warn');
  });
});

describe('fiscalInfo', () => {
  it('names the provider and whether it is on', () => {
    expect(fiscalInfo({ enabled: true, provider: 'checkbox' })).toEqual({ text: 'Checkbox', tone: 'ok' });
    expect(fiscalInfo({ enabled: false, provider: 'cashalot' })).toEqual({ text: 'Cashalot · вимкнено', tone: 'neutral' });
    expect(fiscalInfo({ enabled: false, provider: null })).toBeNull();
  });
});

describe('remoteVersions', () => {
  it('reads the version each release address pins and marks a store’s own build', () => {
    const store = storeRow({
      module_remotes: { tables: onlineModule('tables', '2.8.0', { title: 'Столи' }), stock: releaseUrl('stock', '2.9.1'), debts: 'http://localhost:5010/remote-entry.js' },
    });
    expect(remoteVersions(store).map((r) => [r.id, r.title, r.version, r.own])).toEqual([
      ['debts', null, null, true],
      ['stock', null, '2.9.1', true],
      ['tables', 'Столи', '2.8.0', false],
    ]);
  });
});

describe('the saved views (СА2)', () => {
  const health = (band: 'ok' | 'cliff' | 'setup' | 'off', attention = false) => ({
    band,
    tone: band === 'cliff' ? ('danger' as const) : band === 'ok' ? ('ok' as const) : ('neutral' as const),
    reason: band === 'cliff' ? 'продавав щодня й мовчить 4 дн.' : band === 'off' ? 'демо — не оцінюється' : 'продає як зазвичай · 40 чеків за тиждень',
    attention,
  });
  const rows = [
    storeRow({ id: 1, name: 'Шабля', status: 'live', health: health('ok') }),
    storeRow({ id: 2, name: 'Evelin', status: 'live', health: health('cliff', true) }),
    storeRow({ id: 3, name: 'Пульчинелла', status: 'live', health: health('ok'), fiscal_attention: { docs: 2, sessions: 0, shifts: 0 } }),
    storeRow({ id: 4, name: 'Нова', status: 'onboarding', health: health('setup') }),
    storeRow({ id: 5, name: 'Sun City', status: 'demo', health: health('off', true), fiscal_attention: { docs: 9, sessions: 0, shifts: 0 } }),
    storeRow({ id: 6, name: 'Стара', status: 'left', health: health('off') }),
  ];

  it('puts a store in «Потребують уваги» for its own health or for ПРРО work stuck — never a demo', () => {
    expect(rows.filter(needsAttention).map((s) => s.id)).toEqual([2, 3]);
  });

  it('sorts the stores into views by where they stand, and counts each for its chip', () => {
    expect(rows.filter((s) => inView(s, 'clients')).map((s) => s.id)).toEqual([1, 2, 3]);
    expect(rows.filter((s) => inView(s, 'away')).map((s) => s.id)).toEqual([6]);
    expect(countByView(rows)).toEqual({ '': 6, attention: 2, clients: 3, onboarding: 1, demo: 1, away: 1 });
    expect(filterStores(rows, { ...DEFAULT_STORE_PARAMS, view: 'attention', q: 'eve' }).map((s) => s.id)).toEqual([2]);
  });

  it('says how a store is doing in a word, with the server’s sentence beside it', () => {
    expect(healthInfo(rows[1])).toEqual({ text: 'Замовк', tone: 'danger', reason: 'продавав щодня й мовчить 4 дн.' });
    expect(healthInfo(rows[0]).text).toBe('Продає');
    // A store that is not measured shows where it stands instead.
    expect(healthInfo(rows[4])).toEqual({ text: 'Демо', tone: 'neutral', reason: 'демо — не оцінюється' });
    expect(healthInfo(rows[5]).text).toBe('Пішов');
  });

  it('falls back to the last sale on a server that sends no health, and treats every store as a client', () => {
    const old = storeRow({ id: 7, last_sale_at: null });
    expect(healthInfo(old)).toEqual({ text: 'ще не продавав', tone: 'neutral', reason: '' });
    expect(inView(old, 'clients')).toBe(true);
    expect(needsAttention(old)).toBe(false);
  });
});
