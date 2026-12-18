// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { ProductImage } from '@pos/platform';

export const PHOTO_LIMIT = 8;

export interface Photo extends ProductImage {
  key: string;
  file?: File;
  error?: string;
}

export function samePhotos(a: Photo[], b: Photo[]) {
  return a.length === b.length && a.every((p, i) => p.url === b[i].url && p.color === b[i].color);
}

export function photoPayload(photos: Photo[]): ProductImage[] {
  return photos.map(({ url, color }) => {
    if (!url) throw new Error('Фото ще не завантажено');
    return { url, color };
  });
}

export function movePhoto(photos: Photo[], from: number, to: number) {
  const next = photos.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function galleryProblem(photos: Photo[], colors: string[]) {
  if (photos.some(p => p.error)) return 'Повторіть або приберіть невдалі завантаження';
  if (photos.some(p => p.file)) return 'Завантажуємо фото…';
  if (photos.some(p => p.color && !colors.includes(p.color))) return 'Перевірте кольори фото';
  return null;
}
