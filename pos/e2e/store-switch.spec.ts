// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The store switcher of a store group's owner (TechDocs/POS_STORE_GROUPS.md,
// СК2): the cabinet's header lists «Мої заклади», a tap moves the session and
// reloads on the same section, and another tab of the same browser is told —
// and refused by the server — instead of writing into the wrong store.

import { expect, test, type BrowserContext, type Route } from '@playwright/test';
import { CLOTHING_VERTICAL, ALL_MODULES, loginAsOwner, mockPosApi } from './helpers';

const STORES = {
  1: { id: 1, name: 'Кафе в парку', slug: 'demo' },
  2: { id: 2, name: 'Кухня', slug: 'kitchen' },
} as const;

/**
 * A server with one session per store: the owner's login lands in store 1,
 * `/auth/switch` moves it, and `/me` answers 409 `store_switched` to a tab that
 * says it started with the other store — what the real `ensurePosAuth` does.
 */
async function mockGroupServer(context: BrowserContext) {
  await mockPosApi(context);
  let current: 1 | 2 = 1;
  const switches: number[] = [];
  const authFor = (id: 1 | 2) => ({
    token: `tok-${id}`,
    expires_at: '2099-01-01T00:00:00.000Z',
    staff: { id: 10 + id, display_name: 'Олена', role: 'owner' },
    store: {
      ...STORES[id],
      currency: 'UAH',
      auto_print_receipt: false,
      vertical: CLOTHING_VERTICAL,
      enabled_modules: ALL_MODULES,
      module_remotes: {},
      fiscal: { enabled: false, provider: null },
    },
    store_group: {
      id: 3,
      name: 'Пульчинелла',
      stores: [
        { ...STORES[1], vertical: 'cafe' },
        { ...STORES[2], vertical: 'cafe' },
      ],
    },
  });
  const refusedTab = (route: Route) => {
    const said = route.request().headers()['x-pos-store'];
    return said !== undefined && said !== String(current);
  };

  await context.route('**/api/pos/auth/owner/login', async (route) => {
    current = 1;
    await route.fulfill({ json: authFor(1) });
  });
  await context.route('**/api/pos/me', async (route) => {
    if (refusedTab(route)) {
      await route.fulfill({
        status: 409,
        json: { error: 'Цю вкладку відкрито для іншого магазину — оновіть сторінку.', code: 'store_switched' },
      });
      return;
    }
    await route.fulfill({ json: authFor(current) });
  });
  await context.route('**/api/pos/auth/switch', async (route) => {
    const { store_id } = route.request().postDataJSON() as { store_id: 1 | 2 };
    switches.push(store_id);
    current = store_id;
    await route.fulfill({ json: authFor(store_id) });
  });
  return { switches };
}

test('the owner switches store from the cabinet header and lands on the same section', async ({ context, page }) => {
  const server = await mockGroupServer(context);
  await loginAsOwner(page);
  await page.goto('/admin/products');
  await expect(page.getByRole('heading', { name: 'Кафе в парку' })).toBeVisible();

  await page.getByTestId('store-switcher').click();
  const list = page.getByRole('listbox', { name: 'Мої заклади' });
  await expect(list).toBeVisible();
  await expect(page.getByTestId('store-switcher-1')).toHaveAttribute('aria-selected', 'true');

  await page.getByTestId('store-switcher-2').click();
  await page.waitForURL(/\/admin\/products$/);
  await expect(page.getByRole('heading', { name: 'Кухня' })).toBeVisible();
  expect(server.switches).toEqual([2]);
  expect(await page.evaluate(() => localStorage.getItem('pos_last_store_slug'))).toBe('kitchen');
});

test('another tab is told, and refused, instead of writing into the other store', async ({ context, page }) => {
  await mockGroupServer(context);
  await loginAsOwner(page);
  const other = await context.newPage();
  await other.goto('/admin');
  await expect(other.getByRole('heading', { name: 'Кафе в парку' })).toBeVisible();

  await page.getByTestId('store-switcher').click();
  await page.getByTestId('store-switcher-2').click();
  await expect(page.getByRole('heading', { name: 'Кухня' })).toBeVisible();

  // The other tab heard the shared login change before it tried anything.
  const banner = other.getByTestId('store-switched-banner');
  await expect(banner).toContainText('Ця вкладка — «Кафе в парку». В іншій вкладці ви перейшли в «Кухня».');

  // And the server refuses it: it still says it started with store 1.
  const refused = await other.evaluate(async () => {
    const res = await fetch('/api/pos/me', {
      headers: { authorization: `Bearer ${localStorage.getItem('pos_token')}`, 'x-pos-store': '1' },
    });
    return res.status;
  });
  expect(refused).toBe(409);

  await other.getByRole('button', { name: 'Оновити' }).click();
  await expect(other.getByRole('heading', { name: 'Кухня' })).toBeVisible();
  await expect(other.getByTestId('store-switched-banner')).toHaveCount(0);
});
