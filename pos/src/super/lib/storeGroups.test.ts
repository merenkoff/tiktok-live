// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The small rules of «Мережі магазинів» (TechDocs/POS_STORE_GROUPS.md, СК1).

import { describe, expect, it } from 'vitest';
import { netStore } from '../testing/kitchens';
import { storeRow } from '../testing/storeRow';
import { groupWarning } from './kitchenLink';
import {
  connectResultText,
  currencyClash,
  freeStores,
  groupDayState,
  handoverPasswordText,
  passwordConsequence,
  storesText,
} from './storeGroups';

describe('store groups', () => {
  it('offers only stores that are in no group and still on the platform', () => {
    const free = freeStores([
      storeRow({ id: 1 }),
      storeRow({ id: 2, store_group: { id: 5, name: 'Пульчинелла' } }),
      storeRow({ id: 3, status: 'left' }),
      storeRow({ id: 4, store_group: null }),
    ]);
    expect(free.map((s) => s.id)).toEqual([1, 4]);
  });

  it('counts stores in Ukrainian', () => {
    expect([1, 2, 5, 11, 21, 22].map(storesText)).toEqual([
      '1 магазин',
      '2 магазини',
      '5 магазинів',
      '11 магазинів',
      '21 магазин',
      '22 магазини',
    ]);
  });

  it('names the currencies when a group would hold more than one', () => {
    expect(currencyClash([{ currency: 'UAH' }, { currency: 'UAH' }])).toBeNull();
    expect(currencyClash([{ currency: 'UAH' }, { currency: 'USD' }])).toBe('У мережі одна валюта, а тут різні: UAH, USD');
  });

  it('says before the save what happens to the other stores’ passwords', () => {
    const chosen = [
      { id: 1, name: 'Парк' },
      { id: 2, name: 'Кухня' },
    ];
    expect(passwordConsequence(chosen, 1, 'olena@p.test')).toBe(
      'Логін і пароль лишаються ті, якими власник уже входить у «Парк». Старі логін і пароль «Кухня» перестануть діяти — власник там входитиме так само, як у «Парк».'
    );
    expect(passwordConsequence([chosen[0]], 1, 'x')).toBe('Логін і пароль лишаються ті, якими власник уже входить у «Парк».');
    expect(passwordConsequence(chosen, null, 'group@p.test')).toContain('логіном group@p.test і новим паролем');
    expect(passwordConsequence(chosen, null, 'group@p.test')).toContain('відкриті кабінети закриються');
  });

  it('warns, never refuses, when a kitchen and a cafe belong to different groups (Д22)', () => {
    const a = netStore({ store_group: { id: 1, name: 'Пульчинелла' } });
    const b = netStore({ store_group: { id: 2, name: 'Sun City' } });
    expect(groupWarning(a, b)).toBe(
      'Точка в мережі «Пульчинелла», а кухня — у мережі «Sun City»: це різні власники. Зв’язати можна, якщо вони про це домовилися.'
    );
    expect(groupWarning(a, a)).toBeNull();
    expect(groupWarning(a, netStore({ store_group: null }))).toBeNull();
    expect(groupWarning(netStore(), netStore())).toBeNull();
    expect(groupWarning(null, b)).toBeNull();
  });

  it('tells the handover note whose password opens a new store', () => {
    expect(handoverPasswordText(storeRow({ store_group: { id: 5, name: 'Пульчинелла' } }))).toBe(
      'Пароль — пароль мережі «Пульчинелла»: той самий, яким власник уже входить в інші її магазини.'
    );
    expect(handoverPasswordText(storeRow({ store_group: null }))).toBe('Пароль — той, що ви ввели: тут він не показується.');
    // An older server sends no `store_group`: the store is on its own.
    expect(handoverPasswordText(storeRow())).toBe('Пароль — той, що ви ввели: тут він не показується.');
  });

  it('says where the group’s day stands, and nothing for a server that does not say (СК3)', () => {
    const member = (id: number, name: string, modules?: string[]) => ({ id, name, modules });
    expect(groupDayState({ stores: [member(1, 'Кафе', ['store-group']), member(2, 'Кухня', ['tables'])] as never })).toEqual({
      connected: 1,
      total: 2,
      missing: ['Кухня'],
    });
    expect(groupDayState({ stores: [member(1, 'Кафе', ['store-group']), member(2, 'Кухня')] as never })).toBeNull();
  });

  it('says what «Підключити на всіх» did in one sentence', () => {
    expect(connectResultText({ connected: [{ store_id: 2, name: 'Кухня' }], already: [{ store_id: 1, name: 'Кафе' }], failed: [] })).toBe(
      'Підключено: «Кухня».'
    );
    expect(connectResultText({ connected: [], already: [{ store_id: 1, name: 'Кафе' }], failed: [] })).toBe(
      'Підключати нічого — модуль уже є в усіх магазинах.'
    );
    expect(
      connectResultText({
        connected: [{ store_id: 2, name: 'Кухня' }],
        already: [],
        failed: [{ store_id: 3, name: 'Склад', error: 'Модуль закріплено' }],
      })
    ).toBe('Підключено: «Кухня»; не вдалося: «Склад» — Модуль закріплено.');
  });
});
