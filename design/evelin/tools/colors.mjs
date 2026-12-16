// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ПШ5-Б, §22. No network by default. Only the reviewed Evelin rows can be written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as same, parseArgs } from 'node:util';
import { client, login, logout } from '../../../scripts/catalog-session.mjs';

const api = 'https://the-live.shop';
const out = fileURLToPath(new URL('../content/out/', import.meta.url));
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const table = read(new URL('../content/colors.json', import.meta.url));
const label = ({ color, size }) => [color, size].filter(Boolean).join(' / ');
const attrs = (color, size) => ({ ...(color && { color }), ...(size && { size }) });

function check(ok, msg) {
  if (!ok) throw new Error(msg);
}

export const rows = Object.entries(table).flatMap(([group, cards]) =>
  cards.flatMap(({ variants, ...card }) => variants.map(v => ({ group, ...card, ...v })))
);
check(rows.length === 102 && new Set(rows.map(r => r.id)).size === 102, 'Перевірте перелік варіантів');
for (const r of rows) {
  check(Number.isSafeInteger(r.product) && Number.isSafeInteger(r.id) && r.after?.trim() &&
    (r.group === 'photos' ? r.before === null && r.cover : r.group === 'fixes' && r.before),
  'Некоректний рядок ' + r.id);
}

function print(r, reverse, log) {
  const from = label(attrs(r.before, r.size)) || '∅';
  const to = label(attrs(r.after, r.size));
  log(`#${r.product} / ${r.id}   ${reverse ? to : from} → ${reverse ? from : to}`);
}

function variant(card, r) {
  const v = card.variants.find(x => x.id === r.id);
  check(card.id === r.product && card.is_active && v?.is_active && v.product_id === r.product,
    `#${r.product}/${r.id}: перевірте ID та архів`);
  check(!r.cover || card.image_url === r.cover, `#${r.product}: змінилося фото`);
  return v;
}

function checkUnique(card, id, target) {
  const key = a => label(a).trim().toLowerCase();
  check(!card.variants.some(v => v.id !== id && v.is_active && key(v.attributes) === key(target)),
    `#${card.id}/${id}: збіг кольору й розміру`);
}

// Persist intent before PATCH. Only a verified result can authorize an undo.
// Never infer success from the absence of an error or repeat a failed PATCH.
function save(dir, name, data) {
  const file = path.join(dir, name + '.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600, flush: true });
  fs.renameSync(file + '.tmp', file);
}

function undoRows(dir, store, log) {
  const run = read(path.join(dir, 'before.json'));
  check(run.api === api && run.store === store && run.mode === 'apply', 'Інший магазин або журнал відкату');
  const result = [];
  for (const { row, before, after } of run.changes) {
    const r = rows.find(x => x.id === row.id);
    check(same(r, row) && same(before, attrs(r.before, r.size)) && same(after, attrs(r.after, r.size)),
      'Журнал не відповідає таблиці');
    const intent = path.join(dir, row.id + '.intent.json');
    if (!fs.existsSync(intent)) continue;
    const written = path.join(dir, row.id + '.after.json');
    if (fs.existsSync(written)) {
      const actual = read(written);
      if (same(actual, read(intent))) continue;
      check(actual.id === row.id && same(actual.attributes, after), `#${row.id}: нетиповий результат запису`);
    } else {
      log(`#${row.id}: результат невідомий, пропущено. Звірте вручну з журналом.`);
      continue;
    }
    result.push(r);
  }
  return result.reverse();
}

export async function run(call, { apply = false, revert, group, root = out, log = console.log } = {}) {
  const me = await call('GET', '/me');
  const store = me.store.id;
  check(me.staff.role === 'owner' && me.store.slug === 'evelin' && me.store.vertical.id === 'clothing' &&
    Number.isSafeInteger(store), 'Потрібен власник Evelin (одяг)');
  const selected = revert ? undoRows(revert, store, log) : rows.filter(r => !group || r.group === group);
  const get = id => call('GET', '/products/' + id);
  const cards = new Map();
  const changes = [];
  // Check the entire selection before the first write, including collisions
  // between proposed changes on the same card.
  for (const row of selected) {
    const { id, product, size } = row;
    if (!cards.has(product)) cards.set(product, await get(product));
    const card = cards.get(product);
    const v = variant(card, row);
    const before = attrs(revert ? row.after : row.before, size);
    const after = attrs(revert ? row.before : row.after, size);
    if (same(v.attributes, after) && v.label === label(after)) continue;
    check(same(v.attributes, before) && v.label === label(before),
      `#${product}/${id}: атрибути або підпис змінилися`);
    checkUnique(card, id, after);
    changes.push({ row, before, after, snapshot: structuredClone(v) });
    v.attributes = after;
    print(row, !!revert, log);
  }
  log(`Змін: ${changes.length}. Уже збігаються: ${selected.length - changes.length}.`);
  if (!apply || !changes.length) return;

  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const mode = revert ? 'revert' : 'apply';
  const dir = fs.mkdtempSync(path.join(root, mode + '-colors-'));
  log('Журнал: ' + dir);
  save(dir, 'before', { api, store, mode, changes });
  const results = [];
  for (const { row, snapshot, after } of changes) {
    const { id, product } = row;
    const card = await get(product);
    check(same(variant(card, row), snapshot), `#${id}: зміни після перегляду, зупинено`);
    checkUnique(card, id, after);
    save(dir, id + '.intent', snapshot);
    const expected = { ...snapshot, attributes: after, label: label(after) };
    let failure;
    try {
      await call('PATCH', '/variants/' + id, { attributes: after });
    } catch (e) {
      failure = e;
    }
    let actual;
    try {
      actual = variant(await get(product), row);
    } catch (e) {
      throw new Error(`#${id}: результат невідомий, звірте вручну. ${e.message}`);
    }
    save(dir, id + '.after', actual);
    if (failure && same(actual, snapshot)) throw failure;
    check(same(actual, expected), `#${id}: результат відрізняється від плану, перевірте журнал`);
    results.push(actual);
    log(`#${id}: перевірено`);
    if (failure) throw failure;
  }
  save(dir, 'after', results);
  return dir;
}

async function main() {
  const { values } = parseArgs({ options: {
    live: { type: 'boolean' }, apply: { type: 'boolean' },
    group: { type: 'string' }, revert: { type: 'string' },
  } });
  const { live, apply, group, revert } = values;
  check(group === undefined || ['photos', 'fixes'].includes(group), '--group=photos або --group=fixes');
  check(revert === undefined || (revert && !group), '--revert=DIR без --group');
  if (!live) {
    check(!apply && !revert, 'Для роботи з касою явно вкажіть --live');
    const selected = rows.filter(r => !group || r.group === group);
    for (const r of selected) print(r, false, console.log);
    console.log(`За аудитом: ${selected.length}. Без запитів до каси.`);
    return;
  }
  console.log(apply ? 'Режим запису' : 'Перегляд без зміни каталогу');
  const token = await login(api, 'evelin');
  try {
    await run(client({ api, token }), values);
  } finally {
    await logout(api, token);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exitCode = 1; });
}
