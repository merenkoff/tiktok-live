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
    await pool.query(`DELETE FROM pos_fiscal_offline_sessions WHERE store_id = $1`, [store.storeId]);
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

  const get = (url: string, token = store.ownerToken) =>
    app.inject({ method: 'GET', url: `/api/pos${url}`, headers: auth(token) });
  const liveShiftId = async (): Promise<number | null> => {
    const row = await pool.query(
      `SELECT id FROM pos_fiscal_shifts WHERE store_id = $1 AND status IN ('opening', 'open', 'closing')`,
      [store.storeId]
    );
    return row.rows[0] ? Number(row.rows[0].id) : null;
  };
  /** A ledger row with no sale behind it — a service receipt is enough for the ledger's own rules. */
  const ledgerRow = async (over: { status: string; mode?: string; shiftId?: number | null; nextAttemptAt?: string | null }) => {
    const row = await pool.query(
      `INSERT INTO pos_fiscal_receipts
         (store_id, doc_type, provider, status, provider_request_id, mode, shift_id, fiscal_code, total_cents, next_attempt_at)
       VALUES ($1, 'service_in', 'cashalot', $2, gen_random_uuid(), $3, $4, '82563.7.6127', 1000, $5)
       RETURNING id`,
      [store.storeId, over.status, over.mode ?? 'online', over.shiftId ?? null, over.nextAttemptAt ?? null]
    );
    return Number(row.rows[0].id);
  };

  it('asks again before deleting receipts the provider holds in its own offline session, then marks them', async () => {
    await settings(true);
    expect((await post('/fiscal/shift/open', undefined, store.sellerToken)).statusCode).toBe(200);
    const docId = await ledgerRow({ status: 'done', mode: 'provider_offline', shiftId: await liveShiftId() });

    const first = await post('/fiscal/register-state/reset', { confirm: true });
    expect(first.statusCode).toBe(409);
    expect(first.json()).toMatchObject({ error: 'provider_offline_documents', count: 1 });
    expect(first.json().message).toMatch(/1 чек цієї каси/);
    expect(first.json().documents[0]).toMatchObject({ fiscal_code: '82563.7.6127', total_cents: 1000 });
    expect(fake.commands('Cleanup')).toHaveLength(0);

    const second = await post('/fiscal/register-state/reset', { confirm: true, confirm_offline: true });
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json()).toMatchObject({ shift_closed: true, offline_documents_marked: 1 });
    const row = await pool.query(`SELECT status, error_code FROM pos_fiscal_receipts WHERE id = $1`, [docId]);
    // Still `done` — it may have reached the tax office first; the owner checks it at the provider.
    expect(row.rows[0]).toEqual({ status: 'done', error_code: 'provider_offline_reset' });
    const attention = (await get('/fiscal/attention')).json();
    expect(attention.documents.map((d: { id: number }) => Number(d.id))).toContain(docId);

    // Marked once: the next reset does not ask about it again.
    expect((await post('/fiscal/register-state/reset', { confirm: true })).statusCode).toBe(200);
  });

  it('a reset whose answer was lost still closes the mirror and sweeps the shift it took away', async () => {
    await settings(true);
    expect((await post('/fiscal/shift/open', undefined, store.sellerToken)).statusCode).toBe(200);
    const oldShift = await liveShiftId();
    const stuck = await ledgerRow({ status: 'failed', shiftId: oldShift, nextAttemptAt: new Date().toISOString() });
    fake.drifted = true;
    fake.loseNextAnswer = true;

    const reset = await post('/fiscal/register-state/reset', { confirm: true });
    expect(reset.statusCode).toBe(502);
    expect(reset.json().error).toBe('unavailable');
    expect(fake.commands('Cleanup')).toHaveLength(1);

    // Cashalot did reset: the register has no shift, so neither does our mirror,
    // and the drift-era receipt cannot be sent into the next shift.
    expect(await liveShiftId()).toBeNull();
    const row = await pool.query(`SELECT status FROM pos_fiscal_receipts WHERE id = $1`, [stuck]);
    expect(row.rows[0].status).toBe('abandoned');
    expect((await post('/fiscal/shift/open', undefined, store.sellerToken)).statusCode).toBe(200);
    expect(await liveShiftId()).not.toBe(oldShift);
  });

  it('waits for a live offline session, as closing the shift does', async () => {
    await settings(false);
    await pool.query(
      `INSERT INTO pos_fiscal_offline_sessions (store_id, holder, started_at, status) VALUES ($1, 'server', NOW(), 'open')`,
      [store.storeId]
    );
    try {
      const res = await post('/fiscal/register-state/reset', { confirm: true });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe('offline_session_open');
      expect(fake.commands('Cleanup')).toHaveLength(0);
    } finally {
      await pool.query(`DELETE FROM pos_fiscal_offline_sessions WHERE store_id = $1`, [store.storeId]);
    }
  });

  it('does not send the owner back to the same button when the reset itself meets the drift', async () => {
    await settings(false);
    fake.drifted = true;
    fake.stuckDrift = true;
    const res = await post('/fiscal/register-state/reset', { confirm: true });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ support_code: 'FS-UNKNOWN-INCONSISTENTREGISTRARSTATE' });
    expect(res.json().message).toMatch(/Скидання не допомогло/);
    expect(res.json().message).not.toMatch(/натисне «Скинути стан ПРРО»/);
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
