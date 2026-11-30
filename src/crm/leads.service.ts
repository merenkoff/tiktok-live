// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/crm/leads.service.ts — the site's leads as the super admin's CRM reads
// them (migration 070, TechDocs/CRM_LEADS.md).
//
// A person is a phone (`crm_leads`); every form they send is a touch of its
// own (`crm_lead_touches`), so a second request from another page adds to the
// story instead of overwriting it. Where they came from and what they did is
// the touch's journey, cleaned by `sanitizeJourney`; the labels a salesperson
// reads («Google Ads», «Дивився ціни») are computed on read by `sources.ts`.

import { pool } from '../db.js';
import { type Journey, cleanPath, sanitizeJourney } from './journey.js';
import { daysToLead, signalsOf, sourceOf } from './sources.js';

export const LEAD_STATUSES = ['new', 'contacted', 'demo', 'client', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** The funnel's stages in order. «Відмова» is not one: a lead is lost from any of them. */
const STAGES = ['new', 'contacted', 'demo', 'client'] as const;
/** The stages that carry a stamp (migration 124). */
const STAMPED_STAGES = ['contacted', 'demo', 'client'] as const;

/** A pool or one transaction's client — what a read needs to run inside a snapshot. */
type Queryable = { query: typeof pool.query };

export const LEAD_INTENTS = ['demo', 'waitlist', 'question', 'callback', 'live-trial'] as const;
/** What a page sells: the POS as a whole, a vertical's landing, or the TikTok LIVE module. */
export const LEAD_PRODUCTS = ['pos', 'odyah', 'kvity', 'kafe', 'restoran', 'produkty', 'live'] as const;
/** What the visitor said about themselves on a page that could not tell («Ваш бізнес»). */
export const LEAD_BUSINESSES = ['odyah', 'kvity', 'kafe', 'restoran', 'produkty', 'live', 'other'] as const;

const MAX_NAME = 80;
const MAX_NOTE = 2000;
const FORM_ID = /^[a-z0-9][a-z0-9:_.-]{0,79}$/;

export class LeadValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LeadValidationError';
  }
}

/** `067 123 45 67` / `80671234567` / `+380671234567` → `+380671234567`; null if it is not a phone. */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10) return null;
  if (digits.startsWith('380') && digits.length === 12) return `+${digits}`;
  if (digits.startsWith('80') && digits.length === 11) return `+3${digits}`;
  if (digits.startsWith('0') && digits.length === 10) return `+38${digits}`;
  if (digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  return null;
}

function oneOf<T extends string>(raw: unknown, allowed: readonly T[]): T | null {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : null;
}

export interface LeadInput {
  phone: string;
  name?: unknown;
  form_id?: unknown;
  intent?: unknown;
  product?: unknown;
  business?: unknown;
  page_path?: unknown;
  journey?: unknown;
}

/** A form as the database keeps it; everything optional degrades to null, never to an error. */
export interface CleanLeadInput {
  phone: string;
  name: string | null;
  formId: string;
  intent: (typeof LEAD_INTENTS)[number] | null;
  product: (typeof LEAD_PRODUCTS)[number] | null;
  business: (typeof LEAD_BUSINESSES)[number] | null;
  pagePath: string | null;
  journey: Journey;
}

/**
 * Validate a form from the site. Only the phone can refuse it — a lead with a
 * broken journey or an unknown form id is still a person who wants a call.
 */
export function cleanLeadInput(input: LeadInput): CleanLeadInput {
  const phone = normalizePhone(String(input.phone ?? ''));
  if (!phone) throw new LeadValidationError('Невірний формат номера');
  const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
  if (name.length > MAX_NAME) throw new LeadValidationError(`Ім'я довше за ${MAX_NAME} символів`);
  return {
    phone,
    name: name || null,
    formId: typeof input.form_id === 'string' && FORM_ID.test(input.form_id) ? input.form_id : 'unknown',
    intent: oneOf(input.intent, LEAD_INTENTS),
    product: oneOf(input.product, LEAD_PRODUCTS),
    business: oneOf(input.business, LEAD_BUSINESSES),
    pagePath: cleanPath(input.page_path) ?? null,
    journey: sanitizeJourney(input.journey),
  };
}

/**
 * One form: the person (by phone) and a new touch, in one transaction. A
 * person the super admin had marked «lost» who writes again is a new chance,
 * so they go back to «new»; every other status stays as it was.
 */
export async function recordLead(input: CleanLeadInput): Promise<{ leadId: number; touchId: number }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lead = await client.query(
      `INSERT INTO crm_leads (phone, name)
       VALUES ($1, $2)
       ON CONFLICT (phone) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, crm_leads.name),
         status = CASE WHEN crm_leads.status = 'lost' THEN 'new' ELSE crm_leads.status END,
         last_touch_at = NOW(),
         updated_at = NOW()
       RETURNING id`,
      [input.phone, input.name]
    );
    const leadId = Number(lead.rows[0].id);
    const touch = await client.query(
      `INSERT INTO crm_lead_touches
         (lead_id, form_id, intent, product, business, page_path, name_given, journey)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       RETURNING id`,
      [
        leadId,
        input.formId,
        input.intent,
        input.product,
        input.business,
        input.pagePath,
        input.name,
        JSON.stringify(input.journey),
      ]
    );
    await client.query('COMMIT');
    return { leadId, touchId: Number(touch.rows[0].id) };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ── reading (the super admin) ─────────────────────────────────────────

export interface LeadTouch {
  id: number;
  created_at: string;
  form_id: string;
  intent: string | null;
  product: string | null;
  business: string | null;
  page_path: string | null;
  name_given: string | null;
  journey: Journey;
  /** Where the visit with the form came from, and where the person first came from. */
  source: string;
  first_source: string;
  signals: string[];
  days_to_lead: number | null;
}

/** A store this lead turned into — its name and two dates, nothing of what it sells. */
export interface LeadStore {
  id: number;
  name: string;
  slug: string;
  linked_at: string;
  opened_at: string;
  /** The store's first sale that was not voided; null while it has not sold. */
  first_sale_at: string | null;
}

export interface LeadRow {
  id: number;
  phone: string;
  name: string | null;
  status: LeadStatus;
  note: string;
  created_at: string;
  last_touch_at: string;
  touches: number;
  /** The stores this person opened with us (migration 124), oldest first. */
  stores: LeadStore[];
  /**
   * What to call about: the latest touch that named one, the person's own
   * «Ваш бізнес» before the page's product — on `/pos` the page says only
   * «pos», the chip says «kafe».
   */
  interest: string | null;
  last: LeadTouch | null;
}

export interface LeadList {
  items: LeadRow[];
  total: number;
  /** Per status, over the same filters except the status itself — the chips' counts. */
  counts: Record<LeadStatus, number>;
}

function toTouch(row: Record<string, unknown>): LeadTouch {
  const journey = (row.journey ?? {}) as Journey;
  const createdAt = new Date(String(row.created_at));
  return {
    id: Number(row.id),
    created_at: createdAt.toISOString(),
    form_id: String(row.form_id),
    intent: (row.intent as string | null) ?? null,
    product: (row.product as string | null) ?? null,
    business: (row.business as string | null) ?? null,
    page_path: (row.page_path as string | null) ?? null,
    name_given: (row.name_given as string | null) ?? null,
    journey,
    source: row.form_id === 'imported' ? 'Стара таблиця (до 070)' : sourceOf(journey.last ?? journey.first),
    first_source: row.form_id === 'imported' ? 'Невідомо' : sourceOf(journey.first ?? journey.last),
    signals: signalsOf(journey),
    days_to_lead: daysToLead(journey, createdAt),
  };
}

/** The lead's stores as JSON — one sub-select, so the list needs no second query. */
const LEAD_STORES = `
  (SELECT COALESCE(json_agg(json_build_object(
            'id', st.id, 'name', st.name, 'slug', st.slug,
            'linked_at', ls.linked_at, 'opened_at', st.created_at,
            'first_sale_at', (SELECT MIN(sa.created_at) FROM pos_sales sa
                               WHERE sa.store_id = st.id AND sa.status <> 'voided')
          ) ORDER BY ls.linked_at, st.id), '[]'::json)
     FROM crm_lead_stores ls JOIN pos_stores st ON st.id = ls.store_id
    WHERE ls.lead_id = l.id) AS stores`;

function toStores(raw: unknown): LeadStore[] {
  const list = Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
  const iso = (value: unknown): string => new Date(String(value)).toISOString();
  return list.map((row) => ({
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    linked_at: iso(row.linked_at),
    opened_at: iso(row.opened_at),
    first_sale_at: row.first_sale_at ? iso(row.first_sale_at) : null,
  }));
}

const LAST_TOUCH = `
  LEFT JOIN LATERAL (
    SELECT t.* FROM crm_lead_touches t
    WHERE t.lead_id = l.id ORDER BY t.created_at DESC, t.id DESC LIMIT 1
  ) lt ON TRUE
  LEFT JOIN LATERAL (
    SELECT COALESCE(t.business, t.product) AS interest FROM crm_lead_touches t
    WHERE t.lead_id = l.id AND COALESCE(t.business, t.product) IS NOT NULL
    ORDER BY t.created_at DESC, t.id DESC LIMIT 1
  ) li ON TRUE`;

export interface LeadFilter {
  status?: unknown;
  interest?: unknown;
  q?: unknown;
  limit?: unknown;
  offset?: unknown;
}

function pageNumber(raw: unknown, fallback: number, max: number): number {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? Math.min(n, max) : fallback;
}

/**
 * The CRM list: newest activity first, with the latest touch read out. `db` —
 * a transaction's client, for a reader that walks several pages inside one
 * snapshot (the CSV export).
 */
export async function listLeads(filter: LeadFilter = {}, db: Queryable = pool): Promise<LeadList> {
  const status = filter.status === undefined || filter.status === '' ? null : oneOf(filter.status, LEAD_STATUSES);
  if (filter.status !== undefined && filter.status !== '' && !status) {
    throw new LeadValidationError('Невідомий статус');
  }
  const interest =
    typeof filter.interest === 'string' && filter.interest !== ''
      ? oneOf(filter.interest, [...new Set([...LEAD_PRODUCTS, ...LEAD_BUSINESSES])])
      : null;
  const q = typeof filter.q === 'string' ? filter.q.trim().slice(0, 80) : '';
  const digits = q.replace(/\D/g, '');
  const limit = pageNumber(filter.limit, 50, 200) || 50;
  const offset = pageNumber(filter.offset, 0, 100_000);

  // Everything but the status: the chips count what each status WOULD show.
  const where: string[] = [];
  const params: unknown[] = [];
  if (interest) {
    params.push(interest);
    where.push(`EXISTS (SELECT 1 FROM crm_lead_touches t WHERE t.lead_id = l.id
                 AND (t.product = $${params.length} OR t.business = $${params.length}))`);
  }
  if (q) {
    params.push(`%${q}%`);
    const byName = `l.name ILIKE $${params.length}`;
    if (digits.length >= 3) {
      params.push(`%${digits}%`);
      where.push(`(${byName} OR regexp_replace(l.phone, '\\D', '', 'g') LIKE $${params.length})`);
    } else {
      where.push(byName);
    }
  }
  const base = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const counts = await db.query(
    `SELECT l.status, COUNT(*)::int AS n FROM crm_leads l ${base} GROUP BY l.status`,
    params
  );
  const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>;
  for (const row of counts.rows) byStatus[row.status as LeadStatus] = Number(row.n);

  const listParams = [...params];
  let listWhere = base;
  if (status) {
    listParams.push(status);
    listWhere = `${base ? `${base} AND` : 'WHERE'} l.status = $${listParams.length}`;
  }
  listParams.push(limit, offset);
  const rows = await db.query(
    `SELECT l.id, l.phone, l.name, l.status, l.note, l.created_at, l.last_touch_at,
            (SELECT COUNT(*)::int FROM crm_lead_touches t WHERE t.lead_id = l.id) AS touches,
            li.interest,
            ${LEAD_STORES},
            lt.id AS t_id, lt.created_at AS t_created_at, lt.form_id AS t_form_id, lt.intent AS t_intent,
            lt.product AS t_product, lt.business AS t_business, lt.page_path AS t_page_path,
            lt.name_given AS t_name_given, lt.journey AS t_journey,
            COUNT(*) OVER () AS total
     FROM crm_leads l
     ${LAST_TOUCH}
     ${listWhere}
     ORDER BY l.last_touch_at DESC, l.id DESC
     LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );

  return {
    items: rows.rows.map((row) => ({
      id: Number(row.id),
      phone: String(row.phone),
      name: row.name ?? null,
      status: row.status as LeadStatus,
      note: String(row.note ?? ''),
      created_at: new Date(row.created_at).toISOString(),
      last_touch_at: new Date(row.last_touch_at).toISOString(),
      touches: Number(row.touches),
      stores: toStores(row.stores),
      interest: row.interest ?? null,
      last:
        row.t_id == null
          ? null
          : toTouch({
              id: row.t_id,
              created_at: row.t_created_at,
              form_id: row.t_form_id,
              intent: row.t_intent,
              product: row.t_product,
              business: row.t_business,
              page_path: row.t_page_path,
              name_given: row.t_name_given,
              journey: row.t_journey,
            }),
    })),
    total: rows.rows.length ? Number(rows.rows[0].total) : 0,
    counts: byStatus,
  };
}

export interface LeadCard extends Omit<LeadRow, 'last'> {
  /** Every form this person sent, newest first. */
  history: LeadTouch[];
}

export async function getLead(id: number): Promise<LeadCard | null> {
  const lead = await pool.query(
    `SELECT l.id, l.phone, l.name, l.status, l.note, l.created_at, l.last_touch_at, li.interest,
            ${LEAD_STORES}
     FROM crm_leads l ${LAST_TOUCH} WHERE l.id = $1`,
    [id]
  );
  if (lead.rows.length === 0) return null;
  const touches = await pool.query(
    `SELECT id, created_at, form_id, intent, product, business, page_path, name_given, journey
     FROM crm_lead_touches WHERE lead_id = $1 ORDER BY created_at DESC, id DESC`,
    [id]
  );
  const row = lead.rows[0];
  return {
    id: Number(row.id),
    phone: String(row.phone),
    name: row.name ?? null,
    status: row.status as LeadStatus,
    note: String(row.note ?? ''),
    created_at: new Date(row.created_at).toISOString(),
    last_touch_at: new Date(row.last_touch_at).toISOString(),
    touches: touches.rows.length,
    stores: toStores(row.stores),
    interest: row.interest ?? null,
    history: touches.rows.map(toTouch),
  };
}

/** The super admin's two writes: the status and the note. Absent means «leave». */
export async function updateLead(
  id: number,
  patch: { status?: unknown; note?: unknown }
): Promise<LeadCard | null> {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.status !== undefined) {
    const status = oneOf(patch.status, LEAD_STATUSES);
    if (!status) throw new LeadValidationError('Невідомий статус');
    params.push(status);
    sets.push(`status = $${params.length}`);
    // When the lead FIRST reached this stage — the funnel's stamp, written once.
    if (status === 'lost') sets.push(`lost_at = COALESCE(lost_at, NOW())`);
    const rank = (STAGES as readonly string[]).indexOf(status);
    for (const stage of STAMPED_STAGES) {
      if (stage === status) {
        sets.push(`${stage}_at = COALESCE(${stage}_at, NOW())`);
      } else if (rank >= 0 && STAGES.indexOf(stage) > rank) {
        // A step BACK from a later stage is a correction — «Клієнт» tapped by
        // mistake, a demo that never happened — and takes that stage's stamp
        // away, or the funnel would count it for ever. «Відмова» is not a step
        // back (a lead lost after a demo did see it), and neither is coming
        // back from it. In SET, `status` is still the row's old value.
        sets.push(
          `${stage}_at = CASE WHEN COALESCE(array_position(ARRAY['new','contacted','demo','client']::text[], status::text), 0) > ${rank + 1}
                              THEN NULL ELSE ${stage}_at END`
        );
      }
    }
  }
  if (patch.note !== undefined) {
    if (typeof patch.note !== 'string') throw new LeadValidationError('Нотатка має бути текстом');
    const note = patch.note.trim();
    if (note.length > MAX_NOTE) throw new LeadValidationError(`Нотатка довша за ${MAX_NOTE} символів`);
    params.push(note);
    sets.push(`note = $${params.length}`);
  }
  if (sets.length === 0) throw new LeadValidationError('Нічого змінювати');
  params.push(id);
  const updated = await pool.query(
    `UPDATE crm_leads SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${params.length} RETURNING id`,
    params
  );
  if (updated.rowCount === 0) return null;
  return getLead(id);
}

// ── a lead becomes a store (migration 124) ────────────────────────────

export class LeadConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LeadConflictError';
  }
}

export async function leadExists(id: number): Promise<boolean> {
  return (await pool.query(`SELECT 1 FROM crm_leads WHERE id = $1`, [id])).rows.length > 0;
}

/**
 * This store is what that lead turned into. A store has one lead: linking a
 * store that another person already owns is refused, by name. The person is a
 * client from now on — whatever the status said — and the day is stamped once.
 * The link keeps the status and the stamp the lead had just before it, so
 * taking the link away can put them back (`unlinkLeadStore`).
 * Null — no such lead or no such store.
 */
export async function linkLeadStore(leadId: number, storeId: number): Promise<LeadCard | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lead = await client.query(`SELECT id, status, client_at FROM crm_leads WHERE id = $1 FOR UPDATE`, [leadId]);
    const store = await client.query(`SELECT id FROM pos_stores WHERE id = $1`, [storeId]);
    if (lead.rows.length === 0 || store.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    // One statement decides whose the store is, so two links racing for it
    // cannot both «succeed»: a store that is already another lead's gives no
    // row back (its row is locked, never changed), and the same lead's second
    // tap keeps the first link and what that link remembered.
    const linked = await client.query(
      `INSERT INTO crm_lead_stores (store_id, lead_id, status_before, client_at_before)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (store_id) DO UPDATE SET lead_id = crm_lead_stores.lead_id
        WHERE crm_lead_stores.lead_id = EXCLUDED.lead_id
       RETURNING lead_id`,
      [storeId, leadId, lead.rows[0].status, lead.rows[0].client_at]
    );
    if (linked.rows.length === 0) {
      const taken = await client.query(
        `SELECT l.name, l.phone FROM crm_lead_stores ls JOIN crm_leads l ON l.id = ls.lead_id WHERE ls.store_id = $1`,
        [storeId]
      );
      await client.query('ROLLBACK');
      const other = taken.rows[0] ?? {};
      throw new LeadConflictError(
        `Цей магазин уже прив’язано до іншого ліда — ${other.name ?? other.phone ?? 'не цього'}. Спершу відв’яжіть його там.`
      );
    }
    await client.query(
      `UPDATE crm_leads SET status = 'client', client_at = COALESCE(client_at, NOW()), updated_at = NOW() WHERE id = $1`,
      [leadId]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return getLead(leadId);
}

/**
 * Take the link away. A link is undone whole: when it was the lead's last
 * store and it is what made the person a client, they go back to the status
 * and the client stamp they had before it — a store linked to the wrong lead
 * must not leave that lead in «Стали клієнтами» for ever. A status the
 * operator set since (anything but «Клієнт») is theirs and stays. With other
 * stores left the person is still a client; if the first link goes, what it
 * remembered passes to the next one. Null — no such lead.
 */
export async function unlinkLeadStore(leadId: number, storeId: number): Promise<LeadCard | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lead = await client.query(`SELECT id FROM crm_leads WHERE id = $1 FOR UPDATE`, [leadId]);
    if (lead.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const gone = await client.query(
      `DELETE FROM crm_lead_stores WHERE lead_id = $1 AND store_id = $2
       RETURNING status_before, client_at_before, linked_at`,
      [leadId, storeId]
    );
    const removed = gone.rows[0];
    if (removed) {
      const next = await client.query(
        `SELECT store_id, linked_at FROM crm_lead_stores WHERE lead_id = $1 ORDER BY linked_at, store_id LIMIT 1`,
        [leadId]
      );
      const first = next.rows[0];
      if (first) {
        if (new Date(removed.linked_at).getTime() <= new Date(first.linked_at).getTime()) {
          await client.query(`UPDATE crm_lead_stores SET status_before = $2, client_at_before = $3 WHERE store_id = $1`, [
            first.store_id,
            removed.status_before,
            removed.client_at_before,
          ]);
        }
      } else if (removed.status_before && removed.status_before !== 'client') {
        await client.query(
          `UPDATE crm_leads
              SET client_at = $2,
                  status = CASE WHEN status = 'client' THEN $3 ELSE status END,
                  updated_at = NOW()
            WHERE id = $1`,
          [leadId, removed.client_at_before, removed.status_before]
        );
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return getLead(leadId);
}

/** The lead a store came from, for the store's own card: who and from where — never the phone. */
export async function leadOfStore(storeId: number): Promise<{ id: number; name: string | null; source: string } | null> {
  const found = await pool.query(
    `SELECT l.id, l.name,
            (SELECT t.journey FROM crm_lead_touches t WHERE t.lead_id = l.id ORDER BY t.created_at, t.id LIMIT 1) AS journey,
            (SELECT t.form_id FROM crm_lead_touches t WHERE t.lead_id = l.id ORDER BY t.created_at, t.id LIMIT 1) AS form_id
       FROM crm_lead_stores ls JOIN crm_leads l ON l.id = ls.lead_id
      WHERE ls.store_id = $1`,
    [storeId]
  );
  if (found.rows.length === 0) return null;
  const row = found.rows[0];
  const journey = (row.journey ?? {}) as Journey;
  return {
    id: Number(row.id),
    name: row.name ?? null,
    source: row.form_id === 'imported' ? 'Невідомо' : sourceOf(journey.first ?? journey.last),
  };
}
