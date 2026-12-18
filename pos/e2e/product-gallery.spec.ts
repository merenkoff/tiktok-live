import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ALL_MODULES, loginAsOwner, mockPosApi } from './helpers';

const cdn = 'https://cdn.e2e.test/products';
const file = {
  name: 'photo.png', mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
};
type Image = { url: string; color: string | null };

for (const width of [390, 1280]) {
  test(`signed products gallery creates and edits a garment at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route(cdn + '/**', route => {
      const name = new URL(route.request().url()).pathname.split('/').pop()!;
      const contentType = name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'application/json';
      return route.fulfill({
        body: readFileSync('dist-remotes/products/' + name), contentType,
        headers: { 'access-control-allow-origin': '*' },
      });
    });
    await mockPosApi(page, ALL_MODULES, {
      store: {
        product_gallery: true,
        module_remotes: { products: cdn + '/remote-entry.js', 'online-store': 'https://shop.e2e.test/remote-entry.js' },
      },
    });
    await page.route('https://shop.e2e.test/**', r => r.abort());
    let uploads = 0;
    await page.route('**/api/pos/uploads', r => r.fulfill({ json: { url: '/pos-uploads/' + ++uploads } }));
    let created: { images: Image[]; variants: { attributes: Record<string, string> }[] } | undefined;
    let patch: { images: Image[] } | undefined;
    const card = () => ({
      ...created, id: 50, is_active: true, kind: 'simple', stock_mode: 'own', sellable: true,
      tag_ids: [], modifier_group_ids: [], images_version: patch ? 2 : 1,
      images: patch?.images ?? created?.images, image_url: (patch ?? created)?.images[0]?.url,
      variants: created?.variants.map((v, i) => ({
        ...v, id: 500 + i, product_id: 50, label: Object.values(v.attributes).join(' / '), is_active: true, quantity: 0,
      })),
    });
    await page.route('**/api/pos/products', r => {
      if (r.request().method() !== 'POST') return r.fulfill({ json: created ? [card()] : [] });
      created = r.request().postDataJSON();
      return r.fulfill({ status: 201, json: card() });
    });
    await page.route('**/api/pos/products/50', r => {
      patch = r.request().postDataJSON();
      return r.fulfill({ json: card() });
    });
    await loginAsOwner(page);
    await page.goto('/admin/products/new');
    // The fixture serves only products, so the shell may offer to reload
    // the unavailable online-store remote over the phone's sticky save bar.
    await page.addLocatorHandler(page.getByText('Джерело модулів магазину змінилося.'), async () => {
      await page.getByRole('button', { name: 'Пізніше' }).click();
    });
    await page.getByPlaceholder('Назва').fill('Боді');
    await page.getByLabel('Новий колір').fill('беж');
    await page.getByLabel('Новий колір').press('Enter');
    const sizes = page.getByRole('group', { name: 'Розміри' });
    for (const size of ['62', '68']) await sizes.getByRole('button', { name: size, exact: true }).click();
    await page.getByLabel('Файли фото').setInputFiles([file, file]);
    const color = page.getByLabel('Колір фото 2');
    await expect(color.locator('option')).toHaveCount(2);
    await color.selectOption('беж');
    await page.getByPlaceholder('Ціна, грн').fill('400');
    const checkWidth = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await checkWidth();
    await page.getByRole('button', { name: 'Створити', exact: true }).click();
    await expect(page).toHaveURL(/products\/50$/);
    const images = [{ url: '/pos-uploads/1', color: null }, { url: '/pos-uploads/2', color: 'беж' }];
    expect(created?.images).toEqual(images);
    expect(created).not.toHaveProperty('image_url');
    await page.getByText('Зробити обкладинкою').click();
    await checkWidth();
    await page.getByRole('button', { name: 'Зберегти', exact: true }).click();
    await expect.poll(() => patch).toEqual({ images: images.reverse(), images_version: 1 });
    await expect(page.getByLabel('Колір фото 1')).toHaveValue('беж');
    expect(uploads).toBe(2);
    expect(await page.evaluate(() => performance.getEntriesByType('resource').map(e => e.name)))
      .toEqual(expect.arrayContaining([expect.stringMatching(/cdn\.e2e\.test\/products\/ProductPage-.*\.js/)]));
  });
}
