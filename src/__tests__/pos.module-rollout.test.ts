// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.module-rollout.test.ts — rolling a module release out
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-Б): a trial on the stores named, the
// release for everyone who is not pinned, the rollback that puts back what each
// store had, and the pin that keeps a store where it is.
//
// The catalog is one table for every suite, so this file brings a module of
// its own (`zz-roll-…`) with its own releases and removes both afterwards.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { resetSuperRateLimiter } from '../pos/core/superAuth.js';
import { registerRelease, setCurrentRelease, type CatalogModule } from '../pos/module-catalog.service.js';
import type { Rollout, RolloutReport } from '../pos/module-rollout.service.js';
import { CHANGED_MEANWHILE, setStoreModuleUrl } from '../pos/super.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const PASSWORD = 'correct-horse-battery-staple';
const ID = `zz-roll-${Date.now().toString(36)}`;
const TITLE = 'Проба Розкочування';
const url = (version: string) => `https://the-live.shop/api/modules/${ID}/${version}/remote-entry.js`;
const entry = (address: string) => ({
  url: address,
  title: TITLE,
  routePath: '/zz-roll',
  nav: [{ label: 'Проба', location: 'cashier-primary', order: 90 }],
});

describe.skipIf(!hasDb)('rolling a module release out (super admin)', () => {
  let app: FastifyInstance;
  let a: TestStore;
  let b: TestStore;
  let c: TestStore;
  let outsider: TestStore;
  let token = '';
  const releases: Record<string, number> = {};

  const headers = () => ({ 'x-pos-super-token': token });
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', path: string, payload?: unknown) =>
    app.inject({ method, url: `/api/pos/super${path}`, headers: headers(), ...(payload === undefined ? {} : { payload: payload as object }) });
  const versionOf = async (storeId: number): Promise<string | null> => {
    const row = (await pool.query(`SELECT module_remotes->$2 AS e FROM pos_stores WHERE id = $1`, [storeId, ID])).rows[0].e;
    if (!row) return null;
    const address = typeof row === 'string' ? row : row.url;
    return /\/(\d+\.\d+\.\d+)\//.exec(address)?.[1] ?? address;
  };
  const versions = async () => [await versionOf(a.storeId), await versionOf(b.storeId), await versionOf(c.storeId)];
  const moduleOf = async (): Promise<CatalogModule> =>
    (await call('GET', '/modules')).json().modules.find((m: CatalogModule) => m.id === ID);
  const journal = async (): Promise<Rollout[]> => (await call('GET', `/modules/${ID}/rollouts`)).json().rollouts;
  const rollOut = (body: Record<string, unknown>) => call('POST', `/modules/${ID}/rollouts`, body);
  const revert = (version: string) => call('POST', `/modules/${ID}/rollouts/revert`, { release_id: releases[version] });
  const names = (list: Array<{ id: number }>) => list.map((s) => s.id).sort((x, y) => x - y);
  /** Every store back on 92.0.1, no pins, no journal, 92.0.1 current. */
  const reset = async () => {
    await pool.query(`DELETE FROM pos_module_rollouts WHERE module_id = $1`, [ID]);
    await pool.query(`DELETE FROM pos_module_pins WHERE module_id = $1`, [ID]);
    for (const s of [a, b, c]) {
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
        s.storeId,
        JSON.stringify({ [ID]: entry(url('92.0.1')) }),
      ]);
    }
    await pool.query(`UPDATE pos_stores SET module_remotes = '{}'::jsonb WHERE id = $1`, [outsider.storeId]);
    await setCurrentRelease(ID, releases['92.0.1']);
  };

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    a = await createTestStore('roll_a');
    b = await createTestStore('roll_b');
    c = await createTestStore('roll_c');
    outsider = await createTestStore('roll_out');
    const login = await app.inject({ method: 'POST', url: '/api/pos/super/login', payload: { password: PASSWORD } });
    token = login.json().token;
    const made = await call('POST', '/modules', {
      id: ID,
      title: TITLE,
      route_path: '/zz-roll',
      nav: [{ label: 'Проба', location: 'cashier-primary', order: 90 }],
    });
    expect(made.statusCode).toBe(201);
    for (const version of ['92.0.1', '92.0.2', '92.0.3']) {
      releases[version] = (await registerRelease({ moduleId: ID, url: url(version), source: 'manual' })).release.id;
    }
  }, 120000);

  afterAll(async () => {
    await pool.query(`DELETE FROM pos_module_rollouts WHERE module_id = $1`, [ID]);
    await pool.query(`DELETE FROM pos_module_catalog WHERE id = $1`, [ID]);
    await pool.query(`DELETE FROM pos_module_releases WHERE module_id = $1`, [ID]);
    await app?.close();
    for (const s of [a, b, c, outsider]) await dropTestStore(s?.storeId);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  beforeEach(async () => {
    resetSuperRateLimiter();
    await reset();
  });

  it('is the super admin’s alone', async () => {
    for (const h of [{}, auth(a.ownerToken), auth(a.sellerToken)]) {
      const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object) =>
        app.inject({ method, url: `/api/pos/super${path}`, headers: h, ...(payload ? { payload } : {}) });
      expect((await send('GET', `/modules/${ID}/rollouts`)).statusCode).toBe(401);
      expect((await send('POST', `/modules/${ID}/rollouts`, { release_id: releases['92.0.2'], scope: 'all', confirm: TITLE })).statusCode).toBe(401);
      expect((await send('POST', `/modules/${ID}/rollouts/revert`, { release_id: releases['92.0.2'] })).statusCode).toBe(401);
      expect((await send('PUT', `/stores/${a.storeId}/pins/${ID}`, { reason: 'x' })).statusCode).toBe(401);
      expect((await send('DELETE', `/stores/${a.storeId}/pins/${ID}`)).statusCode).toBe(401);
    }
    expect(await versions()).toEqual(['92.0.1', '92.0.1', '92.0.1']);
  });

  describe('a trial', () => {
    it('moves only the stores named, keeps the current release and shows in the catalog', async () => {
      const res = await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [a.storeId] });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { rollout: Rollout; report: RolloutReport; module: CatalogModule };
      expect(body.report.updated).toEqual([
        { id: a.storeId, slug: a.slug, name: expect.any(String), from_version: '92.0.1', to_version: '92.0.2' },
      ]);
      expect(body.report.skipped).toEqual([]);
      expect(body.rollout).toMatchObject({ kind: 'trial', version: '92.0.2', made_current: false, reverted_at: null });
      expect(await versions()).toEqual(['92.0.2', '92.0.1', '92.0.1']);

      const module = await moduleOf();
      expect(module.current?.version).toBe('92.0.1');
      expect(module.trial).toEqual({ release_id: releases['92.0.2'], version: '92.0.2', stores: 1, since: expect.any(String) });
      // The store on the trial is ahead of the current release, not behind it.
      expect(module.behind).toBe(0);
    });

    it('keeps the presentation of the store’s entry and changes its address alone', async () => {
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
        a.storeId,
        JSON.stringify({ [ID]: { ...entry(url('92.0.1')), title: 'Своя назва' } }),
      ]);
      await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [a.storeId] });
      const stored = (await pool.query(`SELECT module_remotes->$2 AS e FROM pos_stores WHERE id = $1`, [a.storeId, ID])).rows[0].e;
      expect(stored).toMatchObject({ url: url('92.0.2'), title: 'Своя назва', routePath: '/zz-roll' });
    });

    it('passes by a pinned store, one without the module and one already there — in words, writing no act for nothing', async () => {
      await call('PUT', `/stores/${b.storeId}/pins/${ID}`, { reason: 'стара каса' });
      const res = await rollOut({ release_id: releases['92.0.1'], scope: 'stores', store_ids: [a.storeId, b.storeId, outsider.storeId] });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { rollout: Rollout | null; report: RolloutReport };
      expect(body.rollout).toBeNull();
      expect(body.report.updated).toEqual([]);
      const reasons = Object.fromEntries(body.report.skipped.map((s) => [s.id, s.reason]));
      expect(reasons).toEqual({ [a.storeId]: 'already', [b.storeId]: 'pinned', [outsider.storeId]: 'absent' });
      expect(body.report.skipped.find((s) => s.id === b.storeId)?.text).toMatch(/закріплено/);
      expect(await journal()).toEqual([]);
    });

    it('refuses a request that names nothing, an unknown release and an unknown module', async () => {
      expect((await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [] })).statusCode).toBe(400);
      expect((await rollOut({ release_id: releases['92.0.2'], scope: 'stores' })).json().error).toMatch(/Назвіть магазини/);
      expect((await rollOut({ release_id: releases['92.0.2'], scope: 'everyone' })).statusCode).toBe(400);
      expect((await rollOut({ release_id: 999999999, scope: 'stores', store_ids: [a.storeId] })).statusCode).toBe(404);
      expect((await rollOut({ scope: 'stores', store_ids: [a.storeId] })).statusCode).toBe(400);
      expect((await call('POST', '/modules/zz-no-such-module/rollouts', { release_id: 1, scope: 'all' })).statusCode).toBe(404);
      expect(await versions()).toEqual(['92.0.1', '92.0.1', '92.0.1']);
    });
  });

  describe('the release for everyone', () => {
    it('wants the module’s name typed, and moves nobody without it', async () => {
      for (const confirm of [undefined, '', 'tables', ID]) {
        const res = await rollOut({ release_id: releases['92.0.2'], scope: 'all', ...(confirm === undefined ? {} : { confirm }) });
        expect(res.statusCode).toBe(400);
        expect(res.json().error).toContain(`«${TITLE}»`);
      }
      expect(await versions()).toEqual(['92.0.1', '92.0.1', '92.0.1']);
      expect((await moduleOf()).current?.version).toBe('92.0.1');
    });

    it('moves every store but the pinned, the one on an address of its own and the ones already there, and makes the release current', async () => {
      await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [a.storeId] });
      await call('PUT', `/stores/${b.storeId}/pins/${ID}`, { reason: 'каса 2.6' });
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
        outsider.storeId,
        JSON.stringify({ [ID]: entry('http://localhost:5099/remote-entry.js') }),
      ]);

      // The name is compared without its case and outer spaces.
      const res = await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: `  ${TITLE.toUpperCase()} ` });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { rollout: Rollout; report: RolloutReport; module: CatalogModule };
      expect(names(body.report.updated)).toEqual([c.storeId]);
      const reasons = Object.fromEntries(body.report.skipped.map((s) => [s.id, s.reason]));
      expect(reasons).toEqual({ [a.storeId]: 'already', [b.storeId]: 'pinned', [outsider.storeId]: 'own' });
      expect(await versions()).toEqual(['92.0.2', '92.0.1', '92.0.2']);
      expect(await versionOf(outsider.storeId)).toBe('http://localhost:5099/remote-entry.js');

      expect(body.rollout).toMatchObject({ kind: 'all', version: '92.0.2', made_current: true, previous_version: '92.0.1' });
      expect(body.module.current?.version).toBe('92.0.2');
      // The trial is over — its release went out to everyone; the pinned store is kept back, not «behind».
      expect(body.module).toMatchObject({ trial: null, behind: 0, pinned: 1, stores: 4 });
    });

    it('still makes the release current when every store is already on it', async () => {
      await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [a.storeId, b.storeId, c.storeId] });
      const res = await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: TITLE });
      const body = res.json() as { rollout: Rollout; report: RolloutReport; module: CatalogModule };
      expect(body.report.updated).toEqual([]);
      expect(body.rollout).toMatchObject({ kind: 'all', made_current: true, stores: [] });
      expect(body.module.current?.version).toBe('92.0.2');
    });

    it('reports a store that refused the address and moves the others', async () => {
      // A store whose map no longer passes the rules: a module that needs another one, without it.
      await pool.query(`UPDATE pos_stores SET module_remotes = module_remotes || $2::jsonb WHERE id = $1`, [
        b.storeId,
        JSON.stringify({ pass: { url: 'https://the-live.shop/api/modules/pass/2.9.0/remote-entry.js', title: 'Роздача', routePath: '/pass', nav: [{ label: 'Роздача', location: 'cashier-primary', order: 61 }] } }),
      ]);
      const res = await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: TITLE });
      const body = res.json() as { rollout: Rollout; report: RolloutReport };
      expect(names(body.report.updated)).toEqual([a.storeId, c.storeId].sort((x, y) => x - y));
      expect(body.report.failed).toEqual([{ id: b.storeId, slug: b.slug, name: expect.any(String), error: expect.any(String) }]);
      expect(await versions()).toEqual(['92.0.2', '92.0.1', '92.0.2']);
      const act = (await journal())[0];
      expect(act.stores.find((s) => s.store_id === b.storeId)).toMatchObject({ outcome: 'failed', from_version: '92.0.1' });
    });

    it('leaves a store on a newer trial where it is — and the trial counts only the stores still on it', async () => {
      await rollOut({ release_id: releases['92.0.3'], scope: 'stores', store_ids: [a.storeId, b.storeId] });
      expect((await moduleOf()).trial).toMatchObject({ version: '92.0.3', stores: 2 });
      // b is taken back by hand: it is not on the trial any more.
      await call('POST', '/module-remotes/repoint', { module_id: ID, url: url('92.0.1'), store_ids: [b.storeId] });
      expect((await moduleOf()).trial).toMatchObject({ version: '92.0.3', stores: 1 });

      const body = (await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: TITLE })).json() as {
        report: RolloutReport;
        module: CatalogModule;
      };
      expect(names(body.report.updated)).toEqual([b.storeId, c.storeId].sort((x, y) => x - y));
      expect(body.report.skipped).toEqual([{ id: a.storeId, slug: a.slug, name: expect.any(String), reason: 'ahead', text: expect.any(String) }]);
      expect(await versions()).toEqual(['92.0.3', '92.0.2', '92.0.2']);
      expect(body.module.trial).toMatchObject({ version: '92.0.3', stores: 1 });
    });

    it('rolling an older release out still takes the stores on the current one back', async () => {
      await rollOut({ release_id: releases['92.0.3'], scope: 'all', confirm: TITLE });
      const body = (await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: TITLE })).json() as { report: RolloutReport };
      expect(names(body.report.updated)).toEqual([a.storeId, b.storeId, c.storeId].sort((x, y) => x - y));
      expect(await versions()).toEqual(['92.0.2', '92.0.2', '92.0.2']);
    });
  });

  describe('the rollback', () => {
    it('puts back what each store had and the release that was current', async () => {
      // Three stores on three different pasts: a on the trial already, b on 92.0.1, c lagging on an older address.
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
        c.storeId,
        JSON.stringify({ [ID]: entry(url('92.0.0')) }),
      ]);
      await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [a.storeId] });
      await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: TITLE });
      expect(await versions()).toEqual(['92.0.2', '92.0.2', '92.0.2']);

      const res = await revert('92.0.2');
      expect(res.statusCode).toBe(200);
      const body = res.json() as { rollout: Rollout; report: RolloutReport; current_restored: string | null; module: CatalogModule };
      expect(names(body.report.updated)).toEqual([a.storeId, b.storeId, c.storeId].sort((x, y) => x - y));
      expect(await versions()).toEqual(['92.0.1', '92.0.1', '92.0.0']);
      expect(body.current_restored).toBe('92.0.1');
      expect(body.module.current?.version).toBe('92.0.1');
      expect(body.rollout).toMatchObject({ kind: 'rollback', version: '92.0.2' });

      const acts = await journal();
      expect(acts.map((r) => r.kind)).toEqual(['rollback', 'all', 'trial']);
      expect(acts[1].reverted_at).not.toBeNull();
      expect(acts[2].reverted_at).not.toBeNull();
      expect(acts[0].reverted_at).toBeNull();
      expect(acts[0].stores.find((s) => s.store_id === c.storeId)).toMatchObject({ from_version: '92.0.2', to_version: '92.0.0' });

      // A second tap has nothing to undo.
      const again = (await revert('92.0.2')).json();
      expect(again.rollout).toBeNull();
      expect(again.report).toEqual({ updated: [], skipped: [], failed: [] });
      expect(await versions()).toEqual(['92.0.1', '92.0.1', '92.0.0']);
      expect(await journal()).toHaveLength(3);
    });

    it('leaves a store somebody re-pointed since, a pinned one and one that dropped the module', async () => {
      await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: TITLE });
      // a: moved on by hand; b: pinned after the rollout; c: the module was disconnected.
      await call('POST', '/module-remotes/repoint', { module_id: ID, url: url('92.0.3'), store_ids: [a.storeId] });
      await call('PUT', `/stores/${b.storeId}/pins/${ID}`, {});
      await call('PATCH', `/stores/${c.storeId}`, { module_remotes: {} });

      const body = (await revert('92.0.2')).json() as { report: RolloutReport; current_restored: string | null };
      expect(body.report.updated).toEqual([]);
      const reasons = Object.fromEntries(body.report.skipped.map((s) => [s.id, s.reason]));
      expect(reasons).toEqual({ [a.storeId]: 'changed', [b.storeId]: 'pinned', [c.storeId]: 'absent' });
      expect(await versions()).toEqual(['92.0.3', '92.0.2', null]);
      // The release itself is no longer what a tick connects.
      expect(body.current_restored).toBe('92.0.1');

      // The pinned store is still owed: its act stays open, and once the pin
      // comes off the next «Відкотити» puts back that store alone.
      expect((await journal()).find((r) => r.kind === 'all')?.reverted_at).toBeNull();
      await call('DELETE', `/stores/${b.storeId}/pins/${ID}`);
      const retry = (await revert('92.0.2')).json() as { report: RolloutReport; current_restored: string | null };
      expect(names(retry.report.updated)).toEqual([b.storeId]);
      expect(retry.report.skipped).toEqual([]);
      expect(retry.current_restored).toBeNull();
      expect(await versions()).toEqual(['92.0.3', '92.0.1', null]);
      expect((await journal()).find((r) => r.kind === 'all')?.reverted_at).not.toBeNull();
      expect((await revert('92.0.2')).json().rollout).toBeNull();
    });

    it('tries again a store it could not put back, and only that one', async () => {
      await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: TITLE });
      // b's map stops passing the stores' rules: a module that needs another one, without it.
      const pass = {
        url: 'https://the-live.shop/api/modules/pass/2.9.0/remote-entry.js',
        title: 'Роздача',
        routePath: '/pass',
        nav: [{ label: 'Роздача', location: 'cashier-primary', order: 61 }],
      };
      await pool.query(`UPDATE pos_stores SET module_remotes = module_remotes || $2::jsonb WHERE id = $1`, [
        b.storeId,
        JSON.stringify({ pass }),
      ]);

      const first = (await revert('92.0.2')).json() as { report: RolloutReport };
      expect(names(first.report.updated)).toEqual([a.storeId, c.storeId].sort((x, y) => x - y));
      expect(first.report.failed.map((s) => s.id)).toEqual([b.storeId]);
      expect(await versions()).toEqual(['92.0.1', '92.0.2', '92.0.1']);
      const act = (await journal()).find((r) => r.kind === 'all');
      expect(act?.reverted_at).toBeNull();
      expect(act?.stores.find((s) => s.store_id === b.storeId)?.reverted_at).toBeNull();
      expect(act?.stores.find((s) => s.store_id === a.storeId)?.reverted_at).not.toBeNull();

      await pool.query(`UPDATE pos_stores SET module_remotes = module_remotes - 'pass' WHERE id = $1`, [b.storeId]);
      const second = (await revert('92.0.2')).json() as { report: RolloutReport };
      expect(names(second.report.updated)).toEqual([b.storeId]);
      expect(second.report.skipped).toEqual([]);
      expect(await versions()).toEqual(['92.0.1', '92.0.1', '92.0.1']);
      expect((await journal()).find((r) => r.kind === 'all')?.reverted_at).not.toBeNull();
    });

    it('leaves no release current when the rollout made the module’s first one', async () => {
      await pool.query(`UPDATE pos_module_catalog SET current_release_id = NULL WHERE id = $1`, [ID]);
      const out = (await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: TITLE })).json() as { rollout: Rollout };
      expect(out.rollout).toMatchObject({ made_current: true, previous_version: null });

      const body = (await revert('92.0.2')).json() as {
        current_restored: string | null;
        current_cleared: boolean;
        module: CatalogModule;
      };
      expect(body.current_restored).toBeNull();
      expect(body.current_cleared).toBe(true);
      expect(body.module.current).toBeNull();
      expect(await versions()).toEqual(['92.0.1', '92.0.1', '92.0.1']);
    });

    it('does not take the current release back when the operator has chosen another since', async () => {
      await rollOut({ release_id: releases['92.0.2'], scope: 'all', confirm: TITLE });
      await call('POST', `/modules/${ID}/current`, { release_id: releases['92.0.3'] });
      const body = (await revert('92.0.2')).json() as { current_restored: string | null; module: CatalogModule };
      expect(body.current_restored).toBeNull();
      expect(body.module.current?.version).toBe('92.0.3');
      expect(await versions()).toEqual(['92.0.1', '92.0.1', '92.0.1']);
    });

    it('ends a trial without touching the current release', async () => {
      await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [a.storeId, b.storeId] });
      const body = (await revert('92.0.2')).json() as { current_restored: string | null; module: CatalogModule };
      expect(body.current_restored).toBeNull();
      expect(body.module).toMatchObject({ trial: null });
      expect(body.module.current?.version).toBe('92.0.1');
      expect(await versions()).toEqual(['92.0.1', '92.0.1', '92.0.1']);
    });
  });

  describe('a pin', () => {
    it('is for a module the store runs, carries a reason and rides the store’s row', async () => {
      expect((await call('PUT', `/stores/${outsider.storeId}/pins/${ID}`, { reason: 'x' })).statusCode).toBe(400);
      expect((await call('PUT', `/stores/${a.storeId}/pins/${ID}`, { reason: 'x'.repeat(301) })).statusCode).toBe(400);
      expect((await call('PUT', `/stores/${a.storeId}/pins/${ID}`, { reason: 5 })).statusCode).toBe(400);
      expect((await call('PUT', `/stores/999999999/pins/${ID}`, {})).statusCode).toBe(404);
      expect((await call('PUT', `/stores/${a.storeId}/pins/BAD`, {})).statusCode).toBe(400);

      const pinned = await call('PUT', `/stores/${a.storeId}/pins/${ID}`, { reason: '  каса клієнта на 2.6  ' });
      expect(pinned.statusCode).toBe(200);
      expect(pinned.json().module_pins).toEqual({ [ID]: { reason: 'каса клієнта на 2.6', pinned_at: expect.any(String) } });
      // Pinning again replaces the reason.
      expect((await call('PUT', `/stores/${a.storeId}/pins/${ID}`, {})).json().module_pins[ID].reason).toBeNull();
      const listed = (await call('GET', '/stores')).json().find((s: { id: number }) => s.id === a.storeId);
      expect(Object.keys(listed.module_pins)).toEqual([ID]);

      const free = await call('DELETE', `/stores/${a.storeId}/pins/${ID}`);
      expect(free.json().module_pins).toEqual({});
      expect((await call('DELETE', `/stores/${a.storeId}/pins/${ID}`)).statusCode).toBe(200);
    });

    it('stops the bulk address form too, and leaves with the module', async () => {
      await call('PUT', `/stores/${a.storeId}/pins/${ID}`, { reason: 'не чіпати' });
      const report = (await call('POST', '/module-remotes/repoint', { module_id: ID, url: url('92.0.3'), store_ids: [a.storeId, b.storeId] })).json();
      expect(report.updated.map((s: { id: number }) => s.id)).toEqual([b.storeId]);
      expect(report.failed).toEqual([{ id: a.storeId, slug: a.slug, error: expect.stringMatching(/закріплено/) }]);
      expect(await versions()).toEqual(['92.0.1', '92.0.3', '92.0.1']);

      // A pinned store that lags is kept back on purpose: «pinned», not «behind».
      await setCurrentRelease(ID, releases['92.0.3']);
      expect(await moduleOf()).toMatchObject({ behind: 1, pinned: 1 });

      await call('PATCH', `/stores/${a.storeId}`, { module_remotes: {} });
      expect((await pool.query(`SELECT 1 FROM pos_module_pins WHERE store_id = $1`, [a.storeId])).rows).toEqual([]);
    });

    it('holds on the store’s own page too: a pinned module keeps its address', async () => {
      await call('PUT', `/stores/${a.storeId}/pins/${ID}`, { reason: 'каса 2.6' });
      const changed = await call('PATCH', `/stores/${a.storeId}`, { module_remotes: { [ID]: entry(url('92.0.3')) } });
      expect(changed.statusCode).toBe(400);
      expect(changed.json().error).toMatch(/закріплено/);
      expect(await versionOf(a.storeId)).toBe('92.0.1');
      // The same address saved again is no change.
      expect((await call('PATCH', `/stores/${a.storeId}`, { module_remotes: { [ID]: entry(url('92.0.1')) } })).statusCode).toBe(200);
      expect((await pool.query(`SELECT 1 FROM pos_module_pins WHERE store_id = $1`, [a.storeId])).rows).toHaveLength(1);
    });

    it('is never one of Object.prototype’s keys', async () => {
      // `constructor` passes the id rule, and `{}.constructor` is a function — no store has that module.
      expect((await call('PUT', `/stores/${a.storeId}/pins/constructor`, {})).statusCode).toBe(400);
      expect((await pool.query(`SELECT 1 FROM pos_module_pins WHERE store_id = $1`, [a.storeId])).rows).toEqual([]);
    });

    it('never shows its reason to the store it is about', async () => {
      await call('PUT', `/stores/${a.storeId}/pins/${ID}`, { reason: 'СЕКРЕТНА-ПРИЧИНА-ЗАКРІПЛЕННЯ' });
      for (const path of ['/api/pos/me', '/api/pos/store']) {
        const res = await app.inject({ method: 'GET', url: path, headers: auth(a.ownerToken) });
        expect(res.statusCode).toBe(200);
        expect(res.body).not.toContain('СЕКРЕТНА-ПРИЧИНА-ЗАКРІПЛЕННЯ');
        expect(res.body).not.toContain('module_pins');
      }
      const login = await app.inject({
        method: 'POST',
        url: '/api/pos/auth/login',
        payload: { login: a.ownerLogin, password: a.ownerPassword },
      });
      expect(login.body).not.toContain('СЕКРЕТНА-ПРИЧИНА-ЗАКРІПЛЕННЯ');
    });
  });

  it('keeps a journal of the last acts, newest first, with the stores each touched', async () => {
    await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [a.storeId] });
    await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [b.storeId] });
    const acts = await journal();
    expect(acts).toHaveLength(2);
    expect(acts[0]).toMatchObject({ module_id: ID, kind: 'trial', version: '92.0.2', release_id: releases['92.0.2'] });
    expect(acts[0].stores).toEqual([
      {
        store_id: b.storeId,
        name: expect.any(String),
        slug: b.slug,
        from_version: '92.0.1',
        to_version: '92.0.2',
        outcome: 'updated',
        error: null,
        reverted_at: null,
      },
    ]);
    // Two trials of one release are one trial to the catalog: both stores, since the first.
    expect((await moduleOf()).trial).toMatchObject({ version: '92.0.2', stores: 2 });
    expect((await call('GET', '/modules/zz-no-such-module/rollouts')).statusCode).toBe(404);
  });

  it('keeps every act nobody has rolled back in the journal, however many came after it', async () => {
    const first = (await rollOut({ release_id: releases['92.0.2'], scope: 'stores', store_ids: [a.storeId] })).json().rollout.id;
    for (let i = 0; i < 11; i += 1) {
      await rollOut({ release_id: releases['92.0.3'], scope: 'stores', store_ids: [b.storeId] });
      await revert('92.0.3');
    }
    // 22 acts after the first: the last twenty, and the first because it is still open.
    const acts = await journal();
    expect(acts).toHaveLength(21);
    expect(acts[acts.length - 1]).toMatchObject({ id: first, kind: 'trial', reverted_at: null });
  }, 60000);

  it('writes a store as it stands now, never over a change made since the act read it', async () => {
    // The caller judged the store on 92.0.0; it runs 92.0.1 — nothing is written.
    await expect(setStoreModuleUrl(a.storeId, ID, url('92.0.2'), url('92.0.0'))).rejects.toThrow(CHANGED_MEANWHILE);
    expect(await versionOf(a.storeId)).toBe('92.0.1');

    // Another module connected after the act read the store survives the write.
    const other = {
      url: 'https://the-live.shop/api/modules/zz-other/1.0.0/remote-entry.js',
      title: 'Інший',
      routePath: '/zz-other',
      nav: [{ label: 'Інший', location: 'cashier-primary', order: 91 }],
    };
    await pool.query(`UPDATE pos_stores SET module_remotes = module_remotes || $2::jsonb WHERE id = $1`, [
      a.storeId,
      JSON.stringify({ 'zz-other': other }),
    ]);
    await setStoreModuleUrl(a.storeId, ID, url('92.0.2'), url('92.0.1'));
    const stored = (await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [a.storeId])).rows[0].module_remotes;
    expect(stored['zz-other']).toMatchObject({ url: other.url });
    expect(await versionOf(a.storeId)).toBe('92.0.2');
  });
});
