// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The kitchen network in the operator's words (TechDocs/POS_SUPER_ADMIN_V2.md,
// СА4): who cooks for whom, what an end lacks, who may be linked to whom, and
// what linking would connect.

import { describe, expect, it } from 'vitest';
import { catalogModule } from '../testing/catalog';
import { netLink, netStore } from '../testing/kitchens';
import {
  cafeChoices,
  connectPlan,
  defaultKitchenTitle,
  dishesText,
  groupNetwork,
  kitchenChoices,
  missingModules,
  ownReadiness,
  readiness,
  transitOf,
  weekText,
  weekTone,
} from './kitchenLink';

const kitchen = netStore({ id: 1, name: 'Пульчинелла Кухня' });
const park = netStore({ id: 2, name: 'Пульчинелла Парк', slug: 'park' });
const mall = netStore({ id: 3, name: 'Пульчинелла Молл', slug: 'mall' });
const sun = netStore({ id: 4, name: 'Sun City', slug: 'demo-suncity' });
const lone = netStore({ id: 5, name: 'Шабля', slug: 'shablya' });
const week = (orders: number, on_time: number, over: Partial<ReturnType<typeof netLink>['week']> = {}) => ({
  orders,
  on_time,
  untimed: 0,
  cancelled: 0,
  last_order_at: null,
  ...over,
});
const network = {
  stores: [kitchen, park, mall, sun, lone],
  links: [
    netLink({ id: 7, cafe_store_id: 2, kitchen_store_id: 1, week: week(20, 18) }),
    netLink({ id: 8, cafe_store_id: 3, kitchen_store_id: 1, status: 'paused' }),
    netLink({ id: 9, cafe_store_id: 5, kitchen_store_id: 4, status: 'revoked' }),
  ],
};

describe('groupNetwork', () => {
  it('draws a kitchen with its cafes, leaves out revoked links and lists who is linked to nobody', () => {
    const g = groupNetwork(network);
    expect(g.kitchens.map((k) => [k.store.name, k.cafes.map((c) => c.store?.name)])).toEqual([
      ['Пульчинелла Кухня', ['Пульчинелла Парк', 'Пульчинелла Молл']],
    ]);
    // A revoked pair is free again — both ends.
    expect(g.free.map((s) => s.name)).toEqual(['Sun City', 'Шабля']);
    expect(g.revoked.map((r) => [r.link.id, r.cafe?.name, r.kitchen?.name])).toEqual([[9, 'Шабля', 'Sun City']]);
  });

  it('puts the busiest kitchen first', () => {
    const two = {
      stores: network.stores,
      links: [netLink({ id: 1, cafe_store_id: 5, kitchen_store_id: 4, week: week(3, 3) }), ...network.links.slice(0, 1)],
    };
    expect(groupNetwork(two).kitchens.map((k) => k.store.name)).toEqual(['Пульчинелла Кухня', 'Sun City']);
  });

  it('keeps a link whose cafe the answer did not list', () => {
    const g = groupNetwork({ stores: [kitchen], links: [netLink({ cafe_store_id: 99 })] });
    expect(g.kitchens[0].cafes).toEqual([{ link: expect.objectContaining({ cafe_store_id: 99 }), store: null }]);
  });

  it('keeps a link whose kitchen the answer did not list — under its id, as not cooking', () => {
    const g = groupNetwork({ stores: [park], links: [netLink({ kitchen_store_id: 42, kitchen_title: 'Кухня Пульчинелли' })] });
    expect(g.kitchens.map((k) => [k.store.id, k.store.name, k.store.cooks, k.cafes.map((c) => c.store?.name)])).toEqual([
      [42, '#42 (Кухня Пульчинелли)', false, ['Пульчинелла Парк']],
    ]);
    // Nothing offers to connect a module to it: its type of business is what is wrong.
    expect(readiness(g.kitchens[0].store, 'kitchen')).toEqual([
      { code: 'vertical', tone: 'danger', text: 'вид бізнесу без кухні — зв’язка не працює' },
    ]);
  });

  it('lists a store that no longer cooks only as an end of its link, never as free', () => {
    const moved = netStore({ id: 6, name: 'Колишня кав’ярня', cooks: false });
    const g = groupNetwork({ stores: [...network.stores, moved], links: [...network.links, netLink({ id: 10, cafe_store_id: 6, kitchen_store_id: 4 })] });
    expect(g.kitchens.find((k) => k.store.id === 4)?.cafes.map((c) => c.store?.name)).toEqual(['Колишня кав’ярня']);
    const revokedOnly = groupNetwork({ stores: [kitchen, moved], links: [netLink({ cafe_store_id: 6, status: 'revoked' })] });
    expect(revokedOnly.free.map((s) => s.id)).toEqual([1]);
  });
});

describe('readiness', () => {
  it('says nothing about an end that is ready', () => {
    expect(readiness(kitchen, 'kitchen')).toEqual([]);
    expect(readiness(park, 'cafe', netLink())).toEqual([]);
  });

  it('names the modules an end lacks, with the tap that connects them', () => {
    expect(missingModules(netStore({ has_vertical_module: false, has_module: false }))).toEqual(['vertical-cafe', 'remote-kitchen']);
    expect(readiness(netStore({ has_module: false }), 'cafe', netLink())[0]).toEqual({
      code: 'modules',
      tone: 'danger',
      text: 'не підключено модуль «Віддалена кухня»',
      connect: ['remote-kitchen'],
    });
    expect(readiness(netStore({ has_module: false, has_vertical_module: false }), 'kitchen')[0].text).toBe(
      'не підключено модулі «Кафе» і «Віддалена кухня»'
    );
  });

  it('warns about a kitchen that takes no requests, and a cafe whose owner imported no menu', () => {
    const paused = netStore({ accepting: false, paused_until: new Date(2026, 10, 30, 18, 40).toISOString() });
    expect(readiness(paused, 'kitchen')).toEqual([{ code: 'accepting', tone: 'warn', text: 'не приймає замовлень до 18:40' }]);
    expect(readiness(netStore({ accepting: false }), 'kitchen')[0].text).toBe('не приймає замовлень');
    // A cafe's own pause switch means nothing: it is the kitchen that takes requests.
    expect(readiness(netStore({ accepting: false }), 'cafe', netLink())).toEqual([]);
    expect(readiness(park, 'cafe', netLink({ dishes: 0 }))).toEqual([
      { code: 'menu', tone: 'warn', text: 'власник точки ще не імпортував меню кухні' },
    ]);
    // The kitchen end of the same link has no menu to import.
    expect(readiness(kitchen, 'kitchen')).toEqual([]);
  });

  it('gives a store both roles’ checks when it is a kitchen and another kitchen’s cafe, each once', () => {
    const both = netStore({ id: 1, has_module: false, sellers: 2, sellers_closed: 1 });
    const links = [netLink({ id: 7, kitchen_store_id: 1, cafe_store_id: 2 }), netLink({ id: 11, kitchen_store_id: 4, cafe_store_id: 1, dishes: 0 })];
    expect(ownReadiness(both, links).map((i) => i.code)).toEqual(['modules', 'section', 'menu']);
    // A revoked link asks nothing.
    expect(ownReadiness(kitchen, [netLink({ kitchen_store_id: 4, cafe_store_id: 1, dishes: 0, status: 'revoked' })])).toEqual([]);
  });

  it('says how many sellers the section is closed for — a warning only when it is all of them', () => {
    expect(readiness(netStore({ sellers: 3, sellers_closed: 1 }), 'kitchen')).toEqual([
      { code: 'section', tone: 'neutral', text: 'розділ закрито 1 з 3 продавців' },
    ]);
    expect(readiness(netStore({ sellers: 2, sellers_closed: 2 }), 'kitchen')[0]).toMatchObject({ tone: 'warn', text: 'розділ закрито всім продавцям' });
    expect(readiness(netStore({ sellers: 0, sellers_closed: 0 }), 'kitchen')).toEqual([]);
  });
});

describe('a link’s week in words', () => {
  it('counts orders, the share on time and the cancelled ones', () => {
    expect(weekText(week(12, 10, { cancelled: 1 }))).toBe('12 замовлень за тиждень · вчасно 83 % · скасовано 1');
    expect(weekText(week(1, 1))).toBe('1 замовлення за тиждень · вчасно 100 %');
    expect(weekText(week(0, 0))).toBe('за тиждень замовлень не було');
    expect(weekText(week(0, 0, { cancelled: 2 }))).toBe('0 замовлень за тиждень · скасовано 2');
  });

  it('measures «вчасно» only over the orders somebody timed', () => {
    expect(weekText(week(5, 4, { untimed: 1 }))).toBe('5 замовлень за тиждень · вчасно 100 %');
    expect(weekText(week(2, 0, { untimed: 2 }))).toBe('2 замовлення за тиждень');
  });

  it('has a colour only once five orders were timed', () => {
    expect(weekTone(week(4, 0))).toBe('neutral');
    expect(weekTone(week(10, 9))).toBe('ok');
    expect(weekTone(week(10, 7))).toBe('warn');
    expect(weekTone(week(10, 4))).toBe('danger');
  });

  it('counts dishes the Ukrainian way', () => {
    expect([1, 3, 12, 21].map(dishesText)).toEqual(['1 страва кухні', '3 страви кухні', '12 страв кухні', '21 страва кухні']);
  });
});

describe('who may be linked to whom', () => {
  it('any store that cooks may be the kitchen — but not the cafe itself', () => {
    const choices = kitchenChoices(network, 2);
    expect(choices.find((c) => c.store.id === 2)?.reason).toBe('це сама точка');
    expect(choices.filter((c) => !c.reason).map((c) => c.store.id).sort()).toEqual([1, 3, 4, 5]);
    // What cannot be picked sinks to the end.
    expect(choices.at(-1)?.store.id).toBe(2);
  });

  it('a store that no longer cooks is offered for neither end', () => {
    const moved = { stores: [...network.stores, netStore({ id: 6, name: 'Колишня кав’ярня', cooks: false })], links: network.links };
    expect(kitchenChoices(moved, null).some((c) => c.store.id === 6)).toBe(false);
    expect(cafeChoices(moved, 1).some((c) => c.store.id === 6)).toBe(false);
  });

  it('a cafe asks one kitchen: one that has another is greyed with its name', () => {
    const reasons = Object.fromEntries(cafeChoices(network, 4).map((c) => [c.store.name, c.reason]));
    expect(reasons).toEqual({
      'Sun City': 'це сама кухня',
      'Пульчинелла Парк': 'вже має кухню «Пульчинелла Кухня»',
      'Пульчинелла Молл': 'вже має кухню «Пульчинелла Кухня»',
      'Пульчинелла Кухня': null,
      // Its link to this very kitchen was revoked: linking again brings it back.
      Шабля: null,
    });
    expect(cafeChoices(network, 1).find((c) => c.store.id === 2)?.reason).toBe('уже зв’язана з цією кухнею');
  });
});

describe('what linking would connect', () => {
  const catalog = [
    catalogModule('vertical-cafe', '2.10.0', { title: 'Кафе', kind: 'vertical', verticals: ['cafe'] }),
    catalogModule('remote-kitchen', '2.10.1', { title: 'Віддалена кухня', verticals: ['cafe'] }),
  ];

  it('each module the end lacks, with the release the catalog would connect', () => {
    expect(connectPlan(kitchen, catalog)).toEqual([]);
    expect(connectPlan(netStore({ has_vertical_module: false, has_module: false }), catalog)).toEqual([
      { id: 'vertical-cafe', title: 'Кафе', version: '2.10.0', blocked: null },
      { id: 'remote-kitchen', title: 'Віддалена кухня', version: '2.10.1', blocked: null },
    ]);
  });

  it('or why it cannot be connected', () => {
    const lacks = netStore({ has_module: false });
    expect(connectPlan(lacks, [])[0]).toEqual({ id: 'remote-kitchen', title: 'Віддалена кухня', version: null, blocked: 'модуля немає в каталозі' });
    expect(connectPlan(lacks, [catalogModule('remote-kitchen', null, { title: 'Віддалена кухня' })])[0].blocked).toBe('у модуля немає релізу');
    expect(connectPlan(lacks, [catalogModule('remote-kitchen', '2.10.1', { is_active: false })])[0].blocked).toBe('модуль вимкнено в каталозі');
  });

  it('before the catalog is read: what is missing, neither blocked nor versioned', () => {
    expect(connectPlan(netStore({ has_module: false }), null)).toEqual([
      { id: 'remote-kitchen', title: 'Віддалена кухня', version: null, blocked: null },
    ]);
    expect(connectPlan(kitchen, null)).toEqual([]);
  });
});

describe('the wizard’s small rules', () => {
  it('names the kitchen after its store and reads the road as whole minutes', () => {
    expect(defaultKitchenTitle(sun)).toBe('Кухня Sun City');
    // A name that already says «кухня» is not said twice.
    expect(defaultKitchenTitle(kitchen)).toBe('Пульчинелла Кухня');
    expect(defaultKitchenTitle(netStore({ name: 'Dark Kitchen' }))).toBe('Dark Kitchen');
    expect(defaultKitchenTitle(null)).toBe('');
    expect([transitOf('10'), transitOf(' 0 '), transitOf('240')]).toEqual([10, 0, 240]);
    expect([transitOf(''), transitOf('241'), transitOf('-1'), transitOf('7.5'), transitOf('десять')]).toEqual([null, null, null, null, null]);
  });
});
