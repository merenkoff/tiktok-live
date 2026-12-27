// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// src/__tests__/pos.live-desk.test.ts — a broadcast's claims and holds on the
// server (track ЕФ, phase ЕФ2, TechDocs/POS_LIVE_DESK.md §5.2–5.4).
//
// What these tests hold:
//   - a hold's term starts at the broadcast's end and the night does not eat
//     it (П6), across a change of the clocks too;
//   - a comment with the store's code and a size holds the goods — the till
//     and the website see fewer at once; chat leaves nothing; an order without
//     a code is «не з каталогу»; a set of several sizes without one waits;
//   - two buyers of the last dress: one holds, one waits; cancelling or a
//     lapse hands the dress to the one who waited, with a new term;
//   - the queue has a limit, a blocked buyer holds nothing;
//   - the desk's routes answer 404 for a store without the broadcast module.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { holdExpiry } from '../pos/live-hold.js';
import {
  addManualClaim,
  cancelClaim,
  catalogStoreForNickname,
  chooseClaimVariant,
  endBroadcast,
  expireLiveClaims,
  invalidateLiveCodes,
  openBroadcast,
  readDesk,
  recordComment,
} from '../pos/live-desk.service.js';
import { clothingVertical, normalizeVariant } from '../pos/verticals/index.js';
import { readMigration } from '../pos/migrations.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  seedProduct,
  type TestStore,
} from './helpers/pos-fixtures.js';

const KYIV = 'Europe/Kyiv';

/** The wall clock in Kyiv, «YYYY-MM-DD HH:MM». */
function kyiv(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: KYIV,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

describe('holdExpiry', () => {
  const rule = { holdMinutes: 120, nightPause: true, timezone: KYIV };

  it('adds the minutes when the night pause is off', () => {
    const from = new Date('2026-11-10T20:30:00Z'); // 22:30 Kyiv
    expect(holdExpiry(from, { ...rule, nightPause: false }).toISOString()).toBe('2026-11-10T22:30:00.000Z');
  });

  it('stops the clock from 23:00 to 07:00', () => {
    // 22:30 Kyiv: 30 minutes before the night, 90 after it → 08:30.
    expect(kyiv(holdExpiry(new Date('2026-11-10T20:30:00Z'), rule))).toBe('2026-11-11 08:30');
  });

  it('starts counting at 07:00 when the broadcast ends in the night', () => {
    expect(kyiv(holdExpiry(new Date('2026-11-10T23:15:00Z'), rule))).toBe('2026-11-11 09:00'); // 01:15 Kyiv
  });

  it('runs through the day untouched', () => {
    expect(kyiv(holdExpiry(new Date('2026-11-10T08:00:00Z'), rule))).toBe('2026-11-10 12:00'); // 10:00 Kyiv
  });

  it('counts a long hold across several nights', () => {
    // 20:00 Kyiv, 24 h of day time: 3 h tonight, 16 h tomorrow, 5 h the day after.
    expect(kyiv(holdExpiry(new Date('2026-11-10T18:00:00Z'), { ...rule, holdMinutes: 24 * 60 }))).toBe(
      '2026-11-12 12:00'
    );
  });

  it('keeps the wall clock on the night the clocks go back', () => {
    // 22:30 on 24.10.2026 (UTC+3); the clocks go back at 04:00 on the 25th.
    const end = holdExpiry(new Date('2026-10-24T19:30:00Z'), rule);
    expect(kyiv(end)).toBe('2026-10-25 08:30');
    expect(end.toISOString()).toBe('2026-10-25T06:30:00.000Z'); // UTC+2 by then
  });
});

describe.skipIf(!hasDb)('the broadcast desk — claims and holds (ЕФ2)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let bare: TestStore;
  let productId: number;
  let v98: number;
  let v104: number;
  let oneProduct: number;
  let oneVariant: number;

  async function addVariant(pid: number, attributes: Record<string, string>, quantity: number): Promise<number> {
    const d = normalizeVariant(clothingVertical, { attributes });
    const { rows } = await pool.query(
      `INSERT INTO pos_variants (store_id, product_id, attributes, label, unit, price_cents, cost_cents)
       VALUES ($1, $2, $3::jsonb, $4, $5, 50000, 0) RETURNING id`,
      [store.storeId, pid, JSON.stringify(d.attributes), d.label, d.unit]
    );
    const id = Number(rows[0].id);
    await pool.query(`INSERT INTO pos_stock (variant_id, store_id, quantity) VALUES ($1, $2, $3)`, [
      id,
      store.storeId,
      quantity,
    ]);
    return id;
  }

  async function setStock(variantId: number, quantity: number) {
    await pool.query(`UPDATE pos_stock SET quantity = $2 WHERE variant_id = $1`, [variantId, quantity]);
  }

  async function freeOf(variantId: number): Promise<number> {
    const { rows } = await pool.query(
      `SELECT GREATEST(COALESCE(s.quantity, 0) - COALESCE(r.reserved, 0), 0)::int AS free
         FROM pos_stock s LEFT JOIN pos_stock_reserved r ON r.variant_id = s.variant_id
        WHERE s.variant_id = $1`,
      [variantId]
    );
    return Number(rows[0].free);
  }

  let buyerSeq = 0;
  const buyer = () => {
    buyerSeq += 1;
    return { tiktok_user_id: `7${buyerSeq}000${buyerSeq}`, handle: `olena_${buyerSeq}`, nickname: `Олена ${buyerSeq}` };
  };

  async function comment(text: string, b = buyer(), broadcastId: number | null = null) {
    return recordComment({ storeId: store.storeId, broadcastId, buyer: b, comment: text });
  }

  beforeAll(async () => {
    await applyPosMigrations();
    store = await createTestStore('efd');
    bare = await createTestStore('efdb');
    app = await buildPosTestApp();
    await pool.query(`UPDATE pos_stores SET timezone = $2, live_tiktok_username = $3, module_remotes = $4::jsonb WHERE id = $1`, [
      store.storeId,
      KYIV,
      `evdesk_${store.storeId}`,
      JSON.stringify({ 'tiktok-live': { url: 'https://example.test/remote-entry.js' } }),
    ]);
    const seeded = await seedProduct(store.storeId, {
      name: 'Сукня «Ромашка»',
      attributes: { color: 'біла', size: '98' },
      quantity: 1,
    });
    productId = seeded.productId;
    v98 = seeded.variantId;
    v104 = await addVariant(productId, { color: 'біла', size: '104' }, 2);
    const one = await seedProduct(store.storeId, { name: 'Шапка', attributes: { color: 'сіра', size: '52' }, quantity: 1 });
    oneProduct = one.productId;
    oneVariant = one.variantId;
    await pool.query(
      `INSERT INTO pos_sale_codes (store_id, product_id, code, filter) VALUES ($1, $2, 'A12', '{}'::jsonb), ($1, $3, 'K7', '{}'::jsonb)`,
      [store.storeId, productId, oneProduct]
    );
    invalidateLiveCodes(store.storeId);
  }, 120000);

  beforeEach(async () => {
    await pool.query(`DELETE FROM pos_live_claims WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_broadcasts WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_settings WHERE store_id = $1`, [store.storeId]);
    await pool.query(
      `UPDATE pos_live_buyers SET blocked_at = NULL, first_paid = FALSE, first_paid_auto = FALSE, first_paid_cleared_at = NULL
        WHERE store_id = $1`,
      [store.storeId]
    );
    await setStock(v98, 1);
    await setStock(v104, 2);
    await setStock(oneVariant, 1);
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (bare) await dropTestStore(bare.storeId);
  });

  it('finds the store a broadcast sells from by its TikTok account', async () => {
    expect(await catalogStoreForNickname(`evdesk_${store.storeId}`)).toEqual({ storeId: store.storeId, reason: null });
    expect(await catalogStoreForNickname('nobody_here')).toEqual({ storeId: null, reason: 'none' });
  });

  it('holds the goods a comment names and the till sees fewer', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const claim = await comment('A12 104', buyer(), broadcast.id);
    expect(claim).toMatchObject({ status: 'held', code: 'A12', quantity: 1, expires_at: null });
    expect(claim?.variant?.id).toBe(v104);
    expect(claim?.buyer?.handle).toMatch(/^olena_/);
    expect(await freeOf(v104)).toBe(1);

    const res = await app.inject({ method: 'GET', url: '/api/pos/catalog?snapshot=1', headers: auth(store.sellerToken) });
    const row = (res.json() as Array<{ variant_id: number; quantity: number }>).find((r) => r.variant_id === v104);
    expect(row?.quantity).toBe(1);
  });

  it('leaves chat alone and files an order without a code as «не з каталогу»', async () => {
    expect(await comment('яка гарна сукня!')).toBeNull();
    expect(await comment('B99 98')).toMatchObject({ status: 'unmatched', reason: 'unknown_code', variant: null });
  });

  it('waits for the desk when a set of several sizes gets no size', async () => {
    const claim = await comment('беру A12');
    expect(claim).toMatchObject({ status: 'needs_size', reason: 'no_size', variant: null });
    expect(claim?.product?.id).toBe(productId);
    const missing = await comment('A12 140');
    expect(missing).toMatchObject({ status: 'needs_size', reason: 'no_such_size' });

    const chosen = await chooseClaimVariant(store.storeId, claim!.id, { variant_id: v98 });
    expect(chosen).toMatchObject({ status: 'held', quantity: 1 });
    expect(chosen.variant?.id).toBe(v98);
    expect(await freeOf(v98)).toBe(0);
  });

  it('reads «беру с А12 М»-style comments: the size after the code wins', async () => {
    const claim = await comment('беру с А12 104');
    expect(claim).toMatchObject({ status: 'held' });
    expect(claim?.variant?.id).toBe(v104);
  });

  it('gives the last dress to one buyer and queues the next; cancelling hands it on', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const first = await comment('A12 98', buyer(), broadcast.id);
    const second = await comment('A12 98', buyer(), broadcast.id);
    expect(first).toMatchObject({ status: 'held' });
    expect(second).toMatchObject({ status: 'waitlist', waitlist_position: 1, expires_at: null });

    await cancelClaim(store.storeId, first!.id);
    const desk = await readDesk(store.storeId);
    const promoted = desk.claims.find((c) => c.id === second!.id);
    expect(promoted).toMatchObject({ status: 'held', quantity: 1, expires_at: null });
    expect(desk.claims.find((c) => c.id === first!.id)).toMatchObject({ status: 'cancelled', reason: 'desk' });
    expect(await freeOf(v98)).toBe(0);

    // A second «Скасувати» is the same answer, not an error.
    expect(await cancelClaim(store.storeId, first!.id)).toMatchObject({ status: 'cancelled' });
  });

  it('starts every hold at the broadcast end and queue entries get a week', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const held = await comment('K7', buyer(), broadcast.id);
    const queued = await comment('K7', buyer(), broadcast.id);
    expect(held).toMatchObject({ status: 'held', expires_at: null });

    const end = new Date('2026-11-10T12:00:00Z'); // 14:00 Kyiv, inside the day
    await pool.query(`INSERT INTO pos_live_settings (store_id, hold_minutes) VALUES ($1, 60)`, [store.storeId]);
    const ended = await endBroadcast(store.storeId, 'stop', end);
    expect(ended).toMatchObject({ live: false, end_reason: 'stop' });
    expect(await endBroadcast(store.storeId, 'stream_end')).toBeNull(); // nothing open any more

    const desk = await readDesk(store.storeId, broadcast.id);
    expect(desk.claims.find((c) => c.id === held!.id)?.expires_at).toBe('2026-11-10T13:00:00.000Z');
    expect(desk.claims.find((c) => c.id === queued!.id)?.expires_at).toBe('2026-11-17T12:00:00.000Z');
  });

  it('lapses a hold, hands the goods to the queue with a new term', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const held = await comment('K7', buyer(), broadcast.id);
    const queued = await comment('K7', buyer(), broadcast.id);
    await endBroadcast(store.storeId, 'stream_end', new Date(Date.now() - 10 * 24 * 60 * 60_000));
    // The hold has lapsed (ten days ago), the queue entry too — make the queue live again.
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() + INTERVAL '1 day' WHERE id = $1`, [queued!.id]);
    expect(await freeOf(oneVariant)).toBe(1); // a lapsed hold already counts as nothing

    const done = await expireLiveClaims();
    expect(done.expired).toBeGreaterThanOrEqual(1);
    const desk = await readDesk(store.storeId, broadcast.id);
    expect(desk.claims.find((c) => c.id === held!.id)).toMatchObject({ status: 'expired' });
    const promoted = desk.claims.find((c) => c.id === queued!.id);
    expect(promoted?.status).toBe('held');
    expect(new Date(promoted!.expires_at!).getTime()).toBeGreaterThan(Date.now());
    expect(await freeOf(oneVariant)).toBe(0);
  });

  it('closes the queue at its limit and holds nothing for a blocked buyer', async () => {
    await pool.query(`INSERT INTO pos_live_settings (store_id, waitlist_limit) VALUES ($1, 1)`, [store.storeId]);
    await comment('K7');
    const queued = await comment('K7');
    expect(queued).toMatchObject({ status: 'waitlist' });
    expect(await comment('K7')).toMatchObject({ status: 'cancelled', reason: 'waitlist_full' });
    // Choosing again keeps a queued claim in its own full queue.
    expect(await chooseClaimVariant(store.storeId, queued!.id, { variant_id: oneVariant, quantity: 1 })).toMatchObject({
      status: 'waitlist',
    });

    const b = buyer();
    await comment('просто привіт', b); // chat: no buyer row needed
    const first = await comment('A12 104', b);
    await pool.query(`UPDATE pos_live_buyers SET blocked_at = NOW() WHERE id = $1`, [first!.buyer!.id]);
    expect(await comment('A12 104', b)).toMatchObject({ status: 'cancelled', reason: 'blocked' });
  });

  it('takes a claim by hand and refuses another store’s variant', async () => {
    const claim = await addManualClaim(store.storeId, store.sellerId, { handle: '@mama_ira', variant_id: v104, quantity: 2 });
    expect(claim).toMatchObject({ status: 'held', quantity: 2, source: 'manual' });
    expect(claim.buyer?.handle).toBe('mama_ira');
    const other = await seedProduct(bare.storeId, {});
    await expect(addManualClaim(store.storeId, store.sellerId, { handle: 'x', variant_id: other.variantId })).rejects.toMatchObject({
      status: 404,
    });
    await expect(addManualClaim(store.storeId, store.sellerId, { variant_id: v104 })).rejects.toMatchObject({
      code: 'buyer_required',
    });
  });

  it('serves the desk to a seller and 404 to a store without the broadcast module', async () => {
    await comment('A12 104');
    const res = await app.inject({ method: 'GET', url: '/api/pos/live/desk', headers: auth(store.sellerToken) });
    expect(res.statusCode).toBe(200);
    expect(res.json().claims.length).toBeGreaterThan(0);
    expect(res.json().settings).toEqual({
      hold_minutes: 120,
      night_pause: true,
      waitlist_limit: 10,
      paths: { link: true, reserves: true, bot: true },
      // ЕФ9, Е2/Е3: on by default, after three lapsed holds.
      frame_claims: true,
      hoarder_lapses: 3,
      // ЕФ10, Е21/Е19: a cart from the till holds 3 days; «Кошик за ніком» off.
      till_hold_minutes: 4320,
      nick_cart: false,
    });

    const none = await app.inject({ method: 'GET', url: '/api/pos/live/desk', headers: auth(bare.sellerToken) });
    expect(none.statusCode).toBe(404);

    const added = await app.inject({
      method: 'POST',
      url: '/api/pos/live/claims',
      headers: auth(store.sellerToken),
      payload: { handle: 'nina', variant_id: v104 },
    });
    expect(added.statusCode).toBe(201);
    const cancelled = await app.inject({
      method: 'POST',
      url: `/api/pos/live/claims/${added.json().id}/cancel`,
      headers: auth(store.sellerToken),
    });
    expect(cancelled.json()).toMatchObject({ status: 'cancelled' });
    const bad = await app.inject({
      method: 'POST',
      url: `/api/pos/live/claims/${added.json().id}/variant`,
      headers: auth(store.sellerToken),
      payload: { variant_id: v98 },
    });
    expect(bad.statusCode).toBe(409);
  });

  it('finds the product for the frame by code, barcode or words (ЕФ3)', async () => {
    await pool.query(`UPDATE pos_variants SET barcode = '2900000001234' WHERE id = $1`, [v104]);
    const find = (q: string, token = store.sellerToken) =>
      app.inject({ method: 'GET', url: `/api/pos/live/frame/find?q=${encodeURIComponent(q)}`, headers: auth(token) });

    const byCode = await find('а 12'); // Cyrillic «а», a space — the code as a buyer writes it
    expect(byCode.statusCode).toBe(200);
    expect(byCode.json().items[0]).toMatchObject({ product_id: productId, match: 'code', code: 'A12', codes: ['A12'] });

    expect((await find('2900000001234')).json().items[0]).toMatchObject({ product_id: productId, match: 'barcode' });
    expect((await find('ромаш')).json().items.map((i: { product_id: number }) => i.product_id)).toEqual([productId]);
    expect((await find('нічого такого')).json().items).toEqual([]);
    expect((await find('  ')).statusCode).toBe(400);
    expect((await find('A12', bare.sellerToken)).statusCode).toBe(404);
  });

  it('draws the frame: sizes in order, free, held and queued (ЕФ3)', async () => {
    const { id: broadcastId } = await openBroadcast(store.storeId, null);
    await comment('A12 98', buyer(), broadcastId); // the last 98 — held
    await comment('A12 98', buyer(), broadcastId); // the next one queues
    const res = await app.inject({
      method: 'GET',
      url: `/api/pos/live/frame/${productId}?code=a12`,
      headers: auth(store.sellerToken),
    });
    expect(res.statusCode).toBe(200);
    const frame = res.json();
    expect(frame).toMatchObject({ code: 'A12', filter: {}, product: { id: productId, name: 'Сукня «Ромашка»' } });
    expect(frame.variants.map((v: { id: number }) => v.id)).toEqual([v98, v104]);
    expect(frame.variants[0]).toMatchObject({ stock: 1, free: 0, held: 1, waitlist: 1 });
    expect(frame.variants[1]).toMatchObject({ stock: 2, free: 2, held: 0, waitlist: 0 });

    const desk = await app.inject({ method: 'GET', url: '/api/pos/live/desk', headers: auth(store.sellerToken) });
    expect(desk.json().store_id).toBe(store.storeId);

    const foreign = await app.inject({
      method: 'GET',
      url: `/api/pos/live/frame/${productId}`,
      headers: auth(bare.sellerToken),
    });
    expect(foreign.statusCode).toBe(404);
    const missing = await app.inject({ method: 'GET', url: '/api/pos/live/frame/999999999', headers: auth(store.sellerToken) });
    expect(missing.json()).toMatchObject({ code: 'product_not_found' });
  });

  it('lists the broadcasts with what each left, newest first (ЕФ4)', async () => {
    const first = await openBroadcast(store.storeId, null);
    await comment('A12 98', buyer(), first.id); // held
    await comment('A12', buyer(), first.id); // which size?
    await endBroadcast(store.storeId, 'stop');
    const second = await openBroadcast(store.storeId, null);
    const b = buyer();
    await comment('A12 104 x2', b, second.id); // two held by one buyer
    await comment('A12 98', buyer(), second.id); // the last 98 is gone — queued

    const res = await app.inject({ method: 'GET', url: '/api/pos/live/broadcasts', headers: auth(store.sellerToken) });
    expect(res.statusCode).toBe(200);
    const [now, before] = res.json().broadcasts;
    expect(now).toMatchObject({ id: second.id, live: true, claims: 2, buyers: 2, held: 1, held_cents: 100000, waitlist: 1, action: 0 });
    expect(before).toMatchObject({ id: first.id, live: false, claims: 2, buyers: 2, held: 1, held_cents: 10000, action: 1 }) // the seeded 98 costs 100 ₴;

    const none = await app.inject({ method: 'GET', url: '/api/pos/live/broadcasts', headers: auth(bare.sellerToken) });
    expect(none.statusCode).toBe(404);
  });

  it('resumes an open broadcast and ends one left open past 12 hours', async () => {
    const a = await openBroadcast(store.storeId, null);
    expect((await openBroadcast(store.storeId, null)).id).toBe(a.id);
    await pool.query(`UPDATE pos_live_broadcasts SET started_at = NOW() - INTERVAL '13 hours' WHERE id = $1`, [a.id]);
    const b = await openBroadcast(store.storeId, null);
    expect(b.id).not.toBe(a.id);
    const old = await readDesk(store.storeId, a.id);
    expect(old.broadcast).toMatchObject({ live: false, end_reason: 'timeout' });
  });

  // ── ЕФ8: the broadcast's settings ─────────────────────────────────────

  it('saves the broadcast settings for the owner only, a bad field refusing the whole save (ЕФ8)', async () => {
    const get = (token: string) =>
      app.inject({ method: 'GET', url: '/api/pos/live/broadcast-settings', headers: auth(token) });
    const put = (payload: unknown, token = store.ownerToken) =>
      app.inject({ method: 'PUT', url: '/api/pos/live/broadcast-settings', headers: auth(token), payload });

    expect((await get(store.ownerToken)).json()).toEqual({
      hold_minutes: 120,
      night_pause: true,
      waitlist_limit: 10,
      paths: { link: true, reserves: true, bot: true },
      // ЕФ9, Е2/Е3: on by default, after three lapsed holds.
      frame_claims: true,
      hoarder_lapses: 3,
      // ЕФ10, Е21/Е19: a cart from the till holds 3 days; «Кошик за ніком» off.
      till_hold_minutes: 4320,
      nick_cart: false,
    });
    expect((await get(store.sellerToken)).statusCode).toBe(403);
    expect((await put({ hold_minutes: 240 }, store.sellerToken)).statusCode).toBe(403);
    expect((await get(bare.ownerToken)).statusCode).toBe(404);

    const saved = await put({ hold_minutes: 240, paths: { bot: false }, frame_claims: true, hoarder_lapses: 2 });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      hold_minutes: 240,
      night_pause: true,
      paths: { link: true, reserves: true, bot: false },
      frame_claims: true,
      hoarder_lapses: 2,
    });

    const bad = await put({ hold_minutes: 5, waitlist_limit: 3 });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('bad_hold_minutes');
    expect((await put({ paths: { link: 'так' } })).statusCode).toBe(400);
    expect((await put({ hoarder_lapses: 11 })).statusCode).toBe(400);
    // Nothing of the refused saves was written.
    expect((await get(store.ownerToken)).json()).toMatchObject({ hold_minutes: 240, waitlist_limit: 10 });
  });

  it('gives a «беру» to the goods in the frame only when the setting is on (ЕФ8, П3)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const frame = (payload: unknown) =>
      app.inject({ method: 'PUT', url: '/api/pos/live/frame', headers: auth(store.sellerToken), payload });

    const set = await frame({ product_id: productId, code: 'а12' });
    expect(set.json()).toEqual({ live: true, product_id: productId, code: 'A12' });

    // Switched off by the owner: «беру 104» is chat.
    await pool.query(`INSERT INTO pos_live_settings (store_id, frame_claims) VALUES ($1, FALSE)`, [store.storeId]);
    expect(await comment('беру 104', buyer(), broadcast.id)).toBeNull();

    // On — the default since ЕФ9 (Е2), a store with no settings saved included.
    await pool.query(`DELETE FROM pos_live_settings WHERE store_id = $1`, [store.storeId]);
    const taken = await comment('беру 104', buyer(), broadcast.id);
    expect(taken).toMatchObject({ status: 'held', source: 'frame', code: 'A12', variant: { id: v104 } });
    const plus = await comment('+', buyer(), broadcast.id);
    expect(plus).toMatchObject({ status: 'needs_size', source: 'frame', reason: 'no_size' });
    // Chat stays chat even with the frame on.
    expect(await comment('хочу побачити ближче', buyer(), broadcast.id)).toBeNull();
    expect(await comment('а 98 є?', buyer(), broadcast.id)).toBeNull();

    // The frame cleared — nothing to take.
    expect((await frame({ product_id: null })).json()).toEqual({ live: true, product_id: null, code: null });
    expect(await comment('беру', buyer(), broadcast.id)).toBeNull();

    // A code of another product is dropped: the whole product is the frame.
    expect((await frame({ product_id: oneProduct, code: 'A12' })).json()).toMatchObject({ code: null });
    expect(await comment('моє', buyer(), broadcast.id)).toMatchObject({ status: 'held', variant: { id: oneVariant } });

    await endBroadcast(store.storeId, 'stop');
    expect((await frame({ product_id: productId })).json()).toEqual({ live: false, product_id: null, code: null });
  });

  it('marks a buyer «лише після оплати»: claims hold nothing and the goods go to someone else (ЕФ8)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const hoarder = buyer();
    const first = await comment('K7', hoarder, broadcast.id);
    expect(first).toMatchObject({ status: 'held', soft: false });
    const queued = await comment('K7', buyer(), broadcast.id);
    expect(queued).toMatchObject({ status: 'waitlist' });

    const mark = (payload: unknown, id = first!.buyer!.id) =>
      app.inject({ method: 'POST', url: `/api/pos/live/buyers/${id}/marks`, headers: auth(store.sellerToken), payload });
    const marked = await mark({ first_paid: true });
    expect(marked.json()).toEqual({ id: first!.buyer!.id, first_paid: true, first_paid_auto: false, blocked: false });

    // The hat went to the queue; the hoarder's claim stays, soft.
    const desk = await readDesk(store.storeId, broadcast.id);
    const byId = new Map(desk.claims.map((c) => [c.id, c]));
    expect(byId.get(first!.id)).toMatchObject({ status: 'held', soft: true, buyer: { first_paid: true } });
    expect(byId.get(queued!.id)).toMatchObject({ status: 'held', soft: false });
    expect(await freeOf(oneVariant)).toBe(0);

    // A new comment of theirs holds nothing: another buyer still gets the 104.
    const soft = await comment('A12 104 x2', hoarder, broadcast.id);
    expect(soft).toMatchObject({ status: 'held', soft: true, quantity: 2 });
    expect(await freeOf(v104)).toBe(2);
    expect(await comment('A12 104', buyer(), broadcast.id)).toMatchObject({ status: 'held', soft: false });

    // Off again: the 104s are free enough for one of two — a hold only where it fits.
    expect((await mark({ first_paid: false })).json()).toMatchObject({ first_paid: false });
    const after = new Map((await readDesk(store.storeId, broadcast.id)).claims.map((c) => [c.id, c]));
    expect(after.get(soft!.id)).toMatchObject({ soft: true }); // 2 asked, 1 free
    expect(after.get(first!.id)).toMatchObject({ soft: true }); // someone else holds the hat now

    expect((await mark({})).statusCode).toBe(400);
    expect((await mark({ first_paid: true }, 999999999)).statusCode).toBe(404);
  });

  it('blocks a buyer from the desk: their open claims close and the queue moves (ЕФ8)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const b = buyer();
    const held = await comment('K7', b, broadcast.id);
    const queued = await comment('K7', buyer(), broadcast.id);
    const res = await app.inject({
      method: 'POST',
      url: `/api/pos/live/buyers/${held!.buyer!.id}/marks`,
      headers: auth(store.sellerToken),
      payload: { blocked: true },
    });
    expect(res.json()).toMatchObject({ blocked: true });
    const desk = new Map((await readDesk(store.storeId, broadcast.id)).claims.map((c) => [c.id, c]));
    expect(desk.get(held!.id)).toMatchObject({ status: 'cancelled', reason: 'blocked' });
    expect(desk.get(queued!.id)).toMatchObject({ status: 'held' });
    expect(await comment('A12 104', b, broadcast.id)).toMatchObject({ status: 'cancelled', reason: 'blocked' });
  });

  it('marks a buyer whose holds keep lapsing «лише після оплати» by the rule (ЕФ8)', async () => {
    await pool.query(`INSERT INTO pos_live_settings (store_id, hoarder_lapses) VALUES ($1, 2)`, [store.storeId]);
    const b = buyer();
    for (let round = 0; round < 2; round += 1) {
      const broadcast = await openBroadcast(store.storeId, null);
      const claim = await comment('K7', b, broadcast.id);
      expect(claim).toMatchObject({ status: 'held' });
      await endBroadcast(store.storeId, 'stop');
      await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [claim!.id]);
      await expireLiveClaims();
      const { rows } = await pool.query(`SELECT first_paid, first_paid_auto FROM pos_live_buyers WHERE id = $1`, [
        claim!.buyer!.id,
      ]);
      expect(rows[0]).toEqual(round === 0 ? { first_paid: false, first_paid_auto: false } : { first_paid: true, first_paid_auto: true });
    }
  });

  it('counts a hoarder’s lapses after the desk unmarked them, and an expired order does not reset them (ЕФ8)', async () => {
    await pool.query(`INSERT INTO pos_live_settings (store_id, hoarder_lapses) VALUES ($1, 2)`, [store.storeId]);
    const b = buyer();
    const flag = async (id: number) =>
      (await pool.query(`SELECT first_paid, first_paid_auto FROM pos_live_buyers WHERE id = $1`, [id])).rows[0];
    const lapse = async () => {
      const broadcast = await openBroadcast(store.storeId, null);
      const claim = await comment('K7', b, broadcast.id);
      expect(claim).toMatchObject({ status: 'held', soft: false });
      await endBroadcast(store.storeId, 'stop');
      await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [claim!.id]);
      await expireLiveClaims();
      return claim!.buyer!.id;
    };

    const buyerId = await lapse();
    expect(await flag(buyerId)).toEqual({ first_paid: false, first_paid_auto: false });
    // An order that lapsed unpaid is no proof the buyer pays.
    await pool.query(
      `INSERT INTO pos_online_orders (store_id, number, client_uuid, buyer_name, buyer_phone, payment, status, total_cents, source, live_buyer_id)
       VALUES ($1, 900001, gen_random_uuid(), 'Олена', '380671234567', 'cod_np', 'expired', 0, 'live', $2)`,
      [store.storeId, buyerId]
    );
    try {
      await lapse();
      expect(await flag(buyerId)).toEqual({ first_paid: true, first_paid_auto: true });

      // The desk takes it off: the rule starts counting again, from then.
      const res = await app.inject({
        method: 'POST',
        url: `/api/pos/live/buyers/${buyerId}/marks`,
        headers: auth(store.sellerToken),
        payload: { first_paid: false },
      });
      expect(res.json()).toMatchObject({ first_paid: false, first_paid_auto: false });
      await lapse();
      expect(await flag(buyerId)).toEqual({ first_paid: false, first_paid_auto: false });
      await lapse();
      expect(await flag(buyerId)).toEqual({ first_paid: true, first_paid_auto: true });
    } finally {
      await pool.query(`DELETE FROM pos_online_orders WHERE store_id = $1`, [store.storeId]);
    }
  });

  it('keeps a «лише після оплати» buyer’s queue entry out of the queue’s limit and places (ЕФ8)', async () => {
    await pool.query(`INSERT INTO pos_live_settings (store_id, waitlist_limit) VALUES ($1, 1)`, [store.storeId]);
    const broadcast = await openBroadcast(store.storeId, null);
    expect(await comment('K7', buyer(), broadcast.id)).toMatchObject({ status: 'held' });
    const hoarder = await comment('K7', buyer(), broadcast.id);
    expect(hoarder).toMatchObject({ status: 'waitlist' });
    await app.inject({
      method: 'POST',
      url: `/api/pos/live/buyers/${hoarder!.buyer!.id}/marks`,
      headers: auth(store.sellerToken),
      payload: { first_paid: true },
    });

    // The queue of one is not full: the hoarder's entry would hold nothing in its turn.
    const next = await comment('K7', buyer(), broadcast.id);
    expect(next).toMatchObject({ status: 'waitlist' });
    const desk = new Map((await readDesk(store.storeId, broadcast.id)).claims.map((c) => [c.id, c]));
    expect(desk.get(next!.id)).toMatchObject({ waitlist_position: 1 });
    expect(desk.get(hoarder!.id)).toMatchObject({ status: 'waitlist', soft: true, waitlist_position: 1 });
    expect(await comment('K7', buyer(), broadcast.id)).toMatchObject({ status: 'cancelled', reason: 'waitlist_full' });
  });

  it('reads a «беру» past emoji and «@mentions» for the goods in the frame (ЕФ8, П3)', async () => {
    await pool.query(`INSERT INTO pos_live_settings (store_id, frame_claims) VALUES ($1, TRUE)`, [store.storeId]);
    const broadcast = await openBroadcast(store.storeId, null);
    const set = await app.inject({
      method: 'PUT',
      url: '/api/pos/live/frame',
      headers: auth(store.sellerToken),
      payload: { product_id: productId },
    });
    expect(set.json()).toMatchObject({ live: true, product_id: productId });

    expect(await comment('моє 😍 104', buyer(), broadcast.id)).toMatchObject({
      status: 'held',
      source: 'frame',
      variant: { id: v104 },
    });
    expect(await comment('@evelin_shop беру 98❤️', buyer(), broadcast.id)).toMatchObject({
      status: 'held',
      source: 'frame',
      variant: { id: v98 },
    });
    expect(await comment('беру❤️', buyer(), broadcast.id)).toMatchObject({ status: 'needs_size', source: 'frame' });
    expect(await comment('😍😍', buyer(), broadcast.id)).toBeNull();
  });

  // ── ЕФ9-А ──────────────────────────────────────────────────────────

  it('holds what is free of «x2» and queues the rest as a claim of its own (ЕФ9, Е7)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const b = buyer();
    const claim = await comment('A12 98 x2', b, broadcast.id);
    expect(claim).toMatchObject({ status: 'held', quantity: 1, requested: 1 });
    const desk = (await readDesk(store.storeId, broadcast.id)).claims;
    const rest = desk.find((c) => c.id !== claim!.id && c.buyer?.id === claim!.buyer!.id);
    expect(rest).toMatchObject({ status: 'waitlist', quantity: 1, requested: 1, note: 'remainder', variant: { id: v98 } });
    expect(rest?.waitlist_position).toBe(1);
    // It keeps the first claim's place: one who wrote later stands behind it.
    const later = await comment('A12 98', buyer(), broadcast.id);
    const places = new Map((await readDesk(store.storeId, broadcast.id)).claims.map((c) => [c.id, c.waitlist_position]));
    expect(places.get(later!.id)).toBe(2);
  });

  it('queues the rest of a «x2» that gets only part of the goods when its turn comes (ЕФ9, Е7)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const first = await comment('K7', buyer(), broadcast.id);
    const second = await comment('K7 x2', buyer(), broadcast.id);
    expect(second).toMatchObject({ status: 'waitlist', requested: 2 });
    await cancelClaim(store.storeId, first!.id);
    const desk = (await readDesk(store.storeId, broadcast.id)).claims.filter((c) => c.buyer?.id === second!.buyer!.id);
    expect(desk.find((c) => c.id === second!.id)).toMatchObject({ status: 'held', quantity: 1, requested: 1 });
    expect(desk.find((c) => c.id !== second!.id)).toMatchObject({ status: 'waitlist', quantity: 1, note: 'remainder' });
  });

  it('gives what a «x2» let go to the next in the queue, not back to the same buyer (ЕФ9, Е7)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const claim = await comment('K7 x2', buyer(), broadcast.id);
    const next = await comment('K7', buyer(), broadcast.id);
    expect(next).toMatchObject({ status: 'waitlist', waitlist_position: 2 });
    await cancelClaim(store.storeId, claim!.id);
    const desk = (await readDesk(store.storeId, broadcast.id)).claims;
    expect(desk.find((c) => c.id === next!.id)).toMatchObject({ status: 'held' });
    // The rest of the same «x2» closed with it.
    expect(desk.find((c) => c.note === 'remainder')).toMatchObject({ status: 'cancelled', reason: 'desk' });
  });

  it('puts the rest of a lapsed «x2» behind the others in the queue (ЕФ9, Е7)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const claim = await comment('K7 x2', buyer(), broadcast.id);
    const next = await comment('K7', buyer(), broadcast.id);
    await endBroadcast(store.storeId, 'stop');
    const lapse = async (id: number) => {
      await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
      await expireLiveClaims();
      return (await readDesk(store.storeId, broadcast.id)).claims;
    };
    const first = await lapse(claim!.id);
    expect(first.find((c) => c.id === claim!.id)).toMatchObject({ status: 'expired' });
    expect(first.find((c) => c.id === next!.id)).toMatchObject({ status: 'held' });
    expect(first.find((c) => c.note === 'remainder')).toMatchObject({ status: 'waitlist', waitlist_position: 1 });
    // It still has its turn once the others had theirs.
    const second = await lapse(next!.id);
    expect(second.find((c) => c.note === 'remainder')).toMatchObject({ status: 'held' });
  });

  it('gives goods back on the shelf to the queue only when the desk says so (ЕФ9, Е8)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await comment('K7', buyer(), broadcast.id);
    const queued = await comment('K7', buyer(), broadcast.id);
    expect(queued).toMatchObject({ status: 'waitlist', free_now: 0 });

    // A receipt brought one more: nothing moves by itself, the desk sees it is free.
    await setStock(oneVariant, 2);
    const seen = (await readDesk(store.storeId, broadcast.id)).claims.find((c) => c.id === queued!.id);
    expect(seen).toMatchObject({ status: 'waitlist', free_now: 1 });

    const promote = (variant_id: unknown, token = store.sellerToken) =>
      app.inject({ method: 'POST', url: '/api/pos/live/waitlist/promote', headers: auth(token), payload: { variant_id } });
    const res = await promote(oneVariant);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ promoted: 1, claim_ids: [queued!.id] });
    const now = (await readDesk(store.storeId, broadcast.id)).claims.find((c) => c.id === queued!.id);
    expect(now).toMatchObject({ status: 'held', free_now: null });
    expect(now?.expires_at).toBeNull();
    // Nothing more to give: the same answer, no error.
    expect((await promote(oneVariant)).json()).toEqual({ promoted: 0, claim_ids: [] });
    // Another store's variant, or nothing at all, is refused.
    const other = await seedProduct(bare.storeId, { name: 'Чуже', attributes: { size: '1' }, quantity: 3 });
    expect((await promote(other.variantId)).statusCode).toBe(404);
    expect((await promote(undefined)).statusCode).toBe(400);
    expect((await promote(oneVariant, bare.sellerToken)).statusCode).toBe(404);
  });

  it('turns «беру» and «лише після оплати» on once for stores that saved before, never after (ЕФ9, Е2/Е3)', async () => {
    await pool.query(`INSERT INTO pos_live_settings (store_id, frame_claims, hoarder_lapses) VALUES ($1, FALSE, 0)`, [
      store.storeId,
    ]);
    // Every boot runs the migration again: an owner's «off» after it stays off.
    await pool.query(readMigration('156_pos_live_defaults.sql'));
    const { rows } = await pool.query(`SELECT frame_claims, hoarder_lapses FROM pos_live_settings WHERE store_id = $1`, [
      store.storeId,
    ]);
    expect(rows[0]).toEqual({ frame_claims: false, hoarder_lapses: 0 });
  });
});

