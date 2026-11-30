// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The rules and the words of a rollout (TechDocs/POS_SUPER_ADMIN_V2.md,
// СА3-Б): who moves and who stays, what a trial offers, when a release needs a
// newer till, where a release stands and what a rollback will put back.

import { describe, expect, it } from 'vitest';
import { catalogModule, moved, rollout } from '../testing/catalog';
import { onlineModule, storeRow } from '../testing/storeRow';
import {
  actCounts,
  inStores,
  isOlderThanCurrent,
  nameMatches,
  planForAll,
  platformWarning,
  releaseState,
  releaseVersionOf,
  reportLines,
  revertable,
  revertCardText,
  revertSummary,
  stateText,
  storesCount,
  trialChoices,
} from './rollout';

const tables = catalogModule('tables', '2.9.3', { title: 'Столи', versions: ['2.10.0', '2.9.3', '2.8.0'] });
const [r2100, r293, r280] = tables.releases;
const pin = (reason: string | null) => ({ tables: { reason, pinned_at: '2026-11-20T10:00:00.000Z' } });
const STORES = [
  storeRow({ id: 1, name: 'Шабля', module_remotes: { tables: onlineModule('tables', '2.9.3') } }),
  storeRow({ id: 2, name: 'Sun City', status: 'demo', module_remotes: { tables: onlineModule('tables', '2.8.0') } }),
  storeRow({ id: 3, name: 'Пульчинелла', module_remotes: { tables: onlineModule('tables', '2.8.0') }, module_pins: pin('каса на 2.6') }),
  storeRow({ id: 4, name: 'Розробка', module_remotes: { tables: { ...onlineModule('tables', '0.0.0'), url: 'http://localhost:5009/remote-entry.js' } } }),
  storeRow({ id: 5, name: 'Проба', status: 'demo', module_remotes: { tables: onlineModule('tables', '2.10.0') } }),
  storeRow({ id: 6, name: 'Evelin', vertical: 'clothing' }),
];
const names = (rows: Array<{ store: { name: string } }>) => rows.map((r) => r.store.name);

describe('releaseVersionOf', () => {
  it('reads the version off both kinds of release address — for this module only', () => {
    expect(releaseVersionOf('tables', 'https://cdn.jsdelivr.net/gh/o/r@module-tables-v2.9.3/tables/remote-entry.js')).toBe('2.9.3');
    expect(releaseVersionOf('tables', 'https://the-live.shop/api/modules/tables/2.10.0/remote-entry.js')).toBe('2.10.0');
    expect(releaseVersionOf('tables', 'https://the-live.shop/api/modules/t/TOKEN/tables/2.10.0/remote-entry.js')).toBe('2.10.0');
    // Another module's address, a pre-release and a build of one's own name no version.
    expect(releaseVersionOf('pass', 'https://the-live.shop/api/modules/tables/2.10.0/remote-entry.js')).toBeNull();
    expect(releaseVersionOf('tables', 'https://cdn.jsdelivr.net/gh/o/r@module-tables-v2.9.3-rc1/tables/remote-entry.js')).toBeNull();
    expect(releaseVersionOf('tables', 'http://localhost:5009/remote-entry.js')).toBeNull();
  });
});

describe('planForAll', () => {
  it('moves everyone who follows releases; the pinned, the self-addressed and the ones already there stay', () => {
    const plan = planForAll(STORES, 'tables', r2100, tables.current);
    expect(names(plan.move)).toEqual(['Шабля', 'Sun City']);
    expect(names(plan.pinned)).toEqual(['Пульчинелла']);
    expect(plan.pinned[0].reason).toBe('каса на 2.6');
    expect(names(plan.own)).toEqual(['Розробка']);
    expect(names(plan.already)).toEqual(['Проба']);
    expect(plan.ahead).toEqual([]);
  });

  it('an older release moves the stores on the current one back, never a store ahead on a trial; a pin wins over «already there»', () => {
    // Current is 2.9.3: Шабля on it goes back to 2.8.0; Проба on the 2.10.0 trial stays where it is.
    const plan = planForAll(STORES, 'tables', r280, tables.current);
    expect(names(plan.move)).toEqual(['Шабля']);
    expect(names(plan.ahead)).toEqual(['Проба']);
    expect(names(plan.already)).toEqual(['Sun City']);
    expect(names(plan.pinned)).toEqual(['Пульчинелла']);
  });

  it('a release newer than the current one leaves a store on a still newer trial alone', () => {
    const withNewer = [...STORES, storeRow({ id: 9, name: 'Ще новіша', module_remotes: { tables: onlineModule('tables', '2.11.0') } })];
    const plan = planForAll(withNewer, 'tables', r2100, tables.current);
    expect(names(plan.ahead)).toEqual(['Ще новіша']);
    expect(names(plan.move)).toEqual(['Шабля', 'Sun City']);
  });

  it('never reads a module out of Object.prototype', () => {
    const plan = planForAll(STORES, 'constructor', r2100, null);
    expect(plan).toEqual({ move: [], pinned: [], own: [], already: [], ahead: [] });
  });
});

describe('trialChoices', () => {
  it('offers every store that runs the module — demos first and ticked, the blocked ones with the reason', () => {
    const choices = trialChoices(STORES, 'tables', r2100);
    expect(choices.map((c) => [c.store.name, c.preset, c.blocked])).toEqual([
      ['Sun City', true, null],
      ['Проба', false, 'уже на цій версії'],
      ['Пульчинелла', false, 'закріплено: каса на 2.6'],
      ['Розробка', false, null],
      ['Шабля', false, null],
    ]);
  });

  it('a pin without a reason is just «закріплено»', () => {
    const [only] = trialChoices([storeRow({ module_remotes: { tables: onlineModule('tables', '2.8.0') }, module_pins: pin(null) })], 'tables', r2100);
    expect(only.blocked).toBe('закріплено');
  });
});

describe('platformWarning', () => {
  const need26 = { ...r2100, min_host_platform: 26 };
  const module = { releases: [need26, r293, r280] };
  const moving = planForAll(STORES, 'tables', need26).move;

  it('speaks only when the release needs a newer till than the moving stores run now', () => {
    expect(platformWarning(module, need26, moving)).toMatch(/потрібна каса платформи 26.*із платформи 24/);
    expect(platformWarning(tables, r2100, moving)).toBeNull();
    expect(platformWarning(module, { min_host_platform: null }, moving)).toBeNull();
    // Nobody moves, or nobody's present release is known — nothing to compare.
    expect(platformWarning(module, need26, [])).toBeNull();
    expect(platformWarning({ releases: [need26] }, need26, moving)).toBeNull();
  });
});

describe('where a release stands', () => {
  it('current, on trial, rolled back, or only registered', () => {
    const onTrial = { ...tables, trial: { release_id: r2100.id, version: '2.10.0', stores: 2, since: '2026-11-28T09:00:00.000Z' } };
    expect(stateText(releaseState(tables, r293, []))).toBe('поточний');
    expect(stateText(releaseState(onTrial, r2100, []))).toMatch(/^на пробі у 2 магазинах з 28 лист/);
    expect(stateText(releaseState(tables, r2100, []))).toBeNull();
    // The release's latest act decides: rolled back, then tried again → not «відкочено».
    const back = rollout({ release_id: r280.id, version: '2.8.0', kind: 'rollback' });
    expect(stateText(releaseState(tables, r280, [back]))).toBe('відкочено');
    expect(stateText(releaseState(tables, r280, [rollout({ release_id: r280.id, version: '2.8.0' }), back]))).toBeNull();
  });

  it('knows an older release from the current one', () => {
    expect(isOlderThanCurrent(tables, r280)).toBe(true);
    expect(isOlderThanCurrent(tables, r2100)).toBe(false);
    expect(isOlderThanCurrent({ current: null }, r280)).toBe(false);
  });
});

describe('a rollback', () => {
  const acts = [
    rollout({
      release_id: r2100.id,
      version: '2.10.0',
      kind: 'all',
      made_current: true,
      previous_version: '2.9.3',
      stores: [moved(1, 'Шабля', '2.9.3', '2.10.0'), moved(7, 'Кава', '2.8.0', '2.10.0'), moved(8, 'Бар', '2.9.3', '2.10.0', { outcome: 'failed', error: 'x' })],
    }),
    rollout({ release_id: r2100.id, version: '2.10.0', stores: [moved(2, 'Sun City', '2.9.3', '2.10.0'), moved(1, 'Шабля', '2.8.0', '2.10.0')] }),
    rollout({ release_id: r293.id, version: '2.9.3', kind: 'all', reverted_at: '2026-11-20T10:00:00.000Z', stores: [moved(1, 'Шабля', '2.8.0', '2.9.3')] }),
    rollout({ release_id: r280.id, version: '2.8.0', kind: 'rollback', stores: [moved(1, 'Шабля', '2.9.3', '2.8.0')] }),
  ];

  it('is offered for a release with acts nobody undid — each store once, by its latest act', () => {
    const targets = revertable(acts);
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ release_id: r2100.id, version: '2.10.0', made_current: true, previous_version: '2.9.3' });
    expect(targets[0].stores.map((s) => [s.name, s.from_version])).toEqual([
      ['Шабля', '2.9.3'],
      ['Кава', '2.8.0'],
      ['Sun City', '2.9.3'],
    ]);
  });

  it('says what goes back where, and that the previous release becomes current again — only while this one still is', () => {
    const [target] = revertable(acts);
    const whileCurrent = revertSummary(target, { current: r2100 });
    expect(whileCurrent).toContain('3 магазини повернуться на те, що було до розкочування (2 → 2.9.3, 1 → 2.8.0).');
    expect(whileCurrent).toContain('Поточним релізом знову стане 2.9.3.');
    expect(whileCurrent).toContain('Закріплений теж — доки закріплення не знімуть; тоді «Відкотити» поверне і його.');
    expect(revertSummary(target, { current: r293 })).not.toContain('Поточним релізом');

    const single = revertable([rollout({ release_id: r2100.id, version: '2.10.0', stores: [moved(2, 'Sun City', null, '2.10.0')] })])[0];
    expect(revertSummary(single, { current: r293 })).toContain('1 магазин повернеться на те, що було до розкочування (1 → свою адресу).');
    const nobody = revertable([rollout({ release_id: r2100.id, version: '2.10.0', kind: 'all', made_current: true, previous_version: '2.9.3' })])[0];
    expect(revertSummary(nobody, { current: r2100 })).toMatch(/^Жоден магазин це розкочування не рухало\. Поточним релізом знову стане 2\.9\.3\./);
  });

  it('says the card goes back when the rollout replaced it, and what the rollback did to it after', () => {
    const replaced = revertable([
      rollout({ release_id: r2100.id, version: '2.10.0', kind: 'all', made_current: true, previous_version: '2.9.3', card_replaced: true }),
    ])[0];
    expect(replaced.card_replaced).toBe(true);
    expect(revertSummary(replaced, { current: r2100 })).toContain('Картка модуля повернеться такою, якою була до розкочування');
    // Not current any more: the rollback leaves the current release, and the card, alone.
    expect(revertSummary(replaced, { current: r293 })).not.toContain('Картка модуля');
    const [kept] = revertable(acts);
    expect(revertSummary(kept, { current: r2100 })).not.toContain('Картка модуля');

    expect(revertCardText('restored')).toBe('Картка модуля знову така, як до розкочування.');
    expect(revertCardText('kept')).toMatch(/^Картку модуля відтоді змінили/);
    expect(revertCardText(null)).toBeNull();
    expect(revertCardText(undefined)).toBeNull();
  });

  it('says that nothing will be current when the rollout made the module’s first current release', () => {
    const first = revertable([
      rollout({ release_id: r2100.id, version: '2.10.0', kind: 'all', made_current: true, previous_version: null, stores: [moved(1, 'Шабля', '2.9.3', '2.10.0')] }),
    ])[0];
    expect(revertSummary(first, { current: r2100 })).toContain('Поточного релізу до розкочування не було');
    expect(revertSummary(first, { current: r2100 })).not.toContain('Поточним релізом знову стане');
  });

  it('counts only the stores still waiting: one an earlier rollback settled is not offered again', () => {
    const partly = [
      rollout({
        release_id: r2100.id,
        version: '2.10.0',
        kind: 'all',
        stores: [
          moved(1, 'Шабля', '2.9.3', '2.10.0', { reverted_at: '2026-11-29T10:00:00.000Z' }),
          moved(3, 'Пульчинелла', '2.8.0', '2.10.0', { reverted_at: null }),
        ],
      }),
    ];
    const [target] = revertable(partly);
    expect(target.stores.map((s) => s.name)).toEqual(['Пульчинелла']);
    expect(revertSummary(target, { current: r293 })).toContain('1 магазин повернеться на те, що було до розкочування (1 → 2.8.0).');
  });
});

describe('the words', () => {
  it('counts stores in Ukrainian', () => {
    expect([1, 2, 5, 11, 21, 22, 112].map(storesCount)).toEqual([
      '1 магазин',
      '2 магазини',
      '5 магазинів',
      '11 магазинів',
      '21 магазин',
      '22 магазини',
      '112 магазинів',
    ]);
    expect([1, 3, 11, 21].map(inStores)).toEqual(['в 1 магазині', 'у 3 магазинах', 'у 11 магазинах', 'в 21 магазині']);
  });

  it('compares the typed name without its case and outer spaces', () => {
    expect(nameMatches('  столи ', 'Столи')).toBe(true);
    expect(nameMatches('tables', 'Столи')).toBe(false);
    expect(nameMatches('', 'Столи')).toBe(false);
  });

  it('reads an act and a report as lines', () => {
    expect(actCounts(rollout({ release_id: 1, version: '1.0.0' }))).toBe('магазини не рухалися');
    expect(actCounts({ stores: [moved(1, 'А', '1', '2'), moved(2, 'Б', '1', '2', { outcome: 'failed' })] })).toBe('оновлено 1 · не вдалося 1');
    expect(
      reportLines({
        updated: [{ id: 1, slug: 'a', name: 'Шабля', from_version: '2.9.3', to_version: '2.10.0' }],
        skipped: [
          { id: 2, slug: 'b', name: 'Кава', reason: 'pinned', text: 'версію закріплено' },
          { id: 3, slug: 'c', name: 'Бар', reason: 'pinned', text: 'версію закріплено' },
          { id: 4, slug: 'd', name: 'Дев', reason: 'own', text: 'своя адреса модуля' },
        ],
        failed: [{ id: 5, slug: 'e', name: 'Сад', error: 'entry rejected' }],
      })
    ).toEqual([
      { tone: 'danger', text: 'Не вдалося: Сад — entry rejected' },
      { tone: 'ok', text: 'Оновлено 1 магазин: Шабля' },
      { tone: 'warn', text: 'Пропущено (версію закріплено): Кава, Бар' },
      { tone: 'warn', text: 'Пропущено (своя адреса модуля): Дев' },
    ]);
    expect(reportLines({ updated: [], skipped: [], failed: [] })).toEqual([{ tone: 'ok', text: 'Жоден магазин не оновлено.' }]);
  });
});
