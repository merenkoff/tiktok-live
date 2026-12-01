import { expect, test, type Page, type Route } from '@playwright/test';
import { catalog, mockPosApi } from './helpers';

/**
 * The till on a phone (TechDocs/grocery/G5A_PHONE_WRITES.md, А1, А5): the
 * `/tablet/` entry at an iPhone's width, selling online on a market's mobile
 * data. What this spec holds is that a sale whose answer was lost is never
 * rung twice: the next tap sends the SAME key, whatever happened between —
 * a tap without a network included — and a cart changed after «no answer»
 * is told the earlier sale may have gone through.
 *
 * The service worker is blocked here: it is the tablet spec's business, and a
 * POST from a page it controls is one Playwright's routes cannot answer.
 */
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

function saleDetail(id: number) {
  return {
    id,
    receipt_number: `R-0000${id}`,
    status: 'completed',
    subtotal_cents: catalog[0].price_cents,
    total_cents: catalog[0].price_cents,
    cart_discount_cents: 0,
    refunded_cents: 0,
    staff_name: 'Ігор',
    created_at: new Date().toISOString(),
    items: [
      {
        id: 1,
        variant_id: catalog[0].variant_id,
        product_name: catalog[0].product_name,
        variant_label: catalog[0].label,
        unit: 'шт',
        quantity: 1,
        unit_price_cents: catalog[0].price_cents,
        line_total_cents: catalog[0].price_cents,
        refunded_quantity: 0,
      },
    ],
    payments: [{ id: 1, method: 'cash', amount_cents: catalog[0].price_cents }],
    refunds: [],
    fiscal_status: 'none',
  };
}

/**
 * `POST /sales/complete` whose first `drops` attempts reach the «server» and
 * lose their answer — the request is recorded, the connection fails — and
 * whose next one answers with the sale.
 */
async function salesThatDrop(page: Page, drops: number) {
  const sent: Array<Record<string, unknown>> = [];
  await page.route('**/api/pos/sales/complete', async (route: Route) => {
    sent.push(route.request().postDataJSON());
    if (sent.length <= drops) {
      await route.abort('failed');
      return;
    }
    await route.fulfill({ status: 201, json: saleDetail(7) });
  });
  return sent;
}

async function signInOnPhone(page: Page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('pos_last_store_slug')) localStorage.setItem('pos_last_store_slug', 'demo');
  });
  await page.goto('/tablet/');
  await expect(page).toHaveURL(/\/tablet\/login$/);
  await page.getByLabel('PIN').fill('1234');
  await page.getByRole('button', { name: 'Увійти' }).click();
  await page.waitForURL(/\/tablet\/register$/);
}

async function payCash(page: Page) {
  // A phone shows the cart as a bar whose «Сплатити» opens the payment straight away.
  await page.getByRole('button', { name: 'Сплатити' }).click();
  const dialog = page.getByRole('dialog', { name: 'Оплата' });
  await dialog.getByRole('button', { name: 'Готівка' }).click();
  await dialog.getByRole('button', { name: /^Прийняти/ }).click();
  return dialog;
}

test('a sale whose answer was lost is checked again under the same key, never rung twice', async ({ page }) => {
  await mockPosApi(page);
  const sent = await salesThatDrop(page, 1);
  await signInOnPhone(page);

  await page.getByText(catalog[0].product_name).first().click();
  const dialog = await payCash(page);

  // Not «помилка, спробуйте ще раз»: the sale may exist, so the screen says so
  // and stays up with one way forward.
  await expect(dialog.getByText(/стан чека невідомий/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Перевірити ще раз' }).click();

  await expect(page.getByTestId('sale-success')).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(typeof sent[0].client_uuid).toBe('string');
  expect(sent[1].client_uuid).toBe(sent[0].client_uuid);
  // The receipt on screen is the one that key wrote, and the screen says which.
  await expect(page.getByTestId('replay-notice')).toContainText('Перевірено: це чек № R-00007');
  await expect(page.getByRole('button', { name: 'Новий продаж' })).toBeInViewport({ ratio: 1 });
});

test('a key outlives the page: after a reload the same cart is still checked, not rung again', async ({ page }) => {
  await mockPosApi(page);
  const sent = await salesThatDrop(page, 1);
  await signInOnPhone(page);

  await page.getByText(catalog[0].product_name).first().click();
  const dialog = await payCash(page);
  await expect(dialog.getByText(/стан чека невідомий/)).toBeVisible();

  // The phone dropped the page in the background; the cashier opens it again and rings the same goods.
  await page.reload();
  await page.waitForURL(/\/tablet\/register$/);
  await page.getByText(catalog[0].product_name).first().click();
  await page.getByRole('button', { name: 'Сплатити' }).click();
  const again = page.getByRole('dialog', { name: 'Оплата' });
  await expect(again.getByText(/Попередня спроба такого самого продажу/)).toBeVisible();
  await again.getByRole('button', { name: 'Готівка' }).click();
  await again.getByRole('button', { name: /^Прийняти/ }).click();

  await expect(page.getByTestId('sale-success')).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1].client_uuid).toBe(sent[0].client_uuid);
});

test('a retry paid otherwise than the attempt that landed says how it was really recorded', async ({ page }) => {
  await mockPosApi(page);
  const sent = await salesThatDrop(page, 1);
  await signInOnPhone(page);

  await page.getByText(catalog[0].product_name).first().click();
  const dialog = await payCash(page);
  await expect(dialog.getByText(/стан чека невідомий/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Закрити' }).first().click();

  // «Then by card»: the same cart, the same key — and the server answers with the cash sale it wrote.
  await page.getByRole('button', { name: 'Сплатити' }).click();
  const again = page.getByRole('dialog', { name: 'Оплата' });
  await again.getByRole('button', { name: 'Картка' }).click();
  await again.getByRole('button', { name: /^Оплата карткою пройшла/ }).click();

  await expect(page.getByTestId('sale-success')).toBeVisible();
  expect(sent[1].client_uuid).toBe(sent[0].client_uuid);
  await expect(page.getByTestId('replay-notice')).toContainText('Оплату записано як: Готівка');
  await expect(page.getByTestId('replay-notice')).toContainText('не так, як обрано зараз (Картка)');
});

test('the same goods for the next customer: «Це новий продаж» rings it under a new key', async ({ page }) => {
  await mockPosApi(page);
  const sent = await salesThatDrop(page, 1);
  await signInOnPhone(page);

  await page.getByText(catalog[0].product_name).first().click();
  const dialog = await payCash(page);
  await expect(dialog.getByText(/стан чека невідомий/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Закрити' }).first().click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Сплатити' }).click();
  const again = page.getByRole('dialog', { name: 'Оплата' });
  await expect(again.getByText(/Якщо це вже інший покупець/)).toBeVisible();
  await again.getByTestId('new-sale-not-replay').click();
  await again.getByRole('button', { name: 'Готівка' }).click();
  await again.getByRole('button', { name: /^Прийняти/ }).click();

  await expect(page.getByTestId('sale-success')).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1].client_uuid).not.toBe(sent[0].client_uuid);
  await expect(page.getByTestId('replay-notice')).toHaveCount(0);
});

test('a tap without a network between the two attempts does not lose the key', async ({ page, context }) => {
  await mockPosApi(page);
  const sent = await salesThatDrop(page, 1);
  await signInOnPhone(page);

  await page.getByText(catalog[0].product_name).first().click();
  const dialog = await payCash(page);
  await expect(dialog.getByText(/стан чека невідомий/)).toBeVisible();

  await context.setOffline(true);
  await dialog.getByRole('button', { name: 'Перевірити ще раз' }).click();
  await expect(dialog.getByText(/Потрібна мережа/)).toBeVisible();
  expect(sent).toHaveLength(1);

  await context.setOffline(false);
  await dialog.getByRole('button', { name: /^Прийняти/ }).click();

  await expect(page.getByTestId('sale-success')).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1].client_uuid).toBe(sent[0].client_uuid);
});

test('a cart changed after «no answer» is told the earlier sale may have gone through', async ({ page }) => {
  await mockPosApi(page);
  const sent = await salesThatDrop(page, 1);
  await signInOnPhone(page);

  await page.getByText(catalog[0].product_name).first().click();
  const dialog = await payCash(page);
  await expect(dialog.getByText(/стан чека невідомий/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Закрити' }).first().click();
  await expect(dialog).toHaveCount(0);

  // Another of the same: a different cart, so a new sale under a new key (Д25).
  await page.getByText(catalog[0].product_name).first().click();
  await page.getByRole('button', { name: 'Сплатити' }).click();
  const again = page.getByRole('dialog', { name: 'Оплата' });
  await expect(again.getByText(/Попередній продаж не отримав відповіді/)).toBeVisible();
  await again.getByRole('button', { name: 'Готівка' }).click();
  await again.getByRole('button', { name: /^Прийняти/ }).click();

  await expect(page.getByTestId('sale-success')).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1].client_uuid).not.toBe(sent[0].client_uuid);
});

test('the till screens fit a phone: no sideways scroll', async ({ page }) => {
  await mockPosApi(page);
  await signInOnPhone(page);
  for (const screen of ['register', 'sales', 'customers']) {
    await page.goto(`/tablet/${screen}`);
    await page.waitForLoadState('networkidle');
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width, `/tablet/${screen}`).toBeLessThanOrEqual(390);
  }
});
