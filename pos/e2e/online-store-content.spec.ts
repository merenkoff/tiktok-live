// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { ALL_MODULES, loginAsOwner, mockPosApi } from './helpers';
import { hasPrivateModule } from './_private';

test.skip(() => !hasPrivateModule('online-store'), 'online-store: private module (POS_OPENCORE §5)');

const cdn = 'https://cdn.e2e.test/online-store';
const dist = fileURLToPath(new URL('../dist-remotes/online-store/', import.meta.url));
const remote = {
  url: cdn + '/remote-entry.js',
  title: 'Інтернет-магазин',
  routePath: '/online-orders',
  nav: [{ label: 'Інтернет-магазин', location: 'admin-sidebar', order: 44, to: '/admin/online-store' }],
};

function shop() {
  const settings = {
    enabled: false,
    storefront_supported: true,
    title: null,
    store_code: 'demo',
    texts: {},
    delivery_methods: ['np_warehouse'],
    payment_methods: ['cod_np'],
    hold_minutes: 120,
  };
  const state = { version: 0, timezone: 'Europe/Kyiv', storefront: {} as Record<string, unknown> };
  const log: Array<{ version: number; changes: Record<string, unknown> }> = [];
  const controls = { failRead: false, failWrite: false, reads: 0, settingsWrites: 0 };
  async function open(page: Page, login = true) {
    await mockPosApi(page, ALL_MODULES, { moduleRemotes: { 'online-store': remote } });
    await page.route(cdn + '/**', (route) => {
      const file = path.basename(new URL(route.request().url()).pathname);
      const types: Record<string, string> = {
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
      };
      return route.fulfill({
        body: readFileSync(path.join(dist, file)),
        contentType: types[path.extname(file)] ?? 'text/plain',
        headers: { 'access-control-allow-origin': '*' },
      });
    });
    await page.route('**/api/pos/store/profile', (route) =>
      route.fulfill({ json: { available: true, tiktok: 'demo_shop' } })
    );
    await page.route('**/api/pos/online-store/settings', (route) => {
      if (route.request().method() === 'PATCH') {
        controls.settingsWrites++;
        Object.assign(settings, route.request().postDataJSON());
      }
      return route.fulfill({ json: settings });
    });
    await page.route('**/api/pos/online-store/storefront', (route) => {
      if (route.request().method() === 'GET') {
        controls.reads++;
        if (controls.failRead) return route.fulfill({ status: 503, json: {} });
      } else {
        const patch = route.request().postDataJSON();
        log.push(patch);
        if (controls.failWrite) return route.fulfill({ status: 400, json: { error: 'Перевірте вміст вітрини' } });
        if (patch.version !== state.version) {
          return route.fulfill({ status: 409, json: { code: 'storefront_changed', current: state } });
        }
        for (const [key, value] of Object.entries(patch.changes)) {
          if (value === null) delete state.storefront[key];
          else state.storefront[key] = value;
        }
        state.version++;
      }
      return route.fulfill({ json: state });
    });
    if (login) await loginAsOwner(page);
    await page.goto('/admin/online-store');
    await expect(page.getByLabel('Сайт приймає замовлення')).toBeVisible();
  }
  return { settings, controls, log, state, open };
}

const save = (page: Page) => page.getByRole('button', { name: 'Зберегти', exact: true });
const expand = (page: Page, text: string) => page.locator('summary').filter({ hasText: text }).click();
const announcement = (page: Page) => page.getByLabel('Текст оголошення');

test('old API leaves the existing settings alone', async ({ page }) => {
  const api = shop();
  api.settings.storefront_supported = false;
  await api.open(page);
  await page.getByLabel('Сайт приймає замовлення').check();
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  expect(api.controls.reads).toBe(0);
  await expect(page.getByText('Вміст вітрини', { exact: true })).toHaveCount(0);
});

for (const width of [390, 1280]) {
  test.describe('signed online-store at ' + width, () => {
    test.use({ viewport: { width, height: 844 } });
    test('retry, preview, cancel leaving, partial failure, midnight and clearing', async ({ page }) => {
      const api = shop();
      api.controls.failRead = true;
      await page.clock.setFixedTime(new Date('2026-07-01T20:59:59Z'));
      await api.open(page);
      await expect(page.getByText('Не вдалося прочитати вміст вітрини.')).toBeVisible();
      api.controls.failRead = false;
      await page.getByRole('button', { name: 'Повторити', exact: true }).click();
      await expand(page, 'Оголошення');
      await announcement(page).fill('Новинки щоп’ятниці');
      await expand(page, 'Попередній перегляд');
      await expect(page.getByText('Новинки щоп’ятниці', { exact: true })).toBeVisible();
      await page.getByRole('link', { name: '«Доставка»' }).click();
      await page.getByRole('button', { name: 'Залишитися' }).click();
      await expect(announcement(page)).toHaveValue('Новинки щоп’ятниці');
      await page.getByLabel('Сайт приймає замовлення').check();
      api.controls.failWrite = true;
      await save(page).click();
      await expect(page.getByTestId('online-store-save-bar')).toContainText('Не збережено: вміст вітрини');
      api.controls.failWrite = false;
      await expand(page, 'Ефіри');
      await page.getByLabel('Резервний нік 1').fill('@second');
      await page.getByLabel('Куди веде кнопка ефіру').selectOption('second');
      await page.getByLabel('Ефір · Понеділок').check();
      await page.getByLabel('Час · Понеділок').fill('18:30');
      const cancel = page.getByLabel(/Сьогодні ефіру/);
      await cancel.check();
      await save(page).click();
      await expect(save(page)).toBeDisabled();
      expect(api.controls.settingsWrites).toBe(1);
      expect(api.state.storefront.live).toEqual({
        selected: 'second',
        backups: ['second'],
        weekly: [{ day: 1, time: '18:30' }],
        cancelled_on: '2026-07-01',
      });
      await page.clock.setFixedTime(new Date('2026-07-01T21:00:01Z'));
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(cancel).not.toBeChecked();
      await expect(save(page)).toBeDisabled();
      await page
        .locator('details')
        .filter({ has: announcement(page) })
        .getByText('Прибрати')
        .click();
      await save(page).click();
      await expect(save(page)).toBeDisabled();
      expect(api.log.at(-1)).toEqual({ version: 1, changes: { announcement: null } });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });

    test('two tabs reconcile only edited sections', async ({ page, context }) => {
      const api = shop();
      await api.open(page);
      const other = await context.newPage();
      await api.open(other, false);
      for (const tab of [page, other]) await expand(tab, 'Оголошення');
      await announcement(page).fill('Варіант А');
      await expand(page, 'Відправлення');
      await page.getByLabel('Відправлення · Середа').check();
      await announcement(other).fill('Варіант Б');
      await save(page).click();
      await expect(save(page)).toBeDisabled();
      await save(other).click();
      const compare = other.locator('[data-compare]');
      await expect(compare).toContainText('Варіант А');
      await expect(compare).toContainText('Варіант Б');
      await compare.getByText('Залишити мої зміни').click();
      expect(api.log).toHaveLength(2);
      await save(other).click();
      await expect(save(other)).toBeDisabled();
      expect(api.log[2]).toEqual({ version: 1, changes: { announcement: 'Варіант Б' } });
      expect(api.state.storefront.dispatch_days).toEqual([3]);
    });
  });
}
