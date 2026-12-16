import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rows, run } from './colors.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evelin-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cards = new Map();
  for (const r of rows) {
    if (!cards.has(r.product)) {
      cards.set(r.product, { id: r.product, image_url: r.cover, is_active: true, variants: [] });
    }
    const attributes = {};
    if (r.before) attributes.color = r.before;
    if (r.size) attributes.size = r.size;
    cards.get(r.product).variants.push({
      id: r.id, product_id: r.product, attributes, label: Object.values(attributes).join(' / '),
      price_cents: 17000, quantity: 3, is_active: true, barcode: String(r.id),
    });
  }
  const writes = [];
  const me = { staff: { role: 'owner' }, store: { id: 11, slug: 'evelin', vertical: { id: 'clothing' } } };
  async function call(method, url, body) {
    const id = Number(url.split('/').at(-1));
    if (method === 'GET') return structuredClone(url === '/me' ? me : cards.get(id));
    assert.equal(method, 'PATCH');
    assert.equal(url, '/variants/' + id);
    assert.deepEqual(Object.keys(body), ['attributes']);
    const v = [...cards.values()].flatMap(c => c.variants).find(x => x.id === id);
    writes.push(id);
    v.attributes = structuredClone(body.attributes);
    v.label = [v.attributes.color, v.attributes.size].filter(Boolean).join(' / ');
  }
  const options = { root, log() {} };
  return { cards, writes, call, me, options, root };
}

test('102 rows, preview, idempotent apply, preview undo and restore (including empty attributes)', async t => {
  const { cards, writes, call, options } = fixture(t);
  const original = structuredClone(cards);
  assert.equal(rows.filter(x => x.group === 'photos').length, 96);
  await run(call, options);
  assert.equal(writes.length, 0);
  const revert = await run(call, { ...options, apply: true });
  assert.equal(writes[0], 112);
  assert.equal(new Set(writes).size, 102);
  await run(call, { ...options, apply: true });
  await run(call, { ...options, revert });
  assert.equal(writes.length, 102);
  await run(call, { ...options, revert, apply: true });
  await run(call, { ...options, revert, apply: true });
  assert.equal(writes.length, 204);
  assert.deepEqual(cards, original);
});

test('preflight blocks the entire batch on drift', async t => {
  for (const edit of [
    (c, v, me) => { me.store.slug = 'other'; },
    c => { c.is_active = false; },
    c => { c.image_url = 'other'; },
    (c, v) => { v.product_id++; },
    (c, v) => { v.is_active = false; },
    (c, v) => { v.attributes.size = 'other'; },
    (c, v) => { v.attributes.color = 'other'; },
    (c, v) => { c.variants.push({ ...v, id: 9999, attributes: { color: rows.at(-1).after } }); },
  ]) {
    const { cards, me, call, options, writes } = fixture(t);
    const c = cards.get(644);
    edit(c, c.variants[0], me);
    await assert.rejects(run(call, { ...options, apply: true }));
    assert.deepEqual(writes, []);
  }
});

test('rollback rejects edits made since the write, ignores already correct rows', async t => {
  const { cards, writes, call, options } = fixture(t);
  const v = cards.get(81).variants[0];
  v.attributes.color = 'бежевий';
  v.label = 'бежевий / 2–3 роки';
  const revert = await run(call, { ...options, group: 'fixes', apply: true });
  assert.equal(writes.length, 5);
  cards.get(655).variants[0].attributes.color = 'edited';
  await assert.rejects(run(call, { ...options, revert, apply: true }), /атрибути/);
  assert.equal(writes.length, 5);
});

test('read after failure distinguishes a refused write from a lost response', async t => {
  for (const committed of [false, true]) {
    const { call, options, writes, root, cards } = fixture(t);
    const original = structuredClone(cards);
    const flaky = async (method, url, body) => {
      if (method === 'PATCH' && writes.length === 1) {
        if (committed) await call(method, url, body);
        throw new Error('timeout');
      }
      return call(method, url, body);
    };
    await assert.rejects(run(flaky, { ...options, apply: true }), /timeout/);
    const revert = path.join(root, fs.readdirSync(root)[0]);
    await run(call, { ...options, revert, apply: true });
    assert.equal(writes.length, committed ? 4 : 2);
    assert.deepEqual(cards, original);
  }
});

test('checks the full variant before and after each write', async t => {
  for (const after of [true, false]) {
    const { call, options, writes, cards } = fixture(t);
    let reads = 0;
    const drift = async (method, url, body) => {
      if (url === '/products/81' && ++reads === (after ? 3 : 2)) cards.get(81).variants[0].price_cents++;
      return call(method, url, body);
    };
    await assert.rejects(run(drift, { ...options, apply: true }), /зміни після|відрізняється/);
    assert.equal(writes.length, after ? 1 : 0);
  }
});

test('a missing verification never authorizes a blind rollback', async t => {
  const { call, options, writes, root } = fixture(t);
  const offline = async (...args) => {
    if (writes.length === 2) throw new Error('offline');
    return call(...args);
  };
  await assert.rejects(run(offline, { ...options, apply: true }), /815: результат невідомий/);
  const revert = path.join(root, fs.readdirSync(root)[0]);
  const messages = [];
  await run(call, { ...options, revert, apply: true, log: s => messages.push(s) });
  assert.deepEqual(writes, [112, 815, 112]);
  assert.ok(messages.some(m => m.includes('815: результат невідомий')));
});
