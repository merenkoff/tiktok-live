// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { ALL_MODULES, CLOTHING_VERTICAL, loginAsOwner, mockPosApi } from './helpers';
import { hasPrivateModule } from './_private';

// `online-pay` is an online-only private module (POS_OPENCORE.md §8.1); run
// this spec only where its source is present.
test.skip(() => !hasPrivateModule('online-pay'), 'online-pay: private module (POS_OPENCORE §5)');

/**
 * «Оплата карткою на сайті» end to end in the web shell
 * (TechDocs/POS_ONLINE_PAYMENT.md §17.3): the REAL signed `online-pay` bundle
 * served from a fake CDN, the owner of a shop with the online store —
 *
 *   the sidebar's «Оплата карткою» → keys saved → checked → switched on,
 *   the test link, and the MCC chosen from the server's appendix 1.
 *
 * The server is mocked: what is held is that the module draws in the host's
 * cabinet, sends each block's own field and draws the server's answers.
 */

const CDN = 'https://cdn.e2e.test/online-pay';
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist-remotes/online-pay');

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.sig': 'text/plain',
};

const ONLINE_PAY_REMOTE = {
  url: `${CDN}/remote-entry.js`,
  title: 'Оплата карткою на сайті',
  routePath: '/online-pay',
  icon: 'CreditCard',
  nav: [{ label: 'Оплата карткою', location: 'admin-sidebar', order: 45, icon: 'CreditCard' }],
};

const LIST = {
  act: 'додаток 1 до Порядку № 1751',
  edition_of: '2026-11-13',
  read_on: '2026-12-28',
  source_url: 'https://zakon.rada.gov.ua/laws/show/1751-2001-%D0%BF',
  codes: [
    { mcc: '5641', title: 'Дитячий одяг' },
    { mcc: '5651', title: 'Сімейний одяг' },
  ],
};

const EMPTY = {
  provider: 'liqpay',
  title: 'LiqPay',
  enabled: false,
  secrets_set: false,
  public_key: null,
  testing: false,
  test_token: null,
  checked_at: null,
  receipt_at: 'payment',
  programs: {},
  child_card_list: LIST,
  blocked: null,
  ready: false,
};

async function serveBuiltRemote(page: Page) {
  await page.route(`${CDN}/**`, async (route) => {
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

test('the owner saves the keys, checks them, switches card payment on and notes the MCC', async ({ page }) => {
  await serveBuiltRemote(page);
  await mockPosApi(page, ALL_MODULES, { moduleRemotes: { 'online-pay': ONLINE_PAY_REMOTE } });
  const auth = {
    token: 'e2e-token',
    expires_at: '2099-01-01T00:00:00.000Z',
    staff: { id: 1, display_name: 'Олена', role: 'owner' },
    store: {
      id: 1,
      name: 'Дитячий одяг',
      slug: 'kids',
      currency: 'UAH',
      auto_print_receipt: false,
      vertical: CLOTHING_VERTICAL,
      enabled_modules: ALL_MODULES,
      module_remotes: { 'online-pay': ONLINE_PAY_REMOTE },
      fiscal: { enabled: false, provider: null },
    },
  };
  let state: Record<string, unknown> = { ...EMPTY };
  const writes: Array<{ method: string; path: string; body: unknown }> = [];
  await page.route('**/api/pos/auth/owner/login', (route) => route.fulfill({ json: auth }));
  await page.route('**/api/pos/me', (route) => route.fulfill({ json: auth }));
  await page.route('**/api/pos/online-pay/settings**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'GET') return route.fulfill({ json: state });
    const body = req.postDataJSON() as Record<string, unknown>;
    writes.push({ method: req.method(), path: url.pathname, body });
    if (url.pathname.endsWith('/check')) {
      state = { ...state, checked_at: '2026-12-28T10:00:00.000Z' };
    } else if ('public_key' in body) {
      state = { ...state, secrets_set: true, public_key: 'sandbox_i…01', testing: true, test_token: 'T'.repeat(24), checked_at: null, enabled: false };
    } else if ('enabled' in body) {
      state = { ...state, enabled: body.enabled, ready: body.enabled === true };
    } else if ('programs' in body) {
      state = { ...state, programs: body.programs };
    }
    return route.fulfill({ json: state });
  });
  await loginAsOwner(page);
  // The first login only records the store's module list; it applies on the next boot.
  await page.reload();
  await page.waitForURL(/\/admin$/);

  await page.getByRole('link', { name: 'Оплата карткою' }).click();
  await expect(page).toHaveURL(/\/admin\/online-pay$/);
  await expect(page.getByTestId('online-pay-summary')).toContainText('немає ключів LiqPay');

  await page.getByLabel('Публічний ключ (public_key)').fill('sandbox_i01');
  await page.getByLabel('Приватний ключ (private_key)').fill('sandbox_p01');
  await page.getByRole('button', { name: 'Зберегти ключі' }).click();
  await expect(page.getByTestId('online-pay-keys')).toContainText('Тестові ключі');
  await page.getByRole('button', { name: 'Перевірити ключі' }).click();
  await expect(page.getByTestId('online-pay-keys')).toContainText('LiqPay прийняв їх');

  const block = page.getByTestId('online-pay-switch');
  await block.getByRole('checkbox').check();
  await block.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByTestId('online-pay-summary')).toContainText('тестове посилання');
  await expect(page.getByTestId('online-pay-test-link')).toContainText(`https://shop.the-live.shop/kids/?pay_test=${'T'.repeat(24)}`);

  const cards = page.getByTestId('online-pay-child-cards');
  await cards.getByLabel('MCC магазину — як у кабінеті банку').selectOption('5641');
  await cards.getByLabel('Коли перевірили в банку').fill('2026-12-20');
  await cards.getByLabel('Приймаємо картки дитячих виплат').check();
  await cards.getByRole('button', { name: 'Зберегти' }).click();
  await expect(cards.getByText('Збережено.')).toBeVisible();

  expect(writes.map((w) => w.body)).toEqual([
    { public_key: 'sandbox_i01', private_key: 'sandbox_p01' },
    {},
    { enabled: true },
    { programs: { mcc: '5641', mcc_checked_on: '2026-12-20', child_cards: true } },
  ]);
});
