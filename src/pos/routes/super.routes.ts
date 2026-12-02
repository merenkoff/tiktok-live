// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/super.routes.ts — `/api/pos/super/*`, the cross-store admin
// (TechDocs/POS_SUPER_ADMIN.md). Core group (`moduleId: null`): it belongs to
// no store, so neither `ensureModule` nor `ensurePosAuth` apply — the gate is
// `ensureSuper` and the password in `POS_SUPER_PASSWORD`.
//
// Besides the stores, the super admin reads the marketing site's leads
// (`/super/leads`, TechDocs/CRM_LEADS.md): the one place they can be listed —
// the old `GET /api/admin/leads`, which any LIVE token could read, is gone.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { logger } from '../../logger.js';
import {
  ensureSuper,
  isMenuWallKey,
  isSuperConfigured,
  issueSuperToken,
  menuWallKey,
  SUPER_TOKEN_HEADER,
  verifySuperPassword,
} from '../core/superAuth.js';
import { insertAudit, listAudit, recordLogin, registerSuperAudit, sessionOfToken } from '../super-audit.js';
import { attemptSuperLogin } from '../super-login.js';
import { remoteIpOf } from '../license/activations.service.js';
import { menuScansSummary, menuWallSnapshot } from '../menu-opens.service.js';
import * as printerProfiles from '../printer-profiles.service.js';
import * as superService from '../super.service.js';
import * as superCard from '../super-card.service.js';
import * as moduleCatalog from '../module-catalog.service.js';
import * as moduleRollout from '../module-rollout.service.js';
import * as superDevices from '../super-devices.service.js';
import * as menuImport from '../import/menu-import.service.js';
import { MenuImportError } from '../import/choiceqr.js';
import * as leads from '../../crm/leads.service.js';
import { exportLeads } from '../../crm/export.js';
import { FunnelError, leadFunnel } from '../../crm/funnel.js';
import { leadPhoneInMessages, notifyDoorClosed, opsTelegramConfigured, sendOps, superUrl } from '../../crm/notify.js';
import * as licenses from '../license/activations.service.js';
import * as licenseNotice from '../license/notice.js';
import { moduleUrlForTill } from '../license/moduleToken.js';
import { errorMessage } from './_shared.js';
import { registerSuperPeopleShareRoutes } from '../people-share/super.routes.js';

export function registerSuperRoutes(fastify: FastifyInstance): void {
  // The journal (СА5): every super route that writes — the kitchen links of
  // another route file included — leaves a row through these hooks; no handler
  // below names it.
  registerSuperAudit(fastify);

  // «Гості → база людей транспорту», per store (migration 135).
  registerSuperPeopleShareRoutes(fastify);

  // Wrong passwords are counted per ADDRESS in the database (`super-login.ts`):
  // a deploy hands out no fresh attempts, and one caller's misses do not close
  // the door for everyone behind the same proxy. Every login — let in, turned
  // away, or the miss that closed the door — is a row of the journal; an
  // attempt at a door already closed is not, so a flood writes nothing.
  fastify.post('/super/login', async (request, reply) => {
    if (!isSuperConfigured()) {
      // Distinct from 401: the operator has to set the variable, not retype.
      return reply.code(503).send({ error: 'super_not_configured' });
    }
    const ip = remoteIpOf(request);
    const { password } = (request.body ?? {}) as { password?: unknown };
    const outcome = await attemptSuperLogin(ip, () => typeof password === 'string' && verifySuperPassword(password));
    if (!outcome.ok) {
      if (outcome.reason === 'locked') {
        const seconds = Math.max(1, Math.ceil((outcome.lockedUntil.getTime() - Date.now()) / 1000));
        reply.header('Retry-After', String(seconds));
        return reply.code(429).send({ error: 'Too many attempts, try again later', retry_after_seconds: seconds });
      }
      logger.warn('pos super: failed login', { ip });
      // A miss that closed the door for that address is worth the operator's
      // phone — held to a few messages an hour, since anyone can cause it.
      if (outcome.lockedUntil) notifyDoorClosed(ip);
      await recordLogin(
        request,
        outcome.lockedUntil ? 'login.locked' : 'login.failed',
        outcome.lockedUntil ? { locked_until: outcome.lockedUntil.toISOString() } : {}
      );
      return reply.code(401).send({ error: 'Invalid password' });
    }
    const issued = issueSuperToken();
    if (!issued) return reply.code(503).send({ error: 'super_not_configured' });
    logger.info('pos super: login', { ip });
    await recordLogin(request, 'login.ok', { token: issued.token });
    return { token: issued.token, expires_at: issued.expiresAt.toISOString() };
  });

  // «Журнал»: what the super admin did, newest first — for one store, one
  // module, one section, or everything.
  fastify.get('/super/audit', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return listAudit((request.query ?? {}) as Record<string, unknown>);
  });

  fastify.get('/super/stores', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return superService.listStores();
  });

  // «Огляд» (TechDocs/POS_SUPER_ADMIN_V2.md, СА2): what needs the operator
  // today — counts and sentences, never a sale.
  fastify.get('/super/overview', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return superCard.getOverview();
  });

  // The tills the stores really run (СА6): versions, when each was seen and
  // which modules of its store it does not load. Read-only.
  fastify.get('/super/devices', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return superDevices.getDeviceFleet();
  });

  // One store's 360 card: the row of the list plus its staff, its last
  // fortnight, its ПРРО, its guests and the steps of connecting it.
  fastify.get('/super/stores/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = Number((request.params as { id: string }).id);
    if (!Number.isInteger(storeId) || storeId <= 0) {
      return reply.code(400).send({ error: 'bad store id' });
    }
    const card = await superCard.getStoreCard(storeId);
    if (!card) return reply.code(404).send({ error: 'Store not found' });
    return card;
  });

  // A store for a new client (TechDocs/POS_ONBOARDING.md, O1). The body carries
  // the owner's password, so nothing of the body is logged but the store code.
  fastify.post('/super/stores', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    try {
      const input = (request.body ?? {}) as superService.CreateStoreInput & { lead_id?: unknown };
      // «Відкрити магазин» on a lead's card (СА7): the lead is checked BEFORE
      // the store is made — a store opened for nobody is worse than a refusal.
      const leadId = input.lead_id === undefined || input.lead_id === null ? null : Number(input.lead_id);
      if (leadId !== null && (!Number.isInteger(leadId) || leadId <= 0 || !(await leads.leadExists(leadId)))) {
        return reply.code(400).send({ error: 'Лід, для якого відкривається магазин, не знайдено' });
      }
      const created = await superService.createStore(input);
      logger.info('pos super: new store', { ip: request.ip, storeId: created.id, slug: created.slug });
      if (leadId === null) return reply.code(201).send(created);
      // The store exists whatever happens here, so the answer is 201 either way
      // — and says whether the link was made: one that failed is made by hand
      // on the lead's card, and the card has to say so (`lead_linked: false`).
      const linked = await leads.linkLeadStore(leadId, created.id).then(
        (card) => card !== null,
        (error) => {
          logger.warn('pos super: new store not linked to its lead', { storeId: created.id, leadId, error: String(error) });
          return false;
        }
      );
      if (!linked) logger.warn('pos super: new store left without its lead', { storeId: created.id, leadId });
      return reply.code(201).send({ ...created, lead_linked: linked });
    } catch (error) {
      if (error instanceof superService.SuperValidationError) {
        return reply.code(400).send({ error: errorMessage(error) });
      }
      if (error instanceof superService.SuperConflictError) {
        return reply.code(409).send({ error: errorMessage(error) });
      }
      throw error;
    }
  });

  fastify.patch('/super/stores/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = Number((request.params as { id: string }).id);
    if (!Number.isInteger(storeId) || storeId <= 0) {
      return reply.code(400).send({ error: 'bad store id' });
    }
    const body = (request.body ?? {}) as {
      enabled_modules?: unknown;
      module_remotes?: unknown;
      vertical?: unknown;
      attribution?: unknown;
      status?: unknown;
      contact?: unknown;
      note?: unknown;
      connect?: unknown;
    };
    try {
      const updated = await superService.patchStoreModules(storeId, body);
      if (!updated) return reply.code(404).send({ error: 'Store not found' });
      logger.info('pos super: store modules patched', {
        ip: request.ip,
        storeId,
        fields: Object.keys(body),
      });
      return updated;
    } catch (error) {
      if (error instanceof superService.SuperValidationError) {
        return reply.code(400).send({ error: errorMessage(error) });
      }
      throw error;
    }
  });

  // A new password for a store's owner who lost theirs (СА5). The password is
  // in the body and nowhere else: not in a log line, not in the journal, not in
  // the answer. A reason is required — this opens somebody's cabinet.
  fastify.post('/super/stores/:id/staff/:staffId/password', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const params = request.params as { id: string; staffId: string };
    const storeId = Number(params.id);
    const staffId = Number(params.staffId);
    if (!Number.isInteger(storeId) || storeId <= 0 || !Number.isInteger(staffId) || staffId <= 0) {
      return reply.code(400).send({ error: 'bad store or staff id' });
    }
    const body = (request.body ?? {}) as { password?: unknown; reason?: unknown };
    if (typeof body.reason !== 'string' || body.reason.trim().length < 3) {
      return reply.code(400).send({ error: 'Вкажіть причину: хто попросив змінити пароль і чому' });
    }
    try {
      const done = await superService.resetOwnerPassword(storeId, staffId, body.password);
      if (!done) return reply.code(404).send({ error: 'Власника в цьому магазині не знайдено' });
      return done;
    } catch (error) {
      if (error instanceof superService.SuperValidationError) {
        return reply.code(400).send({ error: errorMessage(error) });
      }
      if (error instanceof superService.SuperConflictError) {
        return reply.code(409).send({ error: errorMessage(error) });
      }
      throw error;
    }
  });

  // «Увійти як власник» (TechDocs/POS_SUPER_ADMIN_V2.md, СА9): a thirty-minute
  // session of this store's owner for the operator — the one place a super
  // route hands out a store's token. A reason is required and journalled;
  // what the session may write is `core/support.ts`, and every write it makes
  // is journalled too.
  fastify.post('/super/stores/:id/staff/:staffId/support-session', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const params = request.params as { id: string; staffId: string };
    const storeId = Number(params.id);
    const staffId = Number(params.staffId);
    if (!Number.isInteger(storeId) || storeId <= 0 || !Number.isInteger(staffId) || staffId <= 0) {
      return reply.code(400).send({ error: 'bad store or staff id' });
    }
    const body = (request.body ?? {}) as { reason?: unknown };
    if (typeof body.reason !== 'string' || body.reason.trim().length < 3) {
      return reply.code(400).send({ error: 'Вкажіть причину: хто попросив зайти в кабінет і навіщо' });
    }
    const header = request.headers[SUPER_TOKEN_HEADER];
    const superToken = (Array.isArray(header) ? header[0] : header)?.trim() ?? '';
    // The journal's row is written with the visit, in one transaction: when it
    // cannot be, there is no visit (500, nothing given).
    const started = await superService.startSupportSession(storeId, staffId, {
      reason: body.reason,
      ip: remoteIpOf(request),
      superToken,
    });
    if (!started) return reply.code(404).send({ error: 'Власника в цьому магазині не знайдено' });
    return reply.code(201).send(started);
  });

  // «Імпорт з ChoiceQR» (TechDocs/POS_ONBOARDING.md, O2): without `apply` the
  // plan, with it one chunk of `limit` cards from `offset` — the client walks
  // the chunks, so no single request outlives a proxy timeout.
  fastify.post('/super/stores/:id/import/choiceqr', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = Number((request.params as { id: string }).id);
    if (!Number.isInteger(storeId) || storeId <= 0) {
      return reply.code(400).send({ error: 'bad store id' });
    }
    const body = (request.body ?? {}) as { url?: unknown; apply?: unknown; offset?: unknown; limit?: unknown };
    if (typeof body.url !== 'string' || !body.url.trim()) {
      return reply.code(400).send({ error: 'Вставте посилання на меню ChoiceQR' });
    }
    try {
      if (body.apply !== true) return await menuImport.previewChoiceQrImport(storeId, body.url);
      const chunk = await menuImport.applyChoiceQrImport(storeId, body.url, { offset: body.offset, limit: body.limit });
      logger.info('pos super: menu import chunk', { ip: request.ip, storeId, next: chunk.next_offset, done: chunk.done });
      return chunk;
    } catch (error) {
      if (error instanceof MenuImportError) return reply.code(400).send({ error: errorMessage(error) });
      throw error;
    }
  });

  // The module catalog and the registry of releases (СА3-А, migration 120):
  // what an online module is and which release is current, so a store gets a
  // module by a tick (`connect` on the PATCH above). None of these moves a store.
  const catalogFail = (error: unknown, reply: FastifyReply) => {
    if (error instanceof moduleCatalog.ModuleCatalogError) {
      return reply.code(error.status).send({ error: errorMessage(error) });
    }
    throw error;
  };

  fastify.get('/super/modules', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return moduleCatalog.listCatalog();
  });

  fastify.post('/super/modules', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    try {
      const created = await moduleCatalog.createCatalogModule((request.body ?? {}) as moduleCatalog.CatalogModuleInput);
      logger.info('pos super: catalog module created', { ip: request.ip, moduleId: created.id });
      return reply.code(201).send(created);
    } catch (error) {
      return catalogFail(error, reply);
    }
  });

  fastify.patch('/super/modules/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as moduleCatalog.CatalogModuleInput;
    try {
      const updated = await moduleCatalog.updateCatalogModule(id, body);
      logger.info('pos super: catalog module edited', { ip: request.ip, moduleId: id, fields: Object.keys(body) });
      return updated;
    } catch (error) {
      return catalogFail(error, reply);
    }
  });

  // «Зареєструвати реліз»: the page has already read the build's signed
  // manifest in the browser (the same check a till makes before `import()`),
  // and sends what the manifest says. The server checks the address names this
  // module and a version; it cannot fetch a gated bundle itself.
  fastify.post('/super/modules/:id/releases', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const { id } = request.params as { id: string };
    try {
      const result = await moduleCatalog.registerCatalogRelease(id, (request.body ?? {}) as Record<string, unknown>);
      logger.info('pos super: module release registered', {
        ip: request.ip,
        moduleId: id,
        version: result.release.version,
        status: result.status,
      });
      return reply.code(result.status === 'registered' ? 201 : 200).send(result);
    } catch (error) {
      return catalogFail(error, reply);
    }
  });

  // «Зробити поточним»: the release a tick connects from now on. The stores
  // that already run the module stay where they are — moving them is
  // `/super/module-remotes/repoint`, the operator's own step.
  fastify.post('/super/modules/:id/current', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { release_id?: unknown };
    try {
      const module = await moduleCatalog.setCurrentRelease(id, body.release_id);
      logger.info('pos super: module current release set', { ip: request.ip, moduleId: id, version: module.current?.version });
      return module;
    } catch (error) {
      return catalogFail(error, reply);
    }
  });

  // Rolling a release out (СА3-Б, migration 121). A rollout is the operator's
  // own step, always: `stores` tries the release on the stores named, `all`
  // moves everyone who is not pinned and makes the release current, `revert`
  // puts back the address every store had before. Each answer carries the
  // report — which store moved, which was passed by and why.
  fastify.get('/super/modules/:id/rollouts', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const { id } = request.params as { id: string };
    try {
      return await moduleRollout.listRollouts(id);
    } catch (error) {
      return catalogFail(error, reply);
    }
  });

  fastify.post('/super/modules/:id/rollouts', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as moduleRollout.RollOutInput;
    try {
      const result = await moduleRollout.rollOut(id, body);
      logger.info('pos super: module release rolled out', {
        ip: request.ip,
        moduleId: id,
        scope: body.scope,
        version: result.rollout?.version,
        updated: result.report.updated.map((s) => s.id),
        failed: result.report.failed.map((s) => s.id),
        skipped: result.report.skipped.length,
      });
      return result;
    } catch (error) {
      return catalogFail(error, reply);
    }
  });

  fastify.post('/super/modules/:id/rollouts/revert', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const { id } = request.params as { id: string };
    try {
      const result = await moduleRollout.revertRelease(id, (request.body ?? {}) as { release_id?: unknown });
      logger.info('pos super: module release rolled back', {
        ip: request.ip,
        moduleId: id,
        version: result.rollout?.version,
        updated: result.report.updated.map((s) => s.id),
        failed: result.report.failed.map((s) => s.id),
        currentRestored: result.current_restored,
        currentCleared: result.current_cleared,
      });
      return result;
    } catch (error) {
      return catalogFail(error, reply);
    }
  });

  // A pin: this store's module stays on the version it runs. The reason is the
  // operator's note, so it is not logged and never reaches the store.
  const pinTarget = (request: FastifyRequest, reply: FastifyReply): { storeId: number; moduleId: string } | null => {
    const params = request.params as { id: string; moduleId: string };
    const storeId = Number(params.id);
    if (!Number.isInteger(storeId) || storeId <= 0 || !/^[a-z][a-z0-9-]{1,40}$/.test(params.moduleId)) {
      void reply.code(400).send({ error: 'bad store or module id' });
      return null;
    }
    return { storeId, moduleId: params.moduleId };
  };

  fastify.put('/super/stores/:id/pins/:moduleId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const target = pinTarget(request, reply);
    if (!target) return;
    const body = (request.body ?? {}) as { reason?: unknown };
    try {
      const store = await moduleRollout.pinModule(target.storeId, target.moduleId, body.reason);
      if (!store) return reply.code(404).send({ error: 'Store not found' });
      logger.info('pos super: module pinned', { ip: request.ip, ...target });
      return store;
    } catch (error) {
      return catalogFail(error, reply);
    }
  });

  fastify.delete('/super/stores/:id/pins/:moduleId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const target = pinTarget(request, reply);
    if (!target) return;
    const store = await moduleRollout.unpinModule(target.storeId, target.moduleId);
    if (!store) return reply.code(404).send({ error: 'Store not found' });
    logger.info('pos super: module unpinned', { ip: request.ip, ...target });
    return store;
  });

  fastify.post('/super/module-remotes/repoint', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const body = (request.body ?? {}) as { module_id?: unknown; url?: unknown; store_ids?: unknown };
    if (typeof body.module_id !== 'string' || typeof body.url !== 'string') {
      return reply.code(400).send({ error: 'module_id and url required' });
    }
    try {
      const report = await superService.repointModuleRemote({
        moduleId: body.module_id,
        url: body.url,
        storeIds: body.store_ids as number[] | undefined,
      });
      logger.info('pos super: module remote repointed', {
        ip: request.ip,
        moduleId: body.module_id,
        updated: report.updated.map((s) => s.id),
        failed: report.failed.map((s) => s.id),
      });
      return report;
    } catch (error) {
      if (error instanceof superService.SuperValidationError) {
        return reply.code(400).send({ error: errorMessage(error) });
      }
      throw error;
    }
  });

  // «Перевірити джерело» reads a module's signed manifest in the browser. A
  // private module on this copy's licence server answers a bare URL with 403
  // while LICENSE_MODULE_GATE is on, so the page asks here for the address a
  // till of this copy is given at login — the same rewrite, with this copy's
  // delivery token. Nothing is stored: the stores keep the bare URL, and the
  // page uses this one for the check alone (TechDocs/POS_SUPER_ADMIN.md).
  fastify.post('/super/module-remotes/probe-url', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const body = (request.body ?? {}) as { url?: unknown };
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!url || url.length > 2048) return reply.code(400).send({ error: 'url required' });
    reply.header('Cache-Control', 'no-store');
    return { url: await moduleUrlForTill(url) };
  });

  // The QR menu's opens (track W, TechDocs/POS_MENU_WALL.md): the tab's
  // summary under the super token, and the office television's snapshot
  // under a read-only key — the screen runs for days and never logs in.
  fastify.get('/super/menu-scans', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return menuScansSummary();
  });

  fastify.get('/super/menu-wall-key', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const key = menuWallKey();
    if (!key) return reply.code(503).send({ error: 'super_not_configured' });
    // The key alone: the television's page lives on the POS web's origin,
    // which is not PUBLIC_BASE_URL (the API's), so the client builds the address.
    return { key };
  });

  fastify.get('/super/menu-wall', async (request, reply) => {
    if (!isSuperConfigured()) return reply.code(503).send({ error: 'super_not_configured' });
    const q = (request.query ?? {}) as { key?: unknown; after?: unknown };
    if (!isMenuWallKey(q.key)) return reply.code(403).send({ error: 'Invalid wall key' });
    const after = typeof q.after === 'string' && /^\d{1,18}$/.test(q.after) ? Number(q.after) : 0;
    reply.header('Cache-Control', 'no-store');
    return menuWallSnapshot({ after });
  });

  fastify.get('/super/leads', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    try {
      return await leads.listLeads((request.query ?? {}) as leads.LeadFilter);
    } catch (error) {
      if (error instanceof leads.LeadValidationError) {
        return reply.code(400).send({ error: errorMessage(error) });
      }
      throw error;
    }
  });

  fastify.get('/super/leads/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'bad lead id' });
    const lead = await leads.getLead(id);
    if (!lead) return reply.code(404).send({ error: 'Лід не знайдено' });
    return lead;
  });

  // Licence activations (TechDocs/POS_LICENSING.md, phase 2F): who runs the
  // software, how many copies, over the limit, cloned. This surface counts and
  // shows, it never disables a copy; the one write forgets a licence's pings.
  fastify.get('/super/licenses', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return licenses.listLicenses();
  });

  fastify.get('/super/licenses/:fingerprint', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const fp = String((request.params as { fingerprint: string }).fingerprint);
    const detail = await licenses.getLicense(fp);
    if (!detail) return reply.code(404).send({ error: 'Ліцензію не знайдено' });
    return detail;
  });

  fastify.delete('/super/licenses/:fingerprint', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const fp = String((request.params as { fingerprint: string }).fingerprint);
    const deleted = await licenses.deleteLicense(fp);
    if (deleted === 0) return reply.code(404).send({ error: 'Ліцензію не знайдено' });
    logger.info('super: licence activations deleted', { fingerprint: fp, deleted });
    return { deleted };
  });

  // The notice a copy without a valid key shows its users (phase 2G): the
  // settings for every such copy, and one copy's own. Settings only — a
  // threshold, a text, whether guests see it — that a copy picks up with its
  // next ping; nothing here can switch a copy off.
  fastify.get('/super/license-notice', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return {
      policy: await licenseNotice.getNoticePolicy(),
      defaults: {
        warn_after: licenseNotice.DEFAULT_WARN_AFTER,
        text: licenseNotice.DEFAULT_NOTICE_TEXT,
        text_max: licenseNotice.NOTICE_TEXT_MAX,
      },
    };
  });

  fastify.put('/super/license-notice', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    try {
      const policy = await licenseNotice.setNoticePolicy((request.body ?? {}) as Record<string, unknown>);
      logger.info('super: licence notice settings saved', {
        warn_after: policy.warn_after,
        guests: policy.guests,
        own_text: policy.text !== null,
      });
      return { policy };
    } catch (error) {
      if (error instanceof licenseNotice.NoticePolicyError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  fastify.put('/super/license-copies/:instanceId/notice', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const instanceId = String((request.params as { instanceId: string }).instanceId);
    try {
      const notice = await licenseNotice.setCopyNotice(instanceId, (request.body ?? {}) as Record<string, unknown>);
      const none = notice.warn_after === null && notice.text === null && notice.guests === null;
      logger.info('super: licence notice settings saved for one copy', {
        instance_id: instanceId,
        warn_after: notice.warn_after,
        guests: notice.guests,
        own_text: notice.text !== null,
      });
      return { notice: none ? null : notice };
    } catch (error) {
      if (error instanceof licenseNotice.NoticePolicyError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  // How leads become shops that sell (СА7): the funnel of a window and how
  // long a new shop waits for its first receipt. Counts, days and our own
  // clients' shop names — never a phone.
  fastify.get('/super/leads/funnel', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    try {
      return await leadFunnel((request.query as { days?: unknown } | undefined)?.days);
    } catch (error) {
      if (error instanceof FunnelError) return reply.code(400).send({ error: errorMessage(error) });
      throw error;
    }
  });

  // The list under the page's filters as a spreadsheet. It hands out every
  // phone at once, so — alone among the reads — it leaves a row in the journal,
  // and a file whose row could not be written does not leave at all (the strict
  // `insertAudit`, the rule of СА9's support journal).
  fastify.get('/super/leads/export.csv', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const query = (request.query ?? {}) as leads.LeadFilter;
    try {
      const file = await exportLeads(query);
      const token = request.headers['x-pos-super-token'];
      try {
        await insertAudit({
          action: 'lead.export',
          details: {
            rows: file.rows,
            truncated: file.truncated,
            filter: { status: query.status ?? null, interest: query.interest ?? null, q: query.q ?? null },
          },
          ip: remoteIpOf(request),
          session: sessionOfToken(Array.isArray(token) ? token[0] : token),
        });
      } catch (error) {
        logger.error('pos super: leads export refused, the journal is unavailable', {
          error: error instanceof Error ? error.message : String(error),
        });
        return reply.code(503).send({ error: 'Журнал дій недоступний — ліди не вивантажено. Спробуйте ще раз за хвилину.' });
      }
      logger.info('pos super: leads exported', { rows: file.rows });
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`)
        .header('x-leads-rows', String(file.rows))
        .header('x-leads-truncated', file.truncated ? '1' : '0')
        .send(file.csv);
    } catch (error) {
      if (error instanceof leads.LeadValidationError) return reply.code(400).send({ error: errorMessage(error) });
      throw error;
    }
  });

  // The operator's Telegram (Д6): whether it is set up, and a test message.
  fastify.get('/super/leads/notify', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return { configured: opsTelegramConfigured(), with_phone: leadPhoneInMessages() };
  });

  fastify.post('/super/leads/notify/test', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const sent = await sendOps(`Тест сповіщень The Live Shop: нові заявки приходитимуть сюди.\n${superUrl('/leads')}`);
    if (!sent.ok) return reply.code(502).send({ error: sent.error ?? 'Не надіслано' });
    return { ok: true };
  });

  // A lead becomes a store: link one that exists, or take the link away.
  // («Відкрити магазин» from a lead is `POST /super/stores` with `lead_id`.)
  fastify.put('/super/leads/:id/stores/:storeId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const params = request.params as { id: string; storeId: string };
    const [id, storeId] = [Number(params.id), Number(params.storeId)];
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(storeId) || storeId <= 0) {
      return reply.code(400).send({ error: 'bad lead or store id' });
    }
    try {
      const lead = await leads.linkLeadStore(id, storeId);
      if (!lead) return reply.code(404).send({ error: 'Лід або магазин не знайдено' });
      return lead;
    } catch (error) {
      if (error instanceof leads.LeadConflictError) return reply.code(409).send({ error: errorMessage(error) });
      throw error;
    }
  });

  fastify.delete('/super/leads/:id/stores/:storeId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const params = request.params as { id: string; storeId: string };
    const [id, storeId] = [Number(params.id), Number(params.storeId)];
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(storeId) || storeId <= 0) {
      return reply.code(400).send({ error: 'bad lead or store id' });
    }
    const lead = await leads.unlinkLeadStore(id, storeId);
    if (!lead) return reply.code(404).send({ error: 'Лід не знайдено' });
    return lead;
  });

  fastify.patch('/super/leads/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'bad lead id' });
    const body = (request.body ?? {}) as { status?: unknown; note?: unknown };
    try {
      const lead = await leads.updateLead(id, { status: body.status, note: body.note });
      if (!lead) return reply.code(404).send({ error: 'Лід не знайдено' });
      logger.info('pos super: lead updated', { ip: request.ip, leadId: id, fields: Object.keys(body) });
      return lead;
    } catch (error) {
      if (error instanceof leads.LeadValidationError) {
        return reply.code(400).send({ error: errorMessage(error) });
      }
      throw error;
    }
  });

  // Shared printer profiles (TechDocs/POS_PRINTER_PROFILES.md): what the tills
  // reported and what is approved for every till on that driver.
  async function profileCall<T>(reply: FastifyReply, run: () => Promise<T>): Promise<T | undefined> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof printerProfiles.PrinterProfileError) {
        await reply.code(error.status).send({ error: error.message });
        return undefined;
      }
      throw error;
    }
  }
  const idOf = (request: FastifyRequest) => Number((request.params as { id: string }).id);

  fastify.get('/super/printer-profiles', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return printerProfiles.superPrinterProfiles();
  });

  fastify.post('/super/printer-profiles/reports/:id/approve', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = idOf(request);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Звіт не знайдено.' });
    const title = (request.body as { title?: unknown } | undefined)?.title;
    const profile = await profileCall(reply, () => printerProfiles.approveReport(id, title));
    if (profile) logger.info('pos super: printer profile approved', { ip: request.ip, reportId: id, driver: profile.driver });
    return profile;
  });

  fastify.delete('/super/printer-profiles/reports/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = idOf(request);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Звіт не знайдено.' });
    const done = await profileCall(reply, async () => {
      await printerProfiles.removeReport(id);
      return { ok: true };
    });
    return done;
  });

  fastify.patch('/super/printer-profiles/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = idOf(request);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Профіль не знайдено.' });
    const title = (request.body as { title?: unknown } | undefined)?.title;
    return profileCall(reply, () => printerProfiles.renameProfile(id, title));
  });

  fastify.delete('/super/printer-profiles/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = idOf(request);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Профіль не знайдено.' });
    const done = await profileCall(reply, async () => {
      await printerProfiles.removeProfile(id);
      return { ok: true };
    });
    if (done) logger.info('pos super: printer profile removed', { ip: request.ip, profileId: id });
    return done;
  });
}
