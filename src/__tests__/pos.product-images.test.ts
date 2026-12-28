// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { createStaff } from '../pos/auth.service.js';
import { pool } from '../db.js';
import { POS_UPLOADS_DIR, thumbNameOf } from '../pos/uploads.service.js';
import {
  auth, buildPosTestApp, createTestStore, dropTestStore, hasDb, issueToken, reapplyMigration, type TestStore,
} from './helpers/pos-fixtures.js';

describe.skipIf(!hasDb)('ПШ4-Б: product galleries', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let other: TestStore;
  const files: string[] = [];
  const variants = [{ price_cents: 100, attributes: { color: 'синій' }, quantity: 0 }];
  const photos: { url: string; color: string | null }[] = [];

  const get = (id: number) => app.inject({ method: 'GET', url: '/api/pos/products/' + id, headers: auth(store.ownerToken) });
  const shop = (id: number) => app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/products/${id}` });
  const create = (body: object, who = store) => app.inject({
    method: 'POST', url: '/api/pos/products', headers: auth(who.ownerToken),
    payload: { name: 'Боді', variants, ...body },
  });
  const patch = (id: number, payload: object, token = store.ownerToken) => app.inject({
    method: 'PATCH', url: '/api/pos/products/' + id, headers: auth(token), payload,
  });
  async function connect(on: boolean) {
    await pool.query('UPDATE pos_stores SET module_remotes=$2 WHERE id=$1',
      [store.storeId, on ? { 'online-store': { url: 'https://example.test/remote.js' } } : {}]);
  }
  beforeAll(async () => {
    app = await buildPosTestApp();
    store = await createTestStore('gallery');
    other = await createTestStore('gallery2');
    await connect(true);
    await pool.query('INSERT INTO pos_online_store(store_id,enabled) VALUES ($1,true)', [store.storeId]);
    const png = await sharp({ create: { width: 20, height: 30, channels: 3, background: 'blue' } }).png().toBuffer();
    for (let i = 0; i < 8; i++) {
      const res = await app.inject({
        method: 'POST', url: '/api/pos/uploads',
        headers: { ...auth(store.ownerToken), 'content-type': 'multipart/form-data; boundary=pos' },
        payload: Buffer.concat([
          Buffer.from('--pos\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n'),
          png, Buffer.from('\r\n--pos--\r\n'),
        ]),
      });
      expect(res.statusCode, res.body).toBe(201);
      files.push(res.json().filename);
      photos.push({ url: res.json().url, color: i < 2 ? 'синій' : null });
    }
  });

  afterAll(async () => {
    await app?.close();
    for (const f of files) {
      for (const name of [f, thumbNameOf(f)]) await rm(path.join(POS_UPLOADS_DIR, name), { force: true });
    }
    await dropTestStore(store?.storeId);
    await dropTestStore(other?.storeId);
  });

  it('keeps order, stock-independent colors and compact POS fields, publishes only on detail', async () => {
    const me = await app.inject({ method: 'GET', url: '/api/pos/me', headers: auth(store.ownerToken) });
    expect(me.json().store.product_gallery).toBe(true);
    const made = await create({ images: photos, variants: [...variants, { price_cents: 200, attributes: { color: 'білий' } }] });
    expect(made.statusCode, made.body).toBe(201);
    const { id } = made.json();
    expect(made.json()).toMatchObject({ images: photos, images_version: 1, image_url: photos[0].url });
    const reversed = [...photos].reverse();
    const change = { images_version: 1, images: reversed };
    expect((await patch(id, change)).json()).toMatchObject({ images_version: 2, image_url: reversed[0].url });
    expect((await patch(id, change)).json().images_version).toBe(2);
    const list = await app.inject({ method: 'GET', url: '/api/pos/products', headers: auth(store.ownerToken) });
    expect(list.json().find((p: { id: number }) => p.id === id).images).toEqual(reversed);
    const detail = (await shop(id)).json();
    expect(detail.images).toMatchObject(reversed);
    expect(detail.images[0]).toEqual({ ...reversed[0], image: null, thumb_url: detail.thumb_url });
    expect(detail.variants).toHaveLength(2);
    expect(detail).not.toHaveProperty('images_version');
    const catalog = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/catalog` });
    const item = catalog.json().products.find((p: { id: number }) => p.id === id);
    expect(item.image_url).toBe(reversed[0].url);
    expect(item).not.toHaveProperty('images');
    await pool.query("UPDATE pos_variants SET attributes='{}' WHERE product_id=$1", [id]);
    expect((await shop(id)).json().images[7].color).toBeNull();
    expect((await get(id)).json().images[7].color).toBe('синій');
    expect((await patch(id, { name: 'Edited' })).statusCode).toBe(200);
    expect((await patch(id, { images_version: 2, images: photos })).statusCode).toBe(400);
  });

  it('keeps receiving notes private through cover changes, gallery edits and retries', async () => {
    const { id } = (await create({ needs_review: true, description: 'Створено з приходу ПР-12' })).json();
    const clear = { images: [], images_version: 0, expected_cover: photos[0].url };
    const gallery = { images: photos, images_version: 1, image_url: photos[0].url };
    for (const change of [{ image_url: photos[0].url }, clear, gallery, gallery]) {
      const res = await patch(id, change);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().needs_review).toBe(true);
      expect((await shop(id)).json().description).toBeNull();
    }
    const edited = await patch(id, { description: 'Бавовна', images: [], images_version: 2 });
    expect(edited.json().needs_review).toBe(false);
    expect((await shop(id)).json().description).toBe('Бавовна');
  });

  it('protects the first edit, old clients, simultaneous editors, clearing and migration replay', async () => {
    const { id } = (await create({})).json();
    expect((await get(id)).json()).toMatchObject({ images: [], images_version: 0 });
    const image_url = photos[0].url;
    expect((await patch(id, { image_url })).json().images).toEqual([{ url: image_url, color: null }]);
    const first = { images_version: 0, images: photos, expected_cover: image_url };
    expect((await patch(id, { ...first, expected_cover: null })).statusCode).toBe(409);
    expect((await patch(id, first)).json().images_version).toBe(1);
    expect((await patch(id, { image_url })).statusCode).toBe(200);
    expect((await patch(id, { image_url: null })).json().code).toBe('images_changed');
    const race = await Promise.all([1, 2].map(n => patch(id, { images: photos.slice(n), images_version: 1 })));
    expect(race.map(r => r.statusCode).sort()).toEqual([200, 409]);
    expect((await get(id)).json().images).toEqual(race.find(r => r.statusCode === 200)!.json().images);
    expect((await patch(id, { images: [], images_version: 2 })).json()).toMatchObject({ image_url: null, images_version: 3 });
    await reapplyMigration('154_pos_product_images.sql');
    expect((await get(id)).json()).toMatchObject({ images: [], images_version: 3 });
    expect((await patch(id, { image_url })).statusCode).toBe(409);
  });

  it('allows the marketer to edit photos without revealing cost or stock', async () => {
    await pool.query("UPDATE pos_stores SET vertical='cafe' WHERE id=$1", [other.storeId]);
    const marketer = await createStaff(other.storeId, { displayName: 'Оля', pin: '135790', role: 'marketer' });
    const token = await issueToken(other.storeId, marketer.id);
    await pool.query('UPDATE pos_stores SET module_remotes=$2 WHERE id=$1',
      [other.storeId, { 'online-store': { url: 'https://example.test/remote.js' } }]);
    try {
      const made = await create({ variants: [{ price_cents: 4000 }] }, other);
      const id = made.json().id;
      const change = { images_version: 0, expected_cover: null };
      expect((await patch(id, { ...change, images: [photos[2]] }, token)).statusCode).toBe(400);
      const edited = await patch(id, { ...change, images: [] }, token);
      expect(edited.statusCode, edited.body).toBe(200);
      expect(edited.json().images_version).toBe(1);
      expect(edited.json().variants[0]).not.toHaveProperty('cost_milli');
      expect(edited.json().variants[0]).not.toHaveProperty('quantity');
    } finally {
      await pool.query("UPDATE pos_stores SET module_remotes='{}', vertical='clothing' WHERE id=$1", [other.storeId]);
    }
  });

  it('rolls back an edit that fails after replacing photos and rejects archived cards', async () => {
    const { id } = (await create({ images: photos })).json();
    const change = { images: [], images_version: 1 };
    expect((await patch(id, { ...change, fiscal_excise: false, excise_per_unit: true })).statusCode).toBe(400);
    expect((await get(id)).json()).toMatchObject({ images: photos, images_version: 1 });
    await pool.query('UPDATE pos_products SET is_active=false WHERE id=$1', [id]);
    expect((await patch(id, change)).statusCode).toBe(409);
    expect((await shop(id)).statusCode).toBe(404);
  });

  it('rejects bad photos, cross-store writes, missing version and partial updates', async () => {
    const { id } = (await create({ images: photos })).json();
    const foreign = (await create({}, other)).json();
    expect((await patch(foreign.id, { images: [] })).statusCode).toBe(404);
    expect((await patch(id, { images: [] }, store.sellerToken)).statusCode).toBe(403);
    expect((await create({ images: [] }, other)).statusCode).toBe(403);
    expect((await create({ image_url: photos[0].url }, other)).statusCode).toBe(400);
    expect((await patch(id, { images: [] })).statusCode).toBe(400);
    for (const images of [null, [...photos, photos[0]], [photos[0], photos[0]],
      ...['https://example.org/a.png', '/pos-uploads/../a.jpg', '/pos-uploads/abc.t.webp', '/pos-uploads/abc.png']
        .map(url => [{ url, color: null }])]) {
      expect((await patch(id, { images, images_version: 1, name: 'wrong' })).statusCode).toBe(400);
    }
    expect((await patch(id, { images: [], images_version: 1, image_url: photos[0].url })).statusCode).toBe(400);
    expect((await create({ name: 'rollback', images: [{ ...photos[0], color: 'unknown' }] })).statusCode).toBe(400);
    expect((await pool.query("SELECT id FROM pos_products WHERE store_id=$1 AND name='rollback'", [store.storeId])).rowCount).toBe(0);
    expect((await get(id)).json()).toMatchObject({ name: 'Боді', images_version: 1, images: photos });
    await connect(false);
    try {
      const disabled = (await get(id)).json();
      expect(disabled.images_version).toBe(1);
      expect(disabled).not.toHaveProperty('images');
      expect((await patch(id, { images: [], images_version: 1 })).statusCode).toBe(403);
    } finally { await connect(true); }
    await pool.query('UPDATE pos_products SET image_url=NULL WHERE id=$1', [id]);
    expect((await get(id)).json()).toMatchObject({ images_conflict: true, images: [] });
    expect((await shop(id)).json().images).toEqual([]);
    expect((await patch(id, { images: [], images_version: 1 })).statusCode).toBe(409);
  });
});
