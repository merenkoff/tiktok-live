// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The store's public profile (`src/pos/routes/public-menu.routes.ts`: GET/PATCH
// /store/profile, POST /store/logo) through the host's API client — the same
// routes a café's «Про заклад у меню» card uses.

import { posRequest } from './hostPlatform';
import type { StoreProfileView } from './contacts';

export function getProfile(): Promise<StoreProfileView> {
  return posRequest<StoreProfileView>('get', '/store/profile');
}

/** A field left out is left alone, `null` clears it; the server answers the profile as saved. */
export function saveProfile(patch: Record<string, string | null>): Promise<StoreProfileView> {
  return posRequest<StoreProfileView>('patch', '/store/profile', patch);
}

/** Only stores the file; it becomes the logo when the form is saved with its address. */
export function uploadLogo(file: File): Promise<{ url: string; filename: string }> {
  const body = new FormData();
  body.append('file', file);
  return posRequest<{ url: string; filename: string }>('post', '/store/logo', body, { timeout: 60000 });
}
