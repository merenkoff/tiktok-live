// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ЕФ10-Б: «Кошики» — the price for the buyer on a line (Е22), «Це той самий
// покупець?» (Е20) and «Новий кошик» from the desk.

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';
import type { LiveCardOffer, LiveClaim, LiveFrame, TillCartResult, TillCartSummary } from '../types';

const carts = vi.fn<[], Promise<TillCartSummary[]>>();
let cardOffer: LiveCardOffer | null = null;
const setPrice = vi.fn(async (_id: number, _p: number | null) => ({}) as LiveClaim);
const merge = vi.fn(async (_b: number, _i: number) => ({}));
const find = vi.fn(async () => [{ product_id: 5, name: 'Сукня', image_url: null, thumb_url: null, codes: ['A12'], match: 'code', code: 'A12' }]);
const frame = vi.fn<[number, string | null | undefined], Promise<LiveFrame>>();
const putAside = vi.fn<[unknown], Promise<TillCartResult>>();
const links = vi.fn(async (_ids: number[], _given: boolean) => []);

vi.mock('../lib/deskApi', async () => {
  const real = await vi.importActual<typeof import('../lib/deskApi')>('../lib/deskApi');
  return {
    ...real,
    deskApi: {
      ...real.deskApi,
      carts: () => carts(),
      cartsView: async () => ({ carts: await carts(), card: cardOffer }),
      setPrice: (id: number, p: number | null) => setPrice(id, p),
      merge: (b: number, i: number) => merge(b, i),
      find: () => find(),
      frame: (id: number, code?: string | null) => frame(id, code),
      putAside: (b: unknown) => putAside(b),
      links: (ids: number[], given: boolean) => links(ids, given),
    },
  };
});

const { CartsView } = await import('./CartsView');
const { useCarts } = await import('../hooks/useCarts');

function claim(id: number, over: Partial<LiveClaim> = {}): LiveClaim {
  return {
    id,
    broadcast_id: null,
    status: 'held',
    reason: null,
    note: null,
    source: 'till',
    comment: '',
    code: null,
    quantity: 1,
    requested: 1,
    size_text: null,
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    created_at: new Date().toISOString(),
    held_at: null,
    closed_at: null,
    online_order_id: null,
    waitlist_position: null,
    price_cents: null,
    buyer: { id: 7, tiktok_user_id: null, handle: null, nickname: null, display_name: 'Оля', source: 'till' },
    product: { id: 5, name: 'Сукня' },
    variant: { id: 51, label: '98', price_cents: 69000 },
    ...over,
  };
}

const CART: TillCartSummary = {
  buyer: {
    id: 7,
    name: 'Оля',
    source: 'till',
    display_name: 'Оля',
    handle: null,
    nickname: null,
    claimed_handle: 'mama_olia',
    phone: '380671234567',
    first_paid: false,
  },
  claims: [claim(1, { price_cents: 60000 })],
  total_cents: 60000,
  hold_until: new Date(Date.now() + 86_400_000).toISOString(),
  link: { url: 'https://shop.example/evelin/l/abc', given_at: null, opened_at: null },
  same_as: [{ id: 3, name: '@mama_olia', source: 'tiktok' }],
};

function View() {
  const state = useCarts(true);
  return <CartsView carts={state} />;
}

beforeEach(() => {
  cardOffer = null;
  carts.mockReset();
  carts.mockResolvedValue([CART]);
  setPrice.mockClear();
  merge.mockClear();
  putAside.mockReset();
  links.mockClear();
});

describe('«Кошики»: card payment (ЕФ10-Г)', () => {
  it('keeps an ordered cart with how its card stands', async () => {
    carts.mockResolvedValue([
      {
        ...CART,
        claims: [claim(1, { status: 'ordered', online_order_id: 30 })],
        same_as: [],
        orders: [
          { id: 30, number: 'І-30', status: 'new', status_text: 'нове', sold: false, paid: false, total_cents: 60000, payment: 'card_online', card: 'awaiting' },
          { id: 29, number: 'І-29', status: 'expired', status_text: 'протерміноване', sold: false, paid: false, total_cents: 60000, payment: 'card_online', card: 'failed' },
          { id: 28, number: 'І-28', status: 'new', status_text: 'нове', sold: true, paid: true, total_cents: 40000, payment: 'card_online', card: 'paid' },
        ],
      },
    ]);
    renderWithProviders(<View />);
    const list = await screen.findByTestId('cart-orders');
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Замовлення І-30 · чекає оплати карткою');
    expect(rows[0]).toHaveAttribute('data-tone', 'wait');
    expect(rows[1]).toHaveTextContent('Замовлення І-29 · карткою не оплачено — замовлення протерміноване');
    expect(rows[2]).toHaveTextContent('Замовлення І-28 · оплачено карткою');
  });

  it('says in the message the cart can be paid by card, child cards only on the owner’s switch', async () => {
    cardOffer = { child_cards: true };
    renderWithProviders(<View />);
    const viber = await screen.findByTestId('aside-viber');
    const said = () => decodeURIComponent(viber.getAttribute('href') ?? '').replace('viber://forward?text=', '');
    // Viber takes 200 characters: a shorter line about the card, the link whole and last.
    await waitFor(() => expect(said()).toContain('Можна карткою дитячих виплат.'));
    expect(said().endsWith('https://shop.example/evelin/l/abc')).toBe(true);
    expect(said().length).toBeLessThanOrEqual(200);
    // Telegram has room for the whole message and puts the link itself.
    const telegram = new URL(screen.getByTestId('aside-telegram').getAttribute('href')!);
    expect(telegram.searchParams.get('url')).toBe('https://shop.example/evelin/l/abc');
    expect(telegram.searchParams.get('text')).toContain('зокрема Дія.Карткою «Турбота про дитину»');
    expect(telegram.searchParams.get('text')!.endsWith('за цим посиланням.')).toBe(true);
  });
});

describe('«Кошики»: what leaves by each button', () => {
  const URL_OF_CART = 'https://shop.example/evelin/l/abc';
  afterEach(() => vi.unstubAllGlobals());

  function clipboard(writeText: (text: string) => Promise<void>) {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  }

  it('copies the message with the link, or the link alone, and stamps either as sent', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    clipboard(writeText);
    renderWithProviders(<View />);
    await userEvent.click(await screen.findByTestId('aside-copy'));
    expect(writeText.mock.calls[0]![0]).toContain(`за вашим посиланням: ${URL_OF_CART}`);
    expect(await screen.findByText('Повідомлення скопійовано')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('aside-copy-link'));
    expect(writeText).toHaveBeenLastCalledWith(URL_OF_CART);
    expect(await screen.findByText('Посилання скопійовано')).toBeInTheDocument();
    expect(links.mock.calls).toEqual([
      [[7], true],
      [[7], true],
    ]);
  });

  it('shows the link to copy by hand when the clipboard refuses, unstamped until it is copied', async () => {
    clipboard(async () => {
      throw new Error('denied');
    });
    renderWithProviders(<View />);
    await userEvent.click(await screen.findByTestId('aside-copy-link'));
    const box = await screen.findByTestId('aside-message');
    expect((box as HTMLTextAreaElement).value).toBe(URL_OF_CART);
    expect(links).not.toHaveBeenCalled();
    fireEvent.copy(box);
    expect(links).toHaveBeenCalledWith([7], true);
  });

  it('does not stamp the link «надіслано» by a message that has none (a queue alone)', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    clipboard(writeText);
    carts.mockResolvedValue([
      { ...CART, claims: [claim(1, { status: 'waitlist', waitlist_position: 1, expires_at: null })], hold_until: null },
    ]);
    renderWithProviders(<View />);
    await userEvent.click(await screen.findByTestId('aside-copy'));
    expect(writeText.mock.calls[0]![0]).not.toContain(URL_OF_CART);
    expect(await screen.findByText('Повідомлення скопійовано')).toBeInTheDocument();
    expect(links).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('aside-copy-link'));
    await waitFor(() => expect(links).toHaveBeenCalledWith([7], true));
  });
});

describe('«Кошики» (ЕФ10-Б)', () => {
  it('shows the agreed price over the card’s and changes it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<View />);
    const line = await screen.findByTestId('cart-line');
    expect(within(line).getByTestId('cart-line-price')).toHaveTextContent(/600 ₴\s*690 ₴/);
    await user.click(within(line).getByTestId('cart-line-price-edit'));
    const input = within(line).getByTestId('cart-line-price-input');
    await user.clear(input);
    await user.type(input, '550');
    await user.click(within(line).getByTestId('cart-line-price-save'));
    await waitFor(() => expect(setPrice).toHaveBeenCalledWith(1, 55000));
    expect(carts.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('joins the till buyer into the broadcast’s after a question (Е20)', async () => {
    const user = userEvent.setup();
    renderWithProviders(<View />);
    const same = await screen.findByTestId('cart-same');
    expect(same).toHaveTextContent('@mama_olia (з ефіру)');
    await user.click(within(same).getByTestId('cart-same-ask'));
    expect(merge).not.toHaveBeenCalled();
    await user.click(within(same).getByTestId('cart-same-yes'));
    await waitFor(() => expect(merge).toHaveBeenCalledWith(7, 3));
  });

  it('makes a new cart from the desk with a price per piece', async () => {
    const user = userEvent.setup();
    carts.mockResolvedValue([]);
    frame.mockResolvedValue({
      product: { id: 5, name: 'Сукня', image_url: null, thumb_url: null },
      code: 'A12',
      filter: {},
      codes: [],
      variants: [
        { id: 51, label: '98', attributes: {}, price_cents: 69000, compare_at_cents: null, stock: 3, free: 2, held: 1, waitlist: 0 },
        { id: 52, label: '104', attributes: {}, price_cents: 69000, compare_at_cents: null, stock: 0, free: 0, held: 0, waitlist: 0 },
      ],
    });
    putAside.mockResolvedValue({
      buyer: { id: 9, name: '@mama', phone: null, handle: 'mama', claimed_handle: null, created: true },
      claims: [claim(4, { price_cents: 50000, quantity: 2, buyer: { id: 9, tiktok_user_id: '@mama', handle: 'mama', nickname: null } })],
      short: [],
      link: null,
      link_error: 'Вітрину вимкнено.',
      replay: false,
    });
    renderWithProviders(<View />);
    expect(await screen.findByTestId('carts-empty')).toBeInTheDocument();
    await user.click(screen.getByTestId('carts-new'));
    await user.type(screen.getByTestId('product-search-input'), 'A12');
    await user.click(screen.getByRole('button', { name: 'Знайти' }));
    await user.click(await screen.findByRole('button', { name: 'A12' }));
    const sizes = await screen.findAllByTestId('carts-new-variant');
    expect(sizes[1]).toBeDisabled();
    await user.click(sizes[0]!);
    await user.click(sizes[0]!);
    // Emptying the count to type another keeps the line and its price (#672).
    await user.type(screen.getByTestId('carts-new-price'), '500');
    await user.clear(screen.getByTestId('carts-new-quantity'));
    expect(screen.getAllByTestId('carts-new-price')).toHaveLength(1);
    expect(screen.getByTestId('carts-new-next')).toBeDisabled();
    await user.type(screen.getByTestId('carts-new-quantity'), '2');
    await user.click(screen.getByTestId('carts-new-next'));
    await user.type(screen.getByTestId('aside-handle'), 'mama');
    await user.click(screen.getByTestId('aside-submit'));
    await waitFor(() => expect(putAside).toHaveBeenCalledTimes(1));
    expect(putAside.mock.calls[0]![0]).toMatchObject({
      buyer: { handle: 'mama' },
      lines: [{ variant_id: 51, quantity: 2, total_cents: 100000 }],
    });
    expect(await screen.findByTestId('aside-link-error')).toHaveTextContent('Вітрину вимкнено.');
    // Without a link the message asks for the delivery in words, and goes all the same.
    expect(decodeURIComponent(screen.getByTestId('aside-viber').getAttribute('href')!)).toContain('Відклали для вас');
  });
});
