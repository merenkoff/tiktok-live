// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.super.kitchens.test.ts — the kitchen network as the super
// admin reads it, and linking a cafe to a kitchen in one step with the modules
// both ends need (TechDocs/POS_SUPER_ADMIN_V2.md, СА4).
//
// The network is one answer for the whole deployment and the catalog one table,
// while this file shares its database with every other suite: it reads only its
// own stores out of the answer, and of the catalog it owns exactly two cards —
// `vertical-cafe` and `remote-kitchen` — through releases 91.x.x of its own.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { resetSuperRateLimiter } from '../pos/core/superAuth.js';
import { registerRelease, setCurrentRelease } from '../pos/module-catalog.service.js';
import * as rk from '../pos/remote-kitchen.service.js';
import type { KitchenNetwork } from '../pos/super-kitchens.service.js';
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

const PASSWORD = 'correct-horse-battery-staple';
const OWNED = ['vertical-cafe', 'remote-kitchen'];
const url = (id: string) => `https://the-live.shop/api/modules/${id}/91.0.1/remote-entry.js`;

describe.skipIf(!hasDb)('the kitchen network (super admin)', () => {
  let app: FastifyInstance;
  let kitchen: TestStore;
  let cafe: TestStore;
  let second: TestStore;
  let boutique: TestStore;
  let token = '';
  const before = new Map<string, number | null>();

  const headers = () => ({ 'x-pos-super-token': token });
  const network = async (): Promise<KitchenNetwork> =>
    (await app.inject({ method: 'GET', url: '/api/pos/super/remote-kitchen/network', headers: headers() })).json();
  const storeOf = async (id: number) => (await network()).stores.find((s) => s.id === id);
  const linksOf = async (ids: number[]) =>
    (await network()).links.filter((l) => ids.includes(l.cafe_store_id) || ids.includes(l.kitchen_store_id));
  const link = (body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/api/pos/super/remote-kitchen/links', headers: headers(), payload: body });
  const remotesOf = async (storeId: number) =>
    Object.keys((await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [storeId])).rows[0].module_remotes).sort();
  /** Give both owned cards a current release — what a real deployment has after a Module Release. */
  const release = async () => {
    for (const id of OWNED) {
      const { release: row } = await registerRelease({ moduleId: id, url: url(id), source: 'manual' });
      await setCurrentRelease(id, row.id);
    }
  };

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    kitchen = await createTestStore('rknet_kitchen');
    cafe = await createTestStore('rknet_cafe');
    second = await createTestStore('rknet_second');
    boutique = await createTestStore('rknet_shop');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [
      [kitchen.storeId, cafe.storeId, second.storeId],
    ]);
    await pool.query(`UPDATE pos_stores SET public_phone = '+380 44 111 22 33' WHERE id = $1`, [kitchen.storeId]);
    const login = await app.inject({ method: 'POST', url: '/api/pos/super/login', payload: { password: PASSWORD } });
    token = login.json().token;
    const rows = await pool.query(`SELECT id, current_release_id FROM pos_module_catalog WHERE id = ANY($1::text[])`, [OWNED]);
    for (const row of rows.rows) before.set(row.id, row.current_release_id === null ? null : Number(row.current_release_id));
  }, 120000);

  afterAll(async () => {
    for (const id of OWNED) {
      await pool.query(`UPDATE pos_module_catalog SET current_release_id = $2 WHERE id = $1`, [id, before.get(id) ?? null]);
    }
    await pool.query(`DELETE FROM pos_module_releases WHERE version LIKE '91.%' AND module_id = ANY($1::text[])`, [OWNED]);
    await app?.close();
    for (const s of [kitchen, cafe, second, boutique]) await dropTestStore(s?.storeId);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  beforeEach(() => resetSuperRateLimiter());

  it('is the super admin’s alone', async () => {
    for (const h of [{}, auth(kitchen.ownerToken), auth(kitchen.sellerToken)]) {
      expect((await app.inject({ method: 'GET', url: '/api/pos/super/remote-kitchen/network', headers: h })).statusCode).toBe(401);
      const post = await app.inject({
        method: 'POST',
        url: '/api/pos/super/remote-kitchen/links',
        headers: h,
        payload: { cafe_store_id: cafe.storeId, kitchen_store_id: kitchen.storeId, kitchen_title: 'Кухня', connect_modules: true },
      });
      expect(post.statusCode).toBe(401);
    }
    expect(await linksOf([cafe.storeId, kitchen.storeId])).toEqual([]);
  });

  it('lists every store that cooks with what a link needs of it — and no store that does not', async () => {
    const net = await network();
    expect(net.stores.some((s) => s.id === boutique.storeId)).toBe(false);
    expect(net.stores.find((s) => s.id === kitchen.storeId)).toEqual({
      id: kitchen.storeId,
      name: expect.any(String),
      slug: expect.any(String),
      status: 'live',
      public_phone: '+380 44 111 22 33',
      cooks: true,
      has_vertical_module: false,
      has_module: false,
      sellers: 1,
      sellers_closed: 0,
      accepting: true,
      paused_until: null,
      load_minutes: 0,
    });
  });

  it('says how many sellers the section is closed for, and whether a kitchen takes requests now', async () => {
    await pool.query(`UPDATE pos_staff SET blocked_sections = ARRAY['remote-kitchen'] WHERE id = $1`, [cafe.sellerId]);
    expect(await storeOf(cafe.storeId)).toMatchObject({ sellers: 1, sellers_closed: 1 });
    await pool.query(`UPDATE pos_staff SET blocked_sections = '{}' WHERE id = $1`, [cafe.sellerId]);

    const pause = (until: string) =>
      pool.query(
        `INSERT INTO pos_kitchen_status (kitchen_store_id, accepting, paused_until, load_minutes)
         VALUES ($1, FALSE, ${until}, 10)
         ON CONFLICT (kitchen_store_id) DO UPDATE SET accepting = FALSE, paused_until = EXCLUDED.paused_until, load_minutes = 10`,
        [kitchen.storeId]
      );
    await pause(`NOW() + INTERVAL '20 minutes'`);
    const paused = await storeOf(kitchen.storeId);
    expect(paused).toMatchObject({ accepting: false, load_minutes: 10 });
    expect(Date.parse(paused!.paused_until!)).toBeGreaterThan(Date.now());
    // A pause past its end has lifted itself.
    await pause(`NOW() - INTERVAL '1 minute'`);
    expect(await storeOf(kitchen.storeId)).toMatchObject({ accepting: true, paused_until: null });
    await pool.query(`DELETE FROM pos_kitchen_status WHERE kitchen_store_id = $1`, [kitchen.storeId]);
  });

  describe('linking with the modules both ends need', () => {
    const pair = () => ({
      cafe_store_id: cafe.storeId,
      kitchen_store_id: kitchen.storeId,
      kitchen_title: 'Кухня Пульчинелли',
      kitchen_phone: '+380 44 111 22 33',
      transit_minutes: 15,
      connect_modules: true,
    });

    it('refuses the whole thing, in words, when a module has no release — and leaves both stores as they were', async () => {
      await pool.query(`UPDATE pos_module_catalog SET current_release_id = NULL WHERE id = ANY($1::text[])`, [OWNED]);
      const res = await link(pair());
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatch(/немає поточного релізу/);
      // The store it could not serve is named.
      expect(res.json().error).toMatch(/^«.+»: /);
      expect(await remotesOf(kitchen.storeId)).toEqual([]);
      expect(await remotesOf(cafe.storeId)).toEqual([]);
      expect(await linksOf([cafe.storeId])).toEqual([]);
    });

    it('refuses a pair that cannot be linked before it connects anything', async () => {
      await release();
      const cases: Array<[Record<string, unknown>, number, RegExp]> = [
        [{ ...pair(), kitchen_store_id: boutique.storeId }, 400, /Кухнею може бути лише заклад із кухнею/],
        [{ ...pair(), cafe_store_id: boutique.storeId }, 400, /Просити кухню може лише заклад із кухнею/],
        [{ ...pair(), kitchen_store_id: cafe.storeId }, 400, /різними магазинами/],
        [{ ...pair(), kitchen_title: '  ' }, 400, /назву кухні/],
        [{ ...pair(), transit_minutes: 500 }, 400, /Дорога/],
        [{ ...pair(), kitchen_store_id: 2_000_000_000 }, 404, /не знайдено/],
      ];
      for (const [body, status, words] of cases) {
        const res = await link(body);
        expect(res.statusCode, JSON.stringify(body)).toBe(status);
        expect(res.json().error).toMatch(words);
      }
      for (const s of [kitchen, cafe, boutique]) expect(await remotesOf(s.storeId)).toEqual([]);
    });

    it('connects the café screen and «Віддалена кухня» on both ends, then links them', async () => {
      await release();
      const res = await link(pair());
      expect(res.statusCode, res.body).toBe(201);
      const body = res.json();
      expect(body).toMatchObject({
        cafe_store_id: cafe.storeId,
        kitchen_store_id: kitchen.storeId,
        status: 'active',
        kitchen_title: 'Кухня Пульчинелли',
        transit_minutes: 15,
      });
      expect(body.connected).toEqual([
        { store_id: kitchen.storeId, modules: ['vertical-cafe', 'remote-kitchen'] },
        { store_id: cafe.storeId, modules: ['vertical-cafe', 'remote-kitchen'] },
      ]);
      for (const s of [kitchen, cafe]) {
        expect(await remotesOf(s.storeId)).toEqual(['remote-kitchen', 'vertical-cafe']);
        expect(await storeOf(s.storeId)).toMatchObject({ has_vertical_module: true, has_module: true });
      }
      const entry = (await pool.query(`SELECT module_remotes->'remote-kitchen' AS e FROM pos_stores WHERE id = $1`, [cafe.storeId])).rows[0].e;
      expect(entry).toMatchObject({ url: url('remote-kitchen'), title: 'Віддалена кухня', routePath: '/remote-kitchen' });

      expect(await linksOf([cafe.storeId])).toEqual([
        {
          id: body.id,
          cafe_store_id: cafe.storeId,
          kitchen_store_id: kitchen.storeId,
          status: 'active',
          kitchen_title: 'Кухня Пульчинелли',
          kitchen_phone: '+380 44 111 22 33',
          transit_minutes: 15,
          answer_seconds: 60,
          quote_ttl_seconds: 180,
          auto_confirm_max_min: 40,
          dishes: 0,
          week: { orders: 0, on_time: 0, untimed: 0, cancelled: 0, last_order_at: null },
        },
      ]);
    });

    it('done again it adds nothing: the same link, and no module connected twice', async () => {
      const first = (await linksOf([cafe.storeId]))[0];
      const again = await link({ ...pair(), transit_minutes: 20 });
      expect(again.statusCode).toBe(201);
      expect(again.json()).toMatchObject({ id: first.id, transit_minutes: 20, connected: [] });
      expect(await linksOf([cafe.storeId])).toHaveLength(1);
    });

    it('a second cafe of the same kitchen gets only what IT lacks', async () => {
      const res = await link({ ...pair(), cafe_store_id: second.storeId });
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().connected).toEqual([{ store_id: second.storeId, modules: ['vertical-cafe', 'remote-kitchen'] }]);
      expect((await linksOf([kitchen.storeId])).map((l) => l.cafe_store_id).sort()).toEqual([cafe.storeId, second.storeId].sort());
    });

    it('a cafe that already has a kitchen is refused another, with nothing connected for the attempt', async () => {
      const other = await createTestStore('rknet_other');
      try {
        await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = $1`, [other.storeId]);
        const res = await link({ ...pair(), kitchen_store_id: other.storeId });
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toMatch(/вже є кухня/);
        expect(await remotesOf(other.storeId)).toEqual([]);
      } finally {
        await dropTestStore(other.storeId);
      }
    });

    it('without the flag the route is the one it always was: a link and nothing else', async () => {
      const a = await createTestStore('rknet_plain_a');
      const b = await createTestStore('rknet_plain_b');
      try {
        await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [[a.storeId, b.storeId]]);
        const res = await link({ cafe_store_id: a.storeId, kitchen_store_id: b.storeId, kitchen_title: 'Кухня' });
        expect(res.statusCode).toBe(201);
        expect(res.json()).toMatchObject({ cafe_store_id: a.storeId, kitchen_store_id: b.storeId, transit_minutes: 10, connected: [] });
        expect(await remotesOf(a.storeId)).toEqual([]);
        expect(await remotesOf(b.storeId)).toEqual([]);
      } finally {
        await dropTestStore(a.storeId);
        await dropTestStore(b.storeId);
      }
    });
  });

  describe('what a link did lately', () => {
    let linkId = 0;
    /** One paid order, written as the till and the kitchen would have left it. */
    const order = async (o: {
      status: string;
      paidAgo: string;
      promisedIn?: string | null;
      arrivedIn?: string | null;
      delayed?: number;
    }) => {
      const row = await pool.query(
        `INSERT INTO pos_remote_orders
           (link_id, cafe_store_id, kitchen_store_id, client_uuid, status, transit_minutes, paid_at, promised_at, arrived_at)
         VALUES ($1, $2, $3, $4, $5, 10,
                 NOW() - $6::interval,
                 CASE WHEN $7::text IS NULL THEN NULL ELSE NOW() - $6::interval + $7::interval END,
                 CASE WHEN $8::text IS NULL THEN NULL ELSE NOW() - $6::interval + $8::interval END)
         RETURNING id`,
        [linkId, cafe.storeId, kitchen.storeId, randomUUID(), o.status, o.paidAgo, o.promisedIn ?? null, o.arrivedIn ?? null]
      );
      if (o.delayed) {
        await pool.query(
          `INSERT INTO pos_remote_order_events (remote_order_id, kind, payload) VALUES ($1, 'delayed', $2::jsonb)`,
          [row.rows[0].id, JSON.stringify({ minutes: o.delayed })]
        );
      }
    };

    it('counts a week of paid orders: reached the cafe, on time by the FIRST promise, cancelled', async () => {
      linkId = (await linksOf([cafe.storeId]))[0].id;
      // On time: promised in 40 minutes, at the cafe in 35.
      await order({ status: 'handed_over', paidAgo: '2 hours', promisedIn: '40 minutes', arrivedIn: '35 minutes' });
      // The kitchen added 10 minutes and met the MOVED promise (50) — the guest was told 40.
      await order({ status: 'arrived', paidAgo: '1 day', promisedIn: '50 minutes', arrivedIn: '47 minutes', delayed: 10 });
      // Agreed by phone offline and filed late: it reached the guest, nobody timed it.
      await order({ status: 'handed_over', paidAgo: '3 days', promisedIn: '30 minutes', arrivedIn: null });
      // Cancelled in the kitchen: never reached the cafe.
      await order({ status: 'cancelled', paidAgo: '4 days', promisedIn: '30 minutes' });
      // Older than a week, and one still cooking: neither is in the count.
      await order({ status: 'handed_over', paidAgo: '8 days', promisedIn: '30 minutes', arrivedIn: '20 minutes' });
      await order({ status: 'cooking', paidAgo: '10 minutes', promisedIn: '30 minutes' });
      // A request nobody paid for is not an order.
      await pool.query(
        `INSERT INTO pos_remote_orders (link_id, cafe_store_id, kitchen_store_id, client_uuid, status) VALUES ($1, $2, $3, $4, 'requested')`,
        [linkId, cafe.storeId, kitchen.storeId, randomUUID()]
      );

      const mine = (await linksOf([cafe.storeId])).find((l) => l.id === linkId)!;
      expect(mine.week).toMatchObject({ orders: 3, on_time: 1, untimed: 1, cancelled: 1 });
      // The newest paid order of the week — the one still cooking.
      expect(Date.now() - Date.parse(mine.week.last_order_at!)).toBeLessThan(30 * 60_000);
      // The other cafe of the same kitchen has its own count.
      expect((await linksOf([second.storeId]))[0].week).toMatchObject({ orders: 0, cancelled: 0, last_order_at: null });
    });

    it('counts the kitchen dishes the cafe sells, and keeps a revoked link in the list', async () => {
      const { variantId: cafeDish } = await seedProduct(cafe.storeId, { name: 'Маргарита', quantity: 5 });
      const { variantId: kitchenDish } = await seedProduct(kitchen.storeId, { name: 'Маргарита (кухня)', quantity: 5 });
      const mine = await rk.findLinkForCafe(cafe.storeId);
      await rk.setLinkItem(mine!, cafeDish, kitchenDish);
      expect((await linksOf([cafe.storeId]))[0].dishes).toBe(1);

      const patch = await app.inject({
        method: 'PATCH',
        url: `/api/pos/super/remote-kitchen/links/${(await linksOf([second.storeId]))[0].id}`,
        headers: headers(),
        payload: { status: 'revoked' },
      });
      expect(patch.statusCode).toBe(200);
      expect((await linksOf([second.storeId]))[0].status).toBe('revoked');
    });

    it('keeps an end whose type of business moved off the café — as not cooking — so its link can still be revoked', async () => {
      await pool.query(`UPDATE pos_stores SET vertical = 'clothing' WHERE id = $1`, [cafe.storeId]);
      try {
        const net = await network();
        expect(net.stores.find((s) => s.id === cafe.storeId)).toMatchObject({ cooks: false });
        expect(net.links.some((l) => l.cafe_store_id === cafe.storeId && l.status !== 'revoked')).toBe(true);
        // A store that is no end of any link and does not cook stays out.
        expect(net.stores.some((s) => s.id === boutique.storeId)).toBe(false);
      } finally {
        await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = $1`, [cafe.storeId]);
      }
    });

    it('carries counts and names only — never a price, a dish of an order or a guest', async () => {
      const text = JSON.stringify(await network());
      for (const word of ['price', 'cents', 'guest_label', 'note', 'items', 'receipt', 'client_uuid']) {
        expect(text.includes(`"${word}`), word).toBe(false);
      }
    });
  });
});
