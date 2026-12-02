// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/people-share/export.ts — the guests of the stores that share them,
// sent to the transport project's people base (TechDocs/POS_PEOPLE_SHARE.md).
//
// A cron tick every minute reads each source from its cursor
// (`pos_people_share_cursors`), at most 200 rows a batch, makes them events and
// posts them, signed, to `PEOPLE_INGEST_URL`. The cursor moves only when the
// people base answered 2xx, so a batch it did not take is sent again on the
// next tick — and the base keeps one row per event id, so a repeat is harmless.
//
// What goes, and only for a store with `people_share` on:
//   menu_open / dish_open — a page of the QR menu, with the guest's cookie;
//   guest_order           — a guest's order from the menu, with the cookie;
//   customer_added        — a customer card made at the till: name and phone;
//   pos_sale              — a sale to a customer: the total, name and phone;
//   online_order          — a website order: the total, buyer's name and phone.
// The last three only from `people_share_at`: a phone goes from the day the
// house rules said so, never one collected before. A guest's feedback phone is
// never sent — it was left for a call-back and is wiped after a while.
//
// Rows younger than LAG are left for the next tick: a guest order gets its
// cookie a moment after it is written, and an id a slower transaction took
// lands below one already read.
//
// Off without `PEOPLE_INGEST_URL` and `PEOPLE_INGEST_SECRET`.

import { createHmac } from 'crypto';
import { pool } from '../../db.js';
import { logger } from '../../logger.js';

export const BATCH = 200;
const MAX_BATCHES = 10;
const LAG = "INTERVAL '30 seconds'";
const TIMEOUT_MS = 15_000;

export interface PeopleExportConfig {
  url: string;
  secret: string;
}

export function peopleExportConfig(env: NodeJS.ProcessEnv = process.env): PeopleExportConfig | null {
  const url = env.PEOPLE_INGEST_URL?.trim();
  const secret = env.PEOPLE_INGEST_SECRET?.trim();
  if (!url || !secret || !/^https?:\/\//.test(url)) return null;
  return { url, secret };
}

/** The header the people base checks: `v1=` and HMAC-SHA256 of «<timestamp>.<body>», in hex. */
export function peopleSignature(secret: string, timestamp: string, body: string): string {
  return `v1=${createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex')}`;
}

export interface PeopleEvent {
  id: string;
  guestId: string;
  kind: string;
  at: string;
  place: { id: string; name: string; city?: string };
  detail?: Record<string, unknown>;
  phone?: string;
  name?: string;
  /** The transport site's browser id, once the guest made the trip (hop.ts). */
  webId?: string;
}

type Row = Record<string, unknown>;

interface Source {
  name: string;
  /** `$1` — the cursor, `$2` — the batch size; rows ORDER BY id. */
  sql: string;
  event: (row: Row) => PeopleEvent | null;
}

const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function place(row: Row): PeopleEvent['place'] {
  const city = text(row.people_city);
  return { id: String(row.store_slug), name: String(row.store_name), ...(city && /^[A-Za-z]{2,40}$/.test(city) ? { city } : {}) };
}

const STORE_COLUMNS = `s.slug AS store_slug, s.name AS store_name, s.people_city`;

export const SOURCES: Source[] = [
  {
    name: 'menu_opens',
    sql: `SELECT o.id, o.guest_id, o.page, o.tag, o.keyed, o.opened_at AS at, t.name AS table_name, w.web_id, ${STORE_COLUMNS}
            FROM pos_menu_opens o
            JOIN pos_stores s ON s.id = o.store_id AND s.people_share
            LEFT JOIN pos_tables t ON t.id = o.table_id
            LEFT JOIN pos_people_guest_web w ON w.guest_id = o.guest_id
           WHERE o.id > $1 AND o.guest_id IS NOT NULL AND o.opened_at < NOW() - ${LAG}
           ORDER BY o.id LIMIT $2`,
    event: (r) => ({
      id: `ls:open:${r.id}`,
      guestId: String(r.guest_id),
      kind: r.page === 'dish' ? 'dish_open' : 'menu_open',
      at: iso(r.at),
      place: place(r),
      detail: { table: text(r.table_name), tag: text(r.tag), keyed: r.keyed === true || undefined },
      webId: text(r.web_id),
    }),
  },
  {
    name: 'guest_orders',
    sql: `SELECT g.id, g.guest_id, g.created_at AS at, t.name AS table_name, w.web_id, ${STORE_COLUMNS}
            FROM pos_guest_orders g
            JOIN pos_stores s ON s.id = g.store_id AND s.people_share
            LEFT JOIN pos_tables t ON t.id = g.table_id
            LEFT JOIN pos_people_guest_web w ON w.guest_id = g.guest_id
           WHERE g.id > $1 AND g.guest_id IS NOT NULL AND g.created_at < NOW() - ${LAG}
           ORDER BY g.id LIMIT $2`,
    event: (r) => ({
      id: `ls:gorder:${r.id}`,
      guestId: String(r.guest_id),
      kind: 'guest_order',
      at: iso(r.at),
      place: place(r),
      detail: { table: text(r.table_name) },
      webId: text(r.web_id),
    }),
  },
  {
    name: 'customers',
    sql: `SELECT c.id, c.name, c.phone, c.created_at AS at, ${STORE_COLUMNS}
            FROM pos_customers c
            JOIN pos_stores s ON s.id = c.store_id AND s.people_share
           WHERE c.id > $1 AND c.created_at >= s.people_share_at AND c.created_at < NOW() - ${LAG}
           ORDER BY c.id LIMIT $2`,
    event: (r) => ({
      id: `ls:cust:${r.id}`,
      guestId: `cust:${r.id}`,
      kind: 'customer_added',
      at: iso(r.at),
      place: place(r),
      phone: text(r.phone),
      name: text(r.name),
    }),
  },
  {
    name: 'sales',
    sql: `SELECT x.id, x.customer_id, x.total_cents, x.created_at AS at, c.name, c.phone, ${STORE_COLUMNS}
            FROM pos_sales x
            JOIN pos_stores s ON s.id = x.store_id AND s.people_share
            JOIN pos_customers c ON c.id = x.customer_id
           WHERE x.id > $1 AND x.status = 'completed'
             AND x.created_at >= s.people_share_at AND x.created_at < NOW() - ${LAG}
           ORDER BY x.id LIMIT $2`,
    event: (r) => ({
      id: `ls:sale:${r.id}`,
      guestId: `cust:${r.customer_id}`,
      kind: 'pos_sale',
      at: iso(r.at),
      place: place(r),
      detail: { total_cents: Number(r.total_cents) },
      phone: text(r.phone),
      name: text(r.name),
    }),
  },
  {
    name: 'online_orders',
    sql: `SELECT o.id, o.customer_id, o.total_cents, o.source, o.buyer_name, o.buyer_phone, o.created_at AS at, ${STORE_COLUMNS}
            FROM pos_online_orders o
            JOIN pos_stores s ON s.id = o.store_id AND s.people_share
           WHERE o.id > $1 AND o.created_at >= s.people_share_at AND o.created_at < NOW() - ${LAG}
           ORDER BY o.id LIMIT $2`,
    event: (r) => ({
      id: `ls:oorder:${r.id}`,
      guestId: r.customer_id != null ? `cust:${r.customer_id}` : `order:${r.id}`,
      kind: 'online_order',
      at: iso(r.at),
      place: place(r),
      detail: { total_cents: Number(r.total_cents), from: text(r.source) },
      phone: text(r.buyer_phone),
      name: text(r.buyer_name),
    }),
  },
];

/** An event without the keys whose value is empty — the base keeps `detail` small. */
function tidy(event: PeopleEvent): PeopleEvent {
  const out = { ...event };
  if (out.detail) {
    const detail = Object.fromEntries(Object.entries(out.detail).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    if (Object.keys(detail).length) out.detail = detail;
    else delete out.detail;
  }
  if (!out.phone) delete out.phone;
  if (!out.name) delete out.name;
  return out;
}

export type Poster = (cfg: PeopleExportConfig, body: string, timestamp: string) => Promise<{ ok: boolean; status: number }>;

const httpPoster: Poster = async (cfg, body, timestamp) => {
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-People-Timestamp': timestamp,
      'X-People-Signature': peopleSignature(cfg.secret, timestamp, body),
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { ok: res.ok, status: res.status };
};

async function cursorOf(source: string): Promise<number> {
  const r = await pool.query(`SELECT last_id FROM pos_people_share_cursors WHERE source = $1`, [source]);
  return r.rows.length ? Number(r.rows[0].last_id) : 0;
}

async function moveCursor(source: string, lastId: number): Promise<void> {
  await pool.query(
    `INSERT INTO pos_people_share_cursors (source, last_id, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (source) DO UPDATE SET last_id = GREATEST(pos_people_share_cursors.last_id, EXCLUDED.last_id), updated_at = NOW()`,
    [source, lastId]
  );
}

export interface ExportResult {
  sent: number;
  /** Sources that stopped on an answer that was not 2xx, or on an error. */
  failed: string[];
}

/** One tick: every source, up to MAX_BATCHES batches each. */
export async function exportPeopleEvents(
  cfg: PeopleExportConfig,
  opts: { post?: Poster; now?: () => Date } = {}
): Promise<ExportResult> {
  const post = opts.post ?? httpPoster;
  const now = opts.now ?? (() => new Date());
  const result: ExportResult = { sent: 0, failed: [] };
  for (const source of SOURCES) {
    try {
      for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
        const from = await cursorOf(source.name);
        const rows = await pool.query(source.sql, [from, BATCH]);
        if (rows.rows.length === 0) break;
        const events = rows.rows.map(source.event).filter((e): e is PeopleEvent => e !== null).map(tidy);
        const lastId = Number(rows.rows[rows.rows.length - 1].id);
        if (events.length) {
          const body = JSON.stringify({ events });
          const answer = await post(cfg, body, String(Math.floor(now().getTime() / 1000)));
          if (!answer.ok) {
            logger.warn('People export refused', { source: source.name, status: answer.status, events: events.length });
            result.failed.push(source.name);
            break;
          }
          result.sent += events.length;
        }
        await moveCursor(source.name, lastId);
        if (rows.rows.length < BATCH) break;
      }
    } catch (error) {
      logger.warn('People export failed', { source: source.name, error: error instanceof Error ? error.message : String(error) });
      result.failed.push(source.name);
    }
  }
  return result;
}

let running = false;

/** The cron's call: once at a time, and nothing at all without the two variables. */
export async function runPeopleExport(): Promise<ExportResult | null> {
  const cfg = peopleExportConfig();
  if (!cfg || running) return null;
  running = true;
  try {
    return await exportPeopleEvents(cfg);
  } finally {
    running = false;
  }
}
