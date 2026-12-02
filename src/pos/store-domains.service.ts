// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/store-domains.service.ts — a store's own domains for its online
// storefront (track ІМ, phase ІМ6, migration 135, TechDocs/POS_ONLINE_STORE.md).
//
// Written by the super admin only (`/super/stores/:id/domains*`, journalled by
// `SUPER_AUDIT`); read by the storefront service through
// `GET /api/pos/public/shop-domain/:host`, which answers only for a store whose
// storefront is on — the same null as `findShopStore` for anything else.
//
// The rules that are easy to get backwards:
//   - a host is one store's: the unique index is on the host alone, so a
//     domain taken by another store is a 409 naming that store;
//   - our own addresses (`the-live.shop` and anything under it) are never a
//     store's domain — the storefront answers for them by path;
//   - at most one PRIMARY domain per store; making one primary takes it off
//     the others in the same transaction, and removing the primary leaves the
//     store with none (the operator chooses the next one, nothing is promoted
//     by itself — a promoted domain whose DNS is not ready would send every
//     buyer to an address that does not open).

import { domainToASCII } from 'node:url';
import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { findShopStore } from './online-store/settings.service.js';

/** The platform's own domain: the storefront answers for it by path, never as a store's domain. */
export const OWN_DOMAIN = 'the-live.shop';
/** Railway's own addresses — shared on the storefront service, never a store's domain. */
const RAILWAY_DOMAIN = 'up.railway.app';

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
/** Domains a store may have; more is a typo or abuse, not a shop. */
export const MAX_DOMAINS_PER_STORE = 10;

export class StoreDomainError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'StoreDomainError';
  }
}

export interface StoreDomain {
  id: number;
  host: string;
  is_primary: boolean;
  created_at: string;
}

/**
 * A host as stored: lower case, ASCII, no scheme, port, path or trailing dot.
 * Takes what an operator pastes («https://Shop.Example.UA/», «www.example.ua:443»).
 * Throws `StoreDomainError` in words for anything that is not a public domain.
 */
export function normalizeHost(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new StoreDomainError('Вкажіть домен, наприклад myshop.com.ua');
  }
  let host = raw.trim().toLowerCase();
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  host = host.split(/[/?#]/, 1)[0] ?? '';
  if (host.includes('@')) throw new StoreDomainError('Домен — без логіна й пароля');
  host = host.replace(/:\d{1,5}$/, '').replace(/\.$/, '');
  if (host.length > 253) throw new StoreDomainError('Домен задовгий');
  const ascii = /^[ -~]*$/.test(host) ? host : domainToASCII(host);
  if (!ascii) throw new StoreDomainError(`«${raw.trim()}» — не домен`);
  const labels = ascii.split('.');
  if (
    labels.length < 2 ||
    !labels.every((label) => LABEL_RE.test(label)) ||
    !TLD_RE.test(labels[labels.length - 1] ?? '')
  ) {
    throw new StoreDomainError(`«${raw.trim()}» — не домен. Потрібна адреса на кшталт myshop.com.ua`);
  }
  if (ascii === OWN_DOMAIN || ascii.endsWith(`.${OWN_DOMAIN}`)) {
    throw new StoreDomainError(
      `${ascii} — наша власна адреса: на ній вітрина знаходить магазин за кодом у шляху, домен для цього не потрібен`
    );
  }
  // The storefront serves every store by path on Railway's own addresses (`isSharedHost` in shop/),
  // so one of them can never answer as a store's domain — made primary it would send buyers nowhere.
  if (ascii.endsWith(`.${RAILWAY_DOMAIN}`)) {
    throw new StoreDomainError(
      `${ascii} — службова адреса Railway: вітрина на ній шукає магазин за кодом у шляху. Додайте домен клієнта`
    );
  }
  return ascii;
}

function toDomain(row: Record<string, unknown>): StoreDomain {
  return {
    id: Number(row.id),
    host: String(row.host),
    is_primary: row.is_primary === true,
    created_at: new Date(row.created_at as string).toISOString(),
  };
}

/** A store's domains, the primary first, then by when they were added. */
export async function listStoreDomains(storeId: number): Promise<StoreDomain[]> {
  const { rows } = await pool.query(
    `SELECT id, host, is_primary, created_at FROM pos_store_domains
      WHERE store_id = $1 ORDER BY is_primary DESC, created_at, id`,
    [storeId]
  );
  return rows.map(toDomain);
}

/** The store's primary domain, or null. */
export async function primaryDomainOf(storeId: number): Promise<string | null> {
  const { rows } = await pool.query(`SELECT host FROM pos_store_domains WHERE store_id = $1 AND is_primary`, [
    storeId,
  ]);
  return rows[0] ? String(rows[0].host) : null;
}

/** Runs `work` in a transaction holding the store's row, so writes to one store's domains go one at a time. */
async function underStoreLock(storeId: number, work: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const store = await client.query(`SELECT id FROM pos_stores WHERE id = $1 FOR UPDATE`, [storeId]);
    if (store.rowCount === 0) throw new StoreDomainError('Магазин не знайдено', 404);
    await work(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function addStoreDomain(
  storeId: number,
  body: { host?: unknown; primary?: unknown }
): Promise<StoreDomain[]> {
  const host = normalizeHost(body.host);
  if (body.primary !== undefined && typeof body.primary !== 'boolean') {
    throw new StoreDomainError('primary — так або ні');
  }
  try {
    await underStoreLock(storeId, async (client) => {
      const taken = await client.query(
        `SELECT d.store_id, s.name FROM pos_store_domains d JOIN pos_stores s ON s.id = d.store_id WHERE d.host = $1`,
        [host]
      );
      if (taken.rows[0]) {
        const own = Number(taken.rows[0].store_id) === storeId;
        throw new StoreDomainError(
          own ? `${host} уже є в цього магазину` : `${host} уже прив'язано до магазину «${taken.rows[0].name}»`,
          409
        );
      }
      const count = await client.query(`SELECT COUNT(*)::int AS n FROM pos_store_domains WHERE store_id = $1`, [
        storeId,
      ]);
      if (Number(count.rows[0].n) >= MAX_DOMAINS_PER_STORE) {
        throw new StoreDomainError(`У магазину вже ${MAX_DOMAINS_PER_STORE} доменів — приберіть зайвий`, 409);
      }
      if (body.primary === true) {
        await client.query(`UPDATE pos_store_domains SET is_primary = FALSE WHERE store_id = $1 AND is_primary`, [
          storeId,
        ]);
      }
      await client.query(`INSERT INTO pos_store_domains (store_id, host, is_primary) VALUES ($1, $2, $3)`, [
        storeId,
        host,
        body.primary === true,
      ]);
    });
  } catch (error) {
    // The unique index decides a race the read above could not see.
    if ((error as { code?: string })?.code === '23505') {
      throw new StoreDomainError(`${host} уже прив'язано до іншого магазину`, 409);
    }
    throw error;
  }
  return listStoreDomains(storeId);
}

/** Make a domain the store's primary (`primary: true`) or leave the store with none. */
export async function setPrimaryDomain(
  storeId: number,
  domainId: number,
  body: { primary?: unknown }
): Promise<StoreDomain[]> {
  const primary = body.primary;
  if (typeof primary !== 'boolean') throw new StoreDomainError('primary — так або ні');
  await underStoreLock(storeId, async (client) => {
    const found = await client.query(`SELECT id FROM pos_store_domains WHERE id = $1 AND store_id = $2`, [
      domainId,
      storeId,
    ]);
    if (found.rowCount === 0) throw new StoreDomainError('Домен не знайдено', 404);
    if (primary) {
      await client.query(
        `UPDATE pos_store_domains SET is_primary = FALSE WHERE store_id = $1 AND is_primary AND id <> $2`,
        [storeId, domainId]
      );
    }
    await client.query(`UPDATE pos_store_domains SET is_primary = $2 WHERE id = $1`, [domainId, primary]);
  });
  return listStoreDomains(storeId);
}

export async function removeStoreDomain(storeId: number, domainId: number): Promise<StoreDomain[]> {
  await underStoreLock(storeId, async (client) => {
    const removed = await client.query(`DELETE FROM pos_store_domains WHERE id = $1 AND store_id = $2`, [
      domainId,
      storeId,
    ]);
    if (removed.rowCount === 0) throw new StoreDomainError('Домен не знайдено', 404);
  });
  return listStoreDomains(storeId);
}

/** What the storefront needs to answer for a host: whose it is and where the store lives now. */
export interface ShopDomain {
  /** The store's code — the key of `/public/shop/:key`. */
  code: string;
  /** The host asked, as stored. */
  host: string;
  /** The store's primary domain, or null — the shared address is canonical then. */
  primary_host: string | null;
}

/**
 * The store behind a host, or null — the same null for a host no store has, a
 * malformed one, and a store whose storefront is off or not connected.
 */
export async function findShopByHost(rawHost: unknown): Promise<ShopDomain | null> {
  let host: string;
  try {
    host = normalizeHost(rawHost);
  } catch {
    return null;
  }
  const { rows } = await pool.query(
    `SELECT s.slug,
            (SELECT p.host FROM pos_store_domains p WHERE p.store_id = d.store_id AND p.is_primary) AS primary_host
       FROM pos_store_domains d JOIN pos_stores s ON s.id = d.store_id
      WHERE d.host = $1`,
    [host]
  );
  const row = rows[0];
  if (!row) return null;
  const store = await findShopStore(String(row.slug));
  if (!store) return null;
  return { code: store.code, host, primary_host: row.primary_host ? String(row.primary_host) : null };
}
