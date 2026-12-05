// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { PackageLine, PhotoThumb } from '@pos/platform/ui';

/**
 * The 40 px picture at the head of a row in the owner's product list: the
 * photo's thumbnail, never the photo (`PhotoThumb` says why and with what
 * figures — this list is what the complaint was about).
 */
export function RowThumb({ imageUrl, thumbUrl }: { imageUrl: string | null; thumbUrl?: string | null }) {
  return (
    <div className="w-10 h-10 rounded-lg bg-sq-empty overflow-hidden grid place-items-center">
      <PhotoThumb
        imageUrl={imageUrl}
        thumbUrl={thumbUrl}
        size={40}
        fallback={<PackageLine size={20} className="text-sq-muted" />}
      />
    </div>
  );
}
