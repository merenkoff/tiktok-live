// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The card and the releases (СА3-В): what «Зробити поточним» will change in a
// module's card, and where the card is from — in the operator's words.

import { describe, expect, it } from 'vitest';
import type { SuperModulePresentation } from '../superApi';
import { catalogModule, release } from '../testing/catalog';
import { awaitsFirstRelease, cardChanges, cardSourceText } from './moduleCard';

const flowers = catalogModule('vertical-flowers', '2.9.0', {
  title: 'Квіти',
  route_path: '/flowers',
  icon: 'Flower2',
  nav: [{ label: 'Квіти', location: 'cashier-primary', order: 80, icon: 'Flower2', match: '/flowers' }],
  verticals: ['flowers'],
  description: 'Каса квіткового.',
});

const declared = (over: Partial<SuperModulePresentation> = {}): SuperModulePresentation => ({
  title: 'Квіти',
  routePath: '/flowers',
  nav: [{ label: 'Квіти', location: 'cashier-primary', order: 80, icon: 'Flower2', match: '/flowers' }],
  icon: 'Flower2',
  verticals: ['flowers'],
  requires: [],
  description: 'Інший опис.',
  ...over,
});

describe('cardChanges', () => {
  it('says nothing for a release that brings no card, or the same card', () => {
    expect(cardChanges(flowers, release('vertical-flowers', '2.10.0'))).toEqual([]);
    expect(cardChanges(flowers, release('vertical-flowers', '2.10.0', { presentation: null }))).toEqual([]);
    // Key order of a menu row, and a description the operator already has, change nothing.
    const same = declared({ nav: [{ match: '/flowers', icon: 'Flower2', order: 80, location: 'cashier-primary', label: 'Квіти' }] });
    expect(cardChanges(flowers, release('vertical-flowers', '2.10.0', { presentation: same }))).toEqual([]);
  });

  it('names each thing the card would take from the build', () => {
    const next = declared({
      title: 'Квіти й декор',
      routePath: '/showcase',
      nav: [{ label: 'Вітрина', location: 'cashier-primary', order: 80, icon: 'Flower2', match: '/showcase' }],
      icon: 'Gift',
      verticals: ['flowers', 'cafe'],
    });
    expect(cardChanges(flowers, release('vertical-flowers', '2.10.0', { presentation: next }))).toEqual([
      'назва: «Квіти» → «Квіти й декор»',
      'сторінка: /flowers → /showcase',
      'пункт меню: «Квіти» → «Вітрина»',
      'іконка: Flower2 → Gift',
      'для бізнесу: Квіти → Квіти, Кафе',
    ]);
  });

  it('names the dependencies the card would take', () => {
    const next = declared({ requires: ['tables'] });
    expect(cardChanges(flowers, release('vertical-flowers', '2.10.0', { presentation: next }))).toEqual(['працює поверх модулів: немає → tables']);
    expect(cardChanges({ ...flowers, requires: ['tables'] }, release('vertical-flowers', '2.10.0', { presentation: declared() }))).toEqual([
      'працює поверх модулів: tables → немає',
    ]);
  });

  it('a menu row that keeps its label but moves is said as that', () => {
    const moved = declared({ nav: [{ label: 'Квіти', location: 'cashier-primary', order: 81, icon: 'Flower2', match: '/flowers' }] });
    expect(cardChanges(flowers, release('vertical-flowers', '2.10.0', { presentation: moved }))).toEqual(['пункт меню (порядок чи іконка)']);
  });

  it('the build’s description fills only an empty one, and «any business» has a word', () => {
    const bare = { ...flowers, description: null, verticals: [] };
    expect(cardChanges(bare, release('vertical-flowers', '2.10.0', { presentation: declared() }))).toEqual([
      'для бізнесу: будь-який → Квіти',
      'опис (зі збірки, бо свого немає)',
    ]);
  });
});

describe('cardSourceText', () => {
  it('names the release the card was taken from', () => {
    const id = flowers.releases[0].id;
    expect(cardSourceText({ ...flowers, card_release_id: id })).toBe('Картка з релізу 2.9.0.');
    expect(cardSourceText({ ...flowers, card_release_id: null })).toBe('Картку введено або змінено вручну.');
    expect(cardSourceText({ ...flowers, card_release_id: 999999 })).toBe('Картка з релізу, якого вже немає в реєстрі.');
  });

  it('says nothing on a server that does not tell', () => {
    expect(cardSourceText(flowers)).toBeNull();
  });
});

describe('awaitsFirstRelease', () => {
  it('is a module the catalog listed by itself and nobody made current yet', () => {
    const fresh = catalogModule('booking', null, { versions: ['0.3.0'] });
    expect(awaitsFirstRelease({ ...fresh, card_release_id: fresh.releases[0].id, listed_by_release: true })).toBe(true);
    // A card typed by hand whose card came from a release later (a rollout rolled back to nothing current) is not «listed by itself».
    expect(awaitsFirstRelease({ ...fresh, card_release_id: fresh.releases[0].id, listed_by_release: false })).toBe(false);
    // One with a current release, and an older server.
    expect(awaitsFirstRelease({ ...flowers, listed_by_release: true })).toBe(false);
    expect(awaitsFirstRelease(fresh)).toBe(false);
  });
});
