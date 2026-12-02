// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The module's one call, through the host's client so the token, the base URL
// and the store the tab started with (`X-POS-Store`) stay the host's business.

import { api } from '@pos/platform';
import type { GroupSummary } from './types';

/** A window of dates; none — each store's own today, on its own calendar. */
export interface SummaryWindow {
  from?: string;
  to?: string;
}

export function summaryPath(window: SummaryWindow = {}): string {
  const query = new URLSearchParams();
  if (window.from) query.set('from', window.from);
  if (window.to) query.set('to', window.to);
  const text = query.toString();
  return `/store-group/summary${text ? `?${text}` : ''}`;
}

/**
 * `api.posRequest`, called as a METHOD: it reaches its axios client through
 * `this`, and a detached call fails inside the host before any request leaves.
 */
export function fetchGroupSummary(window: SummaryWindow = {}): Promise<GroupSummary> {
  return api.posRequest<GroupSummary>('get', summaryPath(window));
}
