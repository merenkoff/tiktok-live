// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { FastifyInstance } from 'fastify';
import { ensurePosAuth, ensurePosOwner } from '../core/auth.js';
import * as analyticsService from '../analytics.service.js';
import { logger } from '../../logger.js';
import { sanitizeEnabledModules } from '../core/modules.js';
import { sanitizeNavOverrides } from '../core/nav.js';
import { SUPPORT_QR_FORBIDDEN } from '../core/support.js';
import { invalidatePublicMenu } from '../public-menu/menu.service.js';
import { errorMessage } from './_shared.js';

/** JSON with every object's keys in order — two maps that say the same compare equal. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v
  );
}

/** The QR-payment requisites and switches inside `PATCH /store` — closed to a support session. */
const QR_PAYMENT_KEYS = [
  'qr_payment_enabled',
  'qr_payment_mode',
  'qr_static_image_url',
  'qr_purpose_template',
  'qr_iban',
  'qr_edrpou',
  'qr_recipient',
] as const;

export function registerStoreRoutes(fastify: FastifyInstance): void {
  fastify.get('/store', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    return analyticsService.getStore(auth.storeId);
  });

  fastify.patch('/store', async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth) return;
    const body = request.body as {
      name?: string;
      qr_payment_enabled?: boolean;
      qr_payment_mode?: string;
      qr_static_image_url?: string | null;
      qr_purpose_template?: string | null;
      qr_iban?: string | null;
      qr_edrpou?: string | null;
      qr_recipient?: string | null;
      gtin_lookup_enabled?: boolean;
      auto_print_receipt?: boolean;
      refund_act_on_receipt_printer?: boolean;
      florist_labour_bps?: unknown;
      cash_rounding?: unknown;
      age_check?: unknown;
      enabled_modules?: unknown;
      module_remotes?: unknown;
      nav_overrides?: unknown;
      live_tiktok_username?: string | null;
      vertical?: unknown;
    };
    try {
      // What a store sells is not the owner's to change: it decides the product
      // attribute schema of a catalogue they have already filled in. Only the
      // super admin writes it (`PATCH /super/stores/:id`), which also relabels
      // every variant in the same transaction.
      if (body.vertical !== undefined) {
        return reply.code(400).send({ error: 'vertical is set by the super admin' });
      }
      const patch: analyticsService.StorePatch = {};
      if (body.enabled_modules !== undefined) {
        if (!Array.isArray(body.enabled_modules)) {
          return reply.code(400).send({ error: 'enabled_modules must be an array' });
        }
        patch.enabled_modules = sanitizeEnabledModules(body.enabled_modules);
      }
      // Which online modules a store runs, and from which release, is the
      // support's to set (the super admin's catalog, TechDocs/
      // POS_SUPER_ADMIN_V2.md СА3-А): an owner who pasted an address here used
      // to overwrite what was configured for them, the whole map at once. The
      // key is IGNORED rather than refused — a cabinet tab left open across
      // the deploy still sends the map with every save, and must not have its
      // other fields refused for it.
      if (body.module_remotes !== undefined) {
        const stored = (await analyticsService.getStore(auth.storeId))?.module_remotes ?? {};
        if (stableJson(body.module_remotes) !== stableJson(stored)) {
          logger.info('pos store: module_remotes from the owner ignored', { storeId: auth.storeId });
        }
      }
      if (body.nav_overrides !== undefined) {
        if (
          body.nav_overrides === null ||
          typeof body.nav_overrides !== 'object' ||
          Array.isArray(body.nav_overrides)
        ) {
          return reply.code(400).send({ error: 'nav_overrides must be an object' });
        }
        // Menu appearance only — labels, icon names and sort keys. It can never
        // add or remove an entry: which modules a store has is `enabled_modules`
        // and `module_remotes`, and both are gated above.
        patch.nav_overrides = sanitizeNavOverrides(body.nav_overrides);
      }
      if (body.name !== undefined) {
        if (!body.name.trim()) return reply.code(400).send({ error: 'name required' });
        patch.name = body.name;
      }
      if (body.qr_payment_mode !== undefined) {
        if (body.qr_payment_mode !== 'static' && body.qr_payment_mode !== 'dynamic') {
          return reply.code(400).send({ error: 'qr_payment_mode must be static or dynamic' });
        }
        patch.qr_payment_mode = body.qr_payment_mode;
      }
      if (body.qr_payment_enabled !== undefined) patch.qr_payment_enabled = Boolean(body.qr_payment_enabled);
      if (body.qr_static_image_url !== undefined) patch.qr_static_image_url = body.qr_static_image_url;
      if (body.qr_purpose_template !== undefined) patch.qr_purpose_template = body.qr_purpose_template;
      if (body.qr_iban !== undefined) patch.qr_iban = body.qr_iban;
      if (body.qr_edrpou !== undefined) patch.qr_edrpou = body.qr_edrpou;
      if (body.qr_recipient !== undefined) patch.qr_recipient = body.qr_recipient;

      // Where the customers' money goes is not for a support session to change
      // (СА9): it sees the requisites and may save the page around them — the
      // form sends them back with every save — but a value that DIFFERS from
      // the stored one refuses the whole save, in words.
      if (auth.support) {
        const stored = ((await analyticsService.getStore(auth.storeId)) ?? {}) as Record<string, unknown>;
        for (const key of QR_PAYMENT_KEYS) {
          if (patch[key] === undefined) continue;
          // An empty field and a field never filled are the same thing to the form.
          const blank = (v: unknown) => (v === '' || v === undefined ? null : v);
          if (stableJson(blank(patch[key])) !== stableJson(blank(stored[key]))) {
            return reply.code(403).send({ error: SUPPORT_QR_FORBIDDEN, code: 'support_forbidden' });
          }
          delete patch[key];
        }
      }

      if (body.live_tiktok_username !== undefined) {
        // Owner-only (this whole route is): connecting the store to a TikTok
        // account is what lets any staff member mint a LIVE token for it.
        // `null` / '' clears the link; a leading `@` is stripped so both
        // "@shop" and "shop" store the same nickname.
        const raw = (body.live_tiktok_username ?? '').trim().replace(/^@/, '');
        if (raw && !/^[A-Za-z0-9._]{2,64}$/.test(raw)) {
          return reply.code(400).send({ error: 'live_tiktok_username is not a TikTok nickname' });
        }
        patch.live_tiktok_username = raw || null;
      }

      if (body.gtin_lookup_enabled !== undefined) patch.gtin_lookup_enabled = Boolean(body.gtin_lookup_enabled);
      if (body.auto_print_receipt !== undefined) patch.auto_print_receipt = Boolean(body.auto_print_receipt);
      if (body.refund_act_on_receipt_printer !== undefined) {
        patch.refund_act_on_receipt_printer = Boolean(body.refund_act_on_receipt_printer);
      }
      // Handed over raw: `updateStore` coerces it and refuses anything outside
      // 0–1000% with a message the owner can act on, where the column's CHECK
      // would only manage a 500. Coercing here as well would turn 'багато' into
      // NaN twice and say nothing more.
      if (body.florist_labour_bps !== undefined) {
        patch.florist_labour_bps = body.florist_labour_bps as number;
      }
      // Raw for the same reason: `updateStore` refuses a step other than
      // 0 / 10 / 50 in words (TechDocs/POS_CASH_ROUNDING.md, Д1).
      if (body.cash_rounding !== undefined) {
        patch.cash_rounding = body.cash_rounding as number;
      }
      // Raw: `updateStore` refuses anything but true/false in words.
      if (body.age_check !== undefined) {
        patch.age_check = body.age_check as boolean;
      }
      const updated = await analyticsService.updateStore(auth.storeId, patch);
      // The name is the guest menu's heading (and, on the QR-menu's cached store
      // row, up to 15 s stale otherwise).
      invalidatePublicMenu(auth.storeId);
      return updated;
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });
}
