// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.live-bot.test.ts — path (б) of the broadcast desk (track
// ЕФ, phase ЕФ7, TechDocs/POS_LIVE_DESK.md §17): the shop's Telegram bot.
//
// What these tests hold:
//   - the bot answers a nick with ЕФ6's code, only while a broadcast is on, and
//     never takes an order itself (the old name → phone → city flow is gone);
//   - the code written from that nick ties the CHAT to the buyer, keeps the
//     buyer's phone as it was, and one chat follows one buyer of a store;
//   - from then on the bot writes by itself, once each: «Готово» with what
//     holds and the cart link, «тримаємо» for what holds after it (a burst as
//     one message), «річ звільнилась» for a promoted queue entry, the summary
//     when the broadcast ends and a reminder before the hold runs out — never
//     in the store's night;
//   - a chat that blocked the bot is untied, a failed send is tried again, a
//     store with no bot sends nothing, «/stop» ends it all.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import { cancelClaim, endBroadcast, invalidateLiveCodes, openBroadcast, recordComment } from '../pos/live-desk.service.js';
import {
  holdLineText,
  noticeText,
  setLiveBotSenderForTests,
  setLiveBotTokenForTests,
  sweepLiveBot,
  trackingUrl,
  untilText,
  type HoldLine,
} from '../pos/live-bot.service.js';
import { putAsideForBuyer } from '../pos/live-till-cart.service.js';
import { resetLiveVerifyLimitsForTests, verifyFromComment } from '../pos/live-verify.service.js';
import { replyTo } from '../telegram/live-bot.dialog.js';
import { TelegramInstance } from '../telegram/telegram.instance.js';
import { setStoreBotToken } from '../pos/live-bot-token.js';
import { generateSecretsKey } from '../pos/core/secrets.js';
import { applyPosMigrations, createTestStore, dropTestStore, hasDb, seedProduct, type TestStore } from './helpers/pos-fixtures.js';

const line = (over: Partial<HoldLine> = {}): HoldLine => ({
  claim_id: 1,
  name: 'Сукня',
  label: '98 · біла',
  quantity: 1,
  price_cents: 69000,
  expires_at: null,
  promoted: false,
  ...over,
});

describe('the bot\'s words (ЕФ7)', () => {
  const now = new Date('2026-12-08T15:00:00Z'); // 17:00 in Kyiv

  it('writes a hold, a time and a message for each kind', () => {
    expect(holdLineText(line())).toBe('• Сукня · 98 · біла — 690 ₴');
    expect(holdLineText(line({ quantity: 2 }))).toBe('• Сукня · 98 · біла × 2 — 1\u00a0380 ₴');
    expect(untilText(new Date('2026-12-08T18:40:00Z'), 'Europe/Kyiv', now)).toBe('20:40');
    expect(untilText(new Date('2026-12-09T08:00:00Z'), 'Europe/Kyiv', now)).toBe('10:00, 09.12');

    const url = 'https://shop.example/evelin/l/abc';
    const base = { handle: 'mama_ivy', url, timezone: 'Europe/Kyiv', now };
    const linked = noticeText({ ...base, kind: 'linked', holds: [line()] })!;
    expect(linked).toContain('Готово, @mama_ivy!');
    expect(linked).toContain('• Сукня · 98 · біла — 690 ₴');
    expect(linked).toContain(`Ваш кошик: ${url}`);
    expect(noticeText({ ...base, kind: 'linked', holds: [] })).toContain('Поки що нічого не тримаємо');

    expect(noticeText({ ...base, kind: 'held', holds: [line()], subject: [] })).toBeNull();
    expect(noticeText({ ...base, kind: 'held', holds: [line()], subject: [line()] })).toMatch(/^Тримаємо для вас:/);
    const end = new Date('2026-12-08T18:40:00Z');
    const freed = noticeText({ ...base, kind: 'held', holds: [], subject: [line({ promoted: true, expires_at: end })] })!;
    expect(freed).toMatch(/^Річ звільнилась/);
    expect(freed).toContain(`Оформіть до 20:40: ${url}`);

    expect(noticeText({ ...base, kind: 'ended', holds: [] })).toBeNull();
    expect(noticeText({ ...base, kind: 'ended', holds: [line({ expires_at: end })] })).toMatch(/^Ефір закінчився\. Тримаємо для вас до 20:40:/);
    expect(noticeText({ ...base, kind: 'reminder', holds: [line()] })).toBeNull();
    expect(noticeText({ ...base, kind: 'reminder', holds: [line({ expires_at: end })] })).toMatch(/^Нагадуємо: бронь діє до 20:40/);
    expect(noticeText({ ...base, kind: 'mismatch', code: '4821', holds: [] })).toMatch(/^Код 4821 написали/);
    // The storefront is off: no link, the seller helps.
    expect(noticeText({ ...base, url: null, kind: 'linked', holds: [] })).toContain('Оформити замовлення допоможе продавчиня.');
  });

  it('says each hold with its own end, and reminds only of what runs out', () => {
    const url = 'https://shop.example/evelin/l/abc';
    const base = { handle: 'mama_ivy', url, timezone: 'Europe/Kyiv', now };
    const soon = line({ claim_id: 1, expires_at: new Date('2026-12-08T18:40:00Z') });
    const live = line({ claim_id: 2, name: 'Пальто', label: '110 · сіре', price_cents: 150000, expires_at: null });
    // Two ends: none in the heading, each line its own.
    const linked = noticeText({ ...base, kind: 'linked', holds: [soon, live] })!;
    expect(linked).toContain('Тримаємо для вас:\n');
    expect(linked).toContain('• Сукня · 98 · біла — 690 ₴ (до 20:40)');
    expect(linked).toContain('• Пальто · 110 · сіре — 1 500 ₴ (поки йде ефір)');
    const ended = noticeText({ ...base, kind: 'ended', holds: [soon, live] })!;
    expect(ended).toMatch(/^Ефір закінчився\. Тримаємо для вас:\n/);
    // The coat goes nowhere at 20:40: the reminder leaves it out.
    const reminder = noticeText({ ...base, kind: 'reminder', holds: [soon, live] })!;
    expect(reminder).toMatch(/^Нагадуємо: бронь діє до 20:40, потім річ повернеться в продаж\.\n• Сукня/);
    expect(reminder).not.toContain('Пальто');
    expect(noticeText({ ...base, kind: 'reminder', holds: [live] })).toBeNull();
    // An explicit subject is what the reminder lists.
    const later = line({ claim_id: 3, name: 'Шапка', label: '', expires_at: new Date('2026-12-08T20:00:00Z') });
    const only = noticeText({ ...base, kind: 'reminder', holds: [soon, later], subject: [soon] })!;
    expect(only).toContain('Сукня');
    expect(only).not.toContain('Шапка');
  });
});

describe('the bot\'s polling (ЕФ7)', () => {
  it('stops a bot whose «Стоп» came while it was still connecting', async () => {
    const instance = new TelegramInstance('1:test', { current: async () => null, all: async () => [] });
    let polls = 0;
    let open = 0;
    // Telegram, as the bot sees it: getMe at once, deleteWebhook slowly, a long
    // poll that ends only when aborted.
    const telegram = (instance as unknown as { bot: { telegram: { callApi: unknown } } }).bot.telegram;
    telegram.callApi = async (method: string, _payload: unknown, opts?: { signal?: AbortSignal }) => {
      if (method === 'getMe') return { id: 1, is_bot: true, first_name: 'Shop', username: 'shop_bot' };
      if (method === 'deleteWebhook') {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return true;
      }
      if (method === 'getUpdates' && opts?.signal) {
        polls += 1;
        open += 1;
        return new Promise((_resolve, reject) => {
          opts.signal!.addEventListener('abort', () => {
            open -= 1;
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        });
      }
      return [];
    };
    await instance.start();
    // «Стоп» before deleteWebhook has answered: telegraf has nothing to stop yet.
    await instance.stop();
    const settled = await Promise.race([
      instance.whenStopped().then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000)),
    ]);
    expect(settled).toBe(true);
    expect(polls).toBeLessThanOrEqual(1);
    expect(open).toBe(0);
  });
});

describe.skipIf(!hasDb)('the broadcast\'s Telegram bot (ЕФ7)', () => {
  let store: TestStore;
  let other: TestStore;
  const sent: Array<{ chatId: string; text: string; token: string }> = [];
  let failWith: unknown = null;
  let tokenOn = true;

  const LIVE = { 'tiktok-live': { url: 'https://example.test/live.js' }, 'online-store': { url: 'https://example.test/shop.js' } };
  const MAMA = { tiktok_user_id: '7101', handle: 'mama_ivy', nickname: 'Мама Іра' };
  const OLHA = { tiktok_user_id: '7102', handle: 'olha_k', nickname: 'Оля' };
  const CHAT = 5550001;
  const CHAT2 = 5550002;
  const awaiting = new Set<number>();

  const say = (text: string, chatId = CHAT, storeId: number | null = store.storeId) =>
    replyTo({ storeId, chatId, text }, awaiting);

  async function tie(buyer = MAMA, chatId = CHAT): Promise<void> {
    const answer = (await say(buyer.handle, chatId))!;
    const code = /\n\n(\d{4})\n\n/.exec(answer)![1]!;
    expect(await verifyFromComment({ storeId: store.storeId, buyer, comment: code })).toBe(true);
  }

  let previousKey: string | undefined;

  beforeAll(async () => {
    previousKey = process.env.POS_SECRETS_KEY;
    process.env.POS_SECRETS_KEY = generateSecretsKey();
    await applyPosMigrations();
    store = await createTestStore('efb');
    other = await createTestStore('efbo');
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = ANY($1::bigint[])`, [
      [store.storeId, other.storeId],
      JSON.stringify(LIVE),
    ]);
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, delivery_methods)
       VALUES ($1, TRUE, ARRAY['cod_np'], ARRAY['np_warehouse'])`,
      [store.storeId]
    );
    // No night pause: the tests run at any hour.
    await pool.query(`INSERT INTO pos_live_settings (store_id, night_pause) VALUES ($1, FALSE)`, [store.storeId]);
    const dress = await seedProduct(store.storeId, { name: 'Сукня', priceCents: 69000, attributes: { color: 'біла', size: '98' }, quantity: 3 });
    const coat = await seedProduct(store.storeId, { name: 'Пальто', priceCents: 150000, attributes: { color: 'сіре', size: '110' }, quantity: 1 });
    await pool.query(
      `INSERT INTO pos_sale_codes (store_id, product_id, code, filter) VALUES ($1, $2, 'A12', '{}'::jsonb), ($1, $3, 'K7', '{}'::jsonb)`,
      [store.storeId, dress.productId, coat.productId]
    );
    invalidateLiveCodes(store.storeId);
    setLiveBotSenderForTests(async (token, chatId, text) => {
      if (failWith) throw failWith;
      sent.push({ chatId, text, token });
    });
    setLiveBotTokenForTests(async () => (tokenOn ? '123:token' : null));
  }, 120000);

  beforeEach(async () => {
    resetLiveVerifyLimitsForTests();
    sent.length = 0;
    failWith = null;
    tokenOn = true;
    awaiting.clear();
    for (const s of [store, other]) {
      for (const table of ['pos_live_bot_notices', 'pos_live_verifications', 'pos_live_claims', 'pos_live_broadcasts', 'pos_live_buyers']) {
        await pool.query(`DELETE FROM ${table} WHERE store_id = $1`, [s.storeId]);
      }
    }
  });

  afterAll(async () => {
    if (previousKey === undefined) delete process.env.POS_SECRETS_KEY;
    else process.env.POS_SECRETS_KEY = previousKey;
    setLiveBotSenderForTests(null);
    setLiveBotTokenForTests(null);
    for (const s of [store, other]) if (s) await dropTestStore(s.storeId);
  });

  it('gives a code for a nick only while a broadcast is on, and takes no order itself', async () => {
    expect(await say('/start', CHAT, null)).toContain('із замовленням допоможе продавчиня');
    expect(await say('/start')).toContain('Надішліть свій нік у TikTok');
    expect(await say('@mama_ivy')).toContain('Ефір зараз не йде');
    await openBroadcast(store.storeId, null);
    const answer = (await say('@Mama_Ivy'))!;
    expect(answer).toMatch(/з акаунта @mama_ivy лише цей код:\n\n\d{4}\n\n/);
    const { rows } = await pool.query(
      `SELECT handle, phone, telegram_chat_id FROM pos_live_verifications WHERE store_id = $1 AND state = 'pending'`,
      [store.storeId]
    );
    expect(rows).toEqual([{ handle: 'mama_ivy', phone: null, telegram_chat_id: String(CHAT) }]);
    // Asking again ends the earlier code: one chat, one code.
    await say('mama_ivy');
    const pending = await pool.query(`SELECT count(*)::int AS n FROM pos_live_verifications WHERE store_id = $1 AND state = 'pending'`, [store.storeId]);
    expect(pending.rows[0].n).toBe(1);
    expect(await say('/help')).toContain('/cart');
  });

  it('ties the chat by the code from that nick, greets with the holds and the cart, once', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await pool.query(
      `UPDATE pos_live_buyers SET phone = '380675554433' WHERE store_id = $1 AND tiktok_user_id = $2`,
      [store.storeId, MAMA.tiktok_user_id]
    );
    await tie();
    const buyer = (
      await pool.query(`SELECT phone, telegram_chat_id, link_token FROM pos_live_buyers WHERE store_id = $1 AND tiktok_user_id = $2`, [
        store.storeId,
        MAMA.tiktok_user_id,
      ])
    ).rows[0];
    expect(buyer.telegram_chat_id).toBe(String(CHAT));
    expect(buyer.phone).toBe('380675554433'); // a bot code carries no phone
    expect(await sweepLiveBot()).toMatchObject({ sent: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.chatId).toBe(String(CHAT));
    expect(sent[0]!.text).toContain('Готово, @mama_ivy!');
    expect(sent[0]!.text).toContain('• Сукня · біла / 98 — 690 ₴');
    expect(sent[0]!.text).toContain(`/${store.slug.toLowerCase()}/l/${buyer.link_token}`);
    // The held dress was in the greeting: no «тримаємо» for it, and nothing twice.
    expect(await sweepLiveBot()).toMatchObject({ sent: 0 });
    // A tied chat's text is its cart, not a new code.
    expect(await say('дякую')).toContain("Ви під'єднані як @mama_ivy");
    expect(await say('/cart')).toContain('Ваш кошик: ');
  });

  it('tells the chat when its code came from another nick', async () => {
    await openBroadcast(store.storeId, null);
    const code = /\n\n(\d{4})\n\n/.exec((await say('mama_ivy'))!)![1]!;
    expect(await verifyFromComment({ storeId: store.storeId, buyer: OLHA, comment: code })).toBe(true);
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(new RegExp(`^Код ${code} написали в чаті ефіру з іншого акаунта`));
    const tied = await pool.query(`SELECT count(*)::int AS n FROM pos_live_buyers WHERE telegram_chat_id = $1`, [CHAT]);
    expect(tied.rows[0].n).toBe(0);
  });

  it('says «тримаємо» for what holds after the link — a burst as one message', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await tie();
    await sweepLiveBot();
    sent.length = 0;
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'K7' });
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/^Тримаємо для вас:\n• Сукня · біла \/ 98 — 690 ₴\n• Пальто · сіре \/ 110 — 1\u00a0500 ₴/);
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
  });

  it('says «річ звільнилась» when the queue gets the goods', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const first = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: OLHA, comment: 'K7' });
    await tie();
    await sweepLiveBot();
    sent.length = 0;
    const queued = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'K7' });
    expect(queued?.status).toBe('waitlist');
    await sweepLiveBot();
    expect(sent).toHaveLength(0);
    await cancelClaim(store.storeId, first!.id);
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/^Річ звільнилась — тепер тримаємо її для вас:\n• Пальто/);
  });

  it('sums up when the broadcast ends, and reminds before the hold runs out — not at night', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await tie();
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await sweepLiveBot();
    sent.length = 0;
    await endBroadcast(store.storeId, 'stop');
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/^Ефір закінчився\. Тримаємо для вас до \d\d:\d\d/);
    expect(sent[0]!.text).toContain('Оформіть замовлення: https://');
    // An hour later, twenty minutes to go.
    await pool.query(`UPDATE pos_live_broadcasts SET ended_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [broadcast.id]);
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() + INTERVAL '20 minutes' WHERE broadcast_id = $1`, [broadcast.id]);
    // The store's night: the reminder waits.
    await pool.query(`UPDATE pos_live_settings SET night_pause = TRUE WHERE store_id = $1`, [store.storeId]);
    await sweepLiveBot({ now: new Date('2026-12-08T23:30:00Z') }); // 01:30 in Kyiv
    expect(sent).toHaveLength(1);
    await pool.query(`UPDATE pos_live_settings SET night_pause = FALSE WHERE store_id = $1`, [store.storeId]);
    await sweepLiveBot();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.text).toMatch(/^Нагадуємо: бронь діє до /);
    await sweepLiveBot();
    expect(sent).toHaveLength(2);
  });

  it('reminds twice: two hours before the end and again half an hour before (ЕФ9, Е11)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await tie();
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await endBroadcast(store.storeId, 'stop');
    await sweepLiveBot();
    sent.length = 0;
    await pool.query(`UPDATE pos_live_broadcasts SET ended_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [broadcast.id]);
    await pool.query(`UPDATE pos_live_settings SET night_pause = FALSE WHERE store_id = $1`, [store.storeId]);
    // Three hours to go: neither yet.
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() + INTERVAL '3 hours' WHERE broadcast_id = $1`, [broadcast.id]);
    await sweepLiveBot();
    expect(sent).toHaveLength(0);
    // Ninety minutes: the early one, once — not for a hold that has only begun.
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() + INTERVAL '90 minutes' WHERE broadcast_id = $1`, [broadcast.id]);
    await sweepLiveBot();
    expect(sent).toHaveLength(0);
    await pool.query(`UPDATE pos_live_claims SET held_at = NOW() - INTERVAL '40 minutes' WHERE broadcast_id = $1`, [broadcast.id]);
    await sweepLiveBot();
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/^Нагадуємо: бронь діє до /);
    // Twenty minutes: the last one, once.
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() + INTERVAL '20 minutes' WHERE broadcast_id = $1`, [broadcast.id]);
    await sweepLiveBot();
    await sweepLiveBot();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.text).toMatch(/^Нагадуємо: бронь діє до /);
  });

  it('says «річ звільнилась» after the broadcast without a reminder in the same minute (ЕФ9, Е11)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const first = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: OLHA, comment: 'K7' });
    await tie();
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'K7' });
    await endBroadcast(store.storeId, 'stop');
    await sweepLiveBot();
    sent.length = 0;
    await pool.query(`UPDATE pos_live_broadcasts SET ended_at = NOW() - INTERVAL '40 minutes' WHERE id = $1`, [broadcast.id]);
    await pool.query(`UPDATE pos_live_settings SET night_pause = FALSE WHERE store_id = $1`, [store.storeId]);
    // The default hold is as long as the early reminder's window: 120 minutes.
    await cancelClaim(store.storeId, first!.id);
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() + INTERVAL '119 minutes' WHERE broadcast_id = $1 AND status = 'held'`, [broadcast.id]);
    await sweepLiveBot();
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/^Річ звільнилась/);
  });

  it('reminds of a cart put aside at the till too, once each, at the price agreed (ЕФ10)', async () => {
    await openBroadcast(store.storeId, null);
    await tie();
    await endBroadcast(store.storeId, 'stop');
    const { rows } = await pool.query(`SELECT variant_id FROM pos_stock s JOIN pos_variants v ON v.id = s.variant_id
                                        WHERE v.store_id = $1 ORDER BY v.id`, [store.storeId]);
    await putAsideForBuyer(store.storeId, null, {
      client_uuid: randomUUID(),
      buyer: { handle: MAMA.handle },
      lines: [
        { variant_id: Number(rows[0].variant_id), quantity: 1, total_cents: 50000 },
        { variant_id: Number(rows[1].variant_id), quantity: 1 },
      ],
    });
    await sweepLiveBot();
    expect(sent.at(-1)!.text).toContain('— 500 ₴');
    sent.length = 0;
    await sweepLiveBot();
    expect(sent).toHaveLength(0);
    const left = (minutes: number) =>
      pool.query(
        `UPDATE pos_live_claims SET held_at = NOW() - INTERVAL '2 days', expires_at = NOW() + make_interval(mins => $2)
          WHERE store_id = $1`,
        [store.storeId, minutes]
      );
    for (const [minutes, count] of [[90, 1], [20, 2]] as const) {
      await left(minutes);
      await sweepLiveBot();
      await sweepLiveBot();
      expect(sent).toHaveLength(count);
      expect(sent.at(-1)!.text).toMatch(/^Нагадуємо: бронь діє до /);
      expect(sent.at(-1)!.text).toMatch(/Сукня · .* — 500 ₴/);
      expect(sent.at(-1)!.text).toContain('Пальто');
    }
  });

  it('sends only the last reminder for a hold that already has less than half an hour (ЕФ9)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await tie();
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await endBroadcast(store.storeId, 'stop');
    await sweepLiveBot();
    sent.length = 0;
    await pool.query(`UPDATE pos_live_broadcasts SET ended_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [broadcast.id]);
    await pool.query(`UPDATE pos_live_settings SET night_pause = FALSE WHERE store_id = $1`, [store.storeId]);
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() + INTERVAL '20 minutes' WHERE broadcast_id = $1`, [broadcast.id]);
    await sweepLiveBot();
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
  });

  it('unties a chat that blocked the bot, tries a failed send again, sends nothing without a bot', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await tie();
    failWith = Object.assign(new Error('Network'), { code: 'ECONNRESET' });
    expect(await sweepLiveBot()).toMatchObject({ failed: 1 });
    failWith = null;
    expect(await sweepLiveBot()).toMatchObject({ sent: 0 }); // not before a minute
    await pool.query(`UPDATE pos_live_bot_notices SET tried_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [store.storeId]);
    expect(await sweepLiveBot()).toMatchObject({ sent: 1 });
    expect(sent[0]!.text).toContain('Готово');

    failWith = { response: { error_code: 403, description: 'Forbidden: bot was blocked by the user' } };
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await sweepLiveBot();
    const after = await pool.query(`SELECT telegram_chat_id FROM pos_live_buyers WHERE store_id = $1 AND tiktok_user_id = $2`, [
      store.storeId,
      MAMA.tiktok_user_id,
    ]);
    expect(after.rows[0].telegram_chat_id).toBeNull();
    failWith = null;
    await pool.query(`UPDATE pos_live_bot_notices SET tried_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [store.storeId]);
    await sweepLiveBot();
    expect(sent).toHaveLength(1);

    // A store whose LIVE account has no bot: nothing goes, and nothing waits.
    await tie(OLHA, CHAT2);
    tokenOn = false;
    expect(await sweepLiveBot()).toMatchObject({ sent: 0, skipped: 1 });
    tokenOn = true;
    await pool.query(`UPDATE pos_live_bot_notices SET tried_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [store.storeId]);
    expect(await sweepLiveBot()).toMatchObject({ sent: 0 });
  });

  it('«/stop» ends it, and a chat follows one buyer of a store', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await tie();
    await sweepLiveBot();
    // The same chat proves another nick: the first buyer is no longer its.
    await say('/nick');
    await tie(OLHA);
    const owners = await pool.query(`SELECT tiktok_user_id FROM pos_live_buyers WHERE store_id = $1 AND telegram_chat_id = $2`, [
      store.storeId,
      CHAT,
    ]);
    expect(owners.rows).toEqual([{ tiktok_user_id: OLHA.tiktok_user_id }]);
    await sweepLiveBot();
    sent.length = 0;
    expect(await say('/stop')).toMatch(/^Готово, більше не писатиму/);
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: OLHA, comment: 'A12' });
    await sweepLiveBot();
    expect(sent).toHaveLength(0);
    expect(await say('/stop')).toMatch(/^Я й так нічого/);
    // Another store's sweep finds nothing of this one.
    expect(await sweepLiveBot({ storeId: other.storeId })).toMatchObject({ sent: 0, failed: 0 });
  });

  it('«/stop» unties the chat in the bot\'s stores even when no desk is on', async () => {
    await openBroadcast(store.storeId, null);
    await tie();
    // A session that opened no desk (no codes, a nick two stores share).
    const answer = await replyTo({ storeId: null, chatId: CHAT, text: '/stop', stores: async () => [store.storeId] }, awaiting);
    expect(answer).toMatch(/^Готово, більше не писатиму/);
    const tied = await pool.query(`SELECT count(*)::int AS n FROM pos_live_buyers WHERE telegram_chat_id = $1`, [CHAT]);
    expect(tied.rows[0].n).toBe(0);
    // Anything else, without a desk, is still the «no desk» greeting.
    expect(await replyTo({ storeId: null, chatId: CHAT, text: 'mama_ivy' }, awaiting)).toContain('із замовленням допоможе продавчиня');
  });

  it('says «ефір закінчився» only for the latest broadcast, to chats tied while it ran', async () => {
    const first = await openBroadcast(store.storeId, null);
    await recordComment({ storeId: store.storeId, broadcastId: first.id, buyer: OLHA, comment: 'K7' });
    await recordComment({ storeId: store.storeId, broadcastId: first.id, buyer: MAMA, comment: 'A12' });
    await tie(OLHA, CHAT2);
    await sweepLiveBot();
    sent.length = 0;
    // The stream drops and is restarted before any sweep ran.
    await endBroadcast(store.storeId, 'stream_end');
    await openBroadcast(store.storeId, null);
    // MAMA, who holds a dress from the first, ties her chat now.
    await tie();
    await sweepLiveBot();
    expect(sent.map((m) => [m.chatId, m.text.split('\n')[0]])).toEqual([[String(CHAT), 'Готово, @mama_ivy! Тепер я писатиму вам сюди про речі з ефіру.']]);
    expect(sent[0]!.text).toMatch(/• Сукня · біла \/ 98 — 690 ₴/);
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
  });

  it('reminds only of the holds that run out, not of those of a live broadcast', async () => {
    const first = await openBroadcast(store.storeId, null);
    await recordComment({ storeId: store.storeId, broadcastId: first.id, buyer: MAMA, comment: 'A12' });
    await tie();
    await sweepLiveBot();
    await endBroadcast(store.storeId, 'stream_end');
    await sweepLiveBot(); // «Ефір закінчився»
    const second = await openBroadcast(store.storeId, null);
    await recordComment({ storeId: store.storeId, broadcastId: second.id, buyer: MAMA, comment: 'K7' });
    await sweepLiveBot(); // «Тримаємо: Пальто»
    sent.length = 0;
    await pool.query(`UPDATE pos_live_broadcasts SET ended_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [first.id]);
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() + INTERVAL '20 minutes' WHERE broadcast_id = $1`, [first.id]);
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
    // Twenty minutes on may be past midnight in Kyiv: then the day follows the time («00:04, 10.12»).
    expect(sent[0]!.text).toMatch(/^Нагадуємо: бронь діє до \d\d:\d\d(, \d\d\.\d\d)?, потім річ повернеться в продаж\.\n• Сукня/);
    expect(sent[0]!.text).not.toContain('Пальто');
  });

  it('sends with the store\'s own token before the account\'s (ЕФ9-Б)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    setLiveBotTokenForTests(null);
    await setStoreBotToken(store.storeId, '999:store');
    try {
      await tie();
      await sweepLiveBot();
      expect(sent.map((m) => m.token)).toEqual(['999:store']);
      // Cleared on the store: the account's own (none in this database) — nothing goes.
      await setStoreBotToken(store.storeId, null);
      await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
      await sweepLiveBot();
      expect(sent.map((m) => m.token)).toEqual(['999:store']);
    } finally {
      await setStoreBotToken(store.storeId, null);
      setLiveBotTokenForTests(async () => (tokenOn ? '123:token' : null));
    }
  });

  it('says an order from the cart twice: accepted, then shipped with its waybill (ЕФ9-Б)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await tie();
    await sweepLiveBot(); // «Готово»
    sent.length = 0;
    const buyerId = Number(
      (await pool.query(`SELECT id FROM pos_live_buyers WHERE store_id = $1 AND tiktok_user_id = $2`, [store.storeId, MAMA.tiktok_user_id]))
        .rows[0].id
    );
    const { rows } = await pool.query(
      `INSERT INTO pos_online_orders (store_id, client_uuid, number, status, buyer_name, buyer_phone,
                                      payment, total_cents, source, live_buyer_id)
       VALUES ($1, $2, 9001, 'new', 'Іра', '380675554433', 'cod_np', 69000, 'live', $3)
       RETURNING id`,
      [store.storeId, randomUUID(), buyerId]
    );
    const orderId = Number(rows[0].id);
    try {
      // A new order is not said: the shop has not accepted it yet.
      await sweepLiveBot();
      expect(sent).toHaveLength(0);
      await pool.query(`UPDATE pos_online_orders SET status = 'confirmed' WHERE id = $1`, [orderId]);
      await pool.query(`INSERT INTO pos_online_order_events (store_id, order_id, kind) VALUES ($1, $2, 'confirmed')`, [
        store.storeId,
        orderId,
      ]);
      await sweepLiveBot();
      await sweepLiveBot();
      expect(sent).toHaveLength(1);
      expect(sent[0]!.text).toMatch(/^Замовлення І-9001 прийнято — 690 ₴\. Напишу сюди, коли відправимо\./);
      expect(sent[0]!.text).toContain('/order/');
      // Shipped without a waybill: nothing yet; the waybill typed after — said once.
      await pool.query(`UPDATE pos_online_orders SET status = 'shipped' WHERE id = $1`, [orderId]);
      await pool.query(`INSERT INTO pos_online_order_events (store_id, order_id, kind) VALUES ($1, $2, 'shipped')`, [
        store.storeId,
        orderId,
      ]);
      await sweepLiveBot();
      expect(sent).toHaveLength(1);
      await pool.query(`UPDATE pos_online_orders SET ttn = '20450000123456' WHERE id = $1`, [orderId]);
      await pool.query(`INSERT INTO pos_online_order_events (store_id, order_id, kind) VALUES ($1, $2, 'ttn')`, [store.storeId, orderId]);
      await sweepLiveBot();
      await sweepLiveBot();
      expect(sent).toHaveLength(2);
      expect(sent[1]!.text).toBe(
        `Замовлення І-9001 відправили Новою Поштою, ТТН 20450000123456.\n\nВідстежити: ${trackingUrl('20450000123456')}`
      );
      // Another store's buyer, or an untied chat, hears nothing of it.
      expect(sent.every((m) => m.chatId === String(CHAT))).toBe(true);
    } finally {
      await pool.query(`DELETE FROM pos_online_orders WHERE id = $1`, [orderId]);
    }
  });

  it('says nothing of an order whose step is more than a day old (ЕФ9-Б)', async () => {
    await openBroadcast(store.storeId, null);
    await tie();
    await sweepLiveBot();
    sent.length = 0;
    const buyerId = Number(
      (await pool.query(`SELECT id FROM pos_live_buyers WHERE store_id = $1 AND tiktok_user_id = $2`, [store.storeId, MAMA.tiktok_user_id]))
        .rows[0].id
    );
    const { rows } = await pool.query(
      `INSERT INTO pos_online_orders (store_id, client_uuid, number, status, buyer_name, buyer_phone,
                                      payment, total_cents, source, live_buyer_id, ttn)
       VALUES ($1, $2, 9002, 'shipped', 'Іра', '380675554433', 'cod_np', 69000, 'live', $3, '20450000999999')
       RETURNING id`,
      [store.storeId, randomUUID(), buyerId]
    );
    const orderId = Number(rows[0].id);
    try {
      await pool.query(
        `INSERT INTO pos_online_order_events (store_id, order_id, kind, created_at) VALUES ($1, $2, 'shipped', NOW() - INTERVAL '2 days')`,
        [store.storeId, orderId]
      );
      await sweepLiveBot();
      expect(sent).toHaveLength(0);
    } finally {
      await pool.query(`DELETE FROM pos_online_orders WHERE id = $1`, [orderId]);
    }
  });

  it('keeps a message to try again when the bot\'s token could not be read', async () => {
    await openBroadcast(store.storeId, null);
    await tie();
    // The account's token, read from the database — which fails this once.
    setLiveBotTokenForTests(null);
    const realQuery = pool.query.bind(pool) as (...args: unknown[]) => unknown;
    const spy = vi.spyOn(pool, 'query').mockImplementation(((...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].includes("to_regclass('users')")) {
        return Promise.reject(new Error('Connection terminated unexpectedly'));
      }
      return realQuery(...args);
    }) as typeof pool.query);
    try {
      expect(await sweepLiveBot()).toMatchObject({ sent: 0, skipped: 0, failed: 1 });
    } finally {
      spy.mockRestore();
      setLiveBotTokenForTests(async () => (tokenOn ? '123:token' : null));
    }
    const { rows } = await pool.query(
      `SELECT attempts, sent_at, last_error FROM pos_live_bot_notices WHERE store_id = $1 AND kind = 'linked'`,
      [store.storeId]
    );
    expect(rows).toEqual([{ attempts: 1, sent_at: null, last_error: null }]);
    await pool.query(`UPDATE pos_live_bot_notices SET tried_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [store.storeId]);
    expect(await sweepLiveBot()).toMatchObject({ sent: 1 });
    expect(sent[0]!.text).toContain('Готово');
  });

  it('never sends «тримаємо» before a «Готово» that waits for a retry, nor the same hold twice', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await tie();
    failWith = Object.assign(new Error('Network'), { code: 'ECONNRESET' });
    expect(await sweepLiveBot()).toMatchObject({ failed: 1 });
    failWith = null;
    // A dress held while «Готово» waits.
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await sweepLiveBot();
    expect(sent).toHaveLength(0);
    await pool.query(`UPDATE pos_live_bot_notices SET tried_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [store.storeId]);
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/^Готово[\s\S]*• Сукня · біла \/ 98/);
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
  });

  it('retries a burst of holds as one message', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await tie();
    await sweepLiveBot();
    sent.length = 0;
    failWith = Object.assign(new Error('Network'), { code: 'ECONNRESET' });
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'K7' });
    expect(await sweepLiveBot()).toMatchObject({ failed: 1 });
    failWith = null;
    await pool.query(`UPDATE pos_live_bot_notices SET tried_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [store.storeId]);
    await sweepLiveBot();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/^Тримаємо для вас:\n• Сукня[^\n]*\n• Пальто/);
  });

  it('says nothing for a store that switched the bot off, and holds of «лише після оплати» are not «тримаємо» (ЕФ8)', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    await tie();
    await sweepLiveBot({ storeId: store.storeId });
    sent.length = 0;

    // A soft claim holds nothing: no «тримаємо».
    await pool.query(`UPDATE pos_live_buyers SET first_paid = TRUE WHERE store_id = $1`, [store.storeId]);
    expect(await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' })).toMatchObject({
      status: 'held',
      soft: true,
    });
    await sweepLiveBot({ storeId: store.storeId });
    expect(sent).toEqual([]);

    // The way switched off: no code, no messages.
    await pool.query(`UPDATE pos_live_settings SET path_bot = FALSE WHERE store_id = $1`, [store.storeId]);
    try {
      await pool.query(`UPDATE pos_live_buyers SET first_paid = FALSE WHERE store_id = $1`, [store.storeId]);
      await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'K7' });
      await sweepLiveBot({ storeId: store.storeId });
      expect(sent).toEqual([]);
      expect(await say('olha_k', CHAT2)).toContain('не надсилає кошики через бота');
    } finally {
      await pool.query(`UPDATE pos_live_settings SET path_bot = TRUE WHERE store_id = $1`, [store.storeId]);
    }
    // Back on: what it would have said meanwhile stays unsaid — an hours-old
    // «Тримаємо» is no longer news. A hold made now is.
    await sweepLiveBot({ storeId: store.storeId });
    expect(sent).toEqual([]);
    await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
    await sweepLiveBot({ storeId: store.storeId });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/^Тримаємо для вас/);
  });

  it('names the goods as the cart page it links to does — the website’s name where the shop sells online (153)', async () => {
    const dressId = (await pool.query(`SELECT product_id FROM pos_sale_codes WHERE store_id = $1 AND code = 'A12'`, [store.storeId]))
      .rows[0].product_id;
    await pool.query(`UPDATE pos_products SET online_name = 'Сукня «Ромашка»' WHERE id = $1`, [dressId]);
    try {
      const broadcast = await openBroadcast(store.storeId, null);
      await tie();
      await sweepLiveBot({ storeId: store.storeId });
      sent.length = 0;
      await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
      await sweepLiveBot({ storeId: store.storeId });
      expect(sent[0]!.text).toContain('• Сукня «Ромашка» · біла / 98 — 690 ₴');

      // No online store: no website to read another name on, so the till's.
      await pool.query(`UPDATE pos_stores SET module_remotes = module_remotes - 'online-store' WHERE id = $1`, [store.storeId]);
      sent.length = 0;
      await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: MAMA, comment: 'A12' });
      await sweepLiveBot({ storeId: store.storeId });
      expect(sent.map((s) => s.text).join('\n')).toContain('• Сукня · біла / 98 — 690 ₴');
    } finally {
      await pool.query(`UPDATE pos_products SET online_name = NULL WHERE id = $1`, [dressId]);
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [store.storeId, JSON.stringify(LIVE)]);
    }
  });
});
