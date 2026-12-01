// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  UNANSWERED_TTL_MS,
  customerScope,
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

/** What axios throws for an answer with a status. */
function answered(status: number, data: unknown): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });
}

const unknown = (key: string) => Object.assign(new Error('unknown'), { name: 'Unknown', key });

beforeEach(() => resetUnanswered());

describe('noAnswer', () => {
  it('is a dropped connection or a timeout', () => {
    expect(noAnswer(dropped())).toBe(true);
  });

  it('is a 5xx page from the edge, which may have let the sale through', () => {
    expect(noAnswer(answered(502, '<html>Bad gateway</html>'))).toBe(true);
    expect(noAnswer(answered(504, ''))).toBe(true);
  });

  it('is never an answer the API itself gave, 5xx included', () => {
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

describe('saleAwaitingAnswer', () => {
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
