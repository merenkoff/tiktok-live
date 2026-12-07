// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * TEMPORARY — remove in the next pull request, with its call in `index.ts`
 * and its test.
 *
 * What happened to a store's articles, written to the log once per boot. An
 * article that «disappeared» is either erased (the menu journal has the row:
 * who, when, from what) or still held by a variant in the archive, which no
 * screen showed before this change. Reads only — every statement is a SELECT
 * inside a READ ONLY transaction, so a mistake here cannot write.
 *
 * Every log line carries `[article-probe]` and one JSON object, so the whole
 * report is one filter in the log viewer. The rows of a section travel
 * together, a few dozen to a line with a pause between lines: a line per row
 * was a burst of several hundred, and Railway drops what a replica logs over
 * 500 lines a second — silently taking the very rows the report is for.
 */

import { pool } from '../db.js';
import { logger } from '../logger.js';

export const PROBE_TAG = '[article-probe]';
const KYIV = 'Europe/Kyiv';

export interface ProbeLine {
  section: string;
  [key: string]: unknown;
}

export async function probeArticles(storeSlug: string, article: string): Promise<ProbeLine[]> {
  const lines: ProbeLine[] = [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    const store = await client.query(`SELECT id, name FROM pos_stores WHERE lower(slug) = lower($1)`, [storeSlug]);
    if (store.rows.length === 0) {
      lines.push({ section: 'store', found: false, slug: storeSlug });
      return lines;
    }
    const storeId = Number(store.rows[0].id);
    lines.push({ section: 'store', found: true, slug: storeSlug, id: storeId });

    // 1. Who holds the article now — live or in the archive — and its near spellings.
    const holders = await client.query(
      `SELECT v.id AS variant_id, v.sku, v.barcode, v.label, v.is_active AS variant_active,
              p.id AS product_id, p.name, p.is_active AS product_active,
              COALESCE(s.quantity, 0)::int AS quantity,
              to_char(v.created_at AT TIME ZONE $3, 'YYYY-MM-DD HH24:MI') AS created,
              to_char(v.updated_at AT TIME ZONE $3, 'YYYY-MM-DD HH24:MI') AS updated
         FROM pos_variants v
         JOIN pos_products p ON p.id = v.product_id
         LEFT JOIN pos_stock s ON s.variant_id = v.id
        WHERE v.store_id = $1
          AND (v.sku = $2 OR ltrim(v.sku, '0') = ltrim($2, '0') OR v.barcode = $2)
        ORDER BY v.id`,
      [storeId, article, KYIV]
    );
    if (holders.rows.length === 0) lines.push({ section: 'holder', article, held: false });
    for (const row of holders.rows) lines.push({ section: 'holder', article, held: true, ...row });

    // 2. Every journal row that names the article, in either direction.
    const named = await client.query(
      `SELECT c.id, to_char(c.created_at AT TIME ZONE $3, 'YYYY-MM-DD HH24:MI:SS') AS at,
              c.entity_id AS product_id, c.entity_name, c.staff_name, c.staff_role, c.action, c.changes
         FROM pos_menu_changes c
        WHERE c.store_id = $1 AND c.entity = 'product'
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(c.changes) ch
                       WHERE ch->>'from' = $2 OR ch->>'to' = $2)
        ORDER BY c.created_at`,
      [storeId, article, KYIV]
    );
    if (named.rows.length === 0) lines.push({ section: 'journal_article', article, rows: 0 });
    for (const row of named.rows) lines.push({ section: 'journal_article', article, ...row });

    // 3. Every article the journal saw LEAVE a variant: erased (a value, then
    //    nothing) or replaced by another value — either way the old number is
    //    a gap in its series unless somebody holds it now. With what else that
    //    same save changed: an erase alone is a person clearing the field; an
    //    erase beside a price is the stale card (#551).
    const left = await client.query(
      `SELECT c.id, to_char(c.created_at AT TIME ZONE $2, 'YYYY-MM-DD HH24:MI:SS') AS at,
              c.entity_id AS product_id, c.entity_name, c.staff_name, c.staff_role,
              ch->>'variant' AS variant, ch->>'from' AS article,
              NULLIF(ch->>'to', '') AS became,
              (SELECT array_agg(DISTINCT o->>'field') FROM jsonb_array_elements(c.changes) o
                WHERE o->>'field' <> 'variant.sku') AS other_fields,
              EXISTS (SELECT 1 FROM pos_variants v WHERE v.store_id = c.store_id AND v.sku = ch->>'from') AS held_now
         FROM pos_menu_changes c, jsonb_array_elements(c.changes) ch
        WHERE c.store_id = $1 AND c.entity = 'product'
          AND ch->>'field' = 'variant.sku'
          AND COALESCE(ch->>'from', '') <> ''
          AND COALESCE(ch->>'to', '') <> ch->>'from'
        ORDER BY c.created_at
        LIMIT 600`,
      [storeId, KYIV]
    );
    const erased = left.rows.filter((row) => row.became == null);
    const replaced = left.rows.filter((row) => row.became != null);
    lines.push({ section: 'erased_summary', rows: erased.length });
    for (const { became: _none, ...row } of erased) lines.push({ section: 'erased', ...row });
    lines.push({ section: 'replaced_summary', rows: replaced.length });
    for (const row of replaced) lines.push({ section: 'replaced', ...row });

    // 4. Articles held by a variant in the archive while its card is live —
    //    taken, and shown nowhere before this change.
    const hidden = await client.query(
      `SELECT v.id AS variant_id, v.sku, v.label, p.id AS product_id, p.name,
              COALESCE(s.quantity, 0)::int AS quantity,
              to_char(v.updated_at AT TIME ZONE $2, 'YYYY-MM-DD HH24:MI') AS updated
         FROM pos_variants v
         JOIN pos_products p ON p.id = v.product_id
         LEFT JOIN pos_stock s ON s.variant_id = v.id
        WHERE v.store_id = $1 AND NOT v.is_active AND p.is_active AND COALESCE(v.sku, '') <> ''
        ORDER BY v.sku
        LIMIT 300`,
      [storeId, KYIV]
    );
    lines.push({ section: 'archived_holders_summary', rows: hidden.rows.length });
    for (const row of hidden.rows) lines.push({ section: 'archived_holder', ...row });

    // 5. The numbering itself: per series (prefix + digit count), what is
    //    missing between its first and last number.
    const series = await client.query(
      `WITH parsed AS (
         SELECT (regexp_match(v.sku, '^(\\D*)(\\d+)$'))[1] AS prefix,
                (regexp_match(v.sku, '^(\\D*)(\\d+)$'))[2] AS digits
           FROM pos_variants v
          WHERE v.store_id = $1 AND v.sku ~ '^\\D*\\d{1,9}$'
       ), s AS (
         SELECT prefix, length(digits) AS width, min(digits::int) AS lo, max(digits::int) AS hi, count(*)::int AS held
           FROM parsed GROUP BY prefix, length(digits)
       )
       SELECT s.prefix, s.width, s.lo, s.hi, s.held,
              CASE WHEN s.hi - s.lo > 20000 THEN NULL ELSE (
                SELECT array_agg(lpad(n::text, s.width, '0') ORDER BY n)
                  FROM generate_series(s.lo, s.hi) n
                 WHERE NOT EXISTS (SELECT 1 FROM parsed p
                                    WHERE p.prefix = s.prefix AND length(p.digits) = s.width AND p.digits::int = n)
              ) END AS missing
         FROM s
        WHERE s.held >= 3
        ORDER BY s.held DESC
        LIMIT 20`,
      [storeId]
    );
    for (const row of series.rows) {
      const missing = (row.missing as string[] | null) ?? [];
      lines.push({
        section: 'series',
        prefix: row.prefix,
        width: Number(row.width),
        from: Number(row.lo),
        to: Number(row.hi),
        held: Number(row.held),
        missing_count: row.missing == null ? null : missing.length,
        missing: missing.slice(0, 300),
      });
    }

    // 6. Live variants of live cards with no article at all.
    const bare = await client.query(
      `SELECT v.id AS variant_id, v.label, p.id AS product_id, p.name,
              to_char(v.created_at AT TIME ZONE $2, 'YYYY-MM-DD HH24:MI') AS created,
              to_char(v.updated_at AT TIME ZONE $2, 'YYYY-MM-DD HH24:MI') AS updated
         FROM pos_variants v
         JOIN pos_products p ON p.id = v.product_id
        WHERE v.store_id = $1 AND v.is_active AND p.is_active AND COALESCE(v.sku, '') = ''
        ORDER BY v.updated_at DESC
        LIMIT 100`,
      [storeId, KYIV]
    );
    const bareTotal = await client.query(
      `SELECT count(*)::int AS n,
              (SELECT count(*)::int FROM pos_variants v2 JOIN pos_products p2 ON p2.id = v2.product_id
                WHERE v2.store_id = $1 AND v2.is_active AND p2.is_active) AS live
         FROM pos_variants v JOIN pos_products p ON p.id = v.product_id
        WHERE v.store_id = $1 AND v.is_active AND p.is_active AND COALESCE(v.sku, '') = ''`,
      [storeId]
    );
    lines.push({ section: 'no_article_summary', without: bareTotal.rows[0].n, live_variants: bareTotal.rows[0].live });
    for (const row of bare.rows) lines.push({ section: 'no_article', ...row });

    // 7. How far back the journal goes — an erase before it left no row.
    const span = await client.query(
      `SELECT to_char(min(created_at) AT TIME ZONE $2, 'YYYY-MM-DD') AS first, count(*)::int AS rows
         FROM pos_menu_changes WHERE store_id = $1`,
      [storeId, KYIV]
    );
    lines.push({ section: 'journal_span', ...span.rows[0] });
    return lines;
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

/** The most rows one log line carries, and about how long it may grow. */
const ROWS_PER_LINE = 25;
const CHARS_PER_LINE = 6000;
/** Between two log lines — some forty lines take two seconds, nowhere near the limit. */
const PAUSE_MS = 50;

/**
 * The report as log lines: what it holds first (so a missing part is noticed),
 * then each section's rows together, split where a line would grow too long.
 */
export function probeLogLines(lines: ProbeLine[], maxRows = ROWS_PER_LINE, maxChars = CHARS_PER_LINE): string[] {
  const counts: Record<string, number> = {};
  for (const line of lines) counts[line.section] = (counts[line.section] ?? 0) + 1;
  const out = [JSON.stringify({ section: 'contents', rows: lines.length, sections: counts })];

  let section: string | null = null;
  let rows: string[] = [];
  let size = 0;
  const parts: Record<string, number> = {};
  const flush = () => {
    if (section === null || rows.length === 0) return;
    parts[section] = (parts[section] ?? 0) + 1;
    out.push(`{"section":${JSON.stringify(section)},"part":${parts[section]},"rows":[${rows.join(',')}]}`);
    rows = [];
    size = 0;
  };
  for (const { section: name, ...row } of lines) {
    const text = JSON.stringify(row);
    if (name !== section || rows.length >= maxRows || (rows.length > 0 && size + text.length > maxChars)) flush();
    section = name;
    rows.push(text);
    size += text.length;
  }
  flush();
  return out;
}

/** Boot hook: the report into the log, never a reason the API does not start. */
export async function logArticleProbe(storeSlug = 'evelin', article = '0000164'): Promise<void> {
  try {
    const texts = probeLogLines(await probeArticles(storeSlug, article));
    for (const text of texts) {
      logger.info(`${PROBE_TAG} ${text}`);
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
    logger.info(`${PROBE_TAG} ${JSON.stringify({ section: 'done', log_lines: texts.length })}`);
  } catch (error) {
    logger.warn(`${PROBE_TAG} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
