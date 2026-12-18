// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { pool } from '../db.js';
import { POS_UPLOADS_DIR, saveProductImage } from './uploads.service.js';

type Db = Pick<typeof pool, 'query'>;
export interface ProductImage { url: string; color: string | null }
export interface GalleryInput {
  images?: ProductImage[];
  images_version?: number;
  expected_cover?: string | null;
  image_url?: string | null;
}

interface GalleryRow {
  image_url: string | null;
  images_version: number;
  gallery: ProductImage[];
  gallery_enabled: boolean;
  is_active: boolean;
}

// One statement sees both the cover and the ordered photos at the same
// snapshot. Keep the aggregation out of the variant and stock joins.
export const GALLERY_SQL = `COALESCE((
  SELECT jsonb_agg(jsonb_build_object('url', i.url, 'color', i.color) ORDER BY i.position)
  FROM pos_product_images i WHERE i.store_id = p.store_id AND i.product_id = p.id
), '[]'::jsonb)`;
export const GALLERY_ENABLED_SQL = `(SELECT s.module_remotes ? 'online-store'
  FROM pos_stores s WHERE s.id = $1)`;

function mismatch(row: GalleryRow) {
  return row.images_version > 0 && (row.gallery[0]?.url ?? null) !== row.image_url;
}

export function visibleImages(row: Pick<GalleryRow, 'image_url' | 'gallery'>): ProductImage[] {
  if (!row.image_url) return [];
  return row.gallery[0]?.url === row.image_url ? row.gallery : [{ url: row.image_url, color: null }];
}

export function editorImages(row: GalleryRow) {
  if (!row.gallery_enabled) return row.images_version ? { images_version: row.images_version } : {};
  return {
    images_version: row.images_version,
    images: visibleImages(row),
    ...(mismatch(row) ? { images_conflict: true } : {}),
  };
}

export class GalleryError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

function conflict(): never {
  throw new GalleryError(409, 'images_changed', 'Фото змінилися. Оновіть картку товару.');
}

function parseImages(value: unknown): ProductImage[] {
  if (!Array.isArray(value) || value.length > 8) throw new Error('Дозволено до 8 фото');
  const seen = new Set<string>();
  return value.map(item => {
    const { url, color } = item ?? {};
    if (typeof url !== 'string' || !url || seen.has(url) ||
        (color !== null && (typeof color !== 'string' || !color.trim()))) {
      throw new Error('Некоректне або повторне фото');
    }
    seen.add(url);
    return { url, color };
  });
}

export async function saveStorePhoto(storeId: number, file: Parameters<typeof saveProductImage>[0]) {
  const saved = await saveProductImage(file);
  await pool.query('INSERT INTO pos_product_uploads(store_id,url) VALUES ($1,$2)', [storeId, saved.url]);
  return saved;
}

export async function checkUpload(db: Db, storeId: number, url: string) {
  const match = /^\/pos-uploads\/([a-f0-9-]+\.(?:jpg|png|webp|gif))$/.exec(url);
  const invalid = new Error('Фото недоступне для цього магазину');
  if (!match) throw invalid;
  const result = await db.query('SELECT 1 FROM pos_product_uploads WHERE store_id=$1 AND url=$2', [storeId, url]);
  if (!result.rowCount || !(await lstat(path.join(POS_UPLOADS_DIR, match[1])).catch(() => null))?.isFile()) {
    throw invalid;
  }
}

/** Runs under the product transaction, after the recipe lock where applicable.
 * On create, the inserted card starts with a null cover; no incoming URL can
 * authorize itself as an existing photo. */
export async function writeImages(db: Db, storeId: number, productId: number, input: GalleryInput, creating = false) {
  if (input.images === undefined && input.image_url === undefined) return;
  const keys = [storeId, productId];
  // Acquire the lock before reading child rows: a SELECT that waits on a
  // concurrent updater still has its original snapshot for subqueries.
  if (!creating) await db.query('SELECT id FROM pos_products WHERE store_id=$1 AND id=$2 FOR UPDATE', keys);
  const { rows } = await db.query<GalleryRow>(
    `SELECT p.image_url, p.images_version, p.is_active, ${GALLERY_ENABLED_SQL} AS gallery_enabled,
            ${GALLERY_SQL} AS gallery
     FROM pos_products p WHERE p.store_id=$1 AND p.id=$2`, keys);
  const row = rows[0];
  if (!row) throw new GalleryError(404, 'not_found', 'Товар не знайдено');
  if (input.images === undefined) {
    const cover = input.image_url?.trim() || null;
    if (cover === row.image_url) return;
    if (row.images_version) conflict();
    // Built-in demo illustrations are shared assets outside the uploads volume.
    if (cover && !/^\/demo-[a-z-]+\/[\w-]+\.svg$/.test(cover)) await checkUpload(db, storeId, cover);
    await db.query('UPDATE pos_products SET image_url=$3 WHERE store_id=$1 AND id=$2', [...keys, cover]);
    return;
  }
  if (!row.gallery_enabled) throw new GalleryError(403, 'gallery_disabled', 'Модуль магазину не підключено');
  if (!row.is_active || mismatch(row)) conflict();
  const images = parseImages(input.images);
  const cover = images[0]?.url ?? null;
  if (input.image_url !== undefined && input.image_url !== cover) throw new Error('Обкладинка не збігається');
  if (!creating) {
    if (!Number.isInteger(input.images_version) || Number(input.images_version) < 0) throw new Error('Потрібна версія фото');
    if (row.images_version && images.length === row.gallery.length &&
        images.every((im, i) => im.url === row.gallery[i].url && im.color === row.gallery[i].color)) return;
    if (input.images_version !== row.images_version ||
        (!row.images_version && input.expected_cover !== row.image_url)) conflict();
  }
  const current = visibleImages(row);
  if (images.some(image => image.color !== null)) {
    const colors = await db.query(
      `SELECT DISTINCT attributes->>'color' AS color FROM pos_variants
       WHERE store_id=$1 AND product_id=$2 AND is_active`, keys);
    const active = new Set(colors.rows.map(v => v.color));
    if (images.some(image => image.color !== null && !active.has(image.color))) throw new Error('Невідомий колір');
  }
  for (const image of images) {
    if (!current.some(old => old.url === image.url)) await checkUpload(db, storeId, image.url);
  }
  await db.query('DELETE FROM pos_product_images WHERE store_id=$1 AND product_id=$2', keys);
  await db.query(
    `INSERT INTO pos_product_images(store_id,product_id,position,url,color)
     SELECT $1,$2,ord-1,photo->>'url',photo->>'color'
     FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS t(photo,ord)`,
    [...keys, JSON.stringify(images)]);
  await db.query(
    'UPDATE pos_products SET image_url=$3, images_version=images_version+1 WHERE store_id=$1 AND id=$2',
    [...keys, cover]);
}
