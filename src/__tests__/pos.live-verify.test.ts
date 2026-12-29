// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.live-verify.test.ts — path (а) of the broadcast desk
// (track ЕФ, phase ЕФ6, TechDocs/POS_LIVE_DESK.md §16): «Мої резерви з ефіру».
//
// What these tests hold:
//   - the page exists only where the store broadcasts, and a code is given only
//     while a broadcast is on, for a proper nick and phone;
//   - a chat comment that is the code — four digits written together — ties the
//     page to its writer only when the writer's nick is the one typed; from
//     another nick it spends the attempt and takes nothing, unless it is one of
//     the store's own sale codes, which stays a claim; a blocked buyer gets no cart;
//   - the verified page gets the buyer's cart token — the same one ЕФ5's link
//     carries — and the cart shows that buyer's holds;
//   - asking again ends the earlier attempt, a lapsed one reads «expired», the
//     limits count only attempts that were made (a phone over its limit does not
//     eat the store's), and another store's secret is a 404.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { invalidateLiveCodes, openBroadcast, recordComment, readDesk } from '../pos/live-desk.service.js';
import { deskLinks } from '../pos/live-link.service.js';
import {
  foldHandle,
  pruneLiveVerifications,
  resetLiveVerifyLimitsForTests,
  VERIFY_PER_PHONE,
  VERIFY_PER_STORE,
  verifyCodeOf,
  verifyFromComment,
} from '../pos/live-verify.service.js';
import {
  applyPosMigrations,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  seedProduct,
  type TestStore,
} from './helpers/pos-fixtures.js';

describe('the words of «Мої резерви» (ЕФ6)', () => {
  it('reads a comment that is only the code', () => {
    expect(verifyCodeOf('4821')).toBe('4821');
    expect(verifyCodeOf(' код 4821 ')).toBe('4821');
    expect(verifyCodeOf('#4821!')).toBe('4821');
    expect(verifyCodeOf('Code: 4821')).toBe('4821');
    expect(verifyCodeOf('A12 98')).toBeNull();
    expect(verifyCodeOf('48210')).toBeNull();
    expect(verifyCodeOf('беру 4821')).toBeNull();
    expect(verifyCodeOf('4\uFE0F\u20E38\uFE0F\u20E32\uFE0F\u20E31\uFE0F\u20E3')).toBe('4821');
    // Digit groups are never joined: a numeric code and a size is a claim.
    expect(verifyCodeOf('1 2 3 4')).toBeNull();
    expect(verifyCodeOf('12 98')).toBeNull();
    expect(verifyCodeOf('7-104')).toBeNull();
    expect(verifyCodeOf('кодекс 4821')).toBeNull();
    expect(verifyCodeOf(42)).toBeNull();
  });

  it('folds a nick', () => {
    expect(foldHandle(' @Mama_Ivy ')).toBe('mama_ivy');
    expect(foldHandle('Мама Іра')).toBe('мамаіра');
    expect(foldHandle('@@')).toBeNull();
  });
});

describe.skipIf(!hasDb)('«Мої резерви з ефіру» (ЕФ6)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let other: TestStore;
  let quiet: TestStore;

  const LIVE = { 'tiktok-live': { url: 'https://example.test/live.js' }, 'online-store': { url: 'https://example.test/shop.js' } };

  async function shopOn(storeId: number) {
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, delivery_methods)
       VALUES ($1, TRUE, ARRAY['cod_np'], ARRAY['np_warehouse'])
       ON CONFLICT (store_id) DO UPDATE SET enabled = TRUE`,
      [storeId]
    );
  }

  const info = (slug = store.slug) => app.inject({ method: 'GET', url: `/api/pos/public/shop/${slug}/live-verify` });
  const start = (payload: Record<string, unknown>, slug = store.slug) =>
    app.inject({ method: 'POST', url: `/api/pos/public/shop/${slug}/live-verify`, payload });
  const read = (secret: string, slug = store.slug) =>
    app.inject({ method: 'GET', url: `/api/pos/public/shop/${slug}/live-verify/${secret}` });

  const MAMA = { tiktok_user_id: '7001', handle: 'mama_ivy', nickname: 'Мама Іра' };

  beforeAll(async () => {
    await applyPosMigrations();
    store = await createTestStore('efv');
    other = await createTestStore('efvo');
    quiet = await createTestStore('efvq');
    app = await buildPosTestApp();
    for (const s of [store, other]) {
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [s.storeId, JSON.stringify(LIVE)]);
      await shopOn(s.storeId);
    }
    // A storefront without the broadcast module: no «Мої резерви».
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      quiet.storeId,
      JSON.stringify({ 'online-store': LIVE['online-store'] }),
    ]);
    await shopOn(quiet.storeId);
    const dress = await seedProduct(store.storeId, { name: 'Сукня', attributes: { color: 'біла', size: '98' }, quantity: 3 });
    await pool.query(`INSERT INTO pos_sale_codes (store_id, product_id, code, filter) VALUES ($1, $2, 'A12', '{}'::jsonb)`, [
      store.storeId,
      dress.productId,
    ]);
    invalidateLiveCodes(store.storeId);
  }, 120000);

  beforeEach(async () => {
    resetLiveVerifyLimitsForTests();
    for (const s of [store, other]) {
      await pool.query(`DELETE FROM pos_live_verifications WHERE store_id = $1`, [s.storeId]);
      await pool.query(`DELETE FROM pos_live_claims WHERE store_id = $1`, [s.storeId]);
      await pool.query(`DELETE FROM pos_live_broadcasts WHERE store_id = $1`, [s.storeId]);
      await pool.query(`DELETE FROM pos_live_buyers WHERE store_id = $1`, [s.storeId]);
    }
  });

  afterAll(async () => {
    await app?.close();
    for (const s of [store, other, quiet]) if (s) await dropTestStore(s.storeId);
  });

  it('exists only where the store broadcasts, and says whether a broadcast is on', async () => {
    expect((await info(quiet.slug)).statusCode).toBe(404);
    expect((await start({ handle: 'mama_ivy', phone: '0675554433' }, quiet.slug)).statusCode).toBe(404);
    expect((await info()).json()).toEqual({ live: false, on_air: false, codes: true, nick_cart: false });
    await openBroadcast(store.storeId, null);
    expect((await info()).json()).toEqual({ live: true, on_air: true, codes: true, nick_cart: false });
  });

  it('stays for «Кошик за ніком» when the code is off, and then gives no code (ЕФ10)', async () => {
    await pool.query(
      `INSERT INTO pos_live_settings (store_id, path_reserves, nick_cart) VALUES ($1, FALSE, TRUE)
       ON CONFLICT (store_id) DO UPDATE SET path_reserves = FALSE, nick_cart = TRUE`,
      [store.storeId]
    );
    try {
      await openBroadcast(store.storeId, null);
      expect((await info()).json()).toEqual({ live: true, on_air: true, codes: false, nick_cart: true });
      expect((await start({ handle: 'mama_ivy', phone: '0675554433' })).statusCode).toBe(404);
      await pool.query(`UPDATE pos_live_settings SET nick_cart = FALSE WHERE store_id = $1`, [store.storeId]);
      // No way in is left: the storefront has no page, yet still learns of the broadcast.
      expect((await info()).json()).toEqual({ live: true, on_air: true, codes: false, nick_cart: false });
      expect((await start({ handle: 'mama_ivy', phone: '0675554433' })).statusCode).toBe(404);
    } finally {
      await pool.query(`DELETE FROM pos_live_settings WHERE store_id = $1`, [store.storeId]);
    }
  });

  it('gives a code only while a broadcast is on, for a nick and a phone', async () => {
    const off = await start({ handle: 'mama_ivy', phone: '0675554433' });
    expect(off.statusCode).toBe(409);
    expect(off.json().code).toBe('not_live');
    await openBroadcast(store.storeId, null);
    expect((await start({ handle: '@', phone: '0675554433' })).json().code).toBe('bad_handle');
    expect((await start({ handle: 'mama_ivy', phone: '12' })).json().code).toBe('bad_phone');
    const ok = await start({ handle: '@Mama_Ivy', phone: '067 555 44 33' });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().code).toMatch(/^\d{4}$/);
    expect(ok.json().secret).toMatch(/^[A-Za-z0-9_-]{24}$/);
    const state = (await read(ok.json().secret)).json();
    expect(state).toMatchObject({ state: 'pending', code: ok.json().code, mismatch: false, token: null });
  });

  it('ties the page to the writer of the code — only from the nick typed', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    // The buyer took a dress before opening the page.
    const claim = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    expect(claim?.status).toBe('held');
    const first = (await start({ handle: '@Mama_Ivy', phone: '067 555 44 33' })).json();

    // Somebody else writes the code: it is public now, so it is spent — nothing taken.
    expect(
      await verifyFromComment({ storeId: store.storeId, buyer: { tiktok_user_id: '7002', handle: 'stranger', nickname: 'Х' }, comment: first.code })
    ).toBe(true);
    expect((await read(first.secret)).json()).toMatchObject({ state: 'expired', mismatch: true, token: null });
    // Not even the right nick may use it after that.
    expect(await verifyFromComment({ storeId: store.storeId, buyer: MAMA, comment: first.code })).toBe(false);

    const { secret, code } = (await start({ handle: '@Mama_Ivy', phone: '067 555 44 33' })).json();

    // Another store's chat does not know this code.
    expect(await verifyFromComment({ storeId: other.storeId, buyer: MAMA, comment: code })).toBe(false);
    // A claim is not a code.
    expect(await verifyFromComment({ storeId: store.storeId, buyer: MAMA, comment: 'A12 98' })).toBe(false);

    expect(await verifyFromComment({ storeId: store.storeId, buyer: MAMA, comment: `код ${code}` })).toBe(true);
    const done = (await read(secret)).json();
    expect(done.state).toBe('verified');
    expect(done.token).toMatch(/^[A-Za-z0-9_-]{24}$/);

    // The token opens that buyer's cart, with the dress.
    const cart = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/live/${done.token}` });
    expect(cart.statusCode).toBe(200);
    expect(cart.json().items.map((i: { claim_id: number }) => i.claim_id)).toEqual([claim!.id]);

    const buyer = (await pool.query(`SELECT phone, verified_at FROM pos_live_buyers WHERE id = $1`, [claim!.buyer!.id])).rows[0];
    expect(buyer.phone).toBe('380675554433');
    expect(buyer.verified_at).not.toBeNull();

    // The desk sees it, and knows the address for the shop's profile.
    const desk = await readDesk(store.storeId);
    const links = await deskLinks(store.storeId, desk.claims);
    expect(links.buyers[0].verified_at).not.toBeNull();
    expect(links.reserve_url).toMatch(new RegExp(`/${store.slug}/live$`, 'i'));

    // The code is spent: written again, it is chat.
    expect(await verifyFromComment({ storeId: store.storeId, buyer: MAMA, comment: code })).toBe(false);
  });

  it('leaves a store\'s own numeric sale code a claim, and the attempt as it was', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const { secret, code } = (await start({ handle: 'mama_ivy', phone: '0675554433' })).json();
    // The store happens to sell something under the same four digits.
    const scarf = await seedProduct(store.storeId, { name: 'Шарф', attributes: { color: 'синій', size: 'one' }, quantity: 2 });
    await pool.query(`INSERT INTO pos_sale_codes (store_id, product_id, code, filter) VALUES ($1, $2, $3, '{}'::jsonb)`, [
      store.storeId,
      scarf.productId,
      code,
    ]);
    invalidateLiveCodes(store.storeId);
    try {
      const stranger = { tiktok_user_id: '7003', handle: 'olia', nickname: 'Оля' };
      expect(await verifyFromComment({ storeId: store.storeId, buyer: stranger, comment: code })).toBe(false);
      expect((await read(secret)).json()).toMatchObject({ state: 'pending', mismatch: false });
      const claim = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: stranger, comment: code });
      expect(claim?.status).toBe('held');
    } finally {
      await pool.query(`DELETE FROM pos_live_claims WHERE store_id = $1`, [store.storeId]);
      await pool.query(`DELETE FROM pos_sale_codes WHERE store_id = $1 AND product_id = $2`, [store.storeId, scarf.productId]);
      invalidateLiveCodes(store.storeId);
    }
  });

  it('gives no cart to a buyer the seller blocked', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const claim = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await pool.query(`UPDATE pos_live_buyers SET blocked_at = NOW() WHERE id = $1`, [claim!.buyer!.id]);
    const { secret, code } = (await start({ handle: 'mama_ivy', phone: '0675554433' })).json();
    expect(await verifyFromComment({ storeId: store.storeId, buyer: MAMA, comment: code })).toBe(true);
    expect((await read(secret)).json()).toMatchObject({ state: 'expired', mismatch: false, token: null });
    const buyer = (await pool.query(`SELECT link_token, verified_at, phone FROM pos_live_buyers WHERE id = $1`, [claim!.buyer!.id])).rows[0];
    expect(buyer).toMatchObject({ link_token: null, verified_at: null, phone: null });
  });

  it('keeps the link a buyer already had from the seller (ЕФ5)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const claim = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await pool.query(`UPDATE pos_live_buyers SET link_token = 'Abc_def-0123456789xyzQRS' WHERE id = $1`, [claim!.buyer!.id]);
    const { secret, code } = (await start({ handle: 'Мама Іра', phone: '0675554433' })).json();
    expect(await verifyFromComment({ storeId: store.storeId, buyer: MAMA, comment: code })).toBe(true);
    expect((await read(secret)).json().token).toBe('Abc_def-0123456789xyzQRS');
  });

  it('ends the earlier attempt of the same nick and phone, and a lapsed one', async () => {
    await openBroadcast(store.storeId, null);
    const first = (await start({ handle: 'mama_ivy', phone: '0675554433' })).json();
    const second = (await start({ handle: 'mama_ivy', phone: '0675554433' })).json();
    expect((await read(first.secret)).json().state).toBe('expired');
    expect((await read(second.secret)).json().state).toBe('pending');
    await pool.query(`UPDATE pos_live_verifications SET expires_at = NOW() - INTERVAL '1 minute' WHERE secret = $1`, [second.secret]);
    expect((await read(second.secret)).json().state).toBe('expired');
    expect(await verifyFromComment({ storeId: store.storeId, buyer: MAMA, comment: second.code })).toBe(false);
    await pool.query(`UPDATE pos_live_verifications SET created_at = NOW() - INTERVAL '8 days' WHERE secret = $1`, [first.secret]);
    await pruneLiveVerifications();
    expect((await read(first.secret)).statusCode).toBe(404);
    expect((await read(second.secret)).json().state).toBe('expired');
  });

  it('counts the attempts of a phone, and keeps a secret to its store', async () => {
    await openBroadcast(store.storeId, null);
    let last = '';
    for (let i = 0; i < VERIFY_PER_PHONE; i++) {
      const res = await start({ handle: `mama_${i}`, phone: '0675554433' });
      expect(res.statusCode).toBe(201);
      last = res.json().secret;
    }
    const over = await start({ handle: 'mama_x', phone: '0675554433' });
    expect(over.statusCode).toBe(429);
    expect((await read(last, other.slug)).statusCode).toBe(404);
    expect((await read('not-a-secret')).statusCode).toBe(404);
  });

  it('never lets one phone over its limit close the store to everyone', async () => {
    await openBroadcast(store.storeId, null);
    for (let i = 0; i < VERIFY_PER_PHONE; i++) {
      expect((await start({ handle: `spam_${i}`, phone: '0670000001' })).statusCode).toBe(201);
    }
    for (let i = 0; i < VERIFY_PER_STORE; i++) {
      expect((await start({ handle: `spam_x${i}`, phone: '0670000001' })).statusCode).toBe(429);
    }
    expect((await start({ handle: 'mama_ivy', phone: '0675554433' })).statusCode).toBe(201);
  });

  it('gives the slots back when no code could be given', async () => {
    await openBroadcast(store.storeId, null);
    for (let i = 0; i < VERIFY_PER_PHONE - 1; i++) {
      expect((await start({ handle: `mama_${i}`, phone: '0675554433' })).statusCode).toBe(201);
    }
    // A thousand codes are waiting already: no code now, and this attempt is not counted.
    await pool.query(
      `INSERT INTO pos_live_verifications (store_id, code, secret, handle, phone, expires_at)
       SELECT $1, c::text, 'fill_' || lpad(c::text, 19, '0'), 'filler', '380670000000', NOW() + INTERVAL '10 minutes'
         FROM generate_series(1000, 9999) AS c
        WHERE NOT EXISTS (SELECT 1 FROM pos_live_verifications v WHERE v.store_id = $1 AND v.state = 'pending' AND v.code = c::text)
        LIMIT 1000`,
      [store.storeId]
    );
    const full = await start({ handle: 'mama_last', phone: '0675554433' });
    expect(full.statusCode).toBe(429);
    await pool.query(`DELETE FROM pos_live_verifications WHERE store_id = $1 AND handle = 'filler'`, [store.storeId]);
    expect((await start({ handle: 'mama_last', phone: '0675554433' })).statusCode).toBe(201);
  });
});
