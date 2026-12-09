// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { FastifyInstance, FastifyReply } from 'fastify';
import { ensurePosAuth } from '../core/auth.js';
import * as authService from '../auth.service.js';
import { pinLockMessage, type PinLock } from '../pin-attempts.js';
import { SUPPORT_JOURNAL_DOWN } from '../core/support.js';
import { journalSupportPinLogin } from '../super-audit.js';
import { readDeviceId } from './_shared.js';

/**
 * A closed PIN login, in the cashier's words (`pin-attempts.ts`): 429 while it
 * is one of the waits, 423 once the last miss has blocked it. `error` is the
 * whole sentence, because every till already prints a non-401 `error` as is.
 */
function sendPinLock(reply: FastifyReply, lock: PinLock, justMissed: boolean) {
  const retryAfter = Math.max(1, Math.ceil((lock.until.getTime() - Date.now()) / 1000));
  return reply
    .code(lock.blocked ? 423 : 429)
    .header('Retry-After', String(retryAfter))
    .send({
      error: pinLockMessage(lock, Date.now(), justMissed),
      retry_after_s: retryAfter,
      blocked: lock.blocked,
    });
}

export function registerAuthRoutes(fastify: FastifyInstance): void {
  fastify.post('/auth/owner/login', async (request, reply) => {
    const body = request.body as { login?: string; password?: string; store_slug?: unknown };
    if (!body.login || !body.password) {
      return reply.code(400).send({ error: 'login and password required' });
    }
    // Optional: a desktop till released before the form asked for the store
    // code still signs in without it.
    const storeSlug = typeof body.store_slug === 'string' ? body.store_slug : null;
    const result = await authService.loginOwner(body.login, body.password, storeSlug);
    if (!result) return reply.code(401).send({ error: 'Invalid credentials' });
    return result;
  });

  fastify.post('/auth/staff/pin', async (request, reply) => {
    const body = request.body as { store_slug?: string; pin?: string };
    if (!body.store_slug || !body.pin) {
      return reply.code(400).send({ error: 'store_slug and pin required' });
    }
    const outcome = await authService.attemptPinLogin(body.store_slug, body.pin);
    if (outcome.kind === 'ok') {
      // A PIN a support visit gave (СА9) is journalled when it is used; a login
      // the journal cannot take is not given.
      const login = { storeId: outcome.auth.store.id, staffId: outcome.auth.staff.id };
      if (!(await journalSupportPinLogin(request, login))) {
        await authService.logout(outcome.auth.token);
        return reply.code(503).send({ error: SUPPORT_JOURNAL_DOWN });
      }
      return outcome.auth;
    }
    if (outcome.kind === 'locked') return sendPinLock(reply, outcome.lock, false);
    // The right PIN of a role this store cannot have any more (track МР, М3),
    // or one two people of the store share (СК5).
    if (outcome.kind === 'refused') return reply.code(403).send({ error: outcome.error, code: outcome.code });
    // A miss that earned a wait says so at once — the next tap would hear it anyway.
    if (outcome.lock) return sendPinLock(reply, outcome.lock, true);
    return reply.code(401).send({ error: 'Invalid PIN or store' });
  });

  fastify.post('/auth/logout', async (request, reply) => {
    // Any tab may sign the device out, whichever store it still shows (СК2).
    const auth = await ensurePosAuth(request, reply, { allow: 'session', anyStore: true });
    if (!auth) return;
    await authService.logout(auth.token);
    return { ok: true };
  });

  // The owner of a store group moves this session to another store of the group
  // (TechDocs/POS_STORE_GROUPS.md, СК2). No `allow`: a marketer never passes, and
  // a support visit stays in its store — the route is not in `SUPPORT_WRITES`.
  fastify.post('/auth/switch', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    if (auth.role !== 'owner') {
      return reply.code(403).send({ error: 'Перемикати магазини може лише власник' });
    }
    // The desktop's offline tables know no store (СК8): it changes store by
    // signing out and in with the other store's code. The waiter's tablet sends
    // no device id and is not refused here — on purpose: its offline mirror is
    // read-only and the switch reloads the page into the other store, and its
    // client shows no switcher (`StoreSwitcher` is the web cabinet's alone).
    if (readDeviceId(request)) {
      return reply.code(409).send({
        error: 'На касі магазин змінюють виходом і входом з кодом іншого магазину',
        code: 'switch_on_till',
      });
    }
    const storeId = Number((request.body as { store_id?: unknown } | undefined)?.store_id);
    if (!Number.isInteger(storeId) || storeId <= 0) {
      return reply.code(400).send({ error: 'store_id required' });
    }
    const outcome = await authService.switchOwnerStore(auth, storeId);
    if (outcome.kind === 'not_found') return reply.code(404).send({ error: 'Магазин не знайдено' });
    if (outcome.kind === 'gone') {
      return reply.code(401).send({ error: 'Сесію вже змінено в іншій вкладці — оновіть сторінку' });
    }
    return outcome.auth;
  });

  fastify.get('/me', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply, { allow: 'session' });
    if (!auth) return;
    return authService.me(auth);
  });

  // ── Staff (owner) ─────────────────────────────────────
}
