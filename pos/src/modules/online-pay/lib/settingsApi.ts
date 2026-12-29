// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The three calls of the page (src/pos/routes/online-pay.routes.ts): read,
// save what changed, prove the stored keys against the acquirer.

import { posRequest } from './hostPlatform';
import type { AcquiringPatch, AcquiringView } from './types';

export const SETTINGS_PATH = '/online-pay/settings';

export function getSettings(): Promise<AcquiringView> {
  return posRequest<AcquiringView>('get', SETTINGS_PATH);
}

export function saveSettings(patch: AcquiringPatch): Promise<AcquiringView> {
  return posRequest<AcquiringView>('patch', SETTINGS_PATH, patch);
}

export function checkKeys(): Promise<AcquiringView> {
  return posRequest<AcquiringView>('post', `${SETTINGS_PATH}/check`, {});
}
