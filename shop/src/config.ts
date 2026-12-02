// The storefront's settings — infrastructure only, from the environment.
//
//   SHOP_API_BASE      the POS API the storefront reads (default production).
//   SHOP_PUBLIC_BASE   the address buyers see, for canonical links, the
//                      sitemap and Open Graph (default shop.the-live.shop).
//   SHOP_SHARED_HOSTS  more hosts that serve every store by path, comma
//                      separated (the public base's host always does).
//   PORT               where to listen (Railway sets it).
//
// Any other host is a store's own domain (ІМ6): the API says whose.

export interface ShopConfig {
  apiBase: string;
  publicBase: string;
  port: number;
  /** Hosts that serve every store by path, besides the public base's own. */
  sharedHosts?: string[];
}

function trimSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ShopConfig {
  return {
    apiBase: trimSlash(env.SHOP_API_BASE || 'https://the-live.shop'),
    publicBase: trimSlash(env.SHOP_PUBLIC_BASE || 'https://shop.the-live.shop'),
    port: Number(env.PORT) || 3010,
    sharedHosts: (env.SHOP_SHARED_HOSTS ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  };
}

/** A Host header down to the host: lower case, no port. Empty for anything odd. */
export function hostOf(header: string | undefined): string {
  const host = String(header ?? '').trim().toLowerCase().replace(/:\d{1,5}$/, '').replace(/\.$/, '');
  return /^[a-z0-9.-]{1,253}$/.test(host) ? host : '';
}

/**
 * Whether a host serves every store by path (`/<code>/…`): the public base's
 * host, the ones named in `SHOP_SHARED_HOSTS`, Railway's own address and a
 * developer's machine. An empty or odd host is shared too — it names no store.
 */
export function isSharedHost(config: ShopConfig, host: string): boolean {
  if (!host) return true;
  let base = '';
  try {
    base = new URL(config.publicBase).hostname.toLowerCase();
  } catch {
    base = '';
  }
  return (
    host === base ||
    (config.sharedHosts ?? []).includes(host) ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.up.railway.app')
  );
}
