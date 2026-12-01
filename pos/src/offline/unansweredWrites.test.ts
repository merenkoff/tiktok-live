// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  UNANSWERED_STORAGE_KEY,
  UNANSWERED_TTL_MS,
  customerScope,
  dropMemoryForTests,
  forget,
  markOtherSalesTold,
  noAnswer,
  refundScope,
  resetUnanswered,
  saleAwaitingAnswer,
  saleScope,
  unansweredKey,
  writeOnce,
} from './unansweredWrites';

/** What axios throws when the request went out and nothing came back. */
function dropped(): Error {
  return Object.assign(new Error('Network Error'), { isAxiosError: true, response: undefined });
}

/** What axios throws for an answer with a status — from our API, which stamps every answer with its version. */
function answered(status: number, data: unknown, headers: Record<string, string> = { 'x-pos-api-version': '2' }): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers },
  });
}

const unknown = (key: string) => Object.assign(new Error('unknown'), { name: 'Unknown', key });

beforeEach(() => resetUnanswered());

describe('noAnswer', () => {
  it('is a dropped connection or a timeout', () => {
    expect(noAnswer(dropped())).toBe(true);
  });

  it('is a 5xx page from the edge, which may have let the sale through — JSON or not', () => {
    expect(noAnswer(answered(502, '<html>Bad gateway</html>', {}))).toBe(true);
    expect(noAnswer(answered(504, '', {}))).toBe(true);
    // The edge's own JSON looks like ours, but carries no API version.
    expect(noAnswer(answered(502, { status: 'error', message: 'Application failed to respond' }, {}))).toBe(true);
  });

  it('is a 500 even from our API: an exception nobody caught may come after the sale was written', () => {
    expect(noAnswer(answered(500, { statusCode: 500, error: 'Internal Server Error', message: 'boom' }))).toBe(true);
  });

  it('is never a deliberate answer of the API, its fiscal 502/503 included', () => {
    expect(noAnswer(answered(400, { error: 'Невірний кошик' }))).toBe(false);
    expect(noAnswer(answered(401, ''))).toBe(false);
    expect(noAnswer(answered(502, { error: 'fiscal_failed', sale_voided: true }))).toBe(false);
    expect(noAnswer(answered(503, { message: 'ПРРО недоступний' }))).toBe(false);
  });

  it('is never an error that is not a request at all', () => {
    expect(noAnswer(new Error('boom'))).toBe(false);
    expect(noAnswer(null)).toBe(false);
  });
});

describe('scopes', () => {
  it('names a sale by its goods, discount and customer — not by how it is paid', () => {
    const items = [{ variant_id: 1, quantity: 2 }];
    expect(saleScope('sale', { items, customer_id: 5 })).toBe(saleScope('sale', { items, customer_id: 5 }));
    expect(saleScope('sale', { items, customer_id: 5 })).not.toBe(saleScope('sale', { items, customer_id: 6 }));
    expect(saleScope('sale', { items })).not.toBe(saleScope('split', { items }));
    expect(
      saleScope('sale', { items, cart_discount: { type: 'percent', value: 10 } })
    ).not.toBe(saleScope('sale', { items }));
  });

  it('names a refund by its receipt and lines, a customer by the digits of the phone', () => {
    expect(refundScope(10, [{ sale_item_id: 1, quantity: 1 }])).not.toBe(refundScope(11, [{ sale_item_id: 1, quantity: 1 }]));
    expect(customerScope('+380 (67) 123-45-67')).toBe(customerScope('380671234567'));
  });
});

describe('writeOnce', () => {
  it('replays the same key after no answer, and forgets it once answered', async () => {
    const keys: string[] = [];
    const send = vi.fn(async (key: string) => {
      keys.push(key);
      if (keys.length === 1) throw dropped();
      return 'sale';
    });

    await expect(writeOnce('sale:x', null, send, unknown)).rejects.toMatchObject({ name: 'Unknown', key: keys[0] });
    expect(unansweredKey('sale:x')).toBe(keys[0]);

    await expect(writeOnce('sale:x', null, send, unknown)).resolves.toBe('sale');
    expect(keys[1]).toBe(keys[0]);
    expect(unansweredKey('sale:x')).toBeNull();
  });

  it('gives two identical sales rung one after another two keys', async () => {
    const keys: string[] = [];
    const send = async (key: string) => {
      keys.push(key);
      return 'ok';
    };
    await writeOnce('sale:coffee', null, send, unknown);
    await writeOnce('sale:coffee', null, send, unknown);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('forgets the key after a definite refusal, so the next attempt is a new write', async () => {
    const keys: string[] = [];
    const send = vi
      .fn<(key: string) => Promise<string>>()
      .mockImplementationOnce(async (key) => {
        keys.push(key);
        throw dropped();
      })
      .mockImplementationOnce(async (key) => {
        keys.push(key);
        throw answered(409, { error: 'sale_voided_not_fiscalised' });
      })
      .mockImplementationOnce(async (key) => {
        keys.push(key);
        return 'ok';
      });

    await expect(writeOnce('sale:x', null, send, unknown)).rejects.toMatchObject({ name: 'Unknown' });
    await expect(writeOnce('sale:x', null, send, unknown)).rejects.toMatchObject({ response: { status: 409 } });
    await writeOnce('sale:x', null, send, unknown);

    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('lets an explicit key win', async () => {
    const send = vi.fn(async () => 'ok');
    await writeOnce('sale:x', 'given-key', send, unknown);
    expect(send).toHaveBeenCalledWith('given-key');
  });

  it('keeps a remembered key for half an hour only', async () => {
    const now = Date.now();
    await expect(
      writeOnce('sale:x', null, async () => {
        throw dropped();
      }, unknown)
    ).rejects.toBeTruthy();
    expect(unansweredKey('sale:x', now + UNANSWERED_TTL_MS - 1000)).not.toBeNull();
    expect(unansweredKey('sale:x', now + UNANSWERED_TTL_MS + 1000)).toBeNull();
  });
});

describe('what outlives the page', () => {
  const lost = async (scope: string) =>
    writeOnce(scope, null, async () => {
      throw dropped();
    }, unknown).catch((e: { key: string }) => e.key);

  it('keeps a key in storage, so a reload — a phone dropping the page in the background — still replays it', async () => {
    const key = await lost('sale:x');
    expect(localStorage.getItem(UNANSWERED_STORAGE_KEY)).toContain(key);
    dropMemoryForTests();
    expect(unansweredKey('sale:x')).toBe(key);
    // …and an answer clears it from storage too.
    await writeOnce('sale:x', null, async () => 'ok', unknown);
    expect(localStorage.getItem(UNANSWERED_STORAGE_KEY)).toBeNull();
  });

  it('drops what storage holds past its half hour, and ignores what it cannot read', () => {
    localStorage.setItem(UNANSWERED_STORAGE_KEY, JSON.stringify({ 'sale:old': { key: 'k-old', at: Date.now() - UNANSWERED_TTL_MS - 1000 } }));
    dropMemoryForTests();
    expect(unansweredKey('sale:old')).toBeNull();
    localStorage.setItem(UNANSWERED_STORAGE_KEY, '{not json');
    expect(unansweredKey('sale:old')).toBeNull();
  });

  it('settles every scope the answered key was remembered under', async () => {
    const key = await lost('sale:first');
    // The retry's cart moved a little (a re-scanned stamp): a scope of its own, the same key.
    await writeOnce('sale:moved', key, async () => 'ok', unknown);
    expect(unansweredKey('sale:first')).toBeNull();
  });

  it('forgets a scope the cashier says is a new sale', async () => {
    await lost('sale:coffee');
    forget('sale:coffee');
    expect(unansweredKey('sale:coffee')).toBeNull();
  });
});

describe('saleAwaitingAnswer', () => {
  it('warns about another cart once — the key stays for a replay', async () => {
    const lostCart = saleScope('sale', { items: [{ variant_id: 1, quantity: 1 }] });
    const next = saleScope('sale', { items: [{ variant_id: 2, quantity: 1 }] });
    await writeOnce(lostCart, null, async () => {
      throw dropped();
    }, unknown).catch(() => undefined);
    expect(saleAwaitingAnswer(next)).toBe('other');
    markOtherSalesTold([next]);
    expect(saleAwaitingAnswer(next)).toBeNull();
    // The lost cart itself is still recognised, and still replays.
    expect(saleAwaitingAnswer(lostCart)).toBe('this');
    expect(unansweredKey(lostCart)).not.toBeNull();
  });

  it('tells the same cart from a changed one, and says nothing once answered', async () => {
    const same = saleScope('sale', { items: [{ variant_id: 1, quantity: 1 }] });
    const changed = saleScope('sale', { items: [{ variant_id: 1, quantity: 2 }] });
    expect(saleAwaitingAnswer(same)).toBeNull();

    await expect(
      writeOnce(same, null, async () => {
        throw dropped();
      }, unknown)
    ).rejects.toBeTruthy();
    expect(saleAwaitingAnswer(same)).toBe('this');
    expect(saleAwaitingAnswer(changed)).toBe('other');

    await writeOnce(same, null, async () => 'ok', unknown);
    expect(saleAwaitingAnswer(changed)).toBeNull();
  });

  it('is about sales only — a refund or a customer waiting is not a sale', async () => {
    await expect(
      writeOnce(customerScope('+380'), null, async () => {
        throw dropped();
      }, unknown)
    ).rejects.toBeTruthy();
    expect(saleAwaitingAnswer(saleScope('sale', { items: [] }))).toBeNull();
  });
});
