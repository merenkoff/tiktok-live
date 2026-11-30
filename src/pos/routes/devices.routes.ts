// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/devices.routes.ts
//
// A till says which program it runs (`devices.service.ts`, migration 126,
// TechDocs/POS_SUPER_ADMIN_V2.md СА6). A core group: the desktop and the
// tablet call it after a sign-in and a few times a day, whatever modules the
// store runs. Any seller's session may — it is the till speaking, not the
// person. The marketer (never on a till) and a support visit (the operator's
// browser) are closed by their own default-deny lists and need no word here.

import type { FastifyInstance } from 'fastify';
import { ensurePosAuth } from '../core/auth.js';
import * as devices from '../devices.service.js';

export function registerDeviceRoutes(fastify: FastifyInstance): void {
  fastify.post('/devices/hello', { bodyLimit: 4 * 1024 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    let hello: devices.DeviceHello;
    try {
      hello = devices.parseHello(request.body);
    } catch (error) {
      if (error instanceof devices.DeviceHelloError) return reply.code(400).send({ error: error.message });
      throw error;
    }
    await devices.helloDevice(auth.storeId, auth.staffId, hello);
    return { ok: true };
  });
}
