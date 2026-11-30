// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The module catalog's pure halves (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-А):
// what a store's «Модулі» tab offers and why not, what a tick adds and takes
// with it, the words of the save bar, a card's form, and «відстає» measured
// against the catalog's current release.

import { describe, expect, it } from 'vitest';
import { catalogModule } from '../testing/catalog';
import { onlineModule, releaseUrl, storeRow } from '../testing/storeRow';
import { catalogGroups, outsideCatalog, tickModule, untickModule, withVertical } from './catalogView';
import { cardDraftOf, cardInputOf, emptyCardDraft, kindOfId } from './moduleCard';
import { buildModuleMatrix } from './moduleMatrix';
import { describeChanges, draftOf, isDirty } from './storeDraft';

const MODULES = [
  catalogModule('vertical-cafe', '2.9.0', { title: 'Кафе', kind: 'vertical', verticals: ['cafe'] }),
  catalogModule('vertical-flowers', '2.9.0', { title: 'Квіти', kind: 'vertical', verticals: ['flowers'] }),
  catalogModule('tables', '2.9.3', { title: 'Столи', verticals: ['cafe'] }),
  catalogModule('pass', '2.9.1', { title: 'Роздача', verticals: ['cafe'], requires: ['tables'] }),
  catalogModule('debts', '2.6.5', { title: 'Борги' }),
  catalogModule('stocktake', null, { title: 'Інвентаризація' }),
  catalogModule('tiktok-live', '1.1.0', { title: 'Прямий ефір', is_active: false }),
  catalogModule('fiscal-checkbox', '2.9.0', { title: 'Фіскалізація (Checkbox)', kind: 'fiscal' }),
  catalogModule('fiscal-cashalot', '2.9.0', { title: 'Фіскалізація (Cashalot)', kind: 'fiscal' }),
];

const cafe = storeRow({ vertical: 'cafe', module_remotes: { 'vertical-cafe': onlineModule('vertical-cafe', '2.9.0', { title: 'Кафе' }) } });
const rowsOf = (groups: ReturnType<typeof catalogGroups>) =>
  Object.fromEntries([...groups.forType, ...groups.extra, ...groups.fiscal].map((r) => [r.module.id, r]));

describe('catalogGroups', () => {
  it('sorts the modules a store can have into its own type’s, the extras and ПРРО', () => {
    const groups = catalogGroups(MODULES, draftOf(cafe), null);
    expect(groups.forType.map((r) => r.module.id)).toEqual(['vertical-cafe', 'tables', 'pass']);
    expect(groups.extra.map((r) => r.module.id)).toEqual(['debts', 'stocktake']);
    expect(groups.fiscal.map((r) => r.module.id)).toEqual(['fiscal-checkbox', 'fiscal-cashalot']);
  });

  it('leaves out another type’s module and a retired one — unless the store runs it', () => {
    const plain = rowsOf(catalogGroups(MODULES, draftOf(cafe), null));
    expect(plain['vertical-flowers']).toBeUndefined();
    expect(plain['tiktok-live']).toBeUndefined();

    const stale = storeRow({
      vertical: 'clothing',
      module_remotes: { tables: onlineModule('tables', '2.8.0'), 'tiktok-live': onlineModule('tiktok-live', '1.1.0') },
    });
    const rows = rowsOf(catalogGroups(MODULES, draftOf(stale), null));
    expect(rows['tiktok-live']).toMatchObject({ state: 'on', warn: false });
    // A café's module left in a store moved to clothing is shown as the problem it is.
    expect(rows.tables).toMatchObject({ state: 'on', warn: true, reason: 'не для типу «Одяг»', locked: false });
  });

  it('says what the store runs, which version, and whether it lags the current release', () => {
    const old = storeRow({ ...cafe, module_remotes: { ...cafe.module_remotes, tables: onlineModule('tables', '2.8.0') } });
    const rows = rowsOf(catalogGroups(MODULES, draftOf(old), null));
    expect(rows['vertical-cafe']).toMatchObject({ state: 'on', version: '2.9.0', behind: false });
    expect(rows.tables).toMatchObject({ state: 'on', version: '2.8.0', behind: true });
    expect(rows.pass).toMatchObject({ state: 'off', version: null, reason: null });
    // An address that names no version is neither behind nor ahead.
    const dev = storeRow({ ...cafe, module_remotes: { tables: { ...onlineModule('tables', '0.0.0'), url: 'http://localhost:5009/remote-entry.js' } } });
    expect(rowsOf(catalogGroups(MODULES, draftOf(dev), null)).tables).toMatchObject({ state: 'on', version: null, behind: false });
  });

  it('blocks a module with no release, a second sell screen or ПРРО, and another provider’s module — in words', () => {
    const rows = rowsOf(catalogGroups(MODULES, draftOf(cafe), 'cashalot'));
    expect(rows.stocktake).toMatchObject({ state: 'blocked', reason: 'немає релізу' });
    expect(rows['fiscal-checkbox']).toMatchObject({ state: 'blocked', reason: 'у магазині ПРРО Cashalot' });
    expect(rows['fiscal-cashalot']).toMatchObject({ state: 'off', reason: null });

    const ticked = tickModule(draftOf(cafe), 'fiscal-cashalot', MODULES);
    expect(rowsOf(catalogGroups(MODULES, ticked, null))['fiscal-checkbox']).toMatchObject({
      state: 'blocked',
      reason: 'уже є «Фіскалізація (Cashalot)»',
    });
  });

  it('locks a module another one works on, for as long as that one is there', () => {
    const both = tickModule(draftOf(cafe), 'pass', MODULES);
    const rows = rowsOf(catalogGroups(MODULES, both, null));
    expect(rows.tables).toMatchObject({ state: 'ticked', locked: true, reason: 'потрібен модулю «Роздача»' });
    expect(rows.pass).toMatchObject({ state: 'ticked', locked: false });
    expect(rowsOf(catalogGroups(MODULES, untickModule(both, 'pass'), null)).tables).toMatchObject({ state: 'ticked', locked: false, reason: null });
  });
});

describe('ticks', () => {
  it('a tick brings what the module works on, before it, and nothing the store already has', () => {
    expect(tickModule(draftOf(cafe), 'pass', MODULES).connect).toEqual(['tables', 'pass']);
    const withTables = storeRow({ ...cafe, module_remotes: { ...cafe.module_remotes, tables: onlineModule('tables', '2.9.3') } });
    expect(tickModule(draftOf(withTables), 'pass', MODULES).connect).toEqual(['pass']);
    // Ticking twice, or ticking what is connected, adds nothing.
    const once = tickModule(draftOf(cafe), 'debts', MODULES);
    expect(tickModule(once, 'debts', MODULES).connect).toEqual(['debts']);
    expect(tickModule(draftOf(cafe), 'vertical-cafe', MODULES).connect).toEqual([]);
  });

  it('taking a tick off forgets an unsaved module and disconnects a connected one', () => {
    const ticked = tickModule(draftOf(cafe), 'debts', MODULES);
    expect(untickModule(ticked, 'debts')).toEqual(draftOf(cafe));
    const off = untickModule(draftOf(cafe), 'vertical-cafe');
    expect(off.remotes).toEqual({});
    expect(untickModule(draftOf(cafe), 'debts')).toEqual(draftOf(cafe));
  });

  it('another type of business swaps the sell screen and drops the ticks that were for the old type', () => {
    const start = tickModule(tickModule(draftOf(cafe), 'tables', MODULES), 'debts', MODULES);
    const florist = withVertical(start, 'flowers', MODULES);
    expect(florist.vertical).toBe('flowers');
    expect(florist.remotes).toEqual({});
    expect(florist.connect).toEqual(['debts', 'vertical-flowers']);
    // Clothing's sell screen ships with the app — and grocery has no card here.
    expect(withVertical(start, 'clothing', MODULES)).toMatchObject({ remotes: {}, connect: ['debts'] });
    expect(withVertical(start, 'grocery', MODULES).connect).toEqual(['debts']);
    // Back to the type it had: its own module is still there, nothing to tick.
    expect(withVertical(draftOf(cafe), 'cafe', MODULES)).toEqual(draftOf(cafe));
  });

  it('lists the online modules the catalog has no card for', () => {
    const store = storeRow({ module_remotes: { booking: onlineModule('booking', '0.3.0'), tables: onlineModule('tables', '2.9.3'), stock: releaseUrl('stock', '2.9.1') } });
    expect(outsideCatalog(draftOf(store), MODULES)).toEqual(['booking']);
  });
});

describe('describeChanges with ticks', () => {
  it('names the module and the release a tick will connect', () => {
    const draft = tickModule(draftOf(cafe), 'pass', MODULES);
    expect(describeChanges(cafe, draft, (id) => id, MODULES).map((c) => c.text)).toEqual([
      'Підключити «Столи» · версія 2.9.3',
      'Підключити «Роздача» · версія 2.9.1',
    ]);
    expect(isDirty(cafe, draft)).toBe(true);
    // Without the catalog at hand the line still says what will happen.
    expect(describeChanges(cafe, draft).map((c) => c.text)).toEqual(['Підключити «tables»', 'Підключити «pass»']);
  });

  it('a tick is not a risk; a disconnect still is', () => {
    const draft = withVertical(draftOf(cafe), 'flowers', MODULES);
    const changes = describeChanges(cafe, draft, (id) => id, MODULES);
    expect(changes.filter((c) => c.risky).map((c) => c.text)).toEqual(['Тип бізнесу: Кафе → Квіти', 'Відключити «Кафе» (vertical-cafe)']);
    expect(changes.find((c) => c.text.startsWith('Підключити'))).toEqual({ text: 'Підключити «Квіти» · версія 2.9.0' });
  });
});

describe('a catalog card’s form', () => {
  const tables = catalogModule('tables', '2.9.3', {
    title: 'Столи',
    route_path: '/tables',
    icon: 'Table',
    nav: [
      { label: 'Столи', location: 'cashier-primary', order: 60, icon: 'Table', match: '/tables' },
      { label: 'Зали', location: 'admin-sidebar', order: 40 },
    ],
    verticals: ['cafe'],
    description: 'Зали й рахунки.',
    sort_order: 20,
  });

  it('reads the first menu row into the form and writes it back, keeping the others', () => {
    const draft = cardDraftOf(tables);
    expect(draft).toMatchObject({ title: 'Столи', routePath: '/tables', label: 'Столи', order: '60', icon: 'Table', verticals: ['cafe'], sortOrder: '20', active: true });
    const res = cardInputOf({ ...draft, label: 'Зал', order: '61', routePath: '/hall', icon: 'Armchair' }, tables);
    expect(res).toEqual({
      ok: true,
      input: {
        title: 'Столи',
        description: 'Зали й рахунки.',
        route_path: '/hall',
        // The row that matched its own page follows the page; the module's icon follows the row's.
        nav: [{ label: 'Зал', location: 'cashier-primary', order: 61, match: '/hall', icon: 'Armchair' }, { label: 'Зали', location: 'admin-sidebar', order: 40 }],
        icon: 'Armchair',
        verticals: ['cafe'],
        sort_order: 20,
        is_active: true,
      },
    });
  });

  it('leaves alone an icon and a match that were set apart from the first row', () => {
    const cafe2 = catalogModule('vertical-cafe', '2.9.0', {
      title: 'Кафе',
      kind: 'vertical',
      verticals: ['cafe'],
      route_path: '/kitchen',
      icon: 'Coffee',
      nav: [{ label: 'Кухня', location: 'cashier-primary', order: 80, icon: 'ChefHat', match: '/kitchen/board' }],
    });
    const res = cardInputOf({ ...cardDraftOf(cafe2), icon: 'Soup' }, cafe2);
    expect(res.ok && res.input).toMatchObject({ icon: 'Coffee', nav: [{ label: 'Кухня', icon: 'Soup', match: '/kitchen/board' }] });
    // A sell screen's type of business is the server's to set.
    expect(res.ok && 'verticals' in res.input).toBe(false);
  });

  it('makes a new card with one menu row for its own page', () => {
    const res = cardInputOf({ ...emptyCardDraft('booking'), title: 'Бронювання', label: '', order: '63' });
    expect(res).toEqual({
      ok: true,
      input: {
        id: 'booking',
        title: 'Бронювання',
        description: null,
        route_path: '/booking',
        nav: [{ label: 'Бронювання', location: 'cashier-primary', order: 63, match: '/booking' }],
        icon: null,
        verticals: [],
        sort_order: 100,
        is_active: true,
      },
    });
  });

  it('refuses in words what the server would refuse', () => {
    const base = { ...emptyCardDraft('booking'), title: 'Бронювання' };
    const cases: Array<[Partial<typeof base>, RegExp]> = [
      [{ id: 'Bad Id' }, /Ідентифікатор/],
      [{ title: '' }, /Назва/],
      [{ routePath: 'booking' }, /Сторінка/],
      [{ order: '1.5' }, /Порядок у меню/],
      [{ order: '' }, /Порядок у меню/],
      [{ icon: 'two words' }, /Іконка/],
      [{ sortOrder: 'x' }, /Порядок у каталозі/],
      [{ label: 'x'.repeat(41) }, /Підпис у меню/],
    ];
    for (const [patch, words] of cases) {
      const res = cardInputOf({ ...base, ...patch });
      expect(res.ok ? '' : res.error, JSON.stringify(patch)).toMatch(words);
    }
    expect([kindOfId('vertical-cafe'), kindOfId('fiscal-checkbox'), kindOfId('booking')]).toEqual(['vertical', 'fiscal', 'feature']);
  });
});

describe('the versions table against the catalog', () => {
  const stores = [
    storeRow({ id: 1, module_remotes: { tables: onlineModule('tables', '2.9.3'), booking: onlineModule('booking', '0.3.0') } }),
    storeRow({ id: 2, module_remotes: { tables: onlineModule('tables', '2.10.0'), booking: onlineModule('booking', '0.2.0') } }),
  ];

  it('measures «відстає» against the module’s CURRENT release, not the newest a store happens to run', () => {
    // The operator keeps 2.9.3 current while one store tries 2.10.0: nobody lags.
    const known = new Map([['tables', { title: 'Столи', current: '2.9.3' }]]);
    const matrix = buildModuleMatrix(stores, known);
    const tables = matrix.modules.find((m) => m.id === 'tables')!;
    expect(tables).toMatchObject({ title: 'Столи', latest: '2.9.3', fromCatalog: true, behind: 0 });
    // A module the catalog does not know still falls back to the newest in the stores.
    expect(matrix.modules.find((m) => m.id === 'booking')).toMatchObject({ latest: '0.3.0', fromCatalog: false, behind: 1 });
  });

  it('without a catalog reads as it did before', () => {
    const tables = buildModuleMatrix(stores).modules.find((m) => m.id === 'tables')!;
    expect(tables).toMatchObject({ latest: '2.10.0', fromCatalog: false, behind: 1 });
  });

  it('a pinned store is kept back on purpose: «закріплено», never «відстає» (СА3-Б)', () => {
    const known = new Map([['tables', { title: 'Столи', current: '2.10.0' }]]);
    const pinned = [
      storeRow({ ...stores[0], module_pins: { tables: { reason: 'каса на 2.6', pinned_at: '2026-11-20T10:00:00.000Z' } } }),
      stores[1],
      storeRow({ id: 3, module_remotes: { tables: onlineModule('tables', '2.8.0') } }),
    ];
    const matrix = buildModuleMatrix(pinned, known);
    expect(matrix.modules.find((m) => m.id === 'tables')).toMatchObject({ stores: 3, behind: 1, pinned: 1 });
    expect(matrix.rows[0].cells.tables).toMatchObject({ version: '2.9.3', behind: false, pinned: true, pinReason: 'каса на 2.6' });
    expect(matrix.rows[2].cells.tables).toMatchObject({ behind: true, pinned: false });
    // The pin is of that module alone.
    expect(matrix.rows[0].cells.booking).toMatchObject({ pinned: false });
  });

  it('a card with no current release does not make every store lag', () => {
    const known = new Map([['tables', { title: 'Столи', current: null }]]);
    expect(buildModuleMatrix(stores, known).modules.find((m) => m.id === 'tables')).toMatchObject({ latest: '2.10.0', fromCatalog: false, behind: 1 });
  });
});
