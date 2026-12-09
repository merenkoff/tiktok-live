// The storefront's static files with a fingerprint in the name (track ПШ,
// ПШ1-А). Built once at boot from `public/`: the base stylesheet and script,
// and everything a store's own template ships under `public/t/<id>/` (its
// styles, scripts, fonts, pictures). A file is served as
// `/assets/<path>.<hash8>.<ext>` and cached for a year — a new build is a new
// name, so a page never meets a stylesheet older than itself.
//
// Only the paths in the manifest are served: what a request names is looked up,
// never joined onto a directory, so `..` reaches nothing. The plain
// `/assets/shop.css` and `/assets/shop.js` keep answering (an hour's cache) for
// pages that some cache still holds from before the fingerprints.
//
// A stylesheet names its fonts and pictures by relative paths
// (`url("fonts/serif.woff2")`): those are rewritten to the files' fingerprinted
// addresses before the stylesheet itself is hashed, so a new font is a new
// stylesheet name too.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, posix } from 'node:path';

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

/** The base files, served under their plain names too. */
const LEGACY = ['shop.css', 'shop.js'] as const;

export interface Asset {
  /** The path under `public/`: `shop.css`, `t/evelin/evelin.css`. */
  path: string;
  /** The fingerprinted path pages link to: `shop.3f2a1b9c.css`. */
  hashed: string;
  type: string;
  body: Buffer;
}

export interface AssetManifest {
  /** The address a page links to for a file under `public/`; throws for a file the manifest lacks. */
  url(path: string): string;
  /** What a request under `/assets/` names, or null: the file and whether its name is fingerprinted. */
  lookup(requested: string): { asset: Asset; immutable: boolean } | null;
  /** Every fingerprinted address — for the contract test. */
  urls(): string[];
}

function hashedName(path: string, body: Buffer): string {
  const ext = extname(path);
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 8);
  return `${path.slice(0, path.length - ext.length)}.${hash}${ext}`;
}

/** Every file under `dir`, as paths relative to `base`, with `/` separators. */
function walk(base: string, dir: string, out: string[]): void {
  for (const name of readdirSync(join(base, dir)).sort()) {
    if (name.startsWith('.')) continue;
    const rel = dir ? `${dir}/${name}` : name;
    if (statSync(join(base, rel)).isDirectory()) walk(base, rel, out);
    else out.push(rel);
  }
}

export function buildManifest(publicDir: string): AssetManifest {
  const paths: string[] = [...LEGACY];
  try {
    walk(publicDir, 't', paths);
  } catch {
    // No template ships files yet: `public/t/` does not exist.
  }
  const byPath = new Map<string, Asset>();
  const byRequest = new Map<string, { asset: Asset; immutable: boolean }>();
  const add = (path: string, body: Buffer) => {
    const asset: Asset = { path, hashed: hashedName(path, body), type: TYPES[extname(path)]!, body };
    byPath.set(path, asset);
    byRequest.set(asset.hashed, { asset, immutable: true });
  };
  const served = paths.filter((path) => TYPES[extname(path)]);
  // Everything but the stylesheets first: a stylesheet's `url()` needs their fingerprints.
  for (const path of served.filter((p) => extname(p) !== '.css')) add(path, readFileSync(join(publicDir, path)));
  for (const path of served.filter((p) => extname(p) === '.css')) {
    const dir = posix.dirname(path);
    const css = readFileSync(join(publicDir, path), 'utf8').replace(
      /url\(\s*(["']?)([^"')]+)\1\s*\)/g,
      (whole, quote: string, ref: string) => {
        if (/^(?:[a-z]+:|\/|#)/i.test(ref)) return whole;
        const target = byPath.get(posix.normalize(posix.join(dir, ref)));
        return target ? `url(${quote}/assets/${target.hashed}${quote})` : whole;
      }
    );
    add(path, Buffer.from(css, 'utf8'));
  }
  for (const path of LEGACY) {
    const asset = byPath.get(path);
    if (asset) byRequest.set(path, { asset, immutable: false });
  }
  return {
    url(path) {
      const asset = byPath.get(path);
      if (!asset) throw new Error(`storefront: no asset ${path} under public/`);
      return `/assets/${asset.hashed}`;
    },
    lookup(requested) {
      return byRequest.get(requested) ?? null;
    },
    urls() {
      return [...byPath.values()].map((a) => `/assets/${a.hashed}`);
    },
  };
}
