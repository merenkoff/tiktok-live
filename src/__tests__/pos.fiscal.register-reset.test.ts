// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.fiscal.register-reset.test.ts
//
// `POST /api/pos/fiscal/register-state/reset` — «Скинути стан ПРРО», the
// owner's cure for Cashalot's `InconsistentRegistrarState` (the same register
// used on another device too; 2026-11-30, a partner's register). Through the
// real Cashalot adapter with only `fetch` replaced. What matters: it works
// before the store fiscalises (that is when a new register is tried), it
// needs an explicit confirmation and the owner, it closes our shift mirror
// the way closing the shift does, and the drift reads in words.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { generateSecretsKey } from '../pos/core/secrets.js';
import { resetProviders } from '../pos/fiscal/providers/index.js';
import { resetRateLimiter } from '../pos/fiscal/rateLimit.js';
import { resetRuntime } from '../pos/fiscal/runtime.js';
import { updateFiscalSettings } from '../pos/fiscal/settings.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';
import { FakeCashalot } from './helpers/fake-cashalot.js';

describe.skipIf(!hasDb)('POS fiscal — resetting the register state', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let fake: FakeCashalot;
  let previousKey: string | undefined;

  beforeAll(async () => {
    previousKey = process.env.POS_SECRETS_KEY;
    process.env.POS_SECRETS_KEY = generateSecretsKey();
    await applyPosMigrations();
    store = await createTestStore('rfreset');
    app = await buildPosTestApp();
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await dropTestStore(store?.storeId);
    if (previousKey === undefined) delete process.env.POS_SECRETS_KEY;
    else process.env.POS_SECRETS_KEY = previousKey;
  });

  beforeEach(async () => {
    fake = new FakeCashalot();
    vi.stubGlobal('fetch', fake.fetch);
    resetProviders();
    resetRuntime();
    resetRateLimiter();
    await pool.query(`DELETE FROM pos_fiscal_receipts WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_fiscal_shifts WHERE store_id = $1`, [store.storeId]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetRuntime();
  });

  const settings = (enabled: boolean) =>
    updateFiscalSettings(store.storeId, {
      enabled,
      provider: 'cashalot',
      auto_open_shift: true,
      default_tax_code: 'A',
      config: { taxes: [{ letter: 'А', name: 'ПДВ', rate: 20 }] },
      secrets: { keyGuid: fake.keyGuid, keyPin: fake.keyPin, numFiscal: fake.numFiscal },
    });

  const post = (url: string, payload?: unknown, token = store.ownerToken) =>
    app.inject({ method: 'POST', url: `/api/pos${url}`, headers: auth(token), payload: payload as object });

  it('says what to do when the register drifted, then resets it before the store fiscalises', async () => {
    await settings(false);
    fake.drifted = true;

    const probe = await post('/fiscal/test-connection');
    expect(probe.statusCode).toBe(502);
    expect(probe.json()).toMatchObject({
      error: 'unknown',
      support_code: 'FS-UNKNOWN-INCONSISTENTREGISTRARSTATE',
    });
    expect(probe.json().message).toMatch(/Скинути стан ПРРО/);

    const reset = await post('/fiscal/register-state/reset', { confirm: true });
    expect(reset.statusCode).toBe(200);
    expect(reset.json()).toMatchObject({ shift_closed: false, z_report_text: null });
    expect(fake.commands('Cleanup')).toHaveLength(1);

    const again = await post('/fiscal/test-connection');
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ ok: true });
  });

  it('closes the shift mirror of a fiscalising store and hands back the Z-report', async () => {
    await settings(true);
    const opened = await post('/fiscal/shift/open', undefined, store.sellerToken);
    expect(opened.statusCode).toBe(200);
    fake.drifted = true;

    const reset = await post('/fiscal/register-state/reset', { confirm: true });
    expect(reset.statusCode).toBe(200);
    expect(reset.json()).toMatchObject({ shift_closed: true, z_report_text: 'Z-ЗВІТ (Cleanup)' });

    const live = await pool.query(
      `SELECT status, z_report_text FROM pos_fiscal_shifts WHERE store_id = $1 ORDER BY id DESC LIMIT 1`,
      [store.storeId]
    );
    expect(live.rows[0]).toMatchObject({ status: 'closed', z_report_text: 'Z-ЗВІТ (Cleanup)' });

    // The next shift opens normally.
    const next = await post('/fiscal/shift/open', undefined, store.sellerToken);
    expect(next.statusCode).toBe(200);
  });

  it('needs an explicit confirmation and sends nothing without it', async () => {
    await settings(false);
    const res = await post('/fiscal/register-state/reset', {});
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('confirm_required');
    expect(fake.commands('Cleanup')).toHaveLength(0);
  });

  it('is the owner’s alone', async () => {
    await settings(false);
    const res = await post('/fiscal/register-state/reset', { confirm: true }, store.sellerToken);
    expect(res.statusCode).toBe(403);
    expect(fake.commands('Cleanup')).toHaveLength(0);
  });

  it('answers 409 for a provider without the command', async () => {
    await updateFiscalSettings(store.storeId, {
      enabled: false,
      provider: 'checkbox',
      secrets: { licenceKey: 'x', cashierPin: '0000' },
    });
    const res = await post('/fiscal/register-state/reset', { confirm: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('not_configured');
  });
});
