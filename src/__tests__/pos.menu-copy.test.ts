// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.menu-copy.test.ts — the menu from store to store
// (TechDocs/POS_STORE_GROUPS.md, СК4): the owner of a group, signed in to store
// B, takes cards from store A. A preview writes nothing; an apply makes the
// cards with their sizes, recipes (ingredients copied as cards the till does
// not sell), tags and questions, remembers what became what, and a re-run
// updates instead of duplicating — prices only with «Ціни теж». A match by
// article can be undone; a taken article is dropped and said; a card whose
// ingredient is counted in another unit is refused alone; a remote kitchen's
// dish is refused on A's side and passed by on B's; and only the group's
// owner, in a store that connected the module, of the same type of business.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { createStaff } from '../pos/auth.service.js';
import * as rk from '../pos/remote-kitchen.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  dropTestStoreGroup,
  hasDb,
  issueToken,
  type TestStore,
} from './helpers/pos-fixtures.js';

const PASSWORD = 'menu-copy-super-password';
const IP = '10.87.0.1';

interface CopyRow {
  source_id: number;
  name: string;
  status: string;
  target: { id: number; name: string } | null;
  matched_by: string | null;
  reason: string | null;
  notes: string[];
  changes: Array<{ field: string }>;
}

describe.skipIf(!hasDb)('the menu from store to store (СК4)', () => {
  let app: FastifyInstance;
  let a: TestStore; // the kitchen: the cards come from here
  let b: TestStore; // the cafe: the session's store
  let shop: TestStore; // a clothing shop of the same group
  let outsider: TestStore; // a cafe outside the group — the remote kitchen of A's latte
  let superToken = '';
  let groupId = 0;
  let ownerA = '';
  let ownerB = '';
  const run = String(Date.now()).slice(-6);
  const ids: Record<string, number> = {};
  const variant: Record<string, number> = {};

  const call = (token: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: unknown) =>
    app.inject({ method, url: `/api/pos${url}`, headers: auth(token), ...(payload === undefined ? {} : { payload: payload as object }) });
  const ok = async (token: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: unknown) => {
    const res = await call(token, method, url, payload);
    expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
    return res.json();
  };
  const ownerLogin = async (slug: string) => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/pos/auth/owner/login',
      payload: { login: a.ownerLogin, password: a.ownerPassword, store_slug: slug },
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json().token as string;
  };
  const copy = (mode: 'preview' | 'apply', body: Record<string, unknown>, token = ownerB) =>
    call(token, 'POST', `/store-group/menu/sources/${a.storeId}/${mode}`, body);
  const rowOf = (rows: CopyRow[], sourceId: number) => rows.find((r) => r.source_id === sourceId)!;
  const productsIn = async (storeId: number) =>
    (await pool.query(`SELECT id, name, sellable, kind FROM pos_products WHERE store_id = $1 ORDER BY id`, [storeId])).rows;
  const product = async (storeId: number, name: string) => {
    const row = (await pool.query(`SELECT * FROM pos_products WHERE store_id = $1 AND name = $2`, [storeId, name])).rows[0];
    return row ? { ...row, id: Number(row.id) } : undefined;
  };
  const variantsOf = async (productId: number) =>
    (await pool.query(`SELECT * FROM pos_variants WHERE product_id = $1 ORDER BY id`, [productId])).rows;
  const make = async (token: string, body: Record<string, unknown>) => {
    const card = await ok(token, 'POST', '/products', body);
    return { id: card.id as number, variants: (card.variants as Array<{ id: number; label: string }>).map((v) => v.id) };
  };

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    a = await createTestStore('sk4_a');
    b = await createTestStore('sk4_b');
    shop = await createTestStore('sk4_shop');
    outsider = await createTestStore('sk4_out');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [
      [a.storeId, b.storeId, outsider.storeId],
    ]);
    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/super/login',
      headers: { 'x-real-ip': IP },
      payload: { password: PASSWORD },
    });
    superToken = login.json().token;
    const group = await app.inject({
      method: 'POST',
      url: '/api/pos/super/store-groups',
      headers: { 'x-pos-super-token': superToken, 'x-real-ip': IP },
      payload: {
        name: `Мережа ${run}`,
        members: [a, b, shop].map((s) => ({ store_id: s.storeId })),
        source_store_id: a.storeId,
        reason: 'власник попросив один вхід',
      },
    });
    expect(group.statusCode, group.body).toBe(201);
    groupId = group.json().id;
    await pool.query(
      `UPDATE pos_stores SET module_remotes = module_remotes || jsonb_build_object('store-group', 'https://x.test/store-group.js')
        WHERE id = ANY($1::bigint[])`,
      [[b.storeId, shop.storeId]]
    );
    ownerA = await ownerLogin(a.slug);
    ownerB = await ownerLogin(b.slug);

    // Store A's menu: ingredients, a prep, a pizza with its recipe, a tag and a question.
    const flour = await make(ownerA, {
      name: 'Борошно',
      sellable: false,
      variants: [{ attributes: {}, unit: 'г', price_cents: 0, cost_milli: 3550 }],
    });
    const cheese = await make(ownerA, {
      name: 'Сир моцарела',
      sellable: false,
      variants: [{ attributes: {}, unit: 'г', price_cents: 0, cost_milli: 42000 }],
    });
    const dough = await make(ownerA, {
      name: 'Тісто',
      sellable: false,
      kind: 'composite',
      stock_mode: 'derived',
      variants: [{ attributes: {}, unit: 'шт', price_cents: 0, components: [{ component_variant_id: flour.variants[0], quantity: 200 }] }],
    });
    const pizza = await make(ownerA, {
      name: 'Маргарита',
      description: 'Класика',
      composition: 'тісто, томати, моцарела',
      allergens: ['gluten', 'milk'],
      kind: 'composite',
      stock_mode: 'derived',
      variants: [
        {
          attributes: { size: '30 см' },
          unit: 'шт',
          price_cents: 20_000,
          components: [
            { component_variant_id: dough.variants[0], quantity: 1 },
            { component_variant_id: cheese.variants[0], quantity: 150 },
          ],
        },
        {
          attributes: { size: '50 см' },
          unit: 'шт',
          price_cents: 30_000,
          components: [
            { component_variant_id: dough.variants[0], quantity: 2 },
            { component_variant_id: cheese.variants[0], quantity: 250 },
          ],
        },
      ],
    });
    const latte = await make(ownerA, {
      name: 'Лате',
      variants: [{ attributes: {}, unit: 'шт', sku: `LATE-${run}`, price_cents: 6_000 }],
    });
    const tag = await ok(ownerA, 'POST', '/tags', { name: `Піца ${run}` });
    await ok(ownerA, 'PUT', `/products/${pizza.id}/tags`, { tag_ids: [tag.id] });
    const crust = await ok(ownerA, 'POST', '/modifier-groups', {
      name: `Борт ${run}`,
      min_select: 0,
      max_select: 1,
      modifiers: [
        { name: 'Сирний', price_delta_cents: 3_000, component_variant_id: cheese.variants[0], component_quantity: 50 },
        { name: 'Звичайний', price_delta_cents: 0 },
      ],
    });
    await ok(ownerA, 'PUT', `/modifier-groups/${crust.id}/products`, { product_ids: [pizza.id] });
    Object.assign(ids, { flour: flour.id, cheese: cheese.id, dough: dough.id, pizza: pizza.id, latte: latte.id, crust: crust.id });
    Object.assign(variant, { cheese: cheese.variants[0], latte: latte.variants[0] });
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await pool.query(`DELETE FROM pos_kitchen_links WHERE cafe_store_id = ANY($1::bigint[])`, [
      [a?.storeId, b?.storeId].filter(Boolean),
    ]);
    await dropTestStoreGroup(groupId);
    for (const s of [a, b, shop, outsider]) await dropTestStore(s?.storeId);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip LIKE '10.87.%'`);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip LIKE '10.87.%'`);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  it('lists the group’s other stores, and only the same type of business can be copied from', async () => {
    const sources = await ok(ownerB, 'GET', '/store-group/menu/sources');
    const byId = new Map((sources.stores as Array<{ id: number; same_vertical: boolean; products: number }>).map((s) => [s.id, s]));
    expect(byId.get(a.storeId)).toMatchObject({ same_vertical: true, products: 5 });
    expect(byId.get(shop.storeId)).toMatchObject({ same_vertical: false });
    expect(byId.has(b.storeId)).toBe(false);

    const list = await ok(ownerB, 'GET', `/store-group/menu/sources/${a.storeId}/products`);
    const pizza = (list.products as Array<Record<string, unknown>>).find((p) => p.id === ids.pizza);
    expect(pizza).toMatchObject({ kind: 'composite', has_recipe: true, variants: 2, copied_to: null, refused: null });
    expect(pizza!.tags).toEqual([`Піца ${run}`]);

    // A clothing shop of the same group: another type of business.
    const shopOwner = await ownerLogin(shop.slug);
    const fromShop = await call(shopOwner, 'GET', `/store-group/menu/sources/${a.storeId}/products`);
    expect(fromShop.statusCode).toBe(409);
  });

  it('previews without writing anything', async () => {
    const before = (await productsIn(b.storeId)).length;
    const res = await copy('preview', { product_ids: [ids.pizza, ids.latte] });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.mode).toBe('preview');
    const pizza = rowOf(body.products, ids.pizza);
    expect(pizza).toMatchObject({ status: 'create', target: null });
    expect(pizza.changes.map((c) => c.field)).toEqual(['variant_added', 'variant_added']);
    expect(pizza.notes.join(' ')).toContain('Складник «Тісто»');
    expect(pizza.notes.join(' ')).toContain(`Створено тег «Піца ${run}»`);
    expect(pizza.notes.join(' ')).toContain(`Створено питання «Борт ${run}»`);
    expect(body.ingredients.sort()).toEqual(['Борошно', 'Сир моцарела', 'Тісто']);
    expect(body.counts).toEqual({ create: 2, update: 0, skip: 0, refuse: 0 });
    expect((await productsIn(b.storeId)).length).toBe(before);
    expect((await pool.query(`SELECT 1 FROM pos_copy_products WHERE target_store_id = $1`, [b.storeId])).rows).toHaveLength(0);
  });

  it('applies: the cards, their recipes on B’s own ingredients, the tag, the question; stock 0; the journal', async () => {
    await pool.query("UPDATE pos_products SET image_url='/pos-uploads/source.jpg' WHERE id=$1", [ids.pizza]);
    const res = await copy('apply', { product_ids: [ids.pizza, ids.latte] });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().counts).toEqual({ create: 2, update: 0, skip: 0, refuse: 0 });

    const pizza = await product(b.storeId, 'Маргарита');
    expect(pizza).toMatchObject({ kind: 'composite', stock_mode: 'derived', sellable: true, composition: 'тісто, томати, моцарела' });
    expect(pizza.image_url).toBeNull();
    expect(pizza.allergens).toEqual(['gluten', 'milk']);
    const sizes = await variantsOf(pizza.id);
    expect(sizes.map((v) => [v.label, Number(v.price_cents)])).toEqual([
      ['30 см', 20_000],
      ['50 см', 30_000],
    ]);
    // The recipe names B's ingredients, copied as cards the till does not sell.
    const dough = await product(b.storeId, 'Тісто');
    const cheese = await product(b.storeId, 'Сир моцарела');
    expect(dough).toMatchObject({ sellable: false, kind: 'composite' });
    expect(cheese).toMatchObject({ sellable: false });
    const [cheeseVariant] = await variantsOf(cheese.id);
    expect(Number(cheeseVariant.cost_milli)).toBe(42000);
    const recipe = await pool.query(
      `SELECT c.component_variant_id, c.quantity, v.store_id FROM pos_product_components c
         JOIN pos_variants v ON v.id = c.component_variant_id
        WHERE c.variant_id = $1 ORDER BY c.quantity`,
      [sizes[0].id]
    );
    expect(recipe.rows.map((r) => [Number(r.store_id), Number(r.quantity)])).toEqual([
      [b.storeId, 1],
      [b.storeId, 150],
    ]);
    expect(recipe.rows.some((r) => Number(r.component_variant_id) === Number(cheeseVariant.id))).toBe(true);
    // The flat recipe was rebuilt for B.
    const flat = await pool.query(`SELECT 1 FROM pos_product_components_flat WHERE store_id = $1 AND variant_id = $2`, [
      b.storeId,
      sizes[0].id,
    ]);
    expect(flat.rows.length).toBeGreaterThan(0);
    // No stock comes along.
    const stock = await pool.query(`SELECT quantity FROM pos_stock WHERE store_id = $1 AND variant_id = $2`, [
      b.storeId,
      cheeseVariant.id,
    ]);
    expect(Number(stock.rows[0].quantity)).toBe(0);

    // The tag by its name, the question with its answers — the write-off on B's cheese.
    const tags = await pool.query(
      `SELECT t.name FROM pos_product_tags pt JOIN pos_tags t ON t.id = pt.tag_id WHERE pt.product_id = $1`,
      [pizza.id]
    );
    expect(tags.rows.map((r) => r.name)).toEqual([`Піца ${run}`]);
    const answers = await pool.query(
      `SELECT m.name, m.price_delta_cents, m.component_variant_id, g.store_id
         FROM pos_product_modifier_groups pg
         JOIN pos_modifier_groups g ON g.id = pg.group_id
         JOIN pos_modifiers m ON m.group_id = g.id
        WHERE pg.product_id = $1 ORDER BY m.sort_order`,
      [pizza.id]
    );
    expect(answers.rows.map((r) => [r.name, Number(r.price_delta_cents)])).toEqual([
      ['Сирний', 3_000],
      ['Звичайний', 0],
    ]);
    expect(Number(answers.rows[0].component_variant_id)).toBe(Number(cheeseVariant.id));
    expect(Number(answers.rows[0].store_id)).toBe(b.storeId);

    // B's menu journal, under B's owner row.
    const journal = await pool.query(
      `SELECT entity_name, action, staff_role FROM pos_menu_changes WHERE store_id = $1 AND entity = 'product' ORDER BY id`,
      [b.storeId]
    );
    expect(journal.rows.map((r) => r.entity_name)).toEqual(expect.arrayContaining(['Маргарита', 'Лате', 'Тісто']));
    expect(journal.rows.every((r) => r.action === 'create' && r.staff_role === 'owner')).toBe(true);

    // The list now says what each card became.
    const list = await ok(ownerB, 'GET', `/store-group/menu/sources/${a.storeId}/products`);
    expect((list.products as Array<{ id: number; copied_to: unknown }>).find((p) => p.id === ids.pizza)?.copied_to).toMatchObject({
      id: pizza.id,
      name: 'Маргарита',
    });
  });

  it('a re-run updates instead of duplicating — prices only with «Ціни теж»', async () => {
    const before = (await productsIn(b.storeId)).length;
    await pool.query(`UPDATE pos_products SET description = 'Нова класика' WHERE id = $1`, [ids.pizza]);
    await pool.query(`UPDATE pos_variants SET price_cents = 6_500 WHERE id = $1`, [variant.latte]);

    const target = await product(b.storeId, 'Маргарита');
    await pool.query("UPDATE pos_products SET image_url='/pos-uploads/target.jpg' WHERE id=$1", [target.id]);
    const quiet = await copy('apply', { product_ids: [ids.pizza, ids.latte] });
    expect(quiet.statusCode, quiet.body).toBe(200);
    expect((await product(b.storeId, 'Маргарита')).image_url).toBe('/pos-uploads/target.jpg');
    const rows = quiet.json().products as CopyRow[];
    expect(rowOf(rows, ids.pizza)).toMatchObject({ status: 'update', matched_by: 'map' });
    expect(rowOf(rows, ids.pizza).changes).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'description' })])
    );
    expect((await productsIn(b.storeId)).length).toBe(before);
    expect((await product(b.storeId, 'Маргарита')).description).toBe('Нова класика');
    const latte = await product(b.storeId, 'Лате');
    expect(Number((await variantsOf(latte.id))[0].price_cents)).toBe(6_000);

    const priced = await copy('apply', { product_ids: [ids.latte], prices: true });
    expect(priced.statusCode, priced.body).toBe(200);
    expect(Number((await variantsOf(latte.id))[0].price_cents)).toBe(6_500);
  });

  it('matches by article, lets the owner make a new card instead, and drops an article B already gave', async () => {
    const tea = await make(ownerB, {
      name: 'Чай',
      variants: [{ attributes: {}, unit: 'шт', sku: `TEA-${run}`, price_cents: 3_000 }],
    });
    const blackTea = await make(ownerA, {
      name: 'Чай чорний',
      variants: [{ attributes: {}, unit: 'шт', sku: `TEA-${run}`, price_cents: 3_500 }],
    });
    const preview = (await copy('preview', { product_ids: [blackTea.id] })).json();
    expect(rowOf(preview.products, blackTea.id)).toMatchObject({
      status: 'update',
      matched_by: 'sku',
      target: { id: tea.id, name: 'Чай' },
    });

    const fresh = (await copy('preview', { product_ids: [blackTea.id], links: { [blackTea.id]: 'new' } })).json();
    const row = rowOf(fresh.products, blackTea.id);
    expect(row).toMatchObject({ status: 'create', matched_by: null });
    expect(row.notes).toContain(`Артикул «TEA-${run}» уже є в цьому магазині — не перенесено`);
  });

  it('refuses alone a card whose ingredient B counts in another unit', async () => {
    const cucumber = await make(ownerA, {
      name: `Огірок ${run}`,
      sellable: false,
      variants: [{ attributes: {}, unit: 'г', price_cents: 0 }],
    });
    const salad = await make(ownerA, {
      name: `Салат ${run}`,
      kind: 'composite',
      stock_mode: 'derived',
      variants: [{ attributes: {}, unit: 'шт', price_cents: 9_000, components: [{ component_variant_id: cucumber.variants[0], quantity: 80 }] }],
    });
    const water = await make(ownerA, { name: `Вода ${run}`, variants: [{ attributes: {}, unit: 'шт', price_cents: 2_000 }] });
    await make(ownerB, { name: `Огірок ${run}`, sellable: false, variants: [{ attributes: {}, unit: 'шт', price_cents: 0 }] });

    const res = await copy('apply', { product_ids: [salad.id, water.id] });
    expect(res.statusCode, res.body).toBe(200);
    const rows = res.json().products as CopyRow[];
    expect(rowOf(rows, salad.id)).toMatchObject({ status: 'refuse' });
    expect(rowOf(rows, salad.id).reason).toContain('рахується');
    expect(rowOf(rows, water.id)).toMatchObject({ status: 'create' });
    expect(await product(b.storeId, `Салат ${run}`)).toBeUndefined();
    expect(await product(b.storeId, `Вода ${run}`)).toBeDefined();
  });

  it('refuses A’s remote kitchen dish and passes by B’s', async () => {
    const kitchenDish = await make(outsider.ownerToken, { name: 'Піца кухні', variants: [{ attributes: {}, unit: 'шт', price_cents: 1 }] });
    // A sells a latte its own remote kitchen makes.
    const linkA = await rk.createLink({ cafe_store_id: a.storeId, kitchen_store_id: outsider.storeId, kitchen_title: 'Кухня' });
    await rk.setLinkItem(linkA, variant.latte, kitchenDish.variants[0]);
    const refused = rowOf((await copy('preview', { product_ids: [ids.latte] })).json().products, ids.latte);
    expect(refused).toMatchObject({ status: 'refuse' });
    expect(refused.reason).toContain('віддалена кухня');
    const listed = await ok(ownerB, 'GET', `/store-group/menu/sources/${a.storeId}/products`);
    expect((listed.products as Array<{ id: number; refused: string | null }>).find((p) => p.id === ids.latte)?.refused).toContain(
      'віддалена кухня'
    );

    // B's pizza is now cooked by a remote kitchen: a copy leaves it alone.
    const pizza = await product(b.storeId, 'Маргарита');
    const [size] = await variantsOf(pizza.id);
    const linkB = await rk.createLink({ cafe_store_id: b.storeId, kitchen_store_id: outsider.storeId, kitchen_title: 'Кухня' });
    await rk.setLinkItem(linkB, Number(size.id), kitchenDish.variants[0]);
    const skipped = rowOf((await copy('apply', { product_ids: [ids.pizza] })).json().products, ids.pizza);
    expect(skipped).toMatchObject({ status: 'skip' });
    expect(skipped.reason).toContain('віддалена кухня');
  });

  it('a copy archived in B is passed by until the owner makes a new one', async () => {
    const water = await product(b.storeId, `Вода ${run}`);
    const sourceWater = await product(a.storeId, `Вода ${run}`);
    await ok(ownerB, 'POST', `/products/${water.id}/archive`);
    const skipped = rowOf((await copy('preview', { product_ids: [sourceWater.id] })).json().products, sourceWater.id);
    expect(skipped).toMatchObject({ status: 'skip', matched_by: 'map' });
    const fresh = rowOf(
      (await copy('apply', { product_ids: [sourceWater.id], links: { [sourceWater.id]: 'new' } })).json().products,
      sourceWater.id
    );
    expect(fresh).toMatchObject({ status: 'create' });
  });

  it('an ingredient whose copy B archived is copied afresh, not written into the recipe archived', async () => {
    const cheese = await product(b.storeId, 'Сир моцарела');
    await ok(ownerB, 'POST', `/products/${cheese.id}/archive`);
    const toast = await make(ownerA, {
      name: `Тост ${run}`,
      kind: 'composite',
      stock_mode: 'derived',
      variants: [{ attributes: {}, unit: 'шт', price_cents: 7_000, components: [{ component_variant_id: variant.cheese, quantity: 40 }] }],
    });
    const res = await copy('apply', { product_ids: [toast.id] });
    expect(res.statusCode, res.body).toBe(200);
    expect(rowOf(res.json().products, toast.id)).toMatchObject({ status: 'create' });
    const made = await product(b.storeId, `Тост ${run}`);
    const [size] = await variantsOf(made.id);
    const recipe = await pool.query(
      `SELECT v.is_active, p.is_active AS product_active FROM pos_product_components c
         JOIN pos_variants v ON v.id = c.component_variant_id JOIN pos_products p ON p.id = v.product_id
        WHERE c.variant_id = $1`,
      [size.id]
    );
    expect(recipe.rows).toEqual([{ is_active: true, product_active: true }]);
  });

  it('an ingredient chosen with «створити нову» is made once, and the recipe uses it', async () => {
    const sugar = await make(ownerA, {
      name: `Цукор ${run}`,
      sellable: false,
      variants: [{ attributes: {}, unit: 'г', price_cents: 0 }],
    });
    const syrup = await make(ownerA, {
      name: `Сироп ${run}`,
      kind: 'composite',
      stock_mode: 'derived',
      variants: [{ attributes: {}, unit: 'шт', price_cents: 4_000, components: [{ component_variant_id: sugar.variants[0], quantity: 30 }] }],
    });
    const own = await make(ownerB, { name: `Цукор ${run}`, sellable: false, variants: [{ attributes: {}, unit: 'г', price_cents: 0 }] });
    const res = await copy('apply', { product_ids: [syrup.id, sugar.id], links: { [sugar.id]: 'new' } });
    expect(res.statusCode, res.body).toBe(200);
    const rows = res.json().products as CopyRow[];
    expect(rowOf(rows, syrup.id)).toMatchObject({ status: 'create' });
    expect(rowOf(rows, sugar.id)).toMatchObject({ status: 'update' });
    const sugars = (await productsIn(b.storeId)).filter((p) => p.name === `Цукор ${run}`);
    expect(sugars).toHaveLength(2);
    const made = sugars.find((p) => Number(p.id) !== own.id)!;
    const [syrupSize] = await variantsOf((await product(b.storeId, `Сироп ${run}`)).id);
    const recipe = await pool.query(
      `SELECT v.product_id FROM pos_product_components c JOIN pos_variants v ON v.id = c.component_variant_id WHERE c.variant_id = $1`,
      [syrupSize.id]
    );
    expect(recipe.rows.map((r) => Number(r.product_id))).toEqual([Number(made.id)]);
  });

  it('carries the excise, the bottle, «не показувати» and «потребує перевірки»; a one-off card is not offered', async () => {
    const cognac = await ok(ownerA, 'POST', '/products', {
      name: `Коньяк ${run}`,
      fiscal_excise: true,
      fiscal_uktzed: '2208201200',
      menu_hidden: true,
      online_hidden: true,
      variants: [{ attributes: {}, unit: 'мл', price_cents: 50, bottle_ml: 500 }],
    });
    const draft = await make(ownerA, {
      name: `Чернетка ${run}`,
      description: 'Створено з приходу ПР-12',
      variants: [{ attributes: {}, unit: 'шт', price_cents: 1_000 }],
    });
    await pool.query(`UPDATE pos_products SET needs_review = TRUE WHERE id = $1`, [draft.id]);
    const res = await copy('apply', { product_ids: [cognac.id, draft.id] });
    expect(res.statusCode, res.body).toBe(200);
    const copied = await product(b.storeId, `Коньяк ${run}`);
    expect(copied).toMatchObject({ fiscal_excise: true, fiscal_uktzed: '2208201200', menu_hidden: true, online_hidden: true });
    expect(Number((await variantsOf(copied.id))[0].bottle_ml)).toBe(500);
    expect(await product(b.storeId, `Чернетка ${run}`)).toMatchObject({ needs_review: true });

    // An update keeps B's own description while A's card still waits for review.
    await pool.query(`UPDATE pos_products SET description = 'Наш опис' WHERE store_id = $1 AND name = $2`, [
      b.storeId,
      `Чернетка ${run}`,
    ]);
    expect((await copy('apply', { product_ids: [draft.id] })).statusCode).toBe(200);
    expect((await product(b.storeId, `Чернетка ${run}`)).description).toBe('Наш опис');

    // The website's own name (153) comes over with the card, and a re-run from
    // a card that has none keeps B's rather than wiping it.
    await pool.query(`UPDATE pos_products SET online_name = 'Чернетка для сайту' WHERE id = $1`, [draft.id]);
    expect((await copy('apply', { product_ids: [draft.id] })).statusCode).toBe(200);
    expect(await product(b.storeId, `Чернетка ${run}`)).toMatchObject({ online_name: 'Чернетка для сайту' });
    await pool.query(`UPDATE pos_products SET online_name = NULL WHERE id = $1`, [draft.id]);
    expect((await copy('apply', { product_ids: [draft.id] })).statusCode).toBe(200);
    expect(await product(b.storeId, `Чернетка ${run}`)).toMatchObject({ online_name: 'Чернетка для сайту' });

    await pool.query(`UPDATE pos_products SET one_off = TRUE WHERE id = $1`, [draft.id]);
    expect((await copy('preview', { product_ids: [draft.id] })).statusCode).toBe(404);
  });

  it('is the group owner’s alone, where the module is connected, and never across the group’s edge', async () => {
    expect((await call(b.sellerToken, 'GET', '/store-group/menu/sources')).statusCode).toBe(403);
    const marketer = await createStaff(b.storeId, { displayName: 'Оля', pin: '135791', role: 'marketer' });
    const marketerToken = await issueToken(b.storeId, marketer.id);
    expect((await call(marketerToken, 'GET', '/store-group/menu/sources')).json().code).toBe('role_forbidden');
    expect((await call(marketerToken, 'POST', `/store-group/menu/sources/${a.storeId}/apply`, { product_ids: [ids.latte] })).statusCode).toBe(403);

    const visit = await app.inject({
      method: 'POST',
      url: `/api/pos/super/stores/${b.storeId}/staff/${b.ownerId}/support-session`,
      headers: { 'x-pos-super-token': superToken, 'x-real-ip': IP },
      payload: { reason: 'власник попросив допомогти' },
    });
    expect(visit.statusCode, visit.body).toBe(201);
    const support = visit.json().auth.token;
    expect((await call(support, 'GET', '/store-group/menu/sources')).json().code).toBe('support_forbidden');
    expect((await call(support, 'POST', `/store-group/menu/sources/${a.storeId}/preview`, { product_ids: [ids.latte] })).json().code).toBe(
      'support_forbidden'
    );

    // A store outside the group, and the session's own store, are not sources.
    expect((await copy('preview', { product_ids: [ids.latte] }, ownerB)).statusCode).toBe(200);
    expect((await call(ownerB, 'GET', `/store-group/menu/sources/${outsider.storeId}/products`)).statusCode).toBe(404);
    expect((await call(ownerB, 'GET', `/store-group/menu/sources/${b.storeId}/products`)).statusCode).toBe(404);
    // A's owner session sits in a store that has not connected the module.
    expect((await call(ownerA, 'GET', '/store-group/menu/sources')).statusCode).toBe(404);

    expect((await copy('preview', { product_ids: [] })).statusCode).toBe(400);
    expect((await copy('preview', { product_ids: Array.from({ length: 201 }, (_, i) => i + 1) })).statusCode).toBe(400);
    expect((await copy('preview', { product_ids: [999_999_999] })).statusCode).toBe(404);
  });
});
