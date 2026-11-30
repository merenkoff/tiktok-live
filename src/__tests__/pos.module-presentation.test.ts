// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.module-presentation.test.ts — a module's catalog card comes
// from its own release (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-В; migration 125).
//
// What is held here: a presentation is wholly usable or not used at all; the
// file the builds read (`pos/module-presentation.json`) says only what the
// server accepts and what it enforces; a module the catalog did not list is
// listed by its first release WITHOUT a current release; a card that exists
// changes only when the operator makes a release current — never because a
// release was registered; and a card edited by hand stops saying it is «from
// the release».
//
// The catalog is one table for the whole deployment and this file shares its
// database with every other suite, so it works only on modules of its own
// (`zz-pres-…`) and removes them afterwards.

import crypto from 'crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../api.js';
import { pool } from '../db.js';
import { isOnlineOnlyModuleId, MODULE_REQUIRES } from '../pos/core/modules.js';
import { setModuleUploadKeysForTests } from '../pos/license/moduleDelivery.routes.js';
import {
  cardFactsOf,
  requiresForCard,
  sameCard,
  sanitizePresentation,
  type ModulePresentation,
} from '../pos/module-presentation.js';
import { applyPosMigrations, buildPosTestApp, createTestStore, dropTestStore, hasDb, type TestStore } from './helpers/pos-fixtures.js';

const good = (over: Record<string, unknown> = {}) => ({
  title: 'Бронювання',
  routePath: '/booking',
  nav: [{ label: 'Бронь', location: 'cashier-primary', order: 63, icon: 'Calendar', match: '/booking' }],
  icon: 'Calendar',
  verticals: ['cafe'],
  requires: ['tables'],
  description: '  Столи на вечір.  ',
  ...over,
});

describe('a presentation is wholly usable or not used at all (pure)', () => {
  it('keeps a good one, trimmed and in the catalog’s own shape', () => {
    expect(sanitizePresentation('booking', good())).toEqual({
      title: 'Бронювання',
      routePath: '/booking',
      nav: [{ label: 'Бронь', location: 'cashier-primary', order: 63, icon: 'Calendar', match: '/booking' }],
      icon: 'Calendar',
      verticals: ['cafe'],
      requires: ['tables'],
      description: 'Столи на вечір.',
    });
    // What a build may leave out.
    expect(sanitizePresentation('booking', { title: 'Б', routePath: '/b', nav: good().nav })).toMatchObject({
      icon: null,
      verticals: [],
      requires: [],
      description: null,
    });
  });

  it('refuses the whole of it for one bad field', () => {
    for (const bad of [
      null,
      'card',
      [],
      good({ title: '' }),
      good({ routePath: 'booking' }),
      good({ routePath: '/Booking' }),
      good({ nav: [] }),
      good({ nav: [{ label: 'Бронь', location: 'nowhere', order: 1 }] }),
      // An icon that was named and is not a name is a typo, not «no icon».
      good({ icon: '<svg>' }),
      // A type of business this server does not know: dropping it would offer the module to every shop.
      good({ verticals: ['cafe', 'pharmacy'] }),
      good({ verticals: 'cafe' }),
      good({ requires: ['Tables'] }),
      good({ requires: ['booking'] }),
      good({ requires: 'tables' }),
      good({ description: 42 }),
    ]) {
      expect(sanitizePresentation('booking', bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('a sell screen’s module is for its own type of business, whatever the build says', () => {
    expect(sanitizePresentation('vertical-flowers', good({ verticals: ['cafe'] }))?.verticals).toEqual(['flowers']);
    expect(sanitizePresentation('vertical-flowers', good({ verticals: undefined }))?.verticals).toEqual(['flowers']);
  });

  it('cuts a description to the catalog’s length and drops repeats', () => {
    const p = sanitizePresentation('booking', good({ description: 'д'.repeat(900), verticals: ['cafe', 'cafe'], requires: ['tables', 'tables'] }));
    expect(p?.description).toHaveLength(500);
    expect(p?.verticals).toEqual(['cafe']);
    expect(p?.requires).toEqual(['tables']);
  });

  it('shows the dependencies the server enforces where it has a rule, else the build’s', () => {
    const p = sanitizePresentation('pass', good({ requires: ['vertical-cafe'] })) as ModulePresentation;
    expect(requiresForCard('pass', p)).toEqual([...MODULE_REQUIRES.pass]);
    expect(requiresForCard('booking', p)).toEqual(['vertical-cafe']);
  });

  it('two cards are the same whatever the order of their keys and sets', () => {
    const p = sanitizePresentation('booking', good({ verticals: ['cafe', 'flowers'] })) as ModulePresentation;
    const a = cardFactsOf('booking', p);
    const b = { ...a, verticals: ['flowers', 'cafe'], nav: a.nav.map((n) => ({ match: n.match, icon: n.icon, order: n.order, location: n.location, label: n.label })) };
    expect(sameCard(a, b)).toBe(true);
    expect(sameCard(a, { ...a, title: 'Бронь' })).toBe(false);
    expect(sameCard(a, { ...a, nav: [{ ...a.nav[0], order: 64 }] })).toBe(false);
    expect(sameCard(a, { ...a, verticals: ['cafe'] })).toBe(false);
  });
});

describe('pos/module-presentation.json — what every build signs', () => {
  const file = JSON.parse(readFileSync(path.join(process.cwd(), 'pos/module-presentation.json'), 'utf8')) as Record<string, unknown>;
  const ids = Object.keys(file).filter((k) => !k.startsWith('$'));

  it('lists the online modules and nothing the server would refuse or reword', () => {
    expect(ids.length).toBeGreaterThanOrEqual(11);
    for (const id of ids) {
      expect(isOnlineOnlyModuleId(id), id).toBe(true);
      const card = file[id] as Record<string, unknown>;
      const clean = sanitizePresentation(id, card);
      expect(clean, id).not.toBeNull();
      // The server keeps it as written: nothing trimmed, dropped or defaulted on the way.
      expect(cardFactsOf(id, clean!), id).toMatchObject({ title: card.title, route_path: card.routePath, icon: card.icon ?? null });
      expect(sameCard(cardFactsOf(id, clean!), { ...cardFactsOf(id, clean!), nav: card.nav as never, verticals: card.verticals as never }), id).toBe(true);
      expect(clean!.description, id).toBe(card.description ?? null);
    }
  });

  it('says about dependencies exactly what the server enforces', () => {
    for (const id of ids) {
      expect((file[id] as { requires: string[] }).requires, id).toEqual([...(MODULE_REQUIRES[id] ?? [])]);
    }
    // And every rule the server enforces is on a card.
    for (const id of Object.keys(MODULE_REQUIRES)) expect(ids, id).toContain(id);
  });
});

describe.skipIf(!hasDb)('the catalog takes a card from a release', () => {
  const RUN = Date.now().toString(36);
  const NEW_ID = `zz-pres-${RUN}`;
  const BARE_ID = `zz-pres-${RUN}-bare`;
  const UP_ID = `zz-pres-${RUN}-up`;
  const PASSWORD = 'correct-horse-battery-staple';
  const SECRET = 'p'.repeat(40);
  const IP = '10.84.0.1';
  const env = { ...process.env };
  let site: FastifyInstance;
  let app: FastifyInstance;
  let store: TestStore;
  let storeDir = '';
  let token = '';

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const rawKey = (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32);
  const keyId = crypto.createHash('sha256').update(rawKey).digest('hex').slice(0, 16);

  const cdn = (id: string, version: string) => `https://cdn.jsdelivr.net/gh/acme/shop@module-${id}-v${version}/${id}/remote-entry.js`;
  const register = (id: string, version: string, payload: Record<string, unknown> = {}) =>
    site.inject({
      method: 'POST',
      url: `/api/modules/register/${id}/${version}`,
      headers: { authorization: `Bearer ${SECRET}` },
      payload: { url: cdn(id, version), ...payload },
    });
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
    app.inject({
      method,
      url: `/api/pos/super${url}`,
      headers: { 'x-pos-super-token': token, 'x-real-ip': IP },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const catalog = async () => (await call('GET', '/modules')).json() as { modules: Array<Record<string, any>>; unlisted: Array<Record<string, any>> };
  const cardOf = async (id: string) => (await catalog()).modules.find((m) => m.id === id);
  const journal = async (id: string) =>
    (await pool.query(`SELECT action, changes, details, ip, session FROM pos_super_audit WHERE module_id = $1 ORDER BY id`, [id])).rows;

  const first = good({ requires: [] });
  const second = good({
    title: 'Бронювання столів',
    nav: [{ label: 'Броні', location: 'cashier-primary', order: 64, icon: 'CalendarClock', match: '/booking' }],
    icon: 'CalendarClock',
    verticals: ['cafe', 'flowers'],
    requires: [],
    description: 'Інший опис від збірки.',
  });

  beforeAll(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), 'module-pres-'));
    process.env.MODULE_BUNDLES_DIR = storeDir;
    process.env.MODULE_UPLOAD_SECRET = SECRET;
    process.env.LICENSE_MODULE_UPSTREAM_BASE = 'http://127.0.0.1:59994';
    process.env.LICENSE_SERVER_URL = 'https://pres-test.invalid/';
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    setModuleUploadKeysForTests({ [keyId]: rawKey.toString('base64') });
    await applyPosMigrations();
    site = await createServer();
    app = await buildPosTestApp();
    store = await createTestStore('rpres');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = $1`, [store.storeId]);
    const login = await app.inject({ method: 'POST', url: '/api/pos/super/login', headers: { 'x-real-ip': IP }, payload: { password: PASSWORD } });
    token = login.json().token;
  }, 120000);

  afterAll(async () => {
    await pool.query(`DELETE FROM pos_module_rollouts WHERE module_id LIKE $1`, [`zz-pres-${RUN}%`]);
    await pool.query(`DELETE FROM pos_module_catalog WHERE id LIKE $1`, [`zz-pres-${RUN}%`]);
    await pool.query(`DELETE FROM pos_module_releases WHERE module_id LIKE $1`, [`zz-pres-${RUN}%`]);
    await pool.query(`DELETE FROM pos_super_audit WHERE module_id LIKE $1 OR ip = $2`, [`zz-pres-${RUN}%`, IP]);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip = $1`, [IP]).catch(() => undefined);
    await site?.close();
    await app?.close();
    setModuleUploadKeysForTests(null);
    await dropTestStore(store?.storeId);
    await rm(storeDir, { recursive: true, force: true });
    for (const k of ['MODULE_BUNDLES_DIR', 'MODULE_UPLOAD_SECRET', 'LICENSE_MODULE_UPSTREAM_BASE', 'LICENSE_SERVER_URL', 'POS_SUPER_PASSWORD']) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
    await pool.end();
  });

  it('a release with no card, or with one that cannot be used, only registers', async () => {
    const bare = await register(BARE_ID, '1.0.0');
    expect(bare.statusCode, bare.body).toBe(200);
    expect(bare.json()).toMatchObject({ status: 'registered', card_created: false });
    // A card that names a type of business this server does not know is not half-used.
    const bad = await register(BARE_ID, '1.0.1', { presentation: good({ verticals: ['pharmacy'] }) });
    expect(bad.json()).toMatchObject({ status: 'registered', card_created: false });

    const list = await catalog();
    expect(list.modules.some((m) => m.id === BARE_ID)).toBe(false);
    const unlisted = list.unlisted.find((u) => u.module_id === BARE_ID);
    expect(unlisted?.releases.map((r: { presentation: unknown }) => r.presentation)).toEqual([null, null]);
    expect(await journal(BARE_ID)).toEqual([]);
  });

  it('lists a module the catalog did not know from its first release — with nothing current', async () => {
    const res = await register(NEW_ID, '1.0.0', { presentation: first, min_host_platform: 25 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ status: 'registered', card_created: true });

    const list = await catalog();
    expect(list.unlisted.some((u) => u.module_id === NEW_ID)).toBe(false);
    const card = list.modules.find((m) => m.id === NEW_ID)!;
    expect(card).toMatchObject({
      title: 'Бронювання',
      route_path: '/booking',
      icon: 'Calendar',
      kind: 'feature',
      verticals: ['cafe'],
      requires: [],
      description: 'Столи на вечір.',
      is_active: true,
      // Registering never decides what a tick connects.
      current: null,
      stores: 0,
      listed_by_release: true,
    });
    expect(card.nav).toEqual(first.nav);
    expect(card.releases).toHaveLength(1);
    expect(card.card_release_id).toBe(card.releases[0].id);
    expect(card.releases[0].presentation).toMatchObject({ title: 'Бронювання', routePath: '/booking' });
    // It lands at the end of its own group, not among the seeded cards.
    const sameKind = list.modules.filter((m) => m.kind === 'feature' && !m.id.startsWith('zz-'));
    expect(card.sort_order).toBeGreaterThan(Math.max(...sameKind.map((m) => m.sort_order)));

    // Nobody typed this card, so the journal is where it is said — with no address and no login.
    const rows = await journal(NEW_ID);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'module.card_created', details: { version: '1.0.0', by: 'release' }, ip: null, session: null });

    // A workflow re-run neither makes a second card nor a second journal row.
    expect((await register(NEW_ID, '1.0.0', { presentation: first })).json()).toMatchObject({ status: 'already', card_created: false });
    expect(await journal(NEW_ID)).toHaveLength(1);
  });

  it('a tick cannot connect it until the operator makes a release current', async () => {
    const refused = await call('PATCH', `/stores/${store.storeId}`, { connect: [NEW_ID] });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toMatch(/реліз/i);

    const card = (await cardOf(NEW_ID))!;
    const made = await call('POST', `/modules/${NEW_ID}/current`, { release_id: card.releases[0].id });
    expect(made.statusCode).toBe(200);
    // It has a current release now: no longer «listed by itself, waiting for one».
    expect(made.json().listed_by_release).toBe(false);
    const connected = await call('PATCH', `/stores/${store.storeId}`, { connect: [NEW_ID] });
    expect(connected.statusCode, connected.body).toBe(200);
    const remotes = (await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [store.storeId])).rows[0].module_remotes;
    expect(remotes[NEW_ID]).toMatchObject({ url: cdn(NEW_ID, '1.0.0'), title: 'Бронювання', routePath: '/booking', icon: 'Calendar' });
    expect(remotes[NEW_ID].nav).toEqual(first.nav);
  });

  it('a newer release changes the card only when it becomes current — and keeps the operator’s own words', async () => {
    // The operator reworded the description and moved the card: both are theirs.
    const edited = await call('PATCH', `/modules/${NEW_ID}`, { description: 'Наш опис.', sort_order: 7 });
    expect(edited.statusCode, edited.body).toBe(200);
    const v1 = edited.json().releases.find((r: { version: string }) => r.version === '1.0.0').id;
    // …which says nothing about where the card's own facts came from.
    expect(edited.json().card_release_id).toBe(v1);

    const res = await register(NEW_ID, '1.1.0', { presentation: second });
    expect(res.json()).toMatchObject({ status: 'registered', card_created: false });
    const waiting = (await cardOf(NEW_ID))!;
    expect(waiting).toMatchObject({ title: 'Бронювання', icon: 'Calendar', verticals: ['cafe'], card_release_id: v1 });
    expect(waiting.current.version).toBe('1.0.0');
    const v2 = waiting.releases.find((r: { version: string }) => r.version === '1.1.0');
    expect(v2.presentation).toMatchObject({ title: 'Бронювання столів' });

    const made = await call('POST', `/modules/${NEW_ID}/current`, { release_id: v2.id });
    expect(made.statusCode, made.body).toBe(200);
    expect(made.json()).toMatchObject({
      title: 'Бронювання столів',
      icon: 'CalendarClock',
      verticals: ['cafe', 'flowers'],
      card_release_id: v2.id,
      // The operator's description and place in the catalog stay.
      description: 'Наш опис.',
      sort_order: 7,
    });
    expect(made.json().nav).toEqual(second.nav);
    expect(made.json().current.version).toBe('1.1.0');

    // The journal says what «Зробити поточним» did to the card, not only which release it is.
    const row = (await journal(NEW_ID)).filter((r) => r.action === 'module.current').at(-1)!;
    const changed = Object.fromEntries((row.changes as Array<{ field: string; from: unknown; to: unknown }>).map((c) => [c.field, [c.from, c.to]]));
    expect(changed.current).toEqual(['1.0.0', '1.1.0']);
    expect(changed.title).toEqual(['Бронювання', 'Бронювання столів']);
    expect(changed.icon).toEqual(['Calendar', 'CalendarClock']);

    // The store that already runs the module keeps the entry it was given.
    const remotes = (await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [store.storeId])).rows[0].module_remotes;
    expect(remotes[NEW_ID]).toMatchObject({ url: cdn(NEW_ID, '1.0.0'), title: 'Бронювання' });
  });

  it('going back to the older release brings its card back; a release with no card leaves it alone', async () => {
    const card = (await cardOf(NEW_ID))!;
    const v1 = card.releases.find((r: { version: string }) => r.version === '1.0.0').id;
    const back = await call('POST', `/modules/${NEW_ID}/current`, { release_id: v1 });
    expect(back.json()).toMatchObject({ title: 'Бронювання', icon: 'Calendar', verticals: ['cafe'], card_release_id: v1, description: 'Наш опис.' });

    // A release registered by its address alone says nothing about the module.
    const typed = await call('POST', `/modules/${NEW_ID}/releases`, { url: cdn(NEW_ID, '1.2.0') });
    expect(typed.statusCode, typed.body).toBe(201);
    expect(typed.json().release.presentation).toBeNull();
    const kept = await call('POST', `/modules/${NEW_ID}/current`, { release_id: typed.json().release.id });
    expect(kept.json()).toMatchObject({ title: 'Бронювання', icon: 'Calendar', card_release_id: v1 });
    expect(kept.json().current.version).toBe('1.2.0');
  });

  it('a release registered by hand keeps the card its manifest declared, for when it becomes current', async () => {
    const typed = await call('POST', `/modules/${NEW_ID}/releases`, { url: cdn(NEW_ID, '1.3.0'), presentation: second });
    expect(typed.statusCode, typed.body).toBe(201);
    expect(typed.json().release.presentation).toMatchObject({ title: 'Бронювання столів' });
    // Registered — and the card is what it was.
    expect((await cardOf(NEW_ID))!.title).toBe('Бронювання');
  });

  it('a card edited by hand no longer says it is from a release', async () => {
    const card = (await cardOf(NEW_ID))!;
    expect(card.card_release_id).not.toBeNull();
    // The same facts sent back — a form saved without a change — change nothing.
    const same = await call('PATCH', `/modules/${NEW_ID}`, { title: card.title, route_path: card.route_path, nav: card.nav, icon: card.icon, verticals: card.verticals });
    expect(same.json().card_release_id).toBe(card.card_release_id);
    const renamed = await call('PATCH', `/modules/${NEW_ID}`, { title: 'Броні закладу' });
    expect(renamed.json()).toMatchObject({ title: 'Броні закладу', card_release_id: null });
  });

  it('a private module’s upload lists it the same way — the card is inside the signed manifest', async () => {
    const files: Record<string, Buffer> = { 'remote-entry.js': Buffer.from('export default 1') };
    const sri = (buf: Buffer) => `sha384-${crypto.createHash('sha384').update(buf).digest('base64')}`;
    const manifest = JSON.stringify(
      {
        schema: 1,
        moduleId: UP_ID,
        version: '2.0.0',
        minHostPlatform: 25,
        entry: 'remote-entry.js',
        keyId,
        builtAt: '2026-11-30T09:00:00.000Z',
        presentation: good({ title: 'Закритий модуль', routePath: '/closed', nav: [{ label: 'Закритий', location: 'cashier-primary', order: 71, match: '/closed' }], icon: undefined, requires: [] }),
        files: { 'remote-entry.js': sri(files['remote-entry.js']) },
      },
      null,
      2
    );
    const sig = crypto.sign(null, Buffer.from(manifest), privateKey).toString('base64');
    const auth = { authorization: `Bearer ${SECRET}` };
    for (const [name, body] of Object.entries({ ...files, 'manifest.json': Buffer.from(manifest), 'manifest.json.sig': Buffer.from(`${sig}\n`) })) {
      const put = await site.inject({
        method: 'PUT',
        url: `/api/modules/upload/${UP_ID}/2.0.0/${name}`,
        headers: { ...auth, 'content-type': 'application/octet-stream' },
        payload: body,
      });
      expect(put.statusCode, `${name}: ${put.body}`).toBe(200);
    }
    const commit = await site.inject({ method: 'POST', url: `/api/modules/upload/${UP_ID}/2.0.0/commit`, headers: auth });
    expect(commit.statusCode, commit.body).toBe(200);
    expect(commit.json()).toMatchObject({ status: 'published', registered: true, card_created: true });

    const card = (await cardOf(UP_ID))!;
    expect(card).toMatchObject({ title: 'Закритий модуль', route_path: '/closed', icon: null, verticals: ['cafe'], current: null });
    expect(card.releases[0]).toMatchObject({ version: '2.0.0', url: `https://pres-test.invalid/api/modules/${UP_ID}/2.0.0/remote-entry.js`, source: 'upload' });
    expect((await journal(UP_ID)).map((r) => r.action)).toEqual(['module.card_created']);
  });

  it('the same version registered again by hand does not replace the card the upload brought', async () => {
    const url = `https://pres-test.invalid/api/modules/${UP_ID}/2.0.0/remote-entry.js`;
    const again = await call('POST', `/modules/${UP_ID}/releases`, { url, presentation: good({ title: 'Підмінена назва', routePath: '/closed', requires: [] }) });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toMatchObject({ status: 'already' });
    expect(again.json().release).toMatchObject({ source: 'upload', presentation: { title: 'Закритий модуль' } });
    // A workflow's own re-run still brings its card.
    const stored = await pool.query(`SELECT presentation FROM pos_module_releases WHERE module_id = $1 AND version = '2.0.0'`, [UP_ID]);
    expect(stored.rows[0].presentation.title).toBe('Закритий модуль');
  });

  it('a release a workflow registered with no card gets none by hand; the workflow’s re-run brings its own', async () => {
    const bare = await register(NEW_ID, '1.4.0');
    expect(bare.statusCode, bare.body).toBe(200);
    expect(bare.json()).toMatchObject({ status: 'registered' });
    const typed = await call('POST', `/modules/${NEW_ID}/releases`, { url: cdn(NEW_ID, '1.4.0'), presentation: second });
    expect(typed.json().release).toMatchObject({ source: 'upload', presentation: null });
    const rerun = await register(NEW_ID, '1.4.0', { presentation: first });
    expect(rerun.json()).toMatchObject({ status: 'already' });
    const stored = await pool.query(`SELECT presentation FROM pos_module_releases WHERE module_id = $1 AND version = '1.4.0'`, [NEW_ID]);
    expect(stored.rows[0].presentation.title).toBe(first.title);
  });

  it('a workflow’s word replaces a card an operator’s page sent — even when the build has none', async () => {
    const typed = await call('POST', `/modules/${NEW_ID}/releases`, { url: cdn(NEW_ID, '1.5.0'), presentation: second });
    expect(typed.json().release).toMatchObject({ source: 'manual', presentation: { title: 'Бронювання столів' } });
    const upload = await register(NEW_ID, '1.5.0');
    expect(upload.json()).toMatchObject({ status: 'already' });
    const stored = await pool.query(`SELECT source, presentation FROM pos_module_releases WHERE module_id = $1 AND version = '1.5.0'`, [NEW_ID]);
    expect(stored.rows[0]).toEqual({ source: 'upload', presentation: null });
  });

  describe('a rollout to everyone that replaced the card', () => {
    const versionId = async (version: string) =>
      (await cardOf(NEW_ID))!.releases.find((r: { version: string }) => r.version === version).id as number;
    const rollAll = async (version: string) => {
      const card = (await cardOf(NEW_ID))!;
      const res = await call('POST', `/modules/${NEW_ID}/rollouts`, { release_id: await versionId(version), scope: 'all', confirm: card.title });
      expect(res.statusCode, res.body).toBe(200);
      return res.json();
    };
    const revert = async (version: string) => {
      const res = await call('POST', `/modules/${NEW_ID}/rollouts/revert`, { release_id: await versionId(version) });
      expect(res.statusCode, res.body).toBe(200);
      return res.json();
    };
    const changesOf = async (action: string) => {
      const row = (await journal(NEW_ID)).filter((r) => r.action === action).at(-1)!;
      return Object.fromEntries((row.changes as Array<{ field: string; from: unknown; to: unknown }>).map((c) => [c.field, [c.from, c.to]]));
    };

    it('«Відкотити» gives the card back as it was before — the operator’s own words included', async () => {
      const before = (await cardOf(NEW_ID))!;
      // Typed by hand earlier in this file: not from any release.
      expect(before).toMatchObject({ title: 'Броні закладу', card_release_id: null });
      const out = await rollAll('1.3.0');
      expect(out.module).toMatchObject({ title: 'Бронювання столів', icon: 'CalendarClock', card_release_id: await versionId('1.3.0') });
      expect(out.rollout).toMatchObject({ made_current: true, card_replaced: true });
      // The journal row of the rollout says what it did to the card, not only to the stores.
      const rolled = await changesOf('module.rollout');
      expect(rolled.title).toEqual(['Броні закладу', 'Бронювання столів']);
      expect(rolled.card_from).toEqual(['вручну', '1.3.0']);

      const back = await revert('1.3.0');
      expect(back).toMatchObject({ current_restored: before.current.version, card: 'restored' });
      expect(back.module).toMatchObject({
        title: 'Броні закладу',
        route_path: before.route_path,
        icon: before.icon,
        verticals: before.verticals,
        description: before.description,
        card_release_id: null,
      });
      expect(back.module.nav).toEqual(before.nav);
      const reverted = await changesOf('module.revert');
      expect(reverted.title).toEqual(['Бронювання столів', 'Броні закладу']);
    });

    it('a card edited since the rollout is left as it is, and the answer says so', async () => {
      await rollAll('1.1.0');
      const edited = await call('PATCH', `/modules/${NEW_ID}`, { title: 'Броні вечора' });
      expect(edited.json()).toMatchObject({ title: 'Броні вечора', card_release_id: null });
      const back = await revert('1.1.0');
      expect(back).toMatchObject({ card: 'kept' });
      expect(back.module).toMatchObject({ title: 'Броні вечора', card_release_id: null });
      expect(back.module.current.version).not.toBe('1.1.0');
    });
  });
});
