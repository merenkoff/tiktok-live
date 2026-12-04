// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState, type ReactNode } from 'react';
import { assetUrl } from '@pos/platform';
import { tileSources } from '../lib/productThumb';

/**
 * A product's picture wherever it is drawn SMALL — a row of a list, a corner
 * of a sheet, a card in a grid.
 *
 * It asks for the photo's THUMBNAIL (`<uuid>.t.webp`, 264 px), never the
 * photo. Measured on a real store's uploads (2026-12-04, 25 photos): 188 KB an
 * original against 9 KB a thumbnail, nineteen times the bytes — and an
 * original is up to 1600 px on its long edge (`ProductPhotoField`), some two
 * million pixels a browser unpacks to draw a 40 px box. A list mounts every
 * row at once, so the owner's «Товари» asked a shop of three hundred cards for
 * ~55 MB and unpacked gigabytes of pixels each time it opened; the kitchen's
 * stop-list, the florist's window and the dashboard did the same on a smaller
 * scale. The till's tile was cured of this first (`ProductTile`); this is the
 * one place every other small picture gets the same cure from.
 *
 * The order of sources is `tileSources`': the thumbnail, the photo itself when
 * no thumbnail was made (an SVG, an upload the backfill has not reached), then
 * `fallback`. `loading="lazy"` so a row far below the fold asks for nothing
 * until it is scrolled to, `decoding="async"` so unpacking never holds up
 * typing, and the size attributes so the row does not jump when it lands.
 *
 * It draws the `<img>` alone and brings no classes of its own: the box, its
 * corners and its placeholder stay the caller's, so a module that renders it
 * needs nothing added to its CSS coverage list.
 */
export function PhotoThumb({
  imageUrl,
  thumbUrl,
  size,
  className = 'w-full h-full object-cover',
  fallback = null,
}: {
  imageUrl: string | null | undefined;
  /** The server's own answer where the caller has one; derived from the name otherwise. */
  thumbUrl?: string | null;
  /** The side of the box it is drawn in, CSS px — only a layout hint. */
  size: number;
  className?: string;
  /** What to draw with no picture, or once every source has failed. */
  fallback?: ReactNode;
}) {
  const sources = tileSources(imageUrl, thumbUrl);
  // How many sources failed so far; reset when the photo changes.
  const [failed, setFailed] = useState<{ key: string; count: number }>({ key: '', count: 0 });
  const key = sources.join('|');
  const misses = failed.key === key ? failed.count : 0;
  const src = misses < sources.length ? assetUrl(sources[misses]) : null;

  if (!src) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => setFailed({ key, count: misses + 1 })}
    />
  );
}
