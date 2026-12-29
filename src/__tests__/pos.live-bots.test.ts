// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.live-bots.test.ts — the shop's Telegram bot, always online
// (track ЕФ, phase ЕФ9-Б, TechDocs/POS_LIVE_DESK.md §20).
//
// What these tests hold, with bots that need no network:
//   - one bot per TOKEN for the stores that run `tiktok-live` — two stores of
//     one TikTok account share it, a store without the module has none;
//   - a cleared token stops its bot, a new one starts another;
//   - a token Telegram refuses is said as refused, and tried again next pass;
//   - a conversation is about the store broadcasting now.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../db.js';
import { openBroadcast } from '../pos/live-desk.service.js';
import { setLiveBotTokenForTests } from '../pos/live-bot.service.js';
import {
  liveBotStatus,
  reconcileLiveBots,
  setLiveBotFactoryForTests,
  setLiveBotStoresForTests,
  type BotHandle,
} from '../telegram/live-bots.js';
import { applyPosMigrations, createTestStore, dropTestStore, hasDb, type TestStore } from './helpers/pos-fixtures.js';

describe.skipIf(!hasDb)('the shops\' bots, always online (ЕФ9-Б)', () => {
  let a: TestStore;
  let b: TestStore;
  let bare: TestStore;
  const tokens = new Map<number, string | null>();
  const made: Array<{ token: string; started: boolean; stopped: boolean; stores: { current(): Promise<number | null>; all(): Promise<number[]> } }> = [];
  const refuse = new Set<string>();

  beforeAll(async () => {
    await applyPosMigrations();
    a = await createTestStore('lba');
    b = await createTestStore('lbb');
    bare = await createTestStore('lbn');
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = ANY($1::bigint[])`, [
      [a.storeId, b.storeId],
      JSON.stringify({ 'tiktok-live': { url: 'https://example.test/live.js' } }),
    ]);
    setLiveBotStoresForTests([a.storeId, b.storeId, bare.storeId]);
    setLiveBotTokenForTests(async (storeId) => tokens.get(storeId) ?? null);
    setLiveBotFactoryForTests((token, stores) => {
      const bot = { token, started: false, stopped: false, stores };
      made.push(bot);
      const handle: BotHandle = {
        username: `bot_${token.split(':')[0]}`,
        onStopped: null,
        start: async () => {
          if (refuse.has(token)) throw Object.assign(new Error('401'), { response: { description: 'Unauthorized' } });
          bot.started = true;
        },
        stop: async () => {
          bot.stopped = true;
        },
      };
      return handle;
    });
  }, 120000);

  beforeEach(() => {
    made.length = 0;
    refuse.clear();
    tokens.clear();
  });

  afterAll(async () => {
    tokens.clear();
    await reconcileLiveBots();
    setLiveBotFactoryForTests(null);
    setLiveBotStoresForTests(null);
    setLiveBotTokenForTests(null);
    for (const s of [a, b, bare]) if (s) await dropTestStore(s.storeId);
  });

  it('runs one bot per token, shared by the stores of one account, none without the module', async () => {
    tokens.set(a.storeId, '1:shared');
    tokens.set(b.storeId, '1:shared');
    tokens.set(bare.storeId, '3:bare');
    await reconcileLiveBots();
    expect(made.map((m) => m.token)).toEqual(['1:shared']);
    expect(await made[0]!.stores.all()).toEqual([a.storeId, b.storeId]);
    expect(await liveBotStatus(a.storeId)).toEqual({ state: 'polling', username: 'bot_1', error: null });
    expect(await liveBotStatus(bare.storeId)).toMatchObject({ state: 'starting' });
    // The store broadcasting now is the one a conversation is about.
    expect(await made[0]!.stores.current()).toBe(a.storeId);
    await openBroadcast(b.storeId, null);
    expect(await made[0]!.stores.current()).toBe(b.storeId);
    await pool.query(`DELETE FROM pos_live_broadcasts WHERE store_id = $1`, [b.storeId]);
    // A second pass starts nothing new.
    await reconcileLiveBots();
    expect(made).toHaveLength(1);
  });

  it('stops a cleared token\'s bot and starts the new one', async () => {
    tokens.set(a.storeId, '1:shared');
    tokens.set(b.storeId, '1:shared');
    await reconcileLiveBots();
    tokens.set(a.storeId, '2:own');
    tokens.set(b.storeId, null);
    await reconcileLiveBots();
    const shared = made.filter((m) => m.token === '1:shared');
    expect(shared.every((m) => m.stopped)).toBe(true);
    expect(made.find((m) => m.token === '2:own')?.started).toBe(true);
    expect(await liveBotStatus(b.storeId)).toEqual({ state: 'none', username: null, error: null });
  });

  it('says a refused token in Telegram\'s words and tries it again next pass', async () => {
    tokens.set(a.storeId, '5:bad');
    refuse.add('5:bad');
    await reconcileLiveBots();
    expect(await liveBotStatus(a.storeId)).toEqual({ state: 'refused', username: null, error: 'Unauthorized' });
    refuse.clear();
    await reconcileLiveBots();
    expect(await liveBotStatus(a.storeId)).toMatchObject({ state: 'polling', username: 'bot_5' });
  });
});
