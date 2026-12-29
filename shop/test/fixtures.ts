// A fake POS storefront API: answers by path, records every request.

import type { TemplateRegistry } from '../src/templates/types.js';
import type { Shop, ShopCard, ShopProduct } from '../src/types.js';

/**
 * No store has a template of its own. The fixtures' store is `evelin`, which
 * draws with its own template in the real registry (track ПШ) — a test of the
 * BASE pages passes this one, a test of that template passes none.
 */
export const NO_TEMPLATES: TemplateRegistry = { byStore: {}, looks: {} };

export const SHOP: Shop = {
  code: 'evelin',
  name: 'Evelin <kids>',
  currency: 'UAH',
  logo_url: '/pos-uploads/logo.png',
  phone: '+380 67 123 45 67',
  email: 'shop@example.test',
  address: 'м. Малин, вул. Соборна, 1',
  instagram: 'evelin.kids',
  facebook: null,
  tiktok: null,
  texts: { delivery: 'Відправляємо щодня.\nКрім неділі.', returns: 'Обмін 14 днів.' },
  delivery_methods: ['np_warehouse', 'np_postomat', 'pickup'],
  payment_methods: ['cod_np', 'iban_bank'],
  hold_hours: 24,
  categories: [
    { id: 1, parent_id: null, name: 'Дівчаткам' },
    { id: 2, parent_id: 1, name: 'Сукні' },
  ],
};

/** Card payment on the site through plata by mono, as the API offers it to every buyer (ОП5-А). */
export const CARD: ShopCard = { provider: 'mono', testing: false, hold_minutes: 30, child_cards: false, old_packet: false };

export const DRESS: ShopProduct = {
  id: 7,
  name: 'Сукня «Ромашка» <script>alert(1)</script>',
  description: 'Бавовна.\n\nПрати при 30°.',
  image_url: '/pos-uploads/dress.jpg',
  thumb_url: '/pos-uploads/dress.t.webp',
  // An upright phone photo with its copies (ПШ1-В).
  image: {
    url: '/pos-uploads/dress.jpg',
    width: 3024,
    height: 4032,
    sizes: [
      { url: '/pos-uploads/dress.s480.webp', width: 360 },
      { url: '/pos-uploads/dress.s960.webp', width: 720 },
      { url: '/pos-uploads/dress.s1600.webp', width: 1200 },
    ],
  },
  tag_ids: [2],
  price_from_cents: 69000,
  available: true,
  variants: [
    { id: 70, label: 'біла · 98-104', color: 'біла', size: '98-104', size_hint: '2–4 роки', price_cents: 69000, compare_at_cents: 89000, available: true },
    { id: 71, label: 'біла · 110', color: 'біла', size: '110', size_hint: '4–5 років', price_cents: 69000, compare_at_cents: 89000, available: false },
  ],
};

export const SOLD_OUT: ShopProduct = {
  ...DRESS,
  id: 8,
  name: 'Футболка',
  description: null,
  // Its own photo: the API builds `image` from `image_url`, so the two always name one file.
  image_url: '/pos-uploads/tee.jpg',
  thumb_url: '/pos-uploads/tee.t.webp',
  // A photo wider than tall: shown whole in an upright frame (ПШ-Д33).
  image: {
    url: '/pos-uploads/tee.jpg',
    width: 1600,
    height: 1200,
    sizes: [
      { url: '/pos-uploads/tee.s480.webp', width: 480 },
      { url: '/pos-uploads/tee.s960.webp', width: 960 },
      { url: '/pos-uploads/tee.jpg', width: 1600 },
    ],
  },
  tag_ids: [],
  available: false,
  variants: [{ ...DRESS.variants[1], id: 80, compare_at_cents: null }],
};

export interface Call {
  url: string;
  method: string;
  body: string | null;
  /** The owner's test link as the API was shown it (ОП-Д18), when it was. */
  payTest?: string;
}

export function fakeApi(overrides: Record<string, { status: number; body: unknown } | (() => never)> = {}) {
  const calls: Call[] = [];
  const answers: Record<string, { status: number; body: unknown } | (() => never)> = {
    '/api/pos/public/shop/evelin': { status: 200, body: SHOP },
    '/api/pos/public/shop/evelin/catalog': { status: 200, body: { products: [DRESS, SOLD_OUT], page: 1, pages: 1, total: 2 } },
    '/api/pos/public/shop/evelin/products/7': { status: 200, body: DRESS },
    '/api/pos/public/shop/evelin/products/8': { status: 200, body: SOLD_OUT },
    ...overrides,
  };
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const payTest = new Headers(init?.headers).get('x-shop-pay-test');
    calls.push({
      url: url.pathname + url.search,
      method: init?.method ?? 'GET',
      body: (init?.body as string) ?? null,
      ...(payTest ? { payTest } : {}),
    });
    // `<path>#test` — what the API answers to the owner's test link alone.
    const answer = (payTest ? answers[`${url.pathname}#test`] : undefined) ?? answers[url.pathname + url.search] ?? answers[url.pathname];
    if (typeof answer === 'function') answer();
    const found = (answer as { status: number; body: unknown } | undefined) ?? { status: 404, body: { error: 'Магазин не знайдено' } };
    return new Response(JSON.stringify(found.body), { status: found.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}
