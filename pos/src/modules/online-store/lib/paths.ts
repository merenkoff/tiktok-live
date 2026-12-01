// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Where the module's pages live and where the storefront will.

export type OrdersFrame = 'till' | 'admin';

/** Where the frame's links start: the till's rail or the owner's cabinet. */
export function framedBase(frame: OrdersFrame): string {
  return frame === 'admin' ? '/admin/online-orders' : '/online-orders';
}

/** The storefront's address on our domain (Д14). Not served until the storefront app ships (ІМ4). */
export function storefrontUrl(code: string): string {
  return `https://shop.the-live.shop/${code}`;
}
