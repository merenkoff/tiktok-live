// The storefront's settings — infrastructure only, from the environment.
//
//   SHOP_API_BASE     the POS API the storefront reads (default production).
//   SHOP_PUBLIC_BASE  the address buyers see, for canonical links, the
//                     sitemap and Open Graph (default shop.the-live.shop).
//   PORT              where to listen (Railway sets it).

export interface ShopConfig {
  apiBase: string;
  publicBase: string;
  port: number;
}

function trimSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ShopConfig {
  return {
    apiBase: trimSlash(env.SHOP_API_BASE || 'https://the-live.shop'),
    publicBase: trimSlash(env.SHOP_PUBLIC_BASE || 'https://shop.the-live.shop'),
    port: Number(env.PORT) || 3010,
  };
}
