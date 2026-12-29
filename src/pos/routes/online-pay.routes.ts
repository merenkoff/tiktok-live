// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/online-pay.routes.ts — card payment on the website (track ОП,
// phase ОП2; TechDocs/POS_ONLINE_PAYMENT.md §15.4).
//
// A core group, like «Доставка» and the online store: the module `online-pay`
// arrives through `module_remotes`, so the gate is its key there (with the
// online store it pays for) — every route answers 404 without it.
//
//   acquirers — `POST /public/acquiring/liqpay/notify` and `…/mono/notify`,
//               the notification about a payment; the store is the one whose
//               attempt it names.
//               Applied whatever the switch says now: a payment the buyer
//               finished is recorded even if card payment was switched off.
//   the owner — the acquirer's keys, the proof they work, the switch and the
//               note of the MCC check. Not a marketer's (no `allow`), not a
//               support visit's: the keys are money (`core/support.ts`).
//
// Nothing here returns a key: the view says `secrets_set` and a masked public key.

import type { FastifyInstance, FastifyReply } from 'fastify';
import { ensurePosOwner } from '../core/auth.js';
import { logger } from '../../logger.js';
import { AcquiringError } from '../acquiring/errors.js';
import {
  AcquiringConflictError,
  AcquiringInputError,
  AcquiringSecretsUnavailableError,
  checkKeys,
  getAcquiringView,
  onlinePayConnected,
  saveAcquiring,
} from '../acquiring/settings.service.js';
import { handleNotification, registerReceiptLater, type NotificationResult } from '../acquiring/payments.service.js';

function refused(reply: FastifyReply, error: unknown, title = 'Еквайр') {
  if (error instanceof AcquiringInputError) return reply.code(400).send({ error: error.message });
  if (error instanceof AcquiringConflictError) {
    return reply.code(409).send({ error: error.message, code: error.code });
  }
  if (error instanceof AcquiringSecretsUnavailableError) {
    return reply.code(503).send({ error: error.message, code: 'secrets_unavailable' });
  }
  if (error instanceof AcquiringError) {
    // Its words and kind only: never an object that might carry a request.
    logger.warn('Online pay: the acquirer did not answer the key check', {
      kind: error.kind,
      code: error.providerCode,
    });
    return reply.code(502).send({
      error: `${title} не відповідає на перевірку. Спробуйте ще раз за хвилину.`,
      code: 'acquirer_unavailable',
    });
  }
  throw error;
}

function answered(reply: FastifyReply, result: NotificationResult) {
  if (result.saleId !== null && result.storeId !== null) registerReceiptLater(result.storeId, result.saleId);
  return reply.code(result.http).send({ ok: result.http === 200 });
}

export async function registerOnlinePayRoutes(fastify: FastifyInstance): Promise<void> {
  // LiqPay's server-to-server notification (ОП2-Б, §15.3 step 3): a form of
  // `data` + `signature`, no session — trusted only when signed with the key
  // of the store whose attempt it names. Encapsulated, so its form parser
  // touches no other route. 200 once the payment is recorded (a sale made
  // with it); the receipt follows in the background (ОП-Д16). An error before
  // the commit is a 500, and LiqPay sends the notification again.
  await fastify.register(async (scope) => {
    scope.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: 16384 },
      (_request, body, done) => {
        done(null, Object.fromEntries(new URLSearchParams(String(body))));
      }
    );
    scope.post('/public/acquiring/liqpay/notify', { bodyLimit: 16384 }, async (request, reply) => {
      return answered(reply, await handleNotification('liqpay', request.body));
    });
  });

  // mono's: JSON whose exact bytes are signed in `X-Sign`, so they are kept as
  // they came and read only after the signature is — in a `register` of its own
  // for the same reason. mono sends it up to three times until a 200.
  await fastify.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 65536 }, (_request, body, done) => done(null, body));
    scope.post('/public/acquiring/mono/notify', { bodyLimit: 65536 }, async (request, reply) => {
      const sign = request.headers['x-sign'];
      const message = { raw: request.body, signature: typeof sign === 'string' ? sign : null };
      return answered(reply, await handleNotification('mono', message));
    });
  });

  async function gate(storeId: number, reply: FastifyReply): Promise<boolean> {
    if (await onlinePayConnected(storeId)) return true;
    await reply.code(404).send({ error: 'Not found' });
    return false;
  }

  fastify.get('/online-pay/settings', async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    return getAcquiringView(auth.storeId);
  });

  fastify.patch('/online-pay/settings', { bodyLimit: 4096 }, async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const body = (request.body ?? {}) as Record<string, unknown>;
    try {
      return await saveAcquiring(auth.storeId, auth.staffId, {
        provider: body.provider,
        public_key: body.public_key,
        private_key: body.private_key,
        token: body.token,
        testing: body.testing,
        enabled: body.enabled,
        receipt_at: body.receipt_at,
        programs: body.programs,
      });
    } catch (error) {
      return refused(reply, error);
    }
  });

  // Prove the stored keys: LiqPay is asked the status of a payment nobody made,
  // mono — the merchant's own details; nothing is created. Save the keys first, then check them.
  fastify.post('/online-pay/settings/check', { bodyLimit: 1024 }, async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await checkKeys(auth.storeId, auth.staffId);
    } catch (error) {
      return refused(reply, error, (await getAcquiringView(auth.storeId)).title);
    }
  });
}
