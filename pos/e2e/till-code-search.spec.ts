// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Точний збіг» on the clothing till (track ТП, phase ТП2,
// TechDocs/POS_TILL_SEARCH.md): an article typed into the one search box is
// shown apart from the grid and rung by Enter — on a till and on a phone.

import { expect, test, type Page } from '@playwright/test';
import { catalog, loginAsOwner, mockPosApi } from './helpers';

/** The server's code reading: the article whole, the row saying why it is there. */
async function answerCodes(page: Page) {
  await page.route('**/api/pos/catalog**', async (route) => {
    const url = new URL(route.request().url());
    const code = url.searchParams.get('code');
    if (code != null) {
      const hit = catalog.find((row) => row.sku.toLowerCase() === code.trim().toLowerCase());
      await route.fulfill({ json: hit ? [{ ...hit, code_match: 'article' }] : [] });
      return;
    }
    await route.fulfill({ json: catalog });
  });
}

for (const size of [
  { name: 'till', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`an article typed whole is rung by Enter (${size.name})`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await mockPosApi(page);
    await answerCodes(page);
    await loginAsOwner(page);
    await page.goto('/register');

    const box = page.getByRole('textbox', { name: 'Пошук' });
    await box.fill('ts-m-bl');
    const strip = page.getByTestId('code-strip');
    await expect(strip).toContainText('Артикул TS-M-BL');
    await expect(strip).toContainText('Футболка базова');
    // The row fits the screen, the product's name included.
    const row = await strip.getByTestId('code-strip-row').boundingBox();
    expect(row && row.x + row.width).toBeLessThanOrEqual(size.width);

    await box.press('Enter');
    await expect(page.getByTestId('search-status')).toContainText('Додано: Футболка базова · Синій / M (арт. TS-M-BL)');
    await expect(box).toHaveValue('');
    await expect(box).toBeFocused();
  });
}
