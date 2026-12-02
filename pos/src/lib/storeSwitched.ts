// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * Fired on `window` when the server refuses a request because this tab started
 * with another store than the device's session is in now (409
 * `store_switched`, TechDocs/POS_STORE_GROUPS.md СК2) — the owner switched
 * store, or signed in to another one, in a different tab. `services/api.ts`
 * fires it and `StoreSwitchedBanner` says so. A dependency-free leaf, so the
 * host never has to import the api singleton's file to name it.
 */
export const STORE_SWITCHED_EVENT = 'pos:store-switched';
