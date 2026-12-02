// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { canSwitchStore, myStoresWords, switchTargetPath } from './myStores';

describe('myStoresWords (Д6)', () => {
  it('calls a group of cafés and restaurants «Мої заклади»', () => {
    expect(myStoresWords([{ vertical: 'cafe' }, { vertical: 'cafe' }])).toEqual({
      list: 'Мої заклади',
      one: 'заклад',
      all: 'Усі заклади',
    });
  });

  it('calls any other group, a mixed one included, «Мої магазини»', () => {
    expect(myStoresWords([{ vertical: 'clothing' }, { vertical: 'flowers' }]).list).toBe('Мої магазини');
    expect(myStoresWords([{ vertical: 'cafe' }, { vertical: 'grocery' }])).toEqual({
      list: 'Мої магазини',
      one: 'магазин',
      all: 'Усі магазини',
    });
    expect(myStoresWords([]).list).toBe('Мої магазини');
  });
});

describe('canSwitchStore', () => {
  const store = (id: number) => ({ id, name: `S${id}`, slug: `s${id}`, vertical: 'cafe' });
  it('needs a group with another store in it', () => {
    expect(canSwitchStore(null)).toBe(false);
    expect(canSwitchStore(undefined)).toBe(false);
    expect(canSwitchStore({ id: 1, name: 'Г', stores: [store(1)] })).toBe(false);
    expect(canSwitchStore({ id: 1, name: 'Г', stores: [store(1), store(2)] })).toBe(true);
  });
});

describe('switchTargetPath (Д26)', () => {
  it.each([
    ['/admin', '/admin'],
    ['/admin/', '/admin'],
    ['/admin/products', '/admin/products'],
    ['/admin/products/123', '/admin/products'],
    ['/admin/products/new', '/admin/products'],
    ['/admin/products/markdowns', '/admin/products/markdowns'],
    ['/admin/stock/documents/45', '/admin/stock/documents'],
    ['/admin/tech-cards', '/admin/tech-cards'],
    ['/register', '/admin'],
    ['/', '/admin'],
  ])('%s → %s', (from, to) => {
    expect(switchTargetPath(from)).toBe(to);
  });
});
