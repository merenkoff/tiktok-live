// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { ALL_MODULES, CLOTHING_VERTICAL, loginAsOwner, mockPosApi } from './helpers';
import { hasPrivateModule } from './_private';

// `store-group` is an online-only private module (POS_OPENCORE.md §8.1); run
// this spec only where its source is present.
test.skip(() => !hasPrivateModule('store-group'), 'store-group: private module (POS_OPENCORE §5)');

/**
 * The group's day end to end in the web shell (TechDocs/POS_STORE_GROUPS.md,
 * СК3): the REAL signed `store-group` bundle served from a fake CDN, the owner
 * of a café and its kitchen —
 *
 *   «Сьогодні» → the group's panel → «Усі заклади» → a row per store
 *
 * What it holds: the module's panel lights up in the host's `analytics.Panels`
 * slot, its menu row says «Усі заклади» for a group of cafés (Д6), the switcher
 * ends with the same link, and with the CDN down the dashboard is exactly what
 * it was.
 */

const CDN = 'https://cdn.e2e.test/store-group';
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist-remotes/store-group');

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.sig': 'text/plain',
};

const STORE_GROUP_REMOTE = {
  url: `${CDN}/remote-entry.js`,
  title: 'Усі магазини',
  routePath: '/stores',
  icon: 'Store',
  nav: [{ label: 'Усі магазини', location: 'admin-sidebar', order: 11, icon: 'Store' }],
};

const STORES = [
  { id: 1, name: 'Кафе в парку', slug: 'demo', vertical: 'cafe' },
  { id: 2, name: 'Кухня', slug: 'kitchen', vertical: 'cafe' },
];

function day(over: Record<string, unknown>) {
  return {
    from: '2026-12-02',
    to: '2026-12-02',
    sales_count: 0,
    gross_cents: 0,
    refunded_cents: 0,
    net_cents: 0,
    avg_check_cents: 0,
    rounding_cents: 0,
    refund_rounding_cents: 0,
    top_items: [],
    payments: [],
    daily: [],
    ...over,
  };
}

const SUMMARY = {
  group: { id: 3, name: 'Пульчинелла' },
  from: null,
  to: null,
  mixed_currency: false,
  totals: {
    currency: 'UAH',
    sales_count: 3,
    gross_cents: 1_800_000,
    refunded_cents: 0,
    net_cents: 1_800_000,
    avg_check_cents: 600_000,
    rounding_cents: 0,
    refund_rounding_cents: 0,
    payments: [
      { method: 'cash', amount_cents: 1_300_000, unconfirmed_cents: 0 },
      { method: 'card', amount_cents: 500_000, unconfirmed_cents: 0 },
    ],
    daily: [{ date: '2026-12-02', gross_cents: 1_800_000, refunded_cents: 0, net_cents: 1_800_000, sales_count: 3 }],
  },
  stores: [
    {
      ...STORES[0],
      currency: 'UAH',
      timezone: 'Europe/Kyiv',
      current: true,
      summary: day({ sales_count: 1, gross_cents: 1_000_000, net_cents: 1_000_000, avg_check_cents: 1_000_000 }),
    },
    {
      ...STORES[1],
      currency: 'UAH',
      timezone: 'Europe/Kyiv',
      current: false,
      summary: day({ sales_count: 2, gross_cents: 800_000, net_cents: 800_000, avg_check_cents: 400_000 }),
    },
  ],
};

async function serveBuiltRemote(page: Page, { down = false } = {}) {
  await page.route(`${CDN}/**`, async (route) => {
    if (down) return route.fulfill({ status: 404, body: 'not found' });
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    try {
      const body = readFileSync(path.join(DIST, name));
      await route.fulfill({
        body,
        contentType: CONTENT_TYPES[path.extname(name)] ?? 'application/octet-stream',
        headers: { 'access-control-allow-origin': '*' },
      });
    } catch {
      await route.fulfill({ status: 404, body: 'not found' });
    }
  });
}

/** The owner of a café and its kitchen, signed in to the café, with the group's day connected there. */
async function signIn(page: Page, { down = false } = {}) {
  await serveBuiltRemote(page, { down });
  await mockPosApi(page, ALL_MODULES, { moduleRemotes: { 'store-group': STORE_GROUP_REMOTE } });
  const auth = {
    token: 'e2e-token',
    expires_at: '2099-01-01T00:00:00.000Z',
    staff: { id: 1, display_name: 'Олена', role: 'owner' },
    store: {
      ...STORES[0],
      currency: 'UAH',
      auto_print_receipt: false,
      vertical: CLOTHING_VERTICAL,
      enabled_modules: ALL_MODULES,
      module_remotes: { 'store-group': STORE_GROUP_REMOTE },
      fiscal: { enabled: false, provider: null },
    },
    store_group: { id: 3, name: 'Пульчинелла', stores: STORES },
  };
  // Registered after the helper's catch-all, so these answer first.
  await page.route('**/api/pos/auth/owner/login', (route) => route.fulfill({ json: auth }));
  await page.route('**/api/pos/me', (route) => route.fulfill({ json: auth }));
  await page.route(/\/api\/pos\/store-group\/summary(\?.*)?$/, (route) => route.fulfill({ json: SUMMARY }));
  await loginAsOwner(page);
  // The first login only records the store's module list; it applies on the next boot.
  await page.reload();
  await page.waitForURL(/\/admin$/);
}

test('«Сьогодні» carries the group’s day, and «Усі заклади» shows every store', async ({ page }) => {
  await signIn(page);

  const panel = page.getByTestId('store-group-panel');
  await expect(panel.getByRole('heading', { name: 'Усі заклади' })).toBeVisible();
  await expect(page.getByTestId('group-panel-gross')).toContainText('18');
  await expect(page.getByTestId('group-panel-store-1')).toContainText('ви тут');
  await expect(page.getByTestId('group-panel-store-2')).toContainText('2 чеки');

  // The menu row is the group's words, right under «Сьогодні».
  await expect(page.getByRole('link', { name: 'Усі заклади' })).toBeVisible();

  await panel.getByRole('link', { name: 'Докладно' }).click();
  await page.waitForURL(/\/admin\/stores$/);
  await expect(page.getByTestId('group-avg')).toContainText('6');
  await expect(page.getByTestId('group-store-2')).toContainText('2 чеки');
  await expect(page.getByRole('button', { name: 'Перейти' })).toBeVisible();

  // The switcher ends with the same page.
  await page.getByTestId('store-switcher').click();
  await expect(page.getByTestId('store-switcher-all')).toHaveText('Усі заклади');
});

test('with the module CDN down «Сьогодні» is what it was, and nothing points at the group’s day', async ({ page }) => {
  await signIn(page, { down: true });
  await expect(page.getByTestId('dashboard-stats')).toBeVisible();
  await expect(page.getByTestId('store-group-panel')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Усі заклади' })).toHaveCount(0);
});

test('«Меню з іншого закладу»: the cards of the other store, a preview, and the apply', async ({ page }) => {
  await signIn(page);
  const sent: Array<{ path: string; body: unknown }> = [];
  await page.route('**/api/pos/store-group/menu/sources', (route) =>
    route.fulfill({ json: { stores: [{ id: 2, name: 'Кухня', vertical: 'cafe', same_vertical: true, products: 2 }] } })
  );
  await page.route('**/api/pos/store-group/menu/sources/2/products', (route) =>
    route.fulfill({
      json: {
        store: { id: 2, name: 'Кухня' },
        products: [
          {
            id: 11,
            name: 'Маргарита',
            kind: 'composite',
            stock_mode: 'derived',
            sellable: true,
            image_url: null,
            tags: ['Піца'],
            variants: 2,
            price_min_cents: 20_000,
            price_max_cents: 30_000,
            has_recipe: true,
            copied_to: null,
            refused: null,
          },
        ],
      },
    })
  );
  const answer = (mode: 'preview' | 'apply') => ({
    mode,
    source: { id: 2, name: 'Кухня' },
    prices: false,
    products: [
      {
        source_id: 11,
        name: 'Маргарита',
        status: 'create',
        target: mode === 'apply' ? { id: 501, name: 'Маргарита' } : null,
        matched_by: null,
        reason: null,
        notes: ['Складник «Тісто» скопійовано окремою карткою (не продається на касі)'],
        changes: [],
      },
    ],
    counts: { create: 1, update: 0, skip: 0, refuse: 0 },
    ingredients: ['Тісто'],
    tags: [],
    groups: [],
  });
  for (const mode of ['preview', 'apply'] as const) {
    await page.route(`**/api/pos/store-group/menu/sources/2/${mode}`, async (route) => {
      sent.push({ path: mode, body: route.request().postDataJSON() });
      await route.fulfill({ json: answer(mode) });
    });
  }

  await page.goto('/admin/stores/menu');
  await expect(page.getByTestId('copy-menu-page')).toBeVisible();
  await page.getByTestId('copy-pick-11').check();
  await page.getByRole('button', { name: /Переглянути 1 картка/ }).click();
  await expect(page.getByTestId('copy-counts')).toHaveText('1 нова');
  await expect(page.getByTestId('copy-row-11')).toContainText('Складник «Тісто» скопійовано');

  await page.getByTestId('copy-apply').click();
  await expect(page.getByTestId('copy-counts')).toHaveText('створено 1');
  expect(sent.map((s) => s.path)).toEqual(['preview', 'apply']);
  expect(sent[1].body).toEqual({ product_ids: [11], prices: false, links: {} });
});

test('«Працівники всіх закладів»: a store’s employee added to the kitchen, and two made one person', async ({ page }) => {
  await signIn(page);
  const sent: Array<{ method: string; path: string; body: unknown }> = [];
  const row = (staff_id: number, store_id: number) => ({ staff_id, store_id, role: 'seller', is_active: true, closed_sections: 0 });
  const view = (people: unknown[]) => ({
    group: { id: 3, name: 'Пульчинелла' },
    stores: STORES.map((s) => ({ id: s.id, name: s.name, vertical: s.vertical, marketer: true })),
    people,
  });
  const before = [
    { person_id: null, display_name: 'Оля', is_active: true, has_pin: true, rows: [row(11, 1)] },
    { person_id: null, display_name: 'Петро', is_active: true, has_pin: true, rows: [row(12, 1)] },
    { person_id: null, display_name: 'Петро', is_active: true, has_pin: true, rows: [row(22, 2)] },
  ];
  const olya = { person_id: 41, display_name: 'Оля', is_active: true, has_pin: true, rows: [row(11, 1), row(31, 2)] };
  const petro = { person_id: 42, display_name: 'Петро', is_active: true, has_pin: true, rows: [row(12, 1), row(22, 2)] };
  const both = STORES.map((s) => ({ id: s.id, name: s.name }));
  await page.route('**/api/pos/store-group/people', (route) => route.fulfill({ json: view(before) }));
  await page.route('**/api/pos/store-group/people/add-to-store', async (route) => {
    sent.push({ method: 'POST', path: 'add-to-store', body: route.request().postDataJSON() });
    await route.fulfill({ json: { ...view([olya, before[1], before[2]]), pin_stores: both, pin_changed: false } });
  });
  await page.route('**/api/pos/store-group/people/merge', async (route) => {
    sent.push({ method: 'POST', path: 'merge', body: route.request().postDataJSON() });
    await route.fulfill({ json: { ...view([olya, petro]), pin_stores: both } });
  });

  // The menu row is the group's words, beside «Співробітники».
  await page.getByRole('link', { name: 'Працівники всіх закладів' }).click();
  await page.waitForURL(/\/admin\/stores\/people$/);
  await expect(page.getByRole('heading', { name: 'Працівники всіх закладів' })).toBeVisible();

  await page.getByTestId('person-s11').getByRole('button', { name: 'Додати в магазин' }).click();
  await page.getByTestId('add-form-s11').getByLabel('PIN').fill('1234');
  await page.getByTestId('add-form-s11').getByRole('button', { name: 'Додати' }).click();
  await expect(page.getByTestId('people-notice')).toHaveText('Оля тепер працює в «Кухня» — з тим самим PIN.');
  await expect(page.getByTestId('person-p41')).toContainText('спільний PIN');

  await page.getByTestId('person-pick-s12').check();
  await page.getByTestId('person-pick-s22').check();
  await page.getByRole('button', { name: 'Це та сама людина' }).click();
  await page.getByLabel('PIN для всіх магазинів').fill('4321');
  await page.getByRole('button', { name: 'Обʼєднати' }).click();
  await expect(page.getByTestId('people-notice')).toContainText('Петро — тепер одна людина з одним PIN');
  await expect(page.getByTestId('person-p42')).toContainText('«Кухня»');

  expect(sent).toEqual([
    { method: 'POST', path: 'add-to-store', body: { staff_id: 11, store_id: 2, pin: '1234' } },
    { method: 'POST', path: 'merge', body: { staff_ids: [12, 22], pin: '4321', display_name: 'Петро' } },
  ]);
});

test('«Переміщення»: goods from the café to the kitchen, a line linked to the kitchen’s own, the move', async ({ page }) => {
  await signIn(page);
  const sent: Array<{ path: string; body: unknown }> = [];
  const target = { variant_id: 40, product_id: 400, name: 'Сир', label: 'брусок', unit: 'шт', price_per: 1, on_hand: 2 };
  const goods = {
    variant_id: 11,
    product_id: 110,
    name: 'Сир',
    label: 'брусок',
    unit: 'шт',
    price_per: 1,
    sku: null,
    barcode: null,
    on_hand: 10,
    reserved: 0,
    cost_milli: 5_000_000,
    target: null,
  };
  const line = (linked: boolean) => ({
    ...goods,
    quantity: 3,
    status: linked ? 'ok' : 'choose',
    matched_by: linked ? 'chosen' : null,
    target: linked ? target : null,
    suggested: linked ? null : { ...target, by: 'name' },
    reason: linked ? null : 'Оберіть: зв’язати з наявним товаром «Кухня» чи створити копію',
    notes: [],
  });
  const summary = {
    id: 3,
    status: 'posted',
    direction: 'out',
    from: { id: 1, name: 'Кафе в парку' },
    to: { id: 2, name: 'Кухня' },
    document: { id: 501, doc_number: 'ПМ-000001' },
    other_document: { id: 601, doc_number: 'ПМ-000001' },
    reversal: null,
    note: null,
    person_name: 'Олена',
    created_at: '2026-12-10T10:00:00.000Z',
    reversed_at: null,
    reversed_person_name: null,
    lines: 1,
    cost_cents: 15_000,
    unpriced_lines: 0,
  };
  let moved = false;
  await page.route(/\/api\/pos\/store-group\/transfers\?/, (route) =>
    route.fulfill({
      json: {
        stores: [{ id: 2, name: 'Кухня', vertical: 'cafe', same_vertical: true }],
        items: moved ? [summary] : [],
        total: moved ? 1 : 0,
      },
    })
  );
  await page.route(/\/api\/pos\/store-group\/transfers\/goods\?/, (route) => route.fulfill({ json: { items: [goods], more: false } }));
  await page.route('**/api/pos/store-group/transfers/preview', async (route) => {
    const body = route.request().postDataJSON() as { links: Record<string, unknown> };
    sent.push({ path: 'preview', body });
    const linked = body.links['11'] === 40;
    await route.fulfill({
      json: {
        mode: 'preview',
        from: { id: 1, name: 'Кафе в парку' },
        to: { id: 2, name: 'Кухня' },
        same_vertical: true,
        lines: [line(linked)],
        counts: { ok: linked ? 1 : 0, choose: linked ? 0 : 1, refuse: 0 },
        cost_cents: 15_000,
        unpriced_lines: 0,
      },
    });
  });
  await page.route('**/api/pos/store-group/transfers', async (route) => {
    sent.push({ path: 'apply', body: route.request().postDataJSON() });
    moved = true;
    await route.fulfill({ status: 201, json: { ...summary, items: [], replay: false } });
  });

  // The menu row sits under «Склад».
  await page.getByRole('link', { name: 'Переміщення' }).click();
  await page.waitForURL(/\/admin\/stores\/transfers\?to=2$/);
  await expect(page.getByTestId('goods-11')).toContainText('у «Кухня» такого ще немає');
  await page.getByTestId('goods-11').getByRole('button', { name: 'Додати' }).click();
  await page.getByLabel('Скільки: Сир · брусок').fill('3');
  await page.getByTestId('transfer-preview').click();
  await expect(page.getByTestId('transfer-line-11')).toContainText('Оберіть, куди');
  await expect(page.getByTestId('transfer-apply')).toBeDisabled();

  await page.getByRole('button', { name: 'Зв’язати з «Сир · брусок»' }).click();
  await expect(page.getByTestId('transfer-line-11')).toContainText('обрано вами');
  await page.getByTestId('transfer-apply').click();
  await expect(page.getByTestId('transfer-done')).toContainText('Переміщено в «Кухня»: 1 товар');
  await expect(page.getByTestId('transfer-3')).toContainText('У «Кухня»');

  expect(sent.map((s) => s.path)).toEqual(['preview', 'preview', 'apply']);
  expect(sent[2].body).toMatchObject({ to_store_id: 2, lines: [{ variant_id: 11, quantity: 3 }], links: { 11: 40 }, note: null });
  expect(typeof (sent[2].body as { client_uuid?: unknown }).client_uuid).toBe('string');
});
