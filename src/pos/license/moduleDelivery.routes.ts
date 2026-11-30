// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Routes of the licence-gated module delivery (TechDocs/POS_OPENCORE.md §8) —
// the rules and why are in `moduleDelivery.ts`.
//
//   POST /api/modules/token                       X-License-Key → { token, scope, expires_at }
//   GET  /api/modules/t/:token/:id/:version/*     a bundle file, with a delivery token
//   GET  /api/modules/:id/:version/*              the same file, anonymously
//   DELETE|PUT|POST /api/modules/upload/…         CI puts a build into the closed store (O-3, `moduleUpload.ts`)
//
// Both GETs answer with `Access-Control-Allow-Origin: *` (a till on any origin
// `import()`s the bundle, as it did from jsdelivr; the credential is the path,
// never a cookie) and `Cache-Control: private` — a versioned bundle never
// changes, but a gated one must not sit in a shared cache for whoever asks next.

import type { FastifyInstance, FastifyReply } from 'fastify';
import { pool } from '../../db.js';
import { logger } from '../../logger.js';
import { ModuleCatalogError, registerRelease } from '../module-catalog.service.js';
import { recordAudit } from '../super-audit.js';
import { licenseTokenFromRequest } from './entitlement.js';
import { licenseServerUrl } from './service.js';
import type { VerifyOptions } from './token.js';
import {
  contentTypeOf,
  issueModuleToken,
  moduleGateOn,
  moduleTokenSecret,
  parseModulePath,
  readStoredBundleFile,
  recordIssued,
  upstreamUrlOf,
  verifyModuleToken,
  wasIssued,
  type ModulePath,
} from './moduleDelivery.js';
import {
  ModuleUploadError,
  checkModuleVersion,
  clearStaged,
  commitStaged,
  moduleUploadSecret,
  stageFile,
  uploadAuthorized,
} from './moduleUpload.js';

let verifyOptionsForTests: VerifyOptions | null = null;

/** An open module's release as the Module Release workflow publishes it: the release tag on jsDelivr's GitHub mirror. */
const RELEASE_ON_CDN =
  /^https:\/\/cdn\.jsdelivr\.net\/gh\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@module-([a-z0-9-]+)-v(\d+\.\d+\.\d+)\/([a-z0-9-]+)\/remote-entry\.js$/;

/** Is `url` the entry of THIS release of THIS module, at the one place an open release lives? */
export function isOwnReleaseOnCdn(url: string, id: string, version: string): boolean {
  const m = RELEASE_ON_CDN.exec(url);
  return m !== null && m[1] === id && m[2] === version && m[3] === id;
}

/** Test seam: verify licence tokens with these keys instead of the committed ones. */
export function setModuleDeliveryKeysForTests(options: VerifyOptions | null): void {
  verifyOptionsForTests = options;
}

function deliveryHeaders(reply: FastifyReply): void {
  reply.header('access-control-allow-origin', '*');
  reply.header('cache-control', 'private, max-age=31536000, immutable');
  reply.header('x-content-type-options', 'nosniff');
}

async function sendBundleFile(p: ModulePath, reply: FastifyReply): Promise<unknown> {
  let stored: Buffer | null = null;
  try {
    stored = await readStoredBundleFile(p);
  } catch (error) {
    logger.warn('module delivery: bundle store unreadable', {
      error: error instanceof Error ? error.message : 'read_failed',
      id: p.id,
    });
  }
  if (stored) {
    deliveryHeaders(reply);
    reply.type(contentTypeOf(p.file));
    return reply.send(stored);
  }
  try {
    const res = await fetch(upstreamUrlOf(p), { redirect: 'follow', signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      logger.warn('module delivery: upstream non-2xx', { status: res.status, id: p.id, version: p.version });
      reply.header('access-control-allow-origin', '*');
      reply.status(res.status === 404 ? 404 : 502);
      return { error: 'module_unavailable' };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    deliveryHeaders(reply);
    reply.type(contentTypeOf(p.file));
    return reply.send(buf);
  } catch (error) {
    logger.warn('module delivery: upstream unreachable', {
      error: error instanceof Error ? error.message : 'fetch_failed',
      id: p.id,
    });
    reply.header('access-control-allow-origin', '*');
    reply.status(502);
    return { error: 'module_unavailable' };
  }
}

export function registerModuleDeliveryRoutes(fastify: FastifyInstance): void {
  fastify.post('/api/modules/token', async (request, reply) => {
    const secret = moduleTokenSecret();
    if (!secret) {
      reply.status(503);
      return { error: 'module_tokens_disabled' };
    }
    const result = issueModuleToken(licenseTokenFromRequest(request), secret, verifyOptionsForTests ?? {});
    if (!result.ok) {
      reply.status(403);
      return { entitled: false, reason: result.reason };
    }
    return result.grant;
  });

  const deliver = async (
    params: { token?: string; id: string; version: string; '*': string },
    reply: FastifyReply
  ): Promise<unknown> => {
    const p = parseModulePath(params.id, params.version, params['*'] ?? '');
    if (!p) {
      reply.header('access-control-allow-origin', '*');
      reply.status(400);
      return { error: 'bad_module_path' };
    }
    const claim = params.token ? verifyModuleToken(params.token, moduleTokenSecret()) : null;

    if (moduleGateOn()) {
      if (!claim) {
        reply.header('access-control-allow-origin', '*');
        reply.status(403);
        return { entitled: false, reason: params.token ? 'bad_module_token' : 'absent' };
      }
      if (claim.scope === 'issued' && !(await wasIssued(claim.fp, p))) {
        reply.header('access-control-allow-origin', '*');
        reply.status(403);
        return { entitled: false, reason: 'not_issued' };
      }
    }

    // A licence in good standing is recorded whether or not the gate is on, so
    // the journal is already full on the day the author switches it on — or an
    // expired licence would find nothing it was given.
    if (claim?.scope === 'all') {
      await recordIssued(claim.fp, p).catch((error: unknown) => {
        logger.warn('module delivery: journal write failed', {
          error: error instanceof Error ? error.message : 'insert_failed',
          id: p.id,
        });
      });
    }
    return sendBundleFile(p, reply);
  };

  fastify.get('/api/modules/t/:token/:id/:version/*', async (request, reply) =>
    deliver(request.params as { token: string; id: string; version: string; '*': string }, reply)
  );
  fastify.get('/api/modules/:id/:version/*', async (request, reply) =>
    deliver(request.params as { id: string; version: string; '*': string }, reply)
  );
}

/**
 * A catalog card that appeared by itself (СА3-В): a release brought the card of
 * a module the catalog did not list. Nobody typed it, so the operator's journal
 * is the one place that says it happened — with no address and no session,
 * because it was the release workflow and not a person.
 */
async function journalCardCreated(moduleId: string, version: string): Promise<void> {
  await recordAudit({ action: 'module.card_created', module_id: moduleId, details: { version, by: 'release' } });
}

// ── Upload into the closed store (O-3) ─────────────────────────────────────

let uploadKeysForTests: Readonly<Record<string, string>> | null = null;

/** Test seam: accept manifests signed with these keys instead of the PROD one. */
export function setModuleUploadKeysForTests(keys: Readonly<Record<string, string>> | null): void {
  uploadKeysForTests = keys;
}

const UPLOAD_FILE_LIMIT = 10 * 1024 * 1024;

/**
 * `DELETE|PUT|POST /api/modules/upload/:id/:version[/…]` — the Module Release
 * workflow's way into the closed bundle store (`moduleUpload.ts`). An
 * encapsulated plugin, so the raw-bytes body parser applies here only.
 */
export async function moduleUploadRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: UPLOAD_FILE_LIMIT },
    (_request, body, done) => done(null, body)
  );

  const guard = (authorization: string | undefined, reply: FastifyReply): boolean => {
    const secret = moduleUploadSecret();
    if (!secret) {
      reply.status(503).send({ error: 'module_upload_disabled' });
      return false;
    }
    if (!uploadAuthorized(authorization, secret)) {
      reply.status(401).send({ error: 'unauthorized' });
      return false;
    }
    return true;
  };

  const fail = (error: unknown, reply: FastifyReply, id: string) => {
    if (error instanceof ModuleUploadError) {
      reply.status(error.status);
      return { error: error.code, message: error.message };
    }
    logger.error('module upload failed', { error: error instanceof Error ? error.message : 'unknown', id });
    reply.status(500);
    return { error: 'module_upload_failed' };
  };

  fastify.delete('/api/modules/upload/:id/:version', async (request, reply) => {
    if (!guard(request.headers.authorization, reply)) return reply;
    const { id, version } = request.params as { id: string; version: string };
    try {
      await clearStaged(id, version);
      return { ok: true };
    } catch (error) {
      return fail(error, reply, id);
    }
  });

  fastify.put('/api/modules/upload/:id/:version/:file', async (request, reply) => {
    if (!guard(request.headers.authorization, reply)) return reply;
    const { id, version, file } = request.params as { id: string; version: string; file: string };
    if (!Buffer.isBuffer(request.body)) {
      reply.status(415);
      return { error: 'octet_stream_expected', message: 'Send the file as application/octet-stream.' };
    }
    try {
      await stageFile(id, version, file, request.body);
      return { ok: true, bytes: request.body.length };
    } catch (error) {
      return fail(error, reply, id);
    }
  });

  fastify.post('/api/modules/upload/:id/:version/commit', async (request, reply) => {
    if (!guard(request.headers.authorization, reply)) return reply;
    const { id, version } = request.params as { id: string; version: string };
    try {
      const result = await commitStaged(id, version, uploadKeysForTests ? { keys: uploadKeysForTests } : {});
      logger.info('module upload committed', { id, version, status: result.status, files: result.files });
      const entry = `/api/modules/${id}/${version}/remote-entry.js`;
      // The registry of releases learns of the build (СА3-А) — a re-run too, in
      // case the first one published and then failed here. It only registers:
      // no store moves and the module's current release stays the operator's
      // to choose. A failure is logged and never fails the upload — the bundle
      // is in place, and the operator can register the address by hand.
      let registered = false;
      let cardCreated = false;
      try {
        const outcome = await registerRelease({
          moduleId: id,
          // Absolute, on the origin a till's delivery token is issued for: a
          // root-relative address would reach the tills without one.
          url: `${licenseServerUrl().replace(/\/+$/, '')}${entry}`,
          version,
          minHostPlatform: result.minHostPlatform,
          keyId: result.keyId,
          builtAt: result.builtAt,
          source: 'upload',
          // The card the signed manifest declares (СА3-В): a module the
          // catalog did not list is listed by its first release.
          presentation: result.presentation,
        });
        registered = true;
        cardCreated = outcome.card_created;
        if (cardCreated) await journalCardCreated(id, version);
      } catch (error) {
        logger.warn('module upload: release not registered', {
          id,
          version,
          error: error instanceof Error ? error.message : 'register_failed',
        });
      }
      return { status: result.status, files: result.files, module_id: id, version, entry, registered, card_created: cardCreated };
    } catch (error) {
      return fail(error, reply, id);
    }
  });

  // An OPEN module is published to the public `module-builds` branch, not
  // uploaded here, so nothing told the registry of releases about it and the
  // operator pasted its address by hand. The Module Release workflow now says
  // so itself (СА3-Б), under the same secret: the address must be the release
  // tag's own on jsDelivr — `https://cdn.jsdelivr.net/gh/<owner>/<repo>@module-
  // <id>-v<version>/<id>/remote-entry.js`, the only place the workflow publishes
  // an open module — and a version already registered elsewhere is refused
  // rather than re-addressed, so this route can never point a closed module's
  // release at another file. Like the upload, it only REGISTERS: no store
  // moves, the current release stays.
  fastify.post('/api/modules/register/:id/:version', async (request, reply) => {
    if (!guard(request.headers.authorization, reply)) return reply;
    const { id, version } = request.params as { id: string; version: string };
    const body = (request.body ?? {}) as {
      url?: unknown;
      min_host_platform?: unknown;
      key_id?: unknown;
      built_at?: unknown;
      presentation?: unknown;
    };
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    try {
      checkModuleVersion(id, version);
      if (!isOwnReleaseOnCdn(url, id, version)) {
        reply.status(400);
        return {
          error: 'bad_release_url',
          message: `The address must be this release's own: https://cdn.jsdelivr.net/gh/<owner>/<repo>@module-${id}-v${version}/${id}/remote-entry.js`,
        };
      }
      const known = await pool.query(`SELECT url FROM pos_module_releases WHERE module_id = $1 AND version = $2`, [id, version]);
      if (known.rows.length && known.rows[0].url !== url) {
        reply.status(409);
        return { error: 'release_registered_elsewhere', message: `${id} ${version} is already registered at another address.` };
      }
      const result = await registerRelease({
        moduleId: id,
        url,
        version,
        minHostPlatform: typeof body.min_host_platform === 'number' ? body.min_host_platform : null,
        keyId: typeof body.key_id === 'string' ? body.key_id : null,
        builtAt: typeof body.built_at === 'string' ? body.built_at : null,
        source: 'upload',
        // Read by the workflow off the manifest it has just signed (СА3-В).
        presentation: body.presentation,
      });
      if (result.card_created) await journalCardCreated(id, version);
      logger.info('module release registered by the workflow', { id, version, status: result.status, card_created: result.card_created });
      return { status: result.status, module_id: id, version, url, card_created: result.card_created };
    } catch (error) {
      if (error instanceof ModuleCatalogError) {
        reply.status(error.status);
        return { error: 'release_refused', message: error.message };
      }
      return fail(error, reply, id);
    }
  });
}
