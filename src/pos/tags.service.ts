// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/tags.service.ts

import { pool } from '../db.js';

export const TAG_COLOR_KEYS = [
  'green',
  'rose',
  'blue',
  'orange',
  'teal',
  'purple',
  'slate',
  'amber',
] as const;

export type TagColorKey = (typeof TAG_COLOR_KEYS)[number];

/**
 * Where a product wearing the tag is made (migration 050, café phase К3b).
 * The kitchen ticket prints per station; a product wearing tags of two
 * stations prints on both, one wearing none goes to the kitchen. A column,
 * never a magic tag name — the tag is navigation the owner may rename.
 */
export const TAG_STATIONS = ['kitchen', 'bar'] as const;
export type TagStation = (typeof TAG_STATIONS)[number];

/** Max category nesting: root → subgroup → sub-subgroup. */
export const MAX_TAG_DEPTH = 3;

export interface PosTag {
  id: number;
  store_id: number;
  parent_id: number | null;
  name: string;
  sort_order: number;
  color: string | null;
  show_in_catalog_bar: boolean;
  station: TagStation | null;
  children?: PosTag[];
}

function normalizeColor(color: string | null | undefined): string | null {
  if (color == null || color === '') return null;
  if (!(TAG_COLOR_KEYS as readonly string[]).includes(color)) {
    throw new Error('Invalid tag color');
  }
  return color;
}

function normalizeStation(station: string | null | undefined): TagStation | null {
  if (station == null || station === '') return null;
  if (!(TAG_STATIONS as readonly string[]).includes(station)) {
    throw new Error('Invalid station');
  }
  return station as TagStation;
}

function mapTag(row: Record<string, unknown>): PosTag {
  return {
    id: Number(row.id),
    store_id: Number(row.store_id),
    parent_id: row.parent_id == null ? null : Number(row.parent_id),
    name: String(row.name),
    sort_order: Number(row.sort_order),
    color: row.color == null ? null : String(row.color),
    show_in_catalog_bar: Boolean(row.show_in_catalog_bar),
    station: row.station === 'kitchen' || row.station === 'bar' ? row.station : null,
  };
}

export async function listTags(storeId: number): Promise<PosTag[]> {
  const result = await pool.query(
    `SELECT * FROM pos_tags WHERE store_id = $1 ORDER BY sort_order ASC, name ASC`,
    [storeId]
  );
  const tags = result.rows.map(mapTag);
  const byParent = new Map<number | null, PosTag[]>();
  for (const tag of tags) {
    const siblings = byParent.get(tag.parent_id) ?? [];
    siblings.push(tag);
    byParent.set(tag.parent_id, siblings);
  }
  const attach = (node: PosTag): void => {
    node.children = byParent.get(node.id) ?? [];
    node.children.forEach(attach);
  };
  const roots = byParent.get(null) ?? [];
  roots.forEach(attach);
  return roots;
}

export async function listTagsFlat(storeId: number): Promise<PosTag[]> {
  const result = await pool.query(
    `SELECT * FROM pos_tags WHERE store_id = $1 ORDER BY sort_order ASC, name ASC`,
    [storeId]
  );
  return result.rows.map(mapTag);
}

async function assertMaxDepth(
  storeId: number,
  parentId: number | null
): Promise<void> {
  if (parentId == null) return;
  const res = await pool.query(
    `WITH RECURSIVE ancestors AS (
       SELECT id, parent_id, 1 AS depth
       FROM pos_tags WHERE id = $1 AND store_id = $2
       UNION ALL
       SELECT p.id, p.parent_id, a.depth + 1
       FROM pos_tags p
       JOIN ancestors a ON p.id = a.parent_id
       WHERE p.store_id = $2
     )
     SELECT MAX(depth) AS depth FROM ancestors`,
    [parentId, storeId]
  );
  const parentDepth = res.rows[0]?.depth == null ? null : Number(res.rows[0].depth);
  if (parentDepth == null) throw new Error('Parent tag not found');
  if (parentDepth + 1 > MAX_TAG_DEPTH) {
    throw new Error(`Tags support only ${MAX_TAG_DEPTH} levels`);
  }
}

export async function createTag(
  storeId: number,
  input: {
    name: string;
    parent_id?: number | null;
    sort_order?: number;
    color?: string | null;
    show_in_catalog_bar?: boolean;
    station?: string | null;
  }
): Promise<PosTag> {
  const name = input.name?.trim();
  if (!name) throw new Error('Tag name is required');
  const parentId = input.parent_id ?? null;
  await assertMaxDepth(storeId, parentId);
  const color = normalizeColor(input.color);
  const station = normalizeStation(input.station);

  const result = await pool.query(
    `INSERT INTO pos_tags (store_id, parent_id, name, sort_order, color, show_in_catalog_bar, station)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      storeId,
      parentId,
      name,
      input.sort_order ?? 0,
      color,
      input.show_in_catalog_bar ?? false,
      station,
    ]
  );
  return mapTag(result.rows[0]);
}

export async function updateTag(
  storeId: number,
  tagId: number,
  input: {
    name?: string;
    sort_order?: number;
    color?: string | null;
    show_in_catalog_bar?: boolean;
    station?: string | null;
  }
): Promise<PosTag> {
  const sets: string[] = [];
  const values: unknown[] = [];
  let i = 1;

  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw new Error('Tag name is required');
    sets.push(`name = $${i++}`);
    values.push(name);
  }
  if (input.sort_order !== undefined) {
    sets.push(`sort_order = $${i++}`);
    values.push(input.sort_order);
  }
  if (input.color !== undefined) {
    sets.push(`color = $${i++}`);
    values.push(normalizeColor(input.color));
  }
  if (input.show_in_catalog_bar !== undefined) {
    sets.push(`show_in_catalog_bar = $${i++}`);
    values.push(input.show_in_catalog_bar);
  }
  if (input.station !== undefined) {
    sets.push(`station = $${i++}`);
    values.push(normalizeStation(input.station));
  }

  if (sets.length === 0) throw new Error('No fields to update');

  values.push(tagId, storeId);
  const result = await pool.query(
    `UPDATE pos_tags
     SET ${sets.join(', ')}
     WHERE id = $${i++} AND store_id = $${i}
     RETURNING *`,
    values
  );
  if (result.rows.length === 0) throw new Error('Tag not found');
  return mapTag(result.rows[0]);
}

export async function deleteTag(storeId: number, tagId: number): Promise<void> {
  const children = await pool.query(
    `SELECT id FROM pos_tags WHERE parent_id = $1 AND store_id = $2 LIMIT 1`,
    [tagId, storeId]
  );
  if (children.rows.length > 0) {
    throw new Error('Remove child tags first');
  }
  const result = await pool.query(
    `DELETE FROM pos_tags WHERE id = $1 AND store_id = $2 RETURNING id`,
    [tagId, storeId]
  );
  if (result.rows.length === 0) throw new Error('Tag not found');
}

export async function setProductTags(
  storeId: number,
  productId: number,
  tagIds: number[]
): Promise<number[]> {
  const product = await pool.query(
    `SELECT id FROM pos_products WHERE id = $1 AND store_id = $2`,
    [productId, storeId]
  );
  if (product.rows.length === 0) throw new Error('Product not found');

  const unique = [...new Set(tagIds.map(Number).filter((n) => n > 0))];
  if (unique.length > 0) {
    const check = await pool.query(
      `SELECT id FROM pos_tags WHERE store_id = $1 AND id = ANY($2::bigint[])`,
      [storeId, unique]
    );
    if (check.rows.length !== unique.length) {
      throw new Error('Some tags not found');
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM pos_product_tags WHERE product_id = $1`, [productId]);
    for (const tagId of unique) {
      await client.query(
        `INSERT INTO pos_product_tags (product_id, tag_id) VALUES ($1, $2)`,
        [productId, tagId]
      );
    }
    await client.query('COMMIT');
    return unique;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function assignTagToProducts(
  storeId: number,
  tagId: number,
  productIds: number[]
): Promise<{ assigned: number }> {
  const tag = await pool.query(
    `SELECT id FROM pos_tags WHERE id = $1 AND store_id = $2`,
    [tagId, storeId]
  );
  if (tag.rows.length === 0) throw new Error('Tag not found');

  const unique = [...new Set(productIds.map(Number).filter((n) => n > 0))];
  if (unique.length === 0) return { assigned: 0 };

  const products = await pool.query(
    `SELECT id FROM pos_products WHERE store_id = $1 AND id = ANY($2::bigint[])`,
    [storeId, unique]
  );
  if (products.rows.length !== unique.length) {
    throw new Error('Some products not found');
  }

  let assigned = 0;
  for (const productId of unique) {
    const result = await pool.query(
      `INSERT INTO pos_product_tags (product_id, tag_id)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING
       RETURNING product_id`,
      [productId, tagId]
    );
    if (result.rows.length > 0) assigned += 1;
  }
  return { assigned };
}

export async function getProductTagIds(
  storeId: number,
  productIds: number[],
  db: { query: typeof pool.query } = pool
): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  if (productIds.length === 0) return map;
  const result = await db.query(
    `SELECT pt.product_id, pt.tag_id
     FROM pos_product_tags pt
     JOIN pos_tags t ON t.id = pt.tag_id
     WHERE t.store_id = $1 AND pt.product_id = ANY($2::bigint[])`,
    [storeId, productIds]
  );
  for (const row of result.rows) {
    const pid = Number(row.product_id);
    const list = map.get(pid) ?? [];
    list.push(Number(row.tag_id));
    map.set(pid, list);
  }
  return map;
}

/** Tag id + every descendant id (for parent folder browse, any depth). */
export async function resolveTagFilterIds(
  storeId: number,
  tagId: number
): Promise<number[]> {
  const result = await pool.query(
    `WITH RECURSIVE subtree AS (
       SELECT id FROM pos_tags WHERE id = $1 AND store_id = $2
       UNION ALL
       SELECT c.id FROM pos_tags c
       JOIN subtree s ON c.parent_id = s.id
       WHERE c.store_id = $2
     )
     SELECT id FROM subtree`,
    [tagId, storeId]
  );
  if (result.rows.length === 0) throw new Error('Tag not found');
  return result.rows.map((r) => Number(r.id));
}

export async function seedDemoTags(storeId: number): Promise<void> {
  const existing = await pool.query(
    `SELECT id FROM pos_tags WHERE store_id = $1 LIMIT 1`,
    [storeId]
  );
  if (existing.rows.length > 0) return;

  const typeRoot = await createTag(storeId, { name: 'Тип одягу', sort_order: 1 });
  const ageRoot = await createTag(storeId, { name: 'Вік', sort_order: 2 });
  const saleRoot = await createTag(storeId, { name: 'Розпродаж', sort_order: 3 });

  const tee = await createTag(storeId, { name: 'Футболки', parent_id: typeRoot.id, sort_order: 1 });
  const jeans = await createTag(storeId, { name: 'Джинси', parent_id: typeRoot.id, sort_order: 2 });
  const hoodie = await createTag(storeId, {
    name: 'Худі',
    parent_id: typeRoot.id,
    sort_order: 3,
  });
  await createTag(storeId, { name: '2–3 р', parent_id: ageRoot.id, sort_order: 1 });
  await createTag(storeId, { name: '4–6 р', parent_id: ageRoot.id, sort_order: 2 });

  const products = await pool.query(
    `SELECT id, name FROM pos_products WHERE store_id = $1`,
    [storeId]
  );
  for (const p of products.rows) {
    const name = String(p.name).toLowerCase();
    const tags: number[] = [];
    if (name.includes('футбол')) tags.push(tee.id);
    if (name.includes('джинс')) tags.push(jeans.id);
    if (name.includes('худі')) tags.push(hoodie.id);
    tags.push(saleRoot.id);
    if (tags.length) await setProductTags(storeId, Number(p.id), tags);
  }
}
