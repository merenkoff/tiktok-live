import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { ALL_MODULES, loginAsOwner, mockPosApi } from './helpers';
import { hasPrivateModule } from './_private';

// `tiktok-live` is an online-only module whose source moves to a private repo
// (POS_OPENCORE.md §5, O-2); run this spec only where that source is present.
test.skip(() => !hasPrivateModule('tiktok-live'), 'tiktok-live: private module (POS_OPENCORE §5)');

/**
 * «Прямий ефір» end to end in the web shell: the REAL signed `tiktok-live`
 * bundle served from a fake CDN, a store that names it in `module_remotes`,
 * and the two backends it talks to mocked here —
 *
 *   POS:  POST /api/pos/live/session-token (the one POS→LIVE bridge),
 *         GET/PUT /api/pos/live/settings, POST …/test-telegram,
 *         GET/PUT /api/pos/live/broadcast-settings (ЕФ8);
 *   LIVE: /api/sessions/{current,start,stop,logs} with the bridged token as a
 *         Bearer, and the log stream over a WebSocket (`?token=` in the URL).
 *
 * What it holds: the desk mints a LIVE token through the bridge and every LIVE
 * call carries it; a broadcast starts and stops; a comment pushed down the
 * socket lands in «Стрічка ефіру» and in the counters; the owner's settings go
 * out as one PUT and the bot token is never echoed back, while «Ефір з кодами»
 * saves on its own, whole; a store with no TikTok
 * account says so in words; and with the CDN down nothing of the module is left.
 */

const CDN = 'https://cdn.e2e.test/tiktok-live';
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist-remotes/tiktok-live');

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.sig': 'text/plain',
};

const LIVE_REMOTE = {
  url: `${CDN}/remote-entry.js`,
  title: 'Прямий ефір',
  routePath: '/live',
  icon: 'Video',
  nav: [{ label: 'Ефір', location: 'cashier-primary', order: 85, icon: 'Video', match: '/live' }],
};

const LIVE_TOKEN = 'live-e2e-token';

type Sent = { method: string; path: string; auth?: string; body?: unknown };

async function serveBuiltRemote(page: Page, { down = false } = {}) {
  await page.route(`${CDN}/**`, async (route) => {
    if (down) return route.fulfill({ status: 404, body: 'not found' });
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    try {
      const body = readFileSync(path.join(DIST, name));
      await route.fulfill({
        body,
        contentType: CONTENT_TYPES[path.extname(name)] ?? 'application/octet-stream',
        headers: { 'access-control-allow-origin': '*' },
      });
    } catch {
      await route.fulfill({ status: 404, body: 'not found' });
    }
  });
}

/**
 * The POS bridge and the LIVE API, one object of state. Registered AFTER
 * `mockPosApi`, whose catch-all would otherwise answer the POS half.
 */
async function mockLive(page: Page, { configured = true } = {}) {
  const sent: Sent[] = [];
  const state = {
    running: false,
    settings: {
      user_id: 7,
      tiktok_username: 'demo_shop',
      telegram_bot_token_set: false,
      telegram_channel_id: null as string | null,
      novaposhta_api_key_set: false,
      novaposhta_merchant_name: null as string | null,
      reservation_timeout_minutes: 30,
    },
    broadcast: {
      hold_minutes: 120,
      night_pause: true,
      waitlist_limit: 10,
      paths: { link: true, reserves: true, bot: true },
      frame_claims: false,
      hoarder_lapses: 0,
    },
  };
  const session = () => ({
    id: 11,
    user_id: 7,
    status: state.running ? 'running' : 'stopped',
    started_at: state.running ? new Date(Date.now() - 65_000).toISOString() : null,
    stopped_at: null,
  });

  await page.route('**/api/pos/live/session-token', (route) => {
    sent.push({ method: 'POST', path: '/live/session-token' });
    if (!configured) return route.fulfill({ status: 409, json: { error: 'live_not_configured' } });
    return route.fulfill({
      json: {
        token: LIVE_TOKEN,
        user: { id: 7, tiktok_username: 'demo_shop' },
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      },
    });
  });
  await page.route('**/api/pos/live/settings', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      sent.push({ method: 'PUT', path: '/live/settings', body });
      if (typeof body.telegram_bot_token === 'string') state.settings.telegram_bot_token_set = true;
      if ('telegram_channel_id' in body) state.settings.telegram_channel_id = (body.telegram_channel_id as string | null) ?? null;
    }
    await route.fulfill({ json: state.settings });
  });
  await page.route('**/api/pos/live/settings/test-telegram', (route) => {
    sent.push({ method: 'POST', path: '/live/settings/test-telegram' });
    return route.fulfill({ json: { ok: true, username: 'demo_shop_bot' } });
  });
  await page.route('**/api/pos/live/broadcast-settings', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      sent.push({ method: 'PUT', path: '/live/broadcast-settings', body });
      state.broadcast = { ...state.broadcast, ...body } as typeof state.broadcast;
    }
    await route.fulfill({ json: state.broadcast });
  });

  // The broadcast desk (ЕФ3): one broadcast, no claims until the socket brings one.
  await page.route('**/api/pos/live/desk', (route) =>
    route.fulfill({
      json: {
        store_id: 1,
        broadcast: state.running
          ? { id: 3, started_at: new Date(Date.now() - 65_000).toISOString(), ended_at: null, end_reason: null, live: true }
          : null,
        settings: { hold_minutes: 120, night_pause: true, waitlist_limit: 10 },
        claims: [],
        // ЕФ6: the storefront is on — «Мої резерви з ефіру» for the TikTok profile.
        links: true,
        reserve_url: 'https://shop.the-live.shop/evelin/live',
        buyers: [],
        orders: [],
      },
    })
  );

  await page.route('**/api/sessions/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': 'authorization, content-type',
          'access-control-allow-methods': 'GET, POST',
        },
      });
    }
    const { pathname } = new URL(req.url());
    const p = pathname.replace(/^.*\/api\/sessions/, '');
    sent.push({ method: req.method(), path: `/sessions${p}`, auth: req.headers()['authorization'] });
    const cors = { 'access-control-allow-origin': '*' };
    if (p === '/current') return route.fulfill({ json: state.running ? session() : null, headers: cors });
    if (p === '/start') {
      state.running = true;
      return route.fulfill({ json: session(), headers: cors });
    }
    if (p === '/stop') {
      state.running = false;
      return route.fulfill({ json: { success: true }, headers: cors });
    }
    if (p === '/logs') return route.fulfill({ json: [], headers: cors });
    return route.fulfill({ status: 404, json: { error: 'not found' }, headers: cors });
  });

  return sent;
}

async function signIn(page: Page, opts: { down?: boolean; configured?: boolean } = {}) {
  await serveBuiltRemote(page, { down: opts.down ?? false });
  await mockPosApi(page, ALL_MODULES, { moduleRemotes: { 'tiktok-live': LIVE_REMOTE } });
  const sent = await mockLive(page, { configured: opts.configured ?? true });
  await loginAsOwner(page);
  // The first login only records the store's module list; it applies on the
  // next boot, same as every other remote.
  await page.reload();
  await page.waitForURL(/\/admin$/);
  return sent;
}

/** A comment arrives a moment after the stream opens, and the claim it made. */
function sendCommentAndClaim(ws: { send: (message: string) => void }) {
  setTimeout(() => {
    ws.send(
      JSON.stringify({
        type: 'log',
        log: {
          id: 1,
          session_id: 11,
          user_id: 7,
          log_type: 'tiktok_comment',
          message: '🎬 Comment from olena_k: A12 98',
          data: { comment: 'A12 98', tiktok_user_id: '7001', handle: 'olena_k', nickname: 'Олена' },
          created_at: new Date().toISOString(),
        },
      })
    );
    ws.send(
      JSON.stringify({
        type: 'liveClaim',
        storeId: 1,
        claim: {
          id: 40,
          broadcast_id: null,
          status: 'held',
          reason: null,
          note: null,
          source: 'comment',
          comment: 'A12 98',
          code: 'A12',
          quantity: 1,
          requested: 1,
          size_text: '98',
          expires_at: null,
          created_at: new Date().toISOString(),
          held_at: new Date().toISOString(),
          closed_at: null,
          online_order_id: null,
          waitlist_position: null,
          buyer: { id: 1, tiktok_user_id: '7001', handle: 'olena_k', nickname: 'Олена' },
          product: { id: 5, name: 'Сукня «Ромашка»' },
          variant: { id: 51, label: 'біла · 98', price_cents: 69000 },
        },
      })
    );
  }, 200);
}

test('the desk: the bridged token on every LIVE call, start, a comment down the socket, stop', async ({ page }) => {
  const socketUrls: string[] = [];
  await page.routeWebSocket('**/api/sessions/logs/stream**', (ws) => {
    socketUrls.push(ws.url());
    sendCommentAndClaim(ws);
  });
  const sent = await signIn(page);

  await page.goto('/live');
  await expect(page.getByRole('heading', { name: 'Прямий ефір' })).toBeVisible();
  await expect(page.getByTestId('session-status')).toContainText('Зупинена');

  await page.getByTestId('session-start').click();
  await expect(page.getByTestId('session-status')).toContainText('Активна');
  await expect(page.getByTestId('session-stop')).toBeVisible();

  // The comment in the chat, and the claim it made on the desk.
  await expect(page.getByTestId('chat-list').getByText('A12 98')).toBeVisible();
  await expect(page.getByTestId('claim-row')).toContainText('@olena_k');
  await expect(page.getByTestId('claim-row')).toContainText('взято');
  await expect(page.getByTestId('desk-totals')).toContainText('Взято 1');
  expect(socketUrls.some((u) => u.includes(`token=${LIVE_TOKEN}`))).toBe(true);

  await page.getByTestId('session-stop').click();
  await expect(page.getByTestId('session-status')).toContainText('Зупинена');

  // One mint through the bridge; every LIVE call carries its token.
  expect(sent.filter((s) => s.path === '/live/session-token').length).toBeGreaterThanOrEqual(1);
  const liveCalls = sent.filter((s) => s.path.startsWith('/sessions'));
  expect(liveCalls.map((s) => s.path)).toEqual(expect.arrayContaining(['/sessions/start', '/sessions/stop']));
  for (const call of liveCalls) expect(call.auth).toBe(`Bearer ${LIVE_TOKEN}`);
});

test('on a phone the desk is one column: the frame, the newest claims large, the chat a tap away', async ({ page }) => {
  await page.routeWebSocket('**/api/sessions/logs/stream**', (ws) => sendCommentAndClaim(ws));
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto('/live');
  await expect(page.getByTestId('live-desk')).toHaveAttribute('data-layout', 'phone');
  await page.getByTestId('session-start').click();
  await expect(page.getByTestId('session-status')).toContainText('Активна');

  const recent = page.getByTestId('desk-recent');
  await expect(recent.getByTestId('claim-row')).toContainText('@olena_k');
  await expect(page.getByTestId('desk-frame')).toBeVisible();
  // The chat waits behind its button; the page does not scroll sideways.
  await expect(page.getByTestId('desk-chat')).toHaveCount(0);
  await page.getByTestId('desk-open-chat').click();
  await expect(page.getByTestId('chat-list').getByText('A12 98')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // «Стоп» asks first.
  await page.getByTestId('session-stop-ask').click();
  await expect(page.getByText(/взяті речі триматимуться ще 2 год/)).toBeVisible();
  await page.getByTestId('session-stop').click();
  await expect(page.getByTestId('session-status')).toContainText('Зупинена');
});

/** A broadcast that ended, with a buyer, a queue and a row the desk must answer (ЕФ4). */
async function mockReview(page: Page) {
  const ended = { id: 2, started_at: '2026-12-02T17:00:00.000Z', ended_at: '2026-12-02T18:10:00.000Z', end_reason: 'stop', live: false };
  const base = {
    reason: null,
    note: null,
    source: 'comment',
    requested: 1,
    held_at: null,
    closed_at: null,
    online_order_id: null,
    broadcast_id: 2,
    created_at: '2026-12-02T17:05:00.000Z',
  };
  const olena = { id: 1, tiktok_user_id: '7001', handle: 'olena_k', nickname: 'Олена' };
  const dress = { id: 5, name: 'Сукня «Ромашка»' };
  const claims = [
    { ...base, id: 41, status: 'held', comment: 'A12 98', code: 'A12', quantity: 1, size_text: '98', expires_at: '2026-12-02T20:10:00.000Z', waitlist_position: null, buyer: olena, product: dress, variant: { id: 51, label: 'біла · 98', price_cents: 69000 } },
    { ...base, id: 42, status: 'waitlist', comment: 'A12 104', code: 'A12', quantity: 1, size_text: '104', expires_at: null, waitlist_position: 1, buyer: { id: 2, tiktok_user_id: '7002', handle: 'mama_ivy', nickname: null }, product: dress, variant: { id: 52, label: 'біла · 104', price_cents: 69000 } },
    { ...base, id: 43, status: 'unmatched', reason: 'unknown_code', comment: 'Z99 98 беру', code: null, quantity: 1, size_text: null, expires_at: null, waitlist_position: null, buyer: { id: 3, tiktok_user_id: '7003', handle: 'vika', nickname: null }, product: null, variant: null },
  ];
  const frame = {
    product: { id: 5, name: 'Сукня «Ромашка»', image_url: null, thumb_url: null },
    code: 'A12',
    filter: { color: 'біла' },
    codes: [{ code: 'A12', filter: { color: 'біла' } }],
    variants: [
      { id: 51, label: 'біла · 98', attributes: { color: 'біла', size: '98' }, price_cents: 69000, compare_at_cents: 89000, stock: 1, free: 0, held: 1, waitlist: 0 },
      { id: 52, label: 'біла · 104', attributes: { color: 'біла', size: '104' }, price_cents: 69000, compare_at_cents: 89000, stock: 2, free: 0, held: 2, waitlist: 1 },
      { id: 53, label: 'біла · 110', attributes: { color: 'біла', size: '110' }, price_cents: 69000, compare_at_cents: 89000, stock: 3, free: 3, held: 0, waitlist: 0 },
    ],
  };
  await page.route('**/api/pos/live/broadcasts', (route) =>
    route.fulfill({ json: { broadcasts: [{ ...ended, claims: 3, buyers: 3, held: 1, held_cents: 69000, waitlist: 1, action: 1 }] } })
  );
  // ЕФ5: the storefront is on — every buyer may get a personal link.
  await page.route('**/api/pos/live/desk?broadcast_id=2', (route) =>
    route.fulfill({
      json: {
        store_id: 1,
        broadcast: ended,
        settings: { hold_minutes: 120, night_pause: true, waitlist_limit: 10 },
        claims,
        links: true,
        buyers: [{ id: 1, link: { made: false, given_at: null, opened_at: null } }],
        orders: [],
      },
    })
  );
  await page.route('**/api/pos/live/buyers/links', async (route) => {
    const body = route.request().postDataJSON() as { buyer_ids: number[]; given: boolean };
    await route.fulfill({
      json: {
        links: body.buyer_ids.map((id) => ({
          buyer_id: id,
          url: `https://shop.the-live.shop/evelin/l/token${id}aaaaaaaaaaaaaaaaaa`,
          given_at: body.given ? new Date().toISOString() : null,
          opened_at: null,
        })),
      },
    });
  });
  await page.route('**/api/pos/live/frame/find?**', (route) =>
    route.fulfill({ json: { items: [{ product_id: 5, name: 'Сукня «Ромашка»', image_url: null, thumb_url: null, codes: ['A12'], match: 'code', code: 'A12' }] } })
  );
  await page.route('**/api/pos/live/frame/5?**', (route) => route.fulfill({ json: frame }));
}

test('after a broadcast: the review by buyers, and the list for the next one with its cards', async ({ page }) => {
  await signIn(page);
  await mockReview(page);

  await page.goto('/live?view=review');
  const buyers = page.getByTestId('review-buyers');
  await expect(buyers.getByTestId('review-buyer').first()).toContainText('@olena_k');
  await expect(buyers.getByTestId('review-buyer-sum').first()).toContainText('690');
  await expect(page.getByTestId('review-actions').getByTestId('claim-row')).toContainText('@vika');
  await expect(page.getByTestId('review-waitlist')).toContainText('@mama_ivy');
  // ЕФ5: the buyer's link, sent with the message, and the list «Посилання всім».
  const olena = buyers.getByTestId('review-buyer').first();
  await expect(olena.getByTestId('review-link-state')).toContainText('Посилання ще не надіслано');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await olena.getByTestId('review-copy').click();
  await expect(olena.getByTestId('review-link-state')).toContainText('Посилання надіслано');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('/evelin/l/token1');
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/review-laptop.png`, fullPage: true });
  await page.getByTestId('review-links-all').click();
  await expect(page.getByTestId('review-link-row')).toHaveCount(1);
  await expect(page.getByTestId('review-link-row').getByTestId('review-copy')).toContainText('Скопіювати нагадування');
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/review-links-laptop.png`, fullPage: true });

  await page.getByRole('tab', { name: 'Підготовка' }).click();
  await expect(page).toHaveURL(/view=prep/);
  // ЕФ6: the one address for the shop's TikTok profile, copied in one tap.
  await expect(page.getByTestId('prep-reserve-url')).toHaveText('https://shop.the-live.shop/evelin/live');
  await page.getByTestId('prep-reserve-copy').click();
  await expect(page.getByTestId('prep-reserve-copy')).toHaveText('Скопійовано');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://shop.the-live.shop/evelin/live');
  const search = page.getByTestId('prep-search');
  await search.getByTestId('product-search-input').fill('A12');
  await search.getByRole('button', { name: 'Додати' }).click();
  await search.getByRole('button', { name: 'A12' }).click();
  await expect(page.getByTestId('prep-row')).toContainText('Частини розмірів уже немає');
  await expect(page.locator('.act-print-area')).toContainText('A12');
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/prep-laptop.png`, fullPage: true });

  await page.getByTestId('prep-show').click();
  await expect(page.getByTestId('frame-prepared').getByRole('button', { name: 'A12' })).toHaveAttribute('aria-pressed', 'true');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/live?view=review');
  await expect(page.getByTestId('live-desk')).toHaveAttribute('data-layout', 'phone');
  await expect(page.getByTestId('review-buyer').first()).toContainText('@olena_k');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.E2E_SHOTS) {
    await page.waitForTimeout(600); // the page's fade-in
    await page.screenshot({ path: `${process.env.E2E_SHOTS}/review-phone.png`, fullPage: true });
  }
});

test('the owner’s settings go out as one PUT, and the bot token is never echoed', async ({ page }) => {
  const sent = await signIn(page);

  await page.getByRole('link', { name: 'Прямий ефір' }).first().click();
  await page.waitForURL(/\/admin\/live$/);
  await expect(page.getByText('@demo_shop')).toBeVisible();

  await page.getByLabel(/Токен бота/).fill('123456:ABC-DEF');
  await page.getByRole('button', { name: 'Зберегти', exact: true }).click();

  await expect
    .poll(() => sent.find((s) => s.path === '/live/settings' && s.method === 'PUT')?.body)
    .toMatchObject({ telegram_bot_token: '123456:ABC-DEF' });
  expect(sent.find((s) => s.path === '/live/settings')?.body).not.toHaveProperty('telegram_channel_id');
  await expect(page.getByText('Збережено. Введіть новий, щоб замінити — порожнє поле лишає поточний.')).toBeVisible();
  await expect(page.getByLabel(/Токен бота/)).toHaveValue('');

  await page.getByRole('button', { name: 'Перевірити зʼєднання' }).click();
  await expect(page.getByText('Бот працює — @demo_shop_bot')).toBeVisible();

  // «Ефір з кодами»: its own button, the whole settings, nothing of Telegram.
  const section = page.getByTestId('broadcast-settings');
  await section.getByTestId('hold-minutes').selectOption('240');
  await section.getByTestId('frame-claims').click();
  await section.getByRole('button', { name: 'Зберегти налаштування ефіру' }).click();
  await expect
    .poll(() => sent.find((s) => s.path === '/live/broadcast-settings')?.body)
    .toMatchObject({ hold_minutes: 240, frame_claims: true, paths: { link: true, reserves: true, bot: true } });
  expect(sent.filter((s) => s.path === '/live/settings')).toHaveLength(1);
  await expect(section.getByText(/^Збережено/)).toBeVisible();
});

test('a store with no TikTok account is told so, in words', async ({ page }) => {
  await signIn(page, { configured: false });
  await page.goto('/live');
  await expect(page.getByText('Магазин не під’єднано до TikTok LIVE')).toBeVisible();
});

test('with the module CDN down nothing of the module is left behind', async ({ page }) => {
  await signIn(page, { down: true });
  await expect(page.getByRole('link', { name: 'Прямий ефір' })).toHaveCount(0);
  await page.goto('/register');
  await expect(page.getByRole('link', { name: 'Ефір' })).toHaveCount(0);
});

/**
 * The desk as the site shows it (`site/src/assets/screenshots/live-*.png`):
 * runs only with `E2E_SHOTS=<dir>`, a few comments and the claims they made,
 * the dress in the frame — on a laptop and on a phone.
 */
test('screenshots of the desk for the site', async ({ page }) => {
  test.skip(!process.env.E2E_SHOTS, 'only for the site’s screenshots');
  const now = Date.now();
  const at = (s: number) => new Date(now - s * 1000).toISOString();
  const dress = { id: 5, name: 'Сукня «Ромашка»' };
  const claimBase = {
    broadcast_id: 3,
    reason: null,
    note: null,
    source: 'comment',
    quantity: 1,
    requested: 1,
    expires_at: null,
    closed_at: null,
    online_order_id: null,
    waitlist_position: null,
    product: dress,
  };
  const people = [
    { id: 1, tiktok_user_id: '7001', handle: 'olena_k', nickname: 'Олена', comment: 'A12 98', claim: { status: 'held', code: 'A12', size_text: '98', variant: { id: 51, label: 'біла · 98', price_cents: 69000 } } },
    { id: 2, tiktok_user_id: '7002', handle: 'mama_ivy', nickname: 'Іва', comment: 'A12 104 беру', claim: { status: 'held', code: 'A12', size_text: '104', variant: { id: 52, label: 'біла · 104', price_cents: 69000 } } },
    { id: 4, tiktok_user_id: '7004', handle: 'natali.m', nickname: 'Наталі', comment: 'яка тканина?', claim: null },
    { id: 3, tiktok_user_id: '7003', handle: 'vika_ua', nickname: 'Віка', comment: 'A12 98', claim: { status: 'waitlist', code: 'A12', size_text: '98', waitlist_position: 1, variant: { id: 51, label: 'біла · 98', price_cents: 69000 } } },
    { id: 5, tiktok_user_id: '7005', handle: 'oksana_l', nickname: 'Оксана', comment: 'а12', claim: { status: 'needs_size', code: 'A12', size_text: null, variant: null } },
  ];
  await page.routeWebSocket('**/api/sessions/logs/stream**', (ws) => {
    setTimeout(() => {
      people.forEach((p, i) => {
        ws.send(
          JSON.stringify({
            type: 'log',
            log: {
              id: i + 1,
              session_id: 11,
              user_id: 7,
              log_type: 'tiktok_comment',
              message: `🎬 Comment from ${p.handle}: ${p.comment}`,
              data: { comment: p.comment, tiktok_user_id: p.tiktok_user_id, handle: p.handle, nickname: p.nickname },
              created_at: at(60 - i * 9),
            },
          })
        );
        if (!p.claim) return;
        ws.send(
          JSON.stringify({
            type: 'liveClaim',
            storeId: 1,
            claim: {
              ...claimBase,
              ...p.claim,
              id: 60 + i,
              comment: p.comment,
              created_at: at(60 - i * 9),
              held_at: p.claim.status === 'held' ? at(60 - i * 9) : null,
              buyer: { id: p.id, tiktok_user_id: p.tiktok_user_id, handle: p.handle, nickname: p.nickname },
            },
          })
        );
      });
    }, 200);
  });
  await signIn(page);
  await mockReview(page);
  await page.setViewportSize({ width: 1440, height: 960 });

  await page.goto('/live');
  await page.getByTestId('session-start').click();
  await expect(page.getByTestId('session-status')).toContainText('Активна');
  await page.getByTestId('frame-search').fill('A12');
  await page.getByRole('button', { name: 'У кадр' }).click();
  const result = page.getByTestId('frame-results').getByRole('button', { name: /Ромашка/ });
  if (await result.isVisible().catch(() => false)) await result.click();
  await expect(page.getByTestId('frame-name')).toContainText('Ромашка');
  await expect(page.getByTestId('claim-row')).toHaveCount(4);
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.querySelectorAll("*").forEach((el) => { if (el.scrollTop) el.scrollTop = 0; }));
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.E2E_SHOTS}/live-desk-laptop.png` });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('live-desk')).toHaveAttribute('data-layout', 'phone');
  await page.evaluate(() => document.querySelectorAll("*").forEach((el) => { if (el.scrollTop) el.scrollTop = 0; }));
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.E2E_SHOTS}/live-desk-phone.png` });
});
