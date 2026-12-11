// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { olya, peopleView } from './peopleFixtures';
import {
  addChoices,
  canAdd,
  mergeIds,
  mergeRefusal,
  peopleTitle,
  personKey,
  pinComplete,
  pinInput,
  pinRoleOf,
  rowText,
  sectionsText,
  storesText,
} from './peopleWords';

describe('the words of «Працівники всіх …» (СК5)', () => {
  it('names the page in the group’s words (Д6)', () => {
    expect(peopleTitle([{ vertical: 'cafe' }, { vertical: 'cafe' }])).toBe('Працівники всіх закладів');
    expect(peopleTitle([{ vertical: 'cafe' }, { vertical: 'clothing' }])).toBe('Працівники всіх магазинів');
  });

  it('counts the till’s sections in Ukrainian and says a store’s row', () => {
    expect([1, 2, 5, 11, 21, 24].map(sectionsText)).toEqual([
      '1 розділ',
      '2 розділи',
      '5 розділів',
      '11 розділів',
      '21 розділ',
      '24 розділи',
    ]);
    expect(rowText({ staff_id: 1, store_id: 7, role: 'seller', is_active: true, closed_sections: 2 })).toBe(
      'продавець · закрито 2 розділи каси'
    );
    expect(rowText({ staff_id: 1, store_id: 7, role: 'marketer', is_active: false, closed_sections: 0 })).toBe(
      'маркетолог · тут не працює'
    );
  });

  it('takes a PIN as digits and asks a marketer for six', () => {
    expect(pinInput('12a3-45678')).toBe('123456');
    expect(pinComplete('1234', 'seller')).toBe(true);
    expect(pinComplete('123', 'seller')).toBe(false);
    expect(pinComplete('1234', 'marketer')).toBe(false);
    expect(pinComplete('123456', 'marketer')).toBe(true);
    const view = peopleView();
    expect(pinRoleOf([view.people[1]])).toBe('seller');
    expect(pinRoleOf([view.people[0], view.people[2]])).toBe('marketer');
  });

  it('offers «Додати в магазин» only where the person has no row, and a marketer only where the role is', () => {
    const view = peopleView();
    const petro = view.people[2];
    expect(addChoices(view, petro).map((c) => [c.store.id, c.refused])).toEqual([[9, null]]);
    expect(canAdd(view, petro)).toBe(true);
    // Оля works in both stores already.
    expect(addChoices(view, olya())).toEqual([]);
    expect(canAdd(view, olya())).toBe(false);
    const clothes = { ...view, stores: [...view.stores, { id: 11, name: 'Одяг', vertical: 'clothing', marketer: false }] };
    expect(addChoices(clothes, view.people[0]).map((c) => [c.store.id, c.refused])).toEqual([
      [7, null],
      [11, 'немає ролі маркетолога'],
    ]);
    // Switched off everywhere — nowhere to add first.
    expect(canAdd(clothes, olya({ is_active: false }))).toBe(false);
  });

  it('keys a person by the person, else by the store’s row', () => {
    const view = peopleView();
    expect(view.people.map(personKey)).toEqual(['s203', 'p31', 's102', 's202']);
  });

  it('says why the chosen cannot be one person before the server does', () => {
    const view = peopleView();
    const [lina, olyaP, petroPark, petroKitchen] = view.people;
    expect(mergeRefusal(view, [petroPark])).toBe('Оберіть двох або більше — у різних магазинах');
    expect(mergeRefusal(view, [petroPark, petroKitchen])).toBeNull();
    expect(mergeIds([petroPark, petroKitchen])).toEqual([102, 202]);
    expect(mergeRefusal(view, [olyaP, petroPark])).toBe('Двоє з них працюють в одному магазині («Парк») — це різні люди');
    expect(mergeRefusal(view, [lina, petroKitchen])).toBe('Двоє з них працюють в одному магазині («Кухня») — це різні люди');
    const another = olya({ person_id: 32, display_name: 'Оля 2', rows: [{ staff_id: 301, store_id: 11, role: 'seller', is_active: true, closed_sections: 0 }] });
    expect(mergeRefusal(view, [olyaP, another])).toBe(
      'Двоє з них уже записані як різні люди — спершу відʼєднайте одного з магазину'
    );
  });

  it('lists stores in quotes', () => {
    expect(storesText([{ name: 'Парк' }, { name: 'Кухня' }])).toBe('«Парк», «Кухня»');
  });
});
