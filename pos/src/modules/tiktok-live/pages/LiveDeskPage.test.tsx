// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Screen-level smoke tests: the three bootstrap states the operator can land
// in, and that the feed + controls are wired to the hooks underneath.

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';
import { FakeWebSocket, installFakeWebSocket } from '../test-support';
import { HostTooOldError } from '../lib/hostPlatform';
import { resetReportedFailures } from '../lib/diagnostics';
import type {
  LiveBroadcastSummary,
  LiveBuyerLink,
  LiveBuyerRef,
  LiveClaim,
  LiveDesk,
  LiveFindItem,
  LiveFrame,
  LiveSession,
  SessionLog,
} from '../types';

const actual = await vi.importActual<typeof import('../lib/liveClient')>('../lib/liveClient');

const bridgeToken = vi.fn<[{ force?: boolean }?], Promise<string>>();
const getCurrentSession = vi.fn<[], Promise<LiveSession | null>>();
const getSessionLogs = vi.fn<[number?], Promise<SessionLog[]>>();
const startSession = vi.fn<[], Promise<LiveSession>>();
const stopSession = vi.fn<[], Promise<{ success: boolean }>>();
let username: string | null = 'demo_live';

vi.mock('../lib/liveClient', async () => {
  const real = await vi.importActual<typeof import('../lib/liveClient')>('../lib/liveClient');
  return {
    ...real,
    bridgeToken: (opts?: { force?: boolean }) => bridgeToken(opts),
    liveUsername: () => username,
    liveClient: {
      bridgeToken: (opts?: { force?: boolean }) => bridgeToken(opts),
      getCurrentSession: () => getCurrentSession(),
      getSessionLogs: (limit?: number) => getSessionLogs(limit),
      startSession: () => startSession(),
      stopSession: () => stopSession(),
    },
  };
});

const deskRead = vi.fn<[], Promise<LiveDesk>>();
const deskFind = vi.fn<[string], Promise<LiveFindItem[]>>();
const deskFrame = vi.fn<[number, (string | null)?], Promise<LiveFrame>>();
const deskChoose = vi.fn<[number, number], Promise<LiveClaim>>();
const deskCancel = vi.fn<[number], Promise<LiveClaim>>();
const deskAdd = vi.fn<[LiveBuyerRef, number, string?], Promise<LiveClaim>>();
const deskReadBroadcast = vi.fn<[number], Promise<LiveDesk>>();
const deskBroadcasts = vi.fn<[], Promise<LiveBroadcastSummary[]>>();
const deskLinks = vi.fn<[readonly number[], boolean?], Promise<LiveBuyerLink[]>>();

vi.mock('../lib/deskApi', async () => {
  const real = await vi.importActual<typeof import('../lib/deskApi')>('../lib/deskApi');
  return {
    ...real,
    deskApi: {
      read: () => deskRead(),
      find: (q: string) => deskFind(q),
      frame: (id: number, code?: string | null) => deskFrame(id, code),
      chooseVariant: (claim: number, variant: number) => deskChoose(claim, variant),
      cancel: (claim: number) => deskCancel(claim),
      add: (buyer: LiveBuyerRef, variant: number, comment?: string) => deskAdd(buyer, variant, comment),
      readBroadcast: (id: number) => deskReadBroadcast(id),
      broadcasts: () => deskBroadcasts(),
      links: (ids: readonly number[], given?: boolean) => deskLinks(ids, given),
    },
  };
});

const { LiveDeskPage } = await import('./LiveDeskPage');

const STORE = 7;

function claim(id: number, overrides: Partial<LiveClaim> = {}): LiveClaim {
  return {
    id,
    broadcast_id: 1,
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
    created_at: new Date(Date.now() - (100 - id) * 1000).toISOString(),
    held_at: null,
    closed_at: null,
    online_order_id: null,
    waitlist_position: null,
    buyer: { id: id + 100, tiktok_user_id: `70${id}`, handle: `buyer_${id}`, nickname: null },
    product: { id: 5, name: 'Сукня «Ромашка»' },
    variant: { id: 51, label: 'біла · 98', price_cents: 69000 },
    ...overrides,
  };
}

const FRAME: LiveFrame = {
  product: { id: 5, name: 'Сукня «Ромашка»', image_url: null, thumb_url: null },
  code: 'A12',
  filter: {},
  codes: [{ code: 'A12', filter: {} }],
  variants: [
    { id: 51, label: 'біла · 98', attributes: { color: 'біла', size: '98' }, price_cents: 69000, compare_at_cents: 89000, stock: 1, free: 0, held: 1, waitlist: 1 },
    { id: 52, label: 'біла · 104', attributes: { color: 'біла', size: '104' }, price_cents: 69000, compare_at_cents: 89000, stock: 2, free: 2, held: 0, waitlist: 0 },
  ],
};

function deskWith(claims: LiveClaim[], live = true): LiveDesk {
  return {
    store_id: STORE,
    broadcast: { id: 1, started_at: new Date(Date.now() - 42_000).toISOString(), ended_at: null, end_reason: null, live },
    settings: { hold_minutes: 120, night_pause: true, waitlist_limit: 10 },
    claims,
  };
}

const running: LiveSession = {
  id: 1,
  user_id: 42,
  status: 'running',
  started_at: new Date(Date.now() - 65_000).toISOString(),
};

function log(id: number, overrides: Partial<SessionLog> = {}): SessionLog {
  return {
    id,
    session_id: 1,
    user_id: 42,
    log_type: 'tiktok_comment',
    message: `коментар ${id}`,
    created_at: '2026-09-07T10:00:00.000Z',
    ...overrides,
  };
}

describe('LiveDeskPage', () => {
  let restore: () => void;

  beforeEach(() => {
    restore = installFakeWebSocket();
    resetReportedFailures();
    // Failure paths below log their support code on purpose; keep it out of the
    // suite output rather than asserting on console noise.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    username = 'demo_live';
    bridgeToken.mockReset().mockResolvedValue('live-token');
    getCurrentSession.mockReset().mockResolvedValue(null);
    getSessionLogs.mockReset().mockResolvedValue([]);
    startSession.mockReset().mockResolvedValue(running);
    stopSession.mockReset().mockResolvedValue({ success: true });
    deskRead.mockReset().mockResolvedValue({ ...deskWith([]), broadcast: null });
    deskFind.mockReset().mockResolvedValue([]);
    deskFrame.mockReset().mockResolvedValue(FRAME);
    deskChoose.mockReset();
    deskCancel.mockReset();
    deskAdd.mockReset();
    deskReadBroadcast.mockReset();
    deskBroadcasts.mockReset().mockResolvedValue([]);
    deskLinks.mockReset().mockImplementation(async (ids, given) =>
      ids.map((id) => ({
        buyer_id: id,
        url: `https://shop.the-live.shop/evelin/l/tok${id}`,
        given_at: given ? new Date().toISOString() : null,
        opened_at: null,
      }))
    );
    localStorage.clear();
  });

  afterEach(() => {
    restore();
    vi.restoreAllMocks();
  });

  /** An axios-shaped rejection — what the bridge call really throws. */
  function axiosError(status: number) {
    return Object.assign(new Error(`status ${status}`), { response: { status } });
  }

  it('tells the operator to connect the store when the bridge says it is not configured', async () => {
    bridgeToken.mockRejectedValue(new actual.LiveNotConfiguredError());
    renderWithProviders(<LiveDeskPage />);

    expect(await screen.findByText(/не під.єднано до TikTok LIVE/i)).toBeInTheDocument();
    expect(screen.getByText(/Налаштуваннях/i)).toBeInTheDocument();
    // No point offering broadcast controls the store cannot use.
    expect(screen.queryByTestId('session-start')).not.toBeInTheDocument();
    // Even the "just configure it" screen carries a code — this is a very
    // likely support call, and CFG tells us it is an errand, not a fault.
    expect(screen.getByTestId('live-support-code')).toHaveTextContent(/^TL-CFG-/);
  });

  it('tells the operator to update the app when the shell is older than the module', async () => {
    bridgeToken.mockRejectedValue(new HostTooOldError(['apiOrigin', 'api.liveSessionToken']));
    renderWithProviders(<LiveDeskPage />);

    expect(await screen.findByText(/Застосунок каси застарів/i)).toBeInTheDocument();
    expect(screen.getByTestId('live-support-code')).toHaveTextContent(/^TL-HOST-/);
  });

  it('points at the server, not the till, when the bridge route is missing', async () => {
    bridgeToken.mockRejectedValue(axiosError(404));
    renderWithProviders(<LiveDeskPage />);

    expect(await screen.findByText(/Сервер не підтримує модуль ефіру/i)).toBeInTheDocument();
    expect(screen.getByTestId('live-support-code')).toHaveTextContent(/^TL-SRV404-/);
  });

  it('says the till is offline when nothing answered', async () => {
    bridgeToken.mockRejectedValue(new Error('Network Error'));
    renderWithProviders(<LiveDeskPage />);

    expect(await screen.findByText(/Немає зʼєднання з сервером/i)).toBeInTheDocument();
    expect(screen.getByTestId('live-support-code')).toHaveTextContent(/^TL-NET-/);
  });

  it('exposes the full diagnostic for pasting, without leaking the token', async () => {
    bridgeToken.mockRejectedValue(axiosError(500));
    renderWithProviders(<LiveDeskPage />);

    await screen.findByTestId('live-support-code');
    const details = screen.getByText(/"module": "tiktok-live"/);
    expect(details.textContent).toContain('"reason": "server_error"');
    expect(details.textContent).toContain('"hostVersion"');
    expect(details.textContent).not.toMatch(/live-token|Bearer/);
  });

  it('offers a retry that clears the failure once the cause is gone', async () => {
    bridgeToken.mockRejectedValueOnce(new Error('offline'));
    renderWithProviders(<LiveDeskPage />);

    const retry = await screen.findByRole('button', { name: /Спробувати ще раз/i });
    bridgeToken.mockResolvedValue('live-token');
    await userEvent.click(retry);

    expect(await screen.findByTestId('session-start')).toBeInTheDocument();
    expect(screen.queryByTestId('live-support-code')).not.toBeInTheDocument();
  });

  it('shows a stopped broadcast with the start control and an empty desk', async () => {
    renderWithProviders(<LiveDeskPage />);

    expect(await screen.findByTestId('session-start')).toBeInTheDocument();
    expect(screen.getByTestId('session-status')).toHaveTextContent('Зупинена');
    expect(await screen.findByText(/Заявки з’являться тут/)).toBeInTheDocument();
    expect(screen.getByText(/@demo_live/)).toBeInTheDocument();
  });

  it('starts the broadcast and swaps in the stop control', async () => {
    renderWithProviders(<LiveDeskPage />);
    const start = await screen.findByTestId('session-start');

    getCurrentSession.mockResolvedValue(running);
    await userEvent.click(start);

    expect(startSession).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('session-stop')).toBeInTheDocument();
    expect(screen.getByTestId('session-status')).toHaveTextContent('Активна');
    // A session with no catalogue broadcast says why the desk stays empty.
    expect(await screen.findByText(/Ефір іде без каталогу/)).toBeInTheDocument();
  });

  it('falls back to the feed it had when the server has no desk', async () => {
    deskRead.mockRejectedValue(axiosError(404));
    getCurrentSession.mockResolvedValue(running);
    getSessionLogs.mockResolvedValue([log(1), log(2, { log_type: 'order', message: 'Замовлення #1' })]);

    renderWithProviders(<LiveDeskPage />);
    await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
    await act(async () => {
      FakeWebSocket.last().open();
    });

    await waitFor(() => expect(screen.getAllByTestId('live-log-row')).toHaveLength(2));
    expect(screen.getByText('Замовлення #1')).toBeInTheDocument();
    expect(await screen.findByText(/^00:01:0\d$/)).toBeInTheDocument();

    await act(async () => {
      FakeWebSocket.last().emit({
        type: 'log',
        log: log(3, { log_type: 'error', message: 'Збій' }),
      });
    });
    await waitFor(() => expect(screen.getAllByTestId('live-log-row')).toHaveLength(3));
    expect(screen.getByText('Збій')).toBeInTheDocument();
  });

  it('shows the claims with their status and the broadcast with its time and totals', async () => {
    deskRead.mockResolvedValue(
      deskWith([
        claim(1),
        claim(2, { status: 'waitlist', waitlist_position: 1, held_at: null }),
        claim(3, { status: 'unmatched', reason: 'unknown_code', code: null, product: null, variant: null, comment: 'беру' }),
      ])
    );
    renderWithProviders(<LiveDeskPage />);

    const rows = await screen.findAllByTestId('claim-row');
    // Newest first.
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(['unmatched', 'waitlist', 'held']);
    expect(screen.getByText('у черзі #1')).toBeInTheDocument();
    expect(screen.getByText('не з каталогу')).toBeInTheDocument();
    expect(screen.getByTestId('session-status')).toHaveTextContent(/В ефірі 00:4\d/);
    expect(screen.getByTestId('desk-totals')).toHaveTextContent('Взято 1 · 690 ₴ · черга 1 · потребують дії 1');
    // Nothing in the frame: the unmatched row says how to give it a product.
    expect(screen.getByText(/Покажіть товар у кадрі, щоб приписати/)).toBeInTheDocument();
  });

  it('asks the size in one tap: the row carries its sizes and the choice holds the goods', async () => {
    const waiting = claim(4, { status: 'needs_size', reason: 'no_size', variant: null, size_text: null, comment: 'A12' });
    deskRead.mockResolvedValue(deskWith([waiting]));
    deskChoose.mockResolvedValue(claim(4, { status: 'held', variant: { id: 52, label: 'біла · 104', price_cents: 69000 } }));
    renderWithProviders(<LiveDeskPage />);

    const row = await screen.findByTestId('claim-row');
    const size = await within(row).findByRole('button', { name: /104/ });
    expect(deskFrame).toHaveBeenCalledWith(5, 'A12');
    await userEvent.click(size);

    expect(deskChoose).toHaveBeenCalledWith(4, 52);
    await waitFor(() => expect(screen.getByTestId('claim-row')).toHaveAttribute('data-status', 'held'));
  });

  it('puts a product into the frame by its code, with the sizes and what to say', async () => {
    deskRead.mockResolvedValue(deskWith([]));
    deskFind.mockResolvedValue([
      { product_id: 5, name: 'Сукня «Ромашка»', image_url: null, thumb_url: null, codes: ['A12'], match: 'code', code: 'A12' },
    ]);
    renderWithProviders(<LiveDeskPage />);

    await userEvent.type(await screen.findByTestId('frame-search'), 'а12{Enter}');
    expect(deskFind).toHaveBeenCalledWith('а12');
    expect(await screen.findByTestId('frame-name')).toHaveTextContent('Сукня «Ромашка»');
    expect(screen.getAllByTestId('frame-cell')).toHaveLength(2);
    expect(screen.getByTestId('frame-hint')).toHaveTextContent('Ще є: 104. 98 — закінчився, пишіть у чергу.');
    // Kept on this device: a reload in the middle of a broadcast keeps the frame.
    expect(JSON.parse(localStorage.getItem(`tiktok-live:frame:${STORE}`) ?? '{}')).toEqual({ productId: 5, code: 'A12' });
  });

  it('adds a claim live from the socket and gives a chat comment the product in the frame', async () => {
    deskRead.mockResolvedValue(deskWith([]));
    localStorage.setItem(`tiktok-live:frame:${STORE}`, JSON.stringify({ productId: 5, code: 'A12' }));
    getSessionLogs.mockResolvedValue([
      log(9, {
        message: '🎬 Comment from mama_ivy: беру',
        data: { comment: 'беру', tiktok_user_id: '7009', handle: 'mama_ivy', nickname: 'Іва' },
      }),
    ]);
    deskAdd.mockResolvedValue(claim(20, { source: 'manual', comment: 'беру', variant: { id: 52, label: 'біла · 104', price_cents: 69000 } }));
    renderWithProviders(<LiveDeskPage />);

    await screen.findByTestId('frame-name');
    await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
    await act(async () => {
      FakeWebSocket.last().open();
    });

    // Another store's frame is not this desk's.
    await act(async () => {
      FakeWebSocket.last().emit({ type: 'liveClaim', storeId: STORE + 1, claim: claim(30) });
    });
    await act(async () => {
      FakeWebSocket.last().emit({ type: 'liveClaim', storeId: STORE, claim: claim(31) });
    });
    await waitFor(() => expect(screen.getAllByTestId('claim-row')).toHaveLength(1));
    expect(screen.getByText('@buyer_31')).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'Додати заявку для @mama_ivy' }));
    await userEvent.click(within(screen.getByTestId('chat-list')).getByRole('button', { name: /104/ }));
    expect(deskAdd).toHaveBeenCalledWith({ tiktok_user_id: '7009', handle: 'mama_ivy', nickname: 'Іва' }, 52, 'беру');
    await waitFor(() => expect(screen.getAllByTestId('claim-row')).toHaveLength(2));
  });

  it('cancels a hold only after a second tap', async () => {
    deskRead.mockResolvedValue(deskWith([claim(1)]));
    deskCancel.mockResolvedValue(claim(1, { status: 'cancelled', reason: 'desk' }));
    renderWithProviders(<LiveDeskPage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Скасувати' }));
    expect(deskCancel).not.toHaveBeenCalled();
    expect(screen.getByText(/Річ отримає наступний у черзі/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Так, скасувати' }));
    expect(deskCancel).toHaveBeenCalledWith(1);
    await waitFor(() => expect(screen.getByTestId('claim-row')).toHaveAttribute('data-status', 'cancelled'));
  });
  describe('on a phone', () => {
    beforeEach(() => {
      // Narrower than Tailwind's `lg`: the one-column desk (ЕФ3-Б).
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('draws the three newest open claims large and keeps an older one that waits a tap away', async () => {
      deskRead.mockResolvedValue(
        deskWith([
          claim(1, { status: 'needs_size', reason: 'no_size', variant: null, size_text: null, comment: 'A12' }),
          claim(2),
          claim(3, { status: 'cancelled', reason: 'desk' }),
          claim(4),
          claim(5, { status: 'waitlist', waitlist_position: 1 }),
          claim(6),
        ])
      );
      renderWithProviders(<LiveDeskPage />);

      const recent = await screen.findByTestId('desk-recent');
      expect(screen.getByTestId('live-desk')).toHaveAttribute('data-layout', 'phone');
      // The cancelled claim is history, not one of the three.
      expect(within(recent).getAllByTestId('claim-row').map((r) => r.getAttribute('data-status'))).toEqual([
        'held',
        'waitlist',
        'held',
      ]);
      expect(screen.getByTestId('desk-totals')).toHaveTextContent('Взято 3 · 2 070 ₴ · черга 1 · дія 1');
      // The whole list and the chat are not on screen until asked for.
      expect(screen.queryByTestId('desk-claims')).not.toBeInTheDocument();
      expect(screen.queryByTestId('desk-chat')).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId('desk-more-action'));
      const list = await screen.findByTestId('desk-claims');
      expect(within(list).getAllByTestId('claim-row').map((r) => r.getAttribute('data-status'))).toEqual(['needs_size']);
      expect(within(list).getByRole('tab', { name: /Дія/ })).toHaveAttribute('aria-selected', 'true');

      await userEvent.click(screen.getByTestId('desk-open-chat'));
      expect(screen.queryByTestId('desk-claims')).not.toBeInTheDocument();
      expect(await screen.findByTestId('desk-chat')).toBeInTheDocument();
    });

    it('chooses a size in one tap on a large row', async () => {
      const waiting = claim(4, { status: 'needs_size', reason: 'no_size', variant: null, size_text: null, comment: 'A12' });
      deskRead.mockResolvedValue(deskWith([waiting]));
      deskChoose.mockResolvedValue(claim(4, { status: 'held', variant: { id: 52, label: 'біла · 104', price_cents: 69000 } }));
      renderWithProviders(<LiveDeskPage />);

      const recent = await screen.findByTestId('desk-recent');
      await userEvent.click(await within(recent).findByRole('button', { name: /104/ }));
      expect(deskChoose).toHaveBeenCalledWith(4, 52);
      await waitFor(() => expect(within(recent).getByTestId('claim-row')).toHaveAttribute('data-status', 'held'));
    });

    it('starts from a full-width button and asks before it stops', async () => {
      renderWithProviders(<LiveDeskPage />);
      const start = await screen.findByTestId('session-start');
      expect(start.className).toContain('w-full');

      getCurrentSession.mockResolvedValue(running);
      await userEvent.click(start);
      await userEvent.click(await screen.findByTestId('session-stop-ask'));
      expect(stopSession).not.toHaveBeenCalled();
      expect(screen.getByText(/взяті речі триматимуться ще 2 год/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Ні, ще ведемо' }));
      expect(screen.queryByTestId('session-stop')).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('session-stop-ask'));
      getCurrentSession.mockResolvedValue(null);
      await userEvent.click(screen.getByTestId('session-stop'));
      expect(stopSession).toHaveBeenCalledTimes(1);
      expect(await screen.findByTestId('session-start')).toBeInTheDocument();
    });
  });
  describe('review and preparation (ЕФ4)', () => {
    const ENDED = {
      id: 2,
      started_at: '2026-12-02T17:00:00.000Z',
      ended_at: '2026-12-02T18:10:00.000Z',
      end_reason: 'stop',
      live: false,
    };

    function summary(id: number, overrides: Partial<LiveBroadcastSummary> = {}): LiveBroadcastSummary {
      return { ...ENDED, id, claims: 4, buyers: 3, held: 1, held_cents: 69000, waitlist: 1, action: 2, ...overrides };
    }

    function reviewDesk(claims: LiveClaim[]): LiveDesk {
      return { ...deskWith([]), broadcast: ENDED, claims };
    }

    const held = claim(1, { broadcast_id: 2, expires_at: '2026-12-02T20:10:00.000Z' });
    const queued = claim(2, {
      broadcast_id: 2,
      status: 'waitlist',
      waitlist_position: 1,
      buyer: held.buyer,
      variant: { id: 52, label: 'біла · 104', price_cents: 69000 },
    });
    const stray = claim(3, { broadcast_id: 2, status: 'unmatched', reason: 'unknown_code', code: null, product: null, variant: null, comment: 'Z99 98 беру' });

    it('lists the buyers of the newest broadcast with their sum and a message to send', async () => {
      deskBroadcasts.mockResolvedValue([summary(2), summary(1, { started_at: '2026-12-01T17:00:00.000Z' })]);
      deskReadBroadcast.mockResolvedValue(reviewDesk([held, queued, stray]));
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      renderWithProviders(<LiveDeskPage />, { route: '/live?view=review' });

      const buyers = await screen.findByTestId('review-buyers');
      expect(deskReadBroadcast).toHaveBeenCalledWith(2);
      const first = within(buyers).getAllByTestId('review-buyer')[0]!;
      expect(first).toHaveTextContent('@buyer_1');
      expect(within(first).getByTestId('review-buyer-sum')).toHaveTextContent('690 ₴');
      expect(first).toHaveTextContent('у черзі #1');

      await userEvent.click(within(first).getByTestId('review-copy'));
      const text = writeText.mock.calls[0]![0] as string;
      expect(text).toContain('Вітаємо, @buyer_1!');
      expect(text).toContain('• Сукня «Ромашка» · біла · 98 — 690 ₴');
      expect(text).toContain('У черзі: Сукня «Ромашка» · біла · 104 (ви 1-і)');
      expect(within(first).getByTestId('review-copy')).toHaveTextContent('Скопійовано');

      // The waiting list and the row that still needs the desk.
      expect(screen.getByTestId('review-waitlist')).toHaveTextContent('@buyer_1');
      expect(within(screen.getByTestId('review-actions')).getByTestId('claim-row')).toHaveAttribute('data-status', 'unmatched');

      // Another broadcast from the list.
      deskReadBroadcast.mockResolvedValue({ ...reviewDesk([]), broadcast: { ...ENDED, id: 1 } });
      await userEvent.selectOptions(screen.getByTestId('review-broadcast'), '1');
      expect(deskReadBroadcast).toHaveBeenLastCalledWith(1);
      vi.unstubAllGlobals();
    });

    it('gives each buyer their own link: made as the review opens, copied with the message, then «sent» (ЕФ5)', async () => {
      const paid = claim(7, { broadcast_id: 2, status: 'ordered', online_order_id: 9 });
      deskBroadcasts.mockResolvedValue([summary(2)]);
      deskReadBroadcast.mockResolvedValue({
        ...reviewDesk([held, paid]),
        links: true,
        buyers: [
          { id: 101, link: { made: false, given_at: null, opened_at: null } },
          { id: 107, link: { made: true, given_at: '2026-12-02T18:20:00.000Z', opened_at: '2026-12-02T18:30:00.000Z' } },
        ],
        orders: [
          { id: 9, number: 'І-9', status: 'shipped', status_text: 'відправлене', sold: true, paid: true, total_cents: 69000 },
        ],
      });
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      renderWithProviders(<LiveDeskPage />, { route: '/live?view=review' });

      const buyers = await screen.findByTestId('review-buyers');
      // The links of those who hold goods are made at once, without a «sent» stamp.
      await waitFor(() => expect(deskLinks).toHaveBeenCalledWith([101], false));
      const [first, second] = within(buyers).getAllByTestId('review-buyer');
      expect(within(first!).getByTestId('review-link-state')).toHaveTextContent('Посилання ще не надіслано');
      expect(within(second!).getByTestId('review-link-state')).toHaveTextContent('Оплачено · І-9');
      expect(within(second!).queryByTestId('review-copy')).not.toBeInTheDocument();
      expect(screen.getByTestId('review-links-count')).toHaveTextContent('посилання надіслано 0 з 1');

      await userEvent.click(within(first!).getByTestId('review-copy'));
      const text = writeText.mock.calls[0]![0] as string;
      expect(text).toContain('Оформіть доставку й оплату за вашим посиланням: https://shop.the-live.shop/evelin/l/tok101');
      expect(text).not.toContain('Нової Пошти');
      await waitFor(() => expect(deskLinks).toHaveBeenLastCalledWith([101], true));
      await waitFor(() => expect(within(first!).getByTestId('review-link-state')).toHaveTextContent('Посилання надіслано'));
      expect(within(first!).getByTestId('review-copy')).toHaveTextContent('Скопійовано');

      // «Посилання всім»: one short list, the next message a reminder.
      await userEvent.click(screen.getByTestId('review-links-all'));
      const rows = within(screen.getByTestId('review-links-list')).getAllByTestId('review-link-row');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toHaveTextContent('@buyer_1');
      expect(within(rows[0]!).getByTestId('review-copy')).toHaveTextContent('Скопіювати нагадування');
      vi.unstubAllGlobals();
    });

    it('stamps «надіслано» only once the text left: not on a refused clipboard, yes on a copy by hand (ЕФ5)', async () => {
      deskBroadcasts.mockResolvedValue([summary(2)]);
      deskReadBroadcast.mockResolvedValue({
        ...reviewDesk([held]),
        links: true,
        buyers: [{ id: 101, link: { made: false, given_at: null, opened_at: null } }],
        orders: [],
      });
      const writeText = vi.fn().mockRejectedValue(new Error('denied'));
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      renderWithProviders(<LiveDeskPage />, { route: '/live?view=review' });

      const buyers = await screen.findByTestId('review-buyers');
      await waitFor(() => expect(deskLinks).toHaveBeenCalledWith([101], false));
      const [first] = within(buyers).getAllByTestId('review-buyer');
      await userEvent.click(within(first!).getByTestId('review-copy'));
      const box = await within(first!).findByTestId('review-message');
      expect((box as HTMLTextAreaElement).value).toContain('/evelin/l/tok101');
      expect(deskLinks).not.toHaveBeenCalledWith([101], true);
      expect(within(first!).getByTestId('review-link-state')).toHaveTextContent('Посилання ще не надіслано');

      // The host copies the shown text by hand: that is the sending, stamped once.
      fireEvent.copy(box);
      fireEvent.copy(box);
      await waitFor(() => expect(deskLinks).toHaveBeenLastCalledWith([101], true));
      expect(deskLinks.mock.calls.filter(([, given]) => given === true)).toHaveLength(1);
      await waitFor(() => expect(within(first!).getByTestId('review-link-state')).toHaveTextContent('Посилання надіслано'));
      vi.unstubAllGlobals();
    });

    it('keeps the old message and says why where the storefront is off (ЕФ5)', async () => {
      deskBroadcasts.mockResolvedValue([summary(2)]);
      deskReadBroadcast.mockResolvedValue({ ...reviewDesk([held]), links: false, buyers: [], orders: [] });
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      renderWithProviders(<LiveDeskPage />, { route: '/live?view=review' });

      expect(await screen.findByTestId('review-links-off')).toHaveTextContent('інтернет-магазин');
      expect(screen.queryByTestId('review-links-all')).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('review-copy'));
      expect(writeText.mock.calls[0]![0]).toContain('Нової Пошти');
      expect(deskLinks).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });

    it('binds a claim not from the catalogue to a product found by search', async () => {
      deskBroadcasts.mockResolvedValue([summary(2)]);
      deskReadBroadcast.mockResolvedValue(reviewDesk([stray]));
      deskFind.mockResolvedValue([
        { product_id: 5, name: 'Сукня «Ромашка»', image_url: null, thumb_url: null, codes: ['A12'], match: 'code', code: 'A12' },
      ]);
      deskChoose.mockResolvedValue({ ...stray, status: 'held', product: { id: 5, name: 'Сукня «Ромашка»' }, variant: { id: 52, label: 'біла · 104', price_cents: 69000 } });
      renderWithProviders(<LiveDeskPage />, { route: '/live?view=review' });

      const actions = await screen.findByTestId('review-actions');
      await userEvent.click(within(actions).getByTestId('bind-open'));
      await userEvent.type(within(actions).getByTestId('product-search-input'), 'A12');
      await userEvent.click(within(actions).getByRole('button', { name: 'Знайти' }));
      await userEvent.click(await within(actions).findByRole('button', { name: 'A12' }));
      expect(deskFrame).toHaveBeenCalledWith(5, 'A12');
      await userEvent.click(await within(actions).findByRole('button', { name: /104/ }));
      expect(deskChoose).toHaveBeenCalledWith(3, 52);
      // Held now: it leaves the red rows and joins the buyers.
      await waitFor(() => expect(screen.queryByTestId('review-actions')).not.toBeInTheDocument());
      expect(screen.getByTestId('review-buyers')).toHaveTextContent('690 ₴');
    });

    it('releases everything a buyer holds or queues for, after a question', async () => {
      deskBroadcasts.mockResolvedValue([summary(2)]);
      deskReadBroadcast.mockResolvedValue(reviewDesk([held, queued]));
      deskCancel.mockImplementation(async (id: number) => ({ ...(id === 1 ? held : queued), status: 'cancelled' as const }));
      renderWithProviders(<LiveDeskPage />, { route: '/live?view=review' });

      const card = await screen.findByTestId('review-buyer');
      await userEvent.click(within(card).getByTestId('review-release-ask'));
      expect(deskCancel).not.toHaveBeenCalled();
      await userEvent.click(within(card).getByTestId('review-release'));
      await waitFor(() => expect(deskCancel).toHaveBeenCalledTimes(2));
      expect(deskCancel.mock.calls.map((c) => c[0])).toEqual([1, 2]);
      await waitFor(() => expect(screen.queryByTestId('review-buyers')).not.toBeInTheDocument());
    });

    it('reviews what the desk shows when the server keeps no list of broadcasts', async () => {
      deskBroadcasts.mockRejectedValue(axiosError(404));
      deskRead.mockResolvedValue(reviewDesk([held]));
      renderWithProviders(<LiveDeskPage />, { route: '/live?view=review' });

      expect(await screen.findByTestId('review-buyer')).toHaveTextContent('@buyer_1');
      expect(screen.queryByTestId('review-broadcast')).not.toBeInTheDocument();
      expect(deskReadBroadcast).not.toHaveBeenCalled();
    });

    it('links the ended broadcast on the desk to its review', async () => {
      deskRead.mockResolvedValue(reviewDesk([held]));
      deskBroadcasts.mockResolvedValue([summary(2)]);
      deskReadBroadcast.mockResolvedValue(reviewDesk([held]));
      renderWithProviders(<LiveDeskPage />);

      await userEvent.click(await screen.findByTestId('desk-to-review'));
      expect(await screen.findByTestId('live-review')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Розбір' })).toHaveAttribute('aria-selected', 'true');
    });

    it('keeps the list for the broadcast on this device, checks stock and puts an item into the frame', async () => {
      deskRead.mockResolvedValue(deskWith([]));
      deskFind.mockResolvedValue([
        { product_id: 5, name: 'Сукня «Ромашка»', image_url: null, thumb_url: null, codes: ['A12'], match: 'code', code: 'A12' },
      ]);
      const print = vi.spyOn(window, 'print').mockImplementation(() => {});
      renderWithProviders(<LiveDeskPage />, { route: '/live?view=prep' });

      const search = await screen.findByTestId('prep-search');
      await userEvent.type(within(search).getByTestId('product-search-input'), 'A12');
      await userEvent.click(within(search).getByRole('button', { name: 'Додати' }));
      await userEvent.click(await within(search).findByRole('button', { name: 'A12' }));

      const row = await screen.findByTestId('prep-row');
      expect(row).toHaveTextContent('A12');
      await waitFor(() => expect(row).toHaveTextContent('Частини розмірів уже немає'));
      expect(JSON.parse(localStorage.getItem(`tiktok-live:prep:${STORE}`)!)).toEqual([
        { productId: 5, code: 'A12', name: 'Сукня «Ромашка»' },
      ]);

      await userEvent.click(screen.getByTestId('prep-print'));
      expect(print).toHaveBeenCalled();
      expect(document.body.querySelector('.act-print-area')).toHaveTextContent('A12');

      await userEvent.click(within(row).getByTestId('prep-show'));
      const chips = await screen.findByTestId('frame-prepared');
      expect(within(chips).getByRole('button', { name: 'A12' })).toHaveAttribute('aria-pressed', 'true');
      expect(JSON.parse(localStorage.getItem(`tiktok-live:frame:${STORE}`)!)).toEqual({ productId: 5, code: 'A12' });
    });
  });
});
