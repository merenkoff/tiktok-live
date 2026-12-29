// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/providers/index.ts — the card acquirers compiled into the
// app (track ОП, TechDocs/POS_ONLINE_PAYMENT.md §4.1). The registry of
// `fiscal/providers/index.ts`, with the same test seam.

import { AcquiringError } from '../errors.js';
import type { AcquiringProvider, AcquiringProviderId } from '../types.js';
import { liqpayProvider } from './liqpay/index.js';
import { monoProvider } from './mono/index.js';

const BUILT_IN: AcquiringProvider[] = [liqpayProvider, monoProvider];

const providers = new Map<AcquiringProviderId, AcquiringProvider>();

function seed(): void {
  providers.clear();
  for (const provider of BUILT_IN) providers.set(provider.id, provider);
}
seed();

/** The adapter for `id`; `not_configured` when there is none — a store must not «pay» through nothing. */
export function getAcquiringProvider(id: AcquiringProviderId): AcquiringProvider {
  const provider = providers.get(id);
  if (!provider) throw new AcquiringError(`No acquiring adapter for "${id}"`, 'not_configured');
  return provider;
}

/** Install or replace an adapter. Used by tests. */
export function registerAcquiringProvider(provider: AcquiringProvider): void {
  providers.set(provider.id, provider);
}

/** Restore the built-in set. Tests call this in `afterEach`. */
export function resetAcquiringProviders(): void {
  seed();
}
