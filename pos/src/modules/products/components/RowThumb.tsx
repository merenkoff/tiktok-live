// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { assetUrl } from '@pos/platform';
import { PackageLine } from '@pos/platform/ui';
import { tileSources } from '../../../lib/productThumb';

/**
 * The 40 px picture at the head of a row in the owner's product list.
 *
 * It draws the photo's THUMBNAIL (`<uuid>.t.webp`, 264 px), never the photo.
 * The list used to hand the original to a 40 px box. Measured on a real
 * store's uploads (2026-12-04, 25 photos): 188 KB an original against 9 KB a
 * thumbnail, nineteen times the bytes — and an original is up to 1600 px on
 * its long edge (`ProductPhotoField`), some two million pixels a browser
 * unpacks to draw sixteen hundred of them. The list mounts the whole
 * catalogue at once, so a shop of three hundred cards asked for ~55 MB and
 * unpacked gigabytes of pixels every time «Товари» was opened. The till's
 * tile was cured of exactly this (`ProductTile`, `lib/productThumb.ts`); this
 * is the same cure and the same order of sources: the thumbnail, the photo
 * itself when no thumbnail was made (an SVG, an upload the backfill has not
 * reached), then the placeholder.
 *
 * `loading="lazy"` so a row far below the fold asks for nothing until it is
 * scrolled to, `decoding="async"` so unpacking never holds up typing in the
 * search box, and the size attributes so the row does not jump when it lands.
 */
export function RowThumb({ imageUrl, thumbUrl }: { imageUrl: string | null; thumbUrl?: string | null }) {
  const sources = tileSources(imageUrl, thumbUrl);
  // How many sources failed so far; reset when the card's photo changes.
  const [failed, setFailed] = useState<{ key: string; count: number }>({ key: '', count: 0 });
  const key = sources.join('|');
  const misses = failed.key === key ? failed.count : 0;
  const src = misses < sources.length ? assetUrl(sources[misses]) : null;

  return (
    <div className="w-10 h-10 rounded-lg bg-sq-empty overflow-hidden grid place-items-center">
      {src ? (
        <img
          src={src}
          alt=""
          width={40}
          height={40}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover"
          onError={() => setFailed({ key, count: misses + 1 })}
        />
      ) : (
        <PackageLine size={20} className="text-sq-muted" />
      )}
    </div>
  );
}
