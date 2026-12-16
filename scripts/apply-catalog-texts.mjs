#!/usr/bin/env node
// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// scripts/apply-catalog-texts.mjs — write a table of names, descriptions and
// types for the WEBSITE into a store's catalogue, through the owner's own API.
//
// What it writes, and nothing else:
//   · «Назва на сайті» (`online_name`, migration 153). «Назва на касі» — the
//     name on the tiles, receipts, price tags and the broadcast desk — is never
//     touched; a row whose till name is no longer the one the table was written
//     against is skipped, named, so a text never lands on another product;
//   · «Опис» (`description`) — a shop's website is its only reader; a row with
//     an empty description leaves the card's own alone;
//   · the product's type: one tag under a top-level folder (default «Тип»),
//     made when missing. Tags are shared with the till, so the folder shows on
//     the till's home screen too.
//
// The table (JSON):
//   { "types": [{ "code": "body", "name": "Боді" }, …],
//     "items": [{ "id": 12, "old_name": "<the till's name now>", "name": "<site name>",
//                 "description": "<text or empty>", "type": "body" }, …] }
//
// Nothing secret lives in the repository: the API, the store code and the
// owner's PIN (or login and password) come from the environment, and a
// secret that is not there is asked for without echo.
//
//   POS_API=https://the-live.shop POS_STORE=<store code> POS_PIN=<owner pin> \
//     node scripts/apply-catalog-texts.mjs --file=texts.json            # the plan
//   … --file=texts.json --apply                                         # write
//   … --file=texts.json --revert=<out>/before.json [--apply]            # undo (reads <out>/after.json too)
//
// Flags
//   --file=PATH      the table (required)
//   --apply          write; without it the plan is printed and nothing written
//   --folder=NAME    the types' folder (default «Тип»)
//   --out=DIR        where before/after snapshots go (default: a temp dir — they
//                    are the store's data, never the repository)
//   --revert=FILE    put back the site name, description and tags a run changed,
//                    from that run's before.json; a value is put back only while
//                    it is still what the run wrote (its after.json, beside it) —
//                    one edited since is kept and named. The folder and its tags stay
//   --selftest       check the pure helpers offline and exit
//
// A re-run is safe: a row already as the table says writes nothing. The first
// refusal stops the run. After writing, the catalogue is read again and the
// products the run wrote are compared with the snapshot: only `online_name`,
// `description`, the tags, `needs_review` (an edit clears it) and `updated_at`
// may differ — besides what selling and receiving move meanwhile (stock, the
// purchase price, the stop list) — anything else is reported and the exit
// code is 1. The run signs its owner session out at the end, whatever happened.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ── pure helpers (exercised by --selftest) ──────────────────────────────

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * What one table row asks of one product. `typeTagIds` are the folder's tags by
 * type code; `allTypeTags` every tag of the folder (a product keeps exactly one).
 */
export function planRow(item, product, { typeTagIds, allTypeTags }) {
  if (!product) return { id: item.id, skip: 'товару з таким id немає' };
  if (product.is_active === false) return { id: item.id, skip: 'товар в архіві' };
  if (text(product.name) !== text(item.old_name)) {
    return { id: item.id, skip: `назву на касі змінили: у таблиці «${text(item.old_name)}», зараз «${text(product.name)}»` };
  }
  const patch = {};
  const siteName = text(item.name);
  // The same as the till's: no site name of its own.
  const wantName = siteName && siteName !== text(product.name) ? siteName : null;
  if (siteName && (product.online_name ?? null) !== wantName) patch.online_name = wantName;
  const description = text(item.description);
  if (description && description !== text(product.description)) patch.description = description;

  let tagIds = null;
  if (item.type) {
    const want = typeTagIds.get(item.type);
    if (want == null) return { id: item.id, skip: `невідомий тип «${item.type}»` };
    const current = product.tag_ids ?? [];
    const types = current.filter((t) => allTypeTags.has(t));
    if (!(types.length === 1 && types[0] === want)) {
      tagIds = [...current.filter((t) => !allTypeTags.has(t)), want];
    }
  }
  return {
    id: item.id,
    name: text(product.name),
    patch,
    tagIds,
    overwrites: patch.description !== undefined && text(product.description) !== '' ? text(product.description) : null,
  };
}

const tagSet = (p) => JSON.stringify([...(p?.tag_ids ?? [])].sort((a, b) => a - b));

/**
 * What a revert asks. `was` is the product before the run, `wrote` after it,
 * `now` today: a value goes back to `was` only while it is still what the run
 * left — one the owner changed since is theirs, kept and named in `kept`.
 */
export function revertRow(was, wrote, now) {
  if (!was || !wrote || !now) return null;
  const patch = {};
  const kept = [];
  const nowName = now.online_name ?? null;
  const wroteName = wrote.online_name ?? null;
  const wasName = was.online_name ?? null;
  if (nowName !== wasName) {
    if (nowName === wroteName) patch.online_name = wasName;
    else kept.push('назва на сайті');
  }
  if (text(now.description) !== text(was.description)) {
    if (text(now.description) === text(wrote.description)) patch.description = was.description ?? null;
    else kept.push('опис');
  }
  let tagIds = null;
  if (tagSet(now) !== tagSet(was)) {
    if (tagSet(now) === tagSet(wrote)) tagIds = [...(was.tag_ids ?? [])];
    else kept.push('мітки');
  }
  return { id: now.id, name: text(now.name), patch, tagIds, kept };
}

const MAY_CHANGE = new Set(['online_name', 'description', 'tag_ids', 'needs_review', 'updated_at']);
/** What the shop's own day moves while the script runs: a sale, a receipt, the stop list. */
const LIVE_PRODUCT = new Set(['stop_listed_on']);
const LIVE_VARIANT = new Set(['updated_at', 'quantity', 'cost_cents', 'cost_milli']);

function strip(value, drop) {
  if (Array.isArray(value)) return value.map((v) => strip(v, drop));
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) if (!drop.has(key)) out[key] = strip(value[key], drop);
    return out;
  }
  return value;
}

/**
 * What changed beyond the fields this tool writes, on the products it wrote
 * (`written`, ids) — a card the run never touched is someone else's business.
 * Stock, the purchase price and the stop list move with the shop's own day and
 * are not compared.
 */
export function unexpectedChanges(before, after, written) {
  const problems = [];
  const now = new Map(after.map((p) => [p.id, p]));
  const only = written ? new Set(written) : null;
  for (const p0 of before) {
    if (only && !only.has(p0.id)) continue;
    const p1 = now.get(p0.id);
    if (!p1) {
      problems.push(`товар ${p0.id} зник`);
      continue;
    }
    for (const key of new Set([...Object.keys(p0), ...Object.keys(p1)])) {
      if (MAY_CHANGE.has(key) || LIVE_PRODUCT.has(key)) continue;
      if (JSON.stringify(strip(p0[key], LIVE_VARIANT)) !== JSON.stringify(strip(p1[key], LIVE_VARIANT))) {
        problems.push(`товар ${p0.id}: змінилось «${key}»`);
      }
    }
  }
  return problems;
}

function selftest() {
  const types = { typeTagIds: new Map([['body', 11], ['set', 12]]), allTypeTags: new Set([11, 12]) };
  const product = { id: 1, name: 'Бодік', online_name: null, description: 'блакитний', is_active: true, tag_ids: [3, 12] };
  const row = planRow({ id: 1, old_name: 'Бодік', name: 'Боді «Мишеня»', description: 'М’яке боді.', type: 'body' }, product, types);
  check(row.patch.online_name === 'Боді «Мишеня»', 'site name');
  check(row.patch.description === 'М’яке боді.', 'description');
  check(row.overwrites === 'блакитний', 'says what it overwrites');
  check(JSON.stringify(row.tagIds) === JSON.stringify([3, 11]), 'one type tag, the others kept');
  check(!('name' in row.patch), 'never the till name');
  const again = planRow(
    { id: 1, old_name: 'Бодік', name: 'Боді «Мишеня»', description: 'М’яке боді.', type: 'body' },
    { ...product, online_name: 'Боді «Мишеня»', description: 'М’яке боді.', tag_ids: [3, 11] },
    types
  );
  check(Object.keys(again.patch).length === 0 && again.tagIds === null, 'a re-run writes nothing');
  check(planRow({ id: 1, old_name: 'Боді', name: 'x' }, product, types).skip?.startsWith('назву на касі змінили'), 'renamed: skipped');
  check(planRow({ id: 1, old_name: 'Бодік', name: '', description: '' }, product, types).patch.description === undefined, 'empty description leaves the card');
  check(planRow({ id: 1, old_name: 'Бодік', name: 'Бодік' }, { ...product, online_name: 'X' }, types).patch.online_name === null, 'same as till: cleared');
  check(planRow({ id: 9 }, undefined, types).skip === 'товару з таким id немає', 'missing');
  const wrote = { ...product, online_name: 'Y', description: 'Z', tag_ids: [3, 11] };
  const back = revertRow({ ...product }, wrote, wrote);
  check(back.patch.online_name === null && back.patch.description === 'блакитний', 'revert words');
  check(JSON.stringify(back.tagIds) === JSON.stringify([3, 12]), 'revert tags');
  const edited = revertRow({ ...product }, wrote, { ...wrote, description: 'власник переписав', tag_ids: [3, 11, 40] });
  check(edited.patch.description === undefined && edited.tagIds === null, 'revert keeps a later edit');
  check(edited.patch.online_name === null && edited.kept.join() === 'опис,мітки', 'revert names what it kept');
  check(revertRow({ ...product }, wrote, undefined) === null, 'revert: gone from the store');
  const before = [{ id: 1, name: 'a', online_name: null, description: null, tag_ids: [], updated_at: 1, variants: [{ id: 5, price_cents: 100, updated_at: 1 }] }];
  check(unexpectedChanges(before, [{ ...before[0], online_name: 'b', updated_at: 2 }]).length === 0, 'allowed changes');
  check(unexpectedChanges(before, [{ ...before[0], name: 'b' }]).length === 1, 'till name guarded');
  check(unexpectedChanges(before, [{ ...before[0], variants: [{ id: 5, price_cents: 200, updated_at: 2 }] }]).length === 1, 'price guarded');
  const sold = [{ ...before[0], stop_listed_on: '2026-12-16', variants: [{ id: 5, price_cents: 100, quantity: 2, cost_milli: 9000, updated_at: 2 }] }];
  const stocked = [{ ...before[0], variants: [{ id: 5, price_cents: 100, quantity: 3, cost_milli: 8000, updated_at: 1 }] }];
  check(unexpectedChanges(stocked, sold).length === 0, 'a sale, a receipt or the stop list is no change of ours');
  check(unexpectedChanges(before, [{ ...before[0], name: 'b' }], []).length === 0, 'a card the run did not write is not judged');
  console.log('selftest: ok');
}

function check(ok, what) {
  if (!ok) {
    console.error(`selftest failed: ${what}`);
    process.exit(1);
  }
}

// ── API ─────────────────────────────────────────────────────────────────

function client({ api, token }) {
  return async function call(method, route, json) {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${api}/api/pos${route}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    const body = await res.text();
    let data;
    try {
      data = body ? JSON.parse(body) : null;
    } catch {
      data = { raw: body.slice(0, 200) };
    }
    if (!res.ok) throw new Error(`${method} ${route} → ${res.status} ${data?.error ?? data?.raw ?? ''}`.trim());
    return data;
  };
}

/** A secret from the terminal, not echoed, so it never lands in the shell's history. */
async function askHidden(prompt) {
  if (!process.stdin.isTTY) throw new Error(`${prompt}: немає термінала — задайте його змінною оточення`);
  process.stdout.write(prompt);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          process.stdin.setRawMode(false);
          reject(new Error('перервано'));
          return;
        }
        if (ch === '\u007f') value = value.slice(0, -1);
        else value += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

async function login(api, store) {
  const asOwner = process.env.POS_LOGIN;
  const res = asOwner
    ? await fetch(`${api}/api/pos/auth/owner/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: asOwner, password: process.env.POS_PASSWORD || (await askHidden('Пароль власника: ')), store_slug: store }),
      })
    : await fetch(`${api}/api/pos/auth/staff/pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ store_slug: store, pin: process.env.POS_PIN || (await askHidden('PIN власника: ')) }),
      });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new Error(`вхід → ${res.status} ${data.error ?? ''}`.trim());
  if (data.staff?.role !== 'owner') {
    await logout(api, data.token);
    throw new Error('потрібен вхід власника: товари змінює лише він');
  }
  return data.token;
}

/** The session this run opened ends with it: no owner token is left alive behind a script. */
async function logout(api, token) {
  try {
    await fetch(`${api}/api/pos/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  } catch {
    // Nothing to do: the session will still end at its own expiry.
  }
}

// ── run ─────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const flags = { apply: false, folder: 'Тип' };
  for (const arg of argv) {
    if (arg === '--apply') flags.apply = true;
    else if (arg === '--selftest') flags.selftest = true;
    else if (arg.startsWith('--file=')) flags.file = arg.slice(7);
    else if (arg.startsWith('--folder=')) flags.folder = arg.slice(9);
    else if (arg.startsWith('--out=')) flags.out = arg.slice(6);
    else if (arg.startsWith('--revert=')) flags.revert = arg.slice(9);
    else throw new Error(`невідомий прапорець ${arg}`);
  }
  return flags;
}

/** The folder and one tag per type, made when missing (only with --apply). */
async function typeTags(call, table, folderName, apply) {
  const flat = [];
  const walk = (nodes) => {
    for (const n of nodes ?? []) {
      flat.push(n);
      walk(n.children);
    }
  };
  walk(await call('GET', '/tags'));
  const lower = (s) => text(s).toLowerCase();
  let folder = flat.find((t) => t.parent_id == null && lower(t.name) === lower(folderName));
  const made = [];
  if (!folder && apply) {
    const top = flat.filter((t) => t.parent_id == null).map((t) => Number(t.sort_order ?? 0));
    // First among the top folders, as the plan says (§20.7).
    folder = await call('POST', '/tags', { name: folderName, parent_id: null, sort_order: Math.min(0, ...top) - 1 });
    made.push(folderName);
  }
  const typeTagIds = new Map();
  const allTypeTags = new Set();
  for (const [index, type] of (table.types ?? []).entries()) {
    let tag = folder ? flat.find((t) => t.parent_id === folder.id && lower(t.name) === lower(type.name)) : undefined;
    if (!tag && folder && apply) {
      tag = await call('POST', '/tags', { name: type.name, parent_id: folder.id, sort_order: index });
      made.push(`${folderName} / ${type.name}`);
    }
    // Without --apply a missing tag has no id yet: a placeholder says «will be made».
    typeTagIds.set(type.code, tag ? tag.id : -(index + 1));
    if (tag) allTypeTags.add(tag.id);
  }
  if (folder) for (const t of flat) if (t.parent_id === folder.id) allTypeTags.add(t.id);
  for (const id of typeTagIds.values()) allTypeTags.add(id);
  return { folder, typeTagIds, allTypeTags, made, exists: Boolean(folder) };
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  if (flags.selftest) return selftest();
  if (!flags.file) throw new Error('потрібен --file=<таблиця.json>');
  const api = (process.env.POS_API || 'https://the-live.shop').replace(/\/+$/, '');
  const store = process.env.POS_STORE;
  if (!store) throw new Error('задайте POS_STORE — код магазину');
  const table = JSON.parse(fs.readFileSync(flags.file, 'utf8'));
  const items = table.items ?? [];

  // A revert reads its snapshots before anything is written, and never from the
  // folder this run writes its own into.
  let undo = null;
  if (flags.revert) {
    const revertDir = path.dirname(path.resolve(flags.revert));
    const afterFile = path.join(revertDir, 'after.json');
    if (!fs.existsSync(afterFile)) {
      throw new Error(`немає ${afterFile}: той прогін нічого не записав (без --apply) — повертати нічого`);
    }
    if (flags.out && path.resolve(flags.out) === revertDir) {
      throw new Error('--out для повернення має бути іншою папкою, ніж та, з якої повертаємо');
    }
    const byIdOf = (file) => new Map(JSON.parse(fs.readFileSync(file, 'utf8')).map((p) => [p.id, p]));
    undo = { was: byIdOf(flags.revert), wrote: byIdOf(afterFile) };
  }

  const token = await login(api, store);
  try {
    await run({ flags, api, store, items, table, undo, call: client({ api, token }) });
  } finally {
    await logout(api, token);
  }
}

async function run({ flags, api, store, items, table, undo, call }) {
  const before = await call('GET', '/products');
  // A server older than migration 153 answers 200 to a write it does not know
  // and stores nothing: stop before anything is written.
  if (before.length > 0 && !before.every((p) => Object.prototype.hasOwnProperty.call(p, 'online_name'))) {
    throw new Error('сервер ще не знає «Назви на сайті» (міграція 153) — спершу оновіть API');
  }
  const byId = new Map(before.map((p) => [p.id, p]));
  const outDir = flags.out ?? fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-texts-'));
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'before.json'), JSON.stringify(before, null, 2));

  let rows;
  let made = [];
  if (undo) {
    rows = items.map(
      (item) =>
        revertRow(undo.was.get(item.id), undo.wrote.get(item.id), byId.get(item.id)) ?? {
          id: item.id,
          skip: 'немає в знімках або в магазині',
        }
    );
  } else {
    const types = await typeTags(call, table, flags.folder, flags.apply);
    made = types.made;
    rows = items.map((item) => planRow(item, byId.get(item.id), types));
  }

  const skipped = rows.filter((r) => r.skip);
  const work = rows.filter((r) => !r.skip && (Object.keys(r.patch).length > 0 || r.tagIds));
  const count = (key) => work.filter((r) => r.patch[key] !== undefined).length;
  console.log(`Магазин ${store} · ${api}`);
  console.log(`Рядків у таблиці: ${items.length}; товарів у магазині: ${before.length}`);
  console.log(`Буде змінено товарів: ${work.length} — назва на сайті: ${count('online_name')}, опис: ${count('description')}, тип: ${work.filter((r) => r.tagIds).length}`);
  const overwrite = work.filter((r) => r.overwrites);
  if (overwrite.length) {
    console.log(`Опис, який замінюється (${overwrite.length}):`);
    for (const r of overwrite) console.log(`  №${r.id} «${r.name}»: було «${r.overwrites}»`);
  }
  if (skipped.length) {
    console.log(`Пропущено (${skipped.length}):`);
    for (const r of skipped) console.log(`  №${r.id}: ${r.skip}`);
  }
  if (made.length) console.log(`Створено мітки: ${made.join(', ')}`);
  const kept = rows.filter((r) => r.kept?.length);
  if (kept.length) {
    console.log(`Змінено вже після того прогону — лишається як є (${kept.length}):`);
    for (const r of kept) console.log(`  №${r.id} «${r.name}»: ${r.kept.join(', ')}`);
  }
  if (!flags.apply) {
    console.log(`\nНічого не записано. Щоб записати — додайте --apply. Знімок: ${outDir}`);
    return;
  }

  let done = 0;
  for (const r of work) {
    if (Object.keys(r.patch).length > 0) await call('PATCH', `/products/${r.id}`, r.patch);
    if (r.tagIds) await call('PUT', `/products/${r.id}/tags`, { tag_ids: r.tagIds });
    done += 1;
    if (done % 25 === 0) console.log(`  … ${done} з ${work.length}`);
  }

  const after = await call('GET', '/products');
  fs.writeFileSync(path.join(outDir, 'after.json'), JSON.stringify(after, null, 2));
  const problems = unexpectedChanges(
    before,
    after,
    work.map((r) => r.id)
  );
  console.log(`\nЗаписано: ${done}. Знімки «до» і «після»: ${outDir}`);
  if (problems.length) {
    console.error(`Змінилось те, чого цей скрипт не пише (${problems.length}):`);
    for (const p of problems.slice(0, 50)) console.error(`  ${p}`);
    // Not process.exit: the session is signed out on the way out.
    process.exitCode = 1;
    return;
  }
  console.log('Перевірка: змінились лише назва на сайті, опис і мітки.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
