// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ЕФ10-Б: «Відкласти для покупця» beside «Оплатити» — the till's cart becomes
// the buyer's, at the till's prices, with the link to send; a write that got no
// answer goes again under the same key, never holding twice.

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';
import type { CartLine } from '@host/hooks/useCart';
import type { LiveClaim, TillCartResult, TillCartSummary } from '../types';

const putAside = vi.fn<[unknown], Promise<TillCartResult>>();
const carts = vi.fn<[], Promise<TillCartSummary[]>>();
const links = vi.fn(async () => []);

vi.mock('../lib/deskApi', async () => {
  const real = await vi.importActual<typeof import('../lib/deskApi')>('../lib/deskApi');
  return {
    ...real,
    deskApi: {
      ...real.deskApi,
      putAside: (b: unknown) => putAside(b),
      carts: () => carts(),
      links: (...a: unknown[]) => (links as (...x: unknown[]) => Promise<never[]>)(...a),
    },
  };
});
vi.mock('../lib/hostPlatform', async () => {
  const real = await vi.importActual<typeof import('../lib/hostPlatform')>('../lib/hostPlatform');
  return { ...real, hasDeskApi: () => true, useOnline: () => online, usePosShell: () => shell };
});
let online = true;
let shell: 'web' | 'cashier' | 'tablet' = 'web';

const { default: PutAsideAction } = await import('./PutAsideAction');
const { resetUnanswered } = await import('../lib/asideKeys');

function cartLine(over: Partial<CartLine> = {}): CartLine {
  return {
    uid: '51',
    variant_id: 51,
    product_name: 'Сукня «Ромашка»',
    variant_label: 'біла · 98',
    unit: 'шт',
    unit_price_cents: 69000,
    quantity: 2,
    max_quantity: 5,
    ...over,
  };
}

function held(id: number, over: Partial<LiveClaim> = {}): LiveClaim {
  return {
    id,
    broadcast_id: null,
    status: 'held',
    reason: null,
    note: null,
    source: 'till',
    comment: '',
    code: null,
    quantity: 2,
    requested: 2,
    size_text: null,
    expires_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    created_at: new Date().toISOString(),
    held_at: new Date().toISOString(),
    closed_at: null,
    online_order_id: null,
    waitlist_position: null,
    price_cents: 62100,
    buyer: { id: 7, tiktok_user_id: null, handle: null, nickname: null, display_name: 'Оля', source: 'till' },
    product: { id: 5, name: 'Сукня «Ромашка»' },
    variant: { id: 51, label: 'біла · 98', price_cents: 69000 },
    ...over,
  };
}

function result(over: Partial<TillCartResult> = {}): TillCartResult {
  return {
    buyer: { id: 7, name: 'Оля', phone: '380671234567', handle: null, claimed_handle: null, created: true },
    claims: [held(1)],
    short: [],
    link: { url: 'https://shop.example/evelin/l/abc' },
    link_error: null,
    replay: false,
    ...over,
  };
}

function render(lines = [cartLine()], onCompleted = vi.fn()) {
  renderWithProviders(
    <PutAsideAction
      lines={lines}
      customer={null}
      cartDiscount={{ type: 'percent', value: 10 }}
      totalCents={124200}
      onCompleted={onCompleted}
    />
  );
  return onCompleted;
}

beforeEach(() => {
  online = true;
  shell = 'web';
  resetUnanswered();
  putAside.mockReset();
  carts.mockReset();
  carts.mockResolvedValue([]);
});

describe('«Відкласти для покупця» (ЕФ10-Б)', () => {
  it('puts the cart aside at the till’s prices and empties the till only when done', async () => {
    const user = userEvent.setup();
    putAside.mockResolvedValue(result());
    const onCompleted = render();
    await user.click(screen.getByRole('button', { name: 'Відкласти для покупця' }));
    expect(screen.getByTestId('aside-submit')).toBeDisabled();
    await user.type(screen.getByTestId('aside-phone'), '067 123 45 67');
    await user.type(screen.getByTestId('aside-name'), 'Оля');
    await user.click(screen.getByTestId('aside-submit'));
    await waitFor(() => expect(putAside).toHaveBeenCalledTimes(1));
    const body = putAside.mock.calls[0]![0] as { client_uuid: string; buyer: unknown; lines: unknown };
    expect(body.buyer).toEqual({ phone: '380671234567', name: 'Оля' });
    // 2 × 690 less 10 % — what the till shows.
    expect(body.lines).toEqual([{ variant_id: 51, quantity: 2, total_cents: 124200 }]);
    expect(await screen.findByTestId('aside-done')).toHaveTextContent(/Оля: відкладено 2 речі на 1\s242 ₴/);
    expect(screen.getByTestId('aside-viber').getAttribute('href')).toMatch(/^viber:\/\/forward\?text=/);
    expect(decodeURIComponent(screen.getByTestId('aside-viber').getAttribute('href')!)).toContain(
      'https://shop.example/evelin/l/abc'
    );
    expect(onCompleted).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Готово' }));
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it('warns without a phone (Е18) and names a cart the buyer already has', async () => {
    const user = userEvent.setup();
    carts.mockResolvedValue([
      {
        buyer: {
          id: 3,
          name: '@mama_ira',
          source: 'tiktok',
          display_name: null,
          handle: 'mama_ira',
          nickname: null,
          claimed_handle: null,
          phone: null,
          first_paid: false,
        },
        claims: [held(2, { quantity: 1 })],
        total_cents: 69000,
        hold_until: null,
        link: null,
        same_as: [],
      },
    ]);
    render();
    await user.click(screen.getByRole('button', { name: 'Відкласти для покупця' }));
    await user.type(screen.getByTestId('aside-handle'), '@Mama_Ira');
    expect(screen.getByTestId('aside-no-phone')).toHaveTextContent('Без телефону');
    expect(await screen.findByTestId('aside-known')).toHaveTextContent('у кошику вже 1 річ');
  });

  it('replays a write that got no answer under the same key', async () => {
    const user = userEvent.setup();
    putAside.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce(result({ replay: true }));
    render();
    await user.click(screen.getByRole('button', { name: 'Відкласти для покупця' }));
    await user.type(screen.getByTestId('aside-phone'), '0671234567');
    await user.click(screen.getByTestId('aside-submit'));
    expect(await screen.findByTestId('aside-error')).toHaveTextContent('не відкладе його вдруге');
    await user.click(screen.getByRole('button', { name: 'Перевірити ще раз' }));
    await waitFor(() => expect(putAside).toHaveBeenCalledTimes(2));
    const [a, b] = putAside.mock.calls.map((c) => (c[0] as { client_uuid: string }).client_uuid);
    expect(a).toBe(b);
    expect(await screen.findByTestId('aside-replay')).toBeInTheDocument();
  });

  it('frees the key after a definite refusal', async () => {
    const user = userEvent.setup();
    putAside
      .mockRejectedValueOnce({ response: { status: 409, data: { error: 'Нічого з цього кошика зараз немає на полиці.' } } })
      .mockResolvedValueOnce(result());
    render();
    await user.click(screen.getByRole('button', { name: 'Відкласти для покупця' }));
    await user.type(screen.getByTestId('aside-phone'), '0671234567');
    await user.click(screen.getByTestId('aside-submit'));
    expect(await screen.findByTestId('aside-error')).toHaveTextContent('немає на полиці');
    await user.click(screen.getByTestId('aside-submit'));
    await waitFor(() => expect(putAside).toHaveBeenCalledTimes(2));
    const [a, b] = putAside.mock.calls.map((c) => (c[0] as { client_uuid: string }).client_uuid);
    expect(a).not.toBe(b);
  });

  it('offers «У чергу» for what the shelf lacked (Е23)', async () => {
    const user = userEvent.setup();
    putAside
      .mockResolvedValueOnce(
        result({ short: [{ variant_id: 51, name: 'Сукня «Ромашка»', label: 'біла · 98', wanted: 2, held: 1, queued: 0 }] })
      )
      .mockResolvedValueOnce(result({ claims: [held(9, { status: 'waitlist', quantity: 1 })], short: [] }));
    render();
    await user.click(screen.getByRole('button', { name: 'Відкласти для покупця' }));
    await user.type(screen.getByTestId('aside-phone'), '0671234567');
    await user.click(screen.getByTestId('aside-submit'));
    expect(await screen.findByTestId('aside-short')).toHaveTextContent('відкладено 1 з 2');
    await user.click(screen.getByTestId('aside-queue'));
    await waitFor(() => expect(putAside).toHaveBeenCalledTimes(2));
    expect(putAside.mock.calls[1]![0]).toMatchObject({
      buyer: { buyer_id: 7 },
      lines: [{ variant_id: 51, quantity: 1, queue: true }],
    });
    expect(await screen.findByTestId('aside-queued')).toHaveTextContent('У черзі 1 шт');
  });

  it('says «Потрібна мережа» offline and refuses a cart with weighed goods', () => {
    online = false;
    const { unmount } = renderWithProviders(
      <PutAsideAction lines={[cartLine()]} customer={null} cartDiscount={null} totalCents={138000} onCompleted={vi.fn()} />
    );
    expect(screen.getByRole('button', { name: 'Відкласти для покупця' })).toBeDisabled();
    expect(screen.getByTestId('live-aside-hint')).toHaveTextContent('Потрібна мережа');
    unmount();
    online = true;
    render([cartLine(), cartLine({ uid: 'w', variant_id: 60, product_name: 'Яблука', variant_label: '', price_per: 1000, quantity: 350 })]);
    expect(screen.getByRole('button', { name: 'Відкласти для покупця' })).toBeDisabled();
    expect(screen.getByTestId('live-aside-hint')).toHaveTextContent('Яблука — на вагу');
  });

  // Review of #672: a key that got no answer belongs to what it was sent for.
  it('takes a new key once the buyer is corrected after no answer, and says the first may have held', async () => {
    const user = userEvent.setup();
    putAside.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce(result());
    render();
    await user.click(screen.getByRole('button', { name: 'Відкласти для покупця' }));
    await user.type(screen.getByTestId('aside-phone'), '0671234576');
    await user.click(screen.getByTestId('aside-submit'));
    expect(await screen.findByTestId('aside-error')).toHaveTextContent('не відкладе його вдруге');
    await user.clear(screen.getByTestId('aside-phone'));
    await user.type(screen.getByTestId('aside-phone'), '0671234567');
    expect(screen.getByTestId('aside-error')).toHaveTextContent('за попередніми даними покупця');
    expect(screen.getByTestId('aside-submit')).not.toHaveTextContent('Перевірити ще раз');
    await user.click(screen.getByTestId('aside-submit'));
    await waitFor(() => expect(putAside).toHaveBeenCalledTimes(2));
    const [a, b] = putAside.mock.calls.map((c) => c[0] as { client_uuid: string; buyer: { phone: string } });
    expect(a!.buyer.phone).toBe('380671234576');
    expect(b!.buyer.phone).toBe('380671234567');
    expect(a!.client_uuid).not.toBe(b!.client_uuid);
  });

  it('keeps the sheet while the write is on its way, and empties the till once it lands', async () => {
    const user = userEvent.setup();
    let land: (r: TillCartResult) => void = () => undefined;
    putAside.mockImplementationOnce(() => new Promise<TillCartResult>((resolve) => (land = resolve)));
    const onCompleted = render();
    await user.click(screen.getByRole('button', { name: 'Відкласти для покупця' }));
    await user.type(screen.getByTestId('aside-phone'), '0671234567');
    await user.click(screen.getByTestId('aside-submit'));
    await waitFor(() => expect(putAside).toHaveBeenCalledTimes(1));
    await user.keyboard('{Escape}');
    await user.click(screen.getAllByRole('button', { name: 'Закрити' })[0]!);
    expect(screen.getByTestId('live-aside-sheet')).toBeInTheDocument();
    land(result());
    expect(await screen.findByTestId('aside-done')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('live-aside-sheet')).not.toBeInTheDocument();
  });

  it('offers no Viber or Telegram on the desktop till, where they open nothing', async () => {
    const user = userEvent.setup();
    shell = 'cashier';
    putAside.mockResolvedValue(result());
    render();
    await user.click(screen.getByRole('button', { name: 'Відкласти для покупця' }));
    await user.type(screen.getByTestId('aside-phone'), '0671234567');
    await user.click(screen.getByTestId('aside-submit'));
    expect(await screen.findByTestId('aside-done')).toBeInTheDocument();
    expect(screen.queryByTestId('aside-viber')).not.toBeInTheDocument();
    expect(screen.queryByTestId('aside-telegram')).not.toBeInTheDocument();
    expect(screen.getByTestId('aside-copy')).toBeInTheDocument();
    expect(screen.getByTestId('aside-desktop-hint')).toHaveTextContent('Скопіюйте повідомлення');
    // The link alone can be taken there too.
    expect(screen.getByRole('button', { name: 'Скопіювати посилання' })).toBeInTheDocument();
  });
});
