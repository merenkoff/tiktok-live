// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The group's people as the server answers them — for the module's tests only.
// Two cafés: Оля already works in both with one PIN; Петро is two stores' own
// employees, not yet one person; Ліна is a marketer of «Кухня».

import type { PeopleView, PersonView } from './peopleApi';

export function olya(extra: Partial<PersonView> = {}): PersonView {
  return {
    person_id: 31,
    display_name: 'Оля',
    is_active: true,
    has_pin: true,
    rows: [
      { staff_id: 101, store_id: 7, role: 'seller', is_active: true, closed_sections: 2 },
      { staff_id: 201, store_id: 9, role: 'seller', is_active: true, closed_sections: 0 },
    ],
    ...extra,
  };
}

export function peopleView(people?: PersonView[]): PeopleView {
  return {
    group: { id: 3, name: 'Пульчинелла' },
    stores: [
      { id: 7, name: 'Парк', vertical: 'cafe', marketer: true },
      { id: 9, name: 'Кухня', vertical: 'cafe', marketer: true },
    ],
    people: people ?? [
      { person_id: null, display_name: 'Ліна', is_active: true, has_pin: true, rows: [{ staff_id: 203, store_id: 9, role: 'marketer', is_active: true, closed_sections: 0 }] },
      olya(),
      { person_id: null, display_name: 'Петро', is_active: true, has_pin: true, rows: [{ staff_id: 102, store_id: 7, role: 'seller', is_active: true, closed_sections: 0 }] },
      { person_id: null, display_name: 'Петро', is_active: true, has_pin: true, rows: [{ staff_id: 202, store_id: 9, role: 'seller', is_active: true, closed_sections: 0 }] },
    ],
  };
}
