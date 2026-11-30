// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The super admin's small pure helpers (TechDocs/POS_SUPER_ADMIN_V2.md, СА1):
// the versions table, the sidebar search, a store's draft in words, editing a
// connected module, the leads' view in the address and which section an
// address belongs to.

import { describe, expect, it } from 'vitest';
import { onlineModule, releaseUrl, storeRow } from '../testing/storeRow';
import { activeSection } from '../shell/nav';
import { readLeadParams, writeLeadParams } from './leadParams';
import { buildModuleMatrix, compareVersions } from './moduleMatrix';
import { applyEntryEdit, fieldsOf } from './remoteEntryEdit';
import { describeChanges, draftOf, isDirty } from './storeDraft';
import { searchSuper } from './superSearch';

describe('compareVersions', () => {
  it('compares numbers, not strings', () => {
    expect(compareVersions('2.10.0', '2.9.3')).toBeGreaterThan(0);
    expect(compareVersions('2.6.5', '2.6.5')).toBe(0);
    expect(compareVersions('1.9.9', '2.0.0')).toBeLessThan(0);
  });

  it('puts a pre-release before its release', () => {
    expect(compareVersions('2.8.0-rc.1', '2.8.0')).toBeLessThan(0);
    expect(compareVersions('2.8.0', '2.8.0-rc.1')).toBeGreaterThan(0);
  });
});

describe('buildModuleMatrix', () => {
  const stores = [
    storeRow({ id: 1, name: 'Шабля', module_remotes: { tables: onlineModule('tables', '2.8.0', { title: 'Столи' }), debts: onlineModule('debts', '2.6.5') } }),
    storeRow({ id: 2, name: 'Sun City', module_remotes: { tables: onlineModule('tables', '2.7.0'), stock: 'http://localhost:5003/remote-entry.js' } }),
    storeRow({ id: 3, name: 'Evelin', module_remotes: {} }),
  ];
  const matrix = buildModuleMatrix(stores);

  it('lists every module some store runs, the most used first, with the newest version in use', () => {
    expect(matrix.modules.map((m) => [m.id, m.title, m.latest, m.stores, m.behind])).toEqual([
      ['tables', 'Столи', '2.8.0', 2, 1],
      ['debts', 'debts', '2.6.5', 1, 0],
      ['stock', null, null, 1, 0],
    ]);
  });

  it('marks the store that runs an older version than another already has', () => {
    const cell = (id: number, mod: string) => matrix.rows.find((r) => r.store.id === id)?.cells[mod];
    expect(cell(1, 'tables')).toMatchObject({ version: '2.8.0', behind: false });
    expect(cell(2, 'tables')).toMatchObject({ version: '2.7.0', behind: true });
    // An address that pins no version cannot be «behind» anything.
    expect(cell(2, 'stock')).toMatchObject({ version: null, own: true, behind: false });
  });

  it('leaves out a store with no module sources', () => {
    expect(matrix.rows.map((r) => r.store.id)).toEqual([1, 2]);
  });
});

describe('searchSuper', () => {
  const pages = [
    { label: 'Магазини', to: '/super' },
    { label: 'Модулі та релізи', to: '/super/modules' },
  ];
  const stores = [
    storeRow({ id: 3, name: 'Шабля', slug: 'shablya' }),
    storeRow({ id: 7, name: 'Кафе Шанс', slug: 'shans', vertical: 'cafe' }),
    storeRow({ id: 12, name: 'Магнолія', slug: 'magnolia', vertical: 'flowers' }),
  ];
  const titles = (q: string) => searchSuper(q, pages, stores).map((h) => h.title);

  it('answers nothing to nothing', () => {
    expect(searchSuper('  ', pages, stores)).toEqual([]);
  });

  it('opens a store’s own page, found by name or by code', () => {
    expect(searchSuper('шаб', pages, stores)[0]).toMatchObject({ kind: 'store', title: 'Шабля', to: '/super/stores/3', hint: 'shablya · #3 · Кафе' });
    expect(titles('magn')).toEqual(['Магнолія']);
  });

  it('puts a name that starts with the words above one that merely contains them', () => {
    expect(titles('ша')).toEqual(['Шабля', 'Кафе Шанс']);
  });

  it('finds a section by its name, before the stores', () => {
    expect(titles('маг')).toEqual(['Магазини', 'Магнолія']);
    expect(searchSuper('реліз', pages, stores)[0]).toMatchObject({ kind: 'page', to: '/super/modules' });
  });

  it('takes «#12» and «12» as a store’s number', () => {
    expect(titles('#12')).toEqual(['Магнолія']);
    expect(titles('7')).toEqual(['Кафе Шанс']);
  });
});

describe('a store’s draft, in words', () => {
  const titleOf = (id: string) => ({ stock: 'Склад', customers: 'Клієнти', returns: 'Чеки та повернення' })[id] ?? id;
  const store = storeRow({
    vertical: 'clothing',
    enabled_modules: ['returns', 'customers'],
    module_remotes: { tables: onlineModule('tables', '2.7.0', { title: 'Столи' }) },
  });

  it('is clean while nothing differs — whatever the order of the modules', () => {
    const draft = draftOf(store);
    expect(isDirty(store, { ...draft, enabled: ['customers', 'returns'] })).toBe(false);
    expect(describeChanges(store, draft)).toEqual([]);
  });

  it('names a new type of business as a change to be asked about', () => {
    expect(describeChanges(store, { ...draftOf(store), vertical: 'cafe' })).toEqual([{ text: 'Тип бізнесу: Одяг → Кафе', risky: true }]);
  });

  it('says which modules go on and which go off, by their names', () => {
    const draft = { ...draftOf(store), enabled: ['returns', 'stock'] };
    expect(describeChanges(store, draft, titleOf).map((c) => c.text)).toEqual(['Увімкнути: Склад', 'Вимкнути: Клієнти']);
  });

  it('reads a new release address as a version change', () => {
    const draft = { ...draftOf(store), remotes: { tables: onlineModule('tables', '2.8.0', { title: 'Столи' }) } };
    expect(describeChanges(store, draft)).toEqual([{ text: '«Столи»: версія 2.7.0 → 2.8.0' }]);
  });

  it('tells a connected module from a disconnected one, and asks about the latter', () => {
    const draft = { ...draftOf(store), remotes: { debts: onlineModule('debts', '2.6.5', { title: 'Борги' }), stock: releaseUrl('stock', '2.9.1') } };
    expect(describeChanges(store, draft, titleOf)).toEqual([
      { text: 'Підключити «Борги» (debts)' },
      { text: 'Підключити «Склад» (stock)' },
      { text: 'Відключити «Столи» (tables)', risky: true },
    ]);
  });

  it('notices a renamed module whose address did not move', () => {
    const draft = { ...draftOf(store), remotes: { tables: onlineModule('tables', '2.7.0', { title: 'Зал' }) } };
    expect(describeChanges(store, draft)).toEqual([{ text: '«Зал»: назва, адреса чи місце в меню' }]);
  });

  it('names the attribution switch', () => {
    expect(describeChanges(store, { ...draftOf(store), attribution: true }).map((c) => c.text)).toEqual(['Атрибуція The Live Shop: увімкнути']);
  });
});

describe('editing a connected module', () => {
  const entry = onlineModule('tables', '2.8.0', {
    title: 'Столи',
    routePath: '/tables',
    icon: 'Table',
    nav: [
      { label: 'Столи', location: 'cashier-primary', order: 40, match: '/tables', icon: 'Table' },
      { label: 'Зали і столи', location: 'admin-sidebar', order: 55 },
    ],
  });

  it('shows the entry’s own fields', () => {
    expect(fieldsOf(entry)).toEqual({ title: 'Столи', url: releaseUrl('tables', '2.8.0'), routePath: '/tables', order: '40', icon: 'Table' });
  });

  it('writes what the form shows and keeps the second menu line as it was', () => {
    const res = applyEntryEdit('tables', entry, { ...fieldsOf(entry), title: 'Зал', order: '35' });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;
    expect(res.entry.title).toBe('Зал');
    expect(res.entry.nav).toEqual([
      { label: 'Зал', location: 'cashier-primary', order: 35, match: '/tables', icon: 'Table' },
      { label: 'Зали і столи', location: 'admin-sidebar', order: 55 },
    ]);
  });

  it('drops the icon when the field is cleared', () => {
    const res = applyEntryEdit('tables', entry, { ...fieldsOf(entry), icon: '' });
    expect(res.ok && 'icon' in res.entry).toBe(false);
    expect(res.ok && 'icon' in res.entry.nav[0]).toBe(false);
  });

  it('refuses what a new module would be refused for', () => {
    expect(applyEntryEdit('tables', entry, { ...fieldsOf(entry), routePath: 'tables' })).toMatchObject({ ok: false });
    expect(applyEntryEdit('tables', entry, { ...fieldsOf(entry), url: 'ftp://x' })).toMatchObject({ ok: false });
  });
});

describe('the leads’ view in the address', () => {
  it('round-trips the chip, the product and the words, and reads an unknown status as «усі»', () => {
    const view = { status: 'demo' as const, interest: 'kafe', q: 'олена', days: 90, lead: null };
    expect(readLeadParams(new URLSearchParams(writeLeadParams(view)))).toEqual(view);
    expect(writeLeadParams({ status: '', interest: '', q: '  ', days: 90, lead: null })).toBe('');
    expect(readLeadParams(new URLSearchParams('status=archived')).status).toBe('');
  });

  it('keeps the funnel’s window and the open card, and reads anything else as the default', () => {
    const view = { status: '' as const, interest: '', q: '', days: 365, lead: 41 };
    expect(writeLeadParams(view)).toBe('days=365&lead=41');
    expect(readLeadParams(new URLSearchParams(writeLeadParams(view)))).toEqual(view);
    // A window the funnel does not offer, and a card that is not a number.
    expect(readLeadParams(new URLSearchParams('days=7&lead=abc'))).toMatchObject({ days: 90, lead: null });
    expect(readLeadParams(new URLSearchParams('lead=0')).lead).toBeNull();
  });
});

describe('activeSection', () => {
  it('opens on «Огляд», keeps «Магазини» lit on a store’s own page and names every other section by its address', () => {
    expect(activeSection('/super')).toBe('/super');
    expect(activeSection('/super/')).toBe('/super');
    expect(activeSection('/super/nowhere')).toBe('/super');
    expect(activeSection('/super/stores')).toBe('/super/stores');
    expect(activeSection('/super/stores/12')).toBe('/super/stores');
    expect(activeSection('/super/modules')).toBe('/super/modules');
    expect(activeSection('/super/leads/')).toBe('/super/leads');
  });
});
