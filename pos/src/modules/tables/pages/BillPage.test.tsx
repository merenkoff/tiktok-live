// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The bill screen end to end inside the module: what is owed stays apart from
// what is only typed, a dish that asks a question asks it, «На кухню» locks
// the round, and a refusal arrives in the server's own words.

import 'fake-indexeddb/auto';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';
import type { Bill, BillLine, BillRound } from '../lib/types';

const posRequest = vi.fn();
const getCatalog = vi.fn();
// The bill's «Клієнт» picker is the till's own, searching through the host's client.
const listCustomers = vi.fn();
const navigate = vi.fn();
// The menu's «re-read what is left», counted (the bill bumps its epoch after a write that moved stock).
const refreshCatalog = vi.fn();
// What the hall map hands the bill screen through the router (Q7).
let routeState: unknown = null;
const getMeta = vi.fn();
const printPrecheck = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  const { useEffect, useState } = await import('react');
  // The menu's hook, on the fixture below rather than on the real fetch: the
  // real one reads the host's own `cashierApi`, which no mock here reaches.
  function useSalesCatalog() {
    const [rows, setRows] = useState<Array<[number, unknown[]]>>([]);
    const [query, setQuery] = useState('');
    useEffect(() => {
      void Promise.resolve(getCatalog()).then((items: Array<{ product_id: number }>) => {
        const map = new Map<number, unknown[]>();
        for (const it of items) map.set(it.product_id, [...(map.get(it.product_id) ?? []), it]);
        setRows([...map.entries()]);
      });
    }, []);
    return {
      grouped: rows,
      folderTiles: [],
      catalogBarTags: [],
      catalogBarActiveId: 'all' as const,
      loading: false,
      query,
      setQuery,
      showBack: false,
      backLabel: 'Усі товари',
      enterTag: () => undefined,
      selectCatalogBarTag: () => undefined,
      goBackOne: () => undefined,
      lookupBarcode: async () => [],
      refresh: async () => {
        refreshCatalog();
      },
    };
  }
  return {
    ...real,
    api: { posRequest: (...a: unknown[]) => posRequest(...a) },
    cashierApi: {
      getCatalog: (...a: unknown[]) => getCatalog(...a),
      listCustomers: (...a: unknown[]) => listCustomers(...a),
    },
    useSalesCatalog,
    getMeta: (...a: unknown[]) => getMeta(...a),
    printPrecheck: (...a: unknown[]) => printPrecheck(...a),
  };
});

vi.mock('react-router-dom', async () => {
  const real = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...real,
    useParams: () => ({ billId: '90' }),
    useNavigate: () => navigate,
    useLocation: () => ({ pathname: '/tables/90', search: '', hash: '', key: 'k', state: routeState }),
  };
});

const { BillPage } = await import('./BillPage');
const { useOfflineStatus, useAuthStore } = await import('@pos/platform');
const mirror = await import('../data/mirror');
const { makeAuthResponse } = await import('@host/test/utils');

const line = (over: Partial<BillLine> = {}): BillLine => ({
  id: 1,
  variant_id: 5,
  quantity: 1,
  product_name: 'Латте',
  variant_label: 'M',
  unit: 'шт',
  unit_price_cents: null,
  compare_at_unit_cents: null,
  preview_unit_price_cents: 8000,
  components: null,
  modifiers: [],
  note: '',
  sale_id: null,
  added_by: 1,
  added_by_name: 'Марта',
  sort_order: 0,
  ...over,
});

const round = (over: Partial<BillRound> = {}): BillRound => ({
  id: 7,
  seq: 1,
  fired_at: '2026-09-21T18:00:00.000Z',
  fired_by: 1,
  fired_by_name: 'Марта',
  prep_status: 'new',
  ready_at: null,
  served_at: null,
  cancelled_at: null,
  items: [line({ id: 2, variant_label: 'M · вівсяне', unit_price_cents: 8000 })],
  total_cents: 8000,
  ...over,
});

let bill: Bill;

// The café's own shape: a latte in two sizes with a required «Молоко», and a
// croissant that asks nothing at all.
const MILK = {
  id: 3,
  name: 'Молоко',
  min_select: 1,
  max_select: 1,
  modifiers: [
    {
      id: 31,
      name: 'звичайне',
      price_delta_cents: 0,
      is_default: true,
      component_variant_id: null,
      component_quantity: null,
    },
    {
      id: 32,
      name: 'вівсяне',
      price_delta_cents: 1500,
      is_default: false,
      component_variant_id: null,
      component_quantity: null,
    },
  ],
};

const MENU = [
  {
    variant_id: 5,
    product_id: 1,
    product_name: 'Латте',
    attributes: { size: 'M' },
    label: 'M',
    unit: 'шт',
    sku: null,
    barcode: null,
    price_cents: 6500,
    quantity: 10,
    image_url: null,
    modifier_groups: [MILK],
  },
  {
    variant_id: 6,
    product_id: 1,
    product_name: 'Латте',
    attributes: { size: 'L' },
    label: 'L',
    unit: 'шт',
    sku: null,
    barcode: null,
    price_cents: 8500,
    quantity: 10,
    image_url: null,
    modifier_groups: [MILK],
  },
  {
    variant_id: 9,
    product_id: 2,
    product_name: 'Круасан',
    attributes: {},
    label: '',
    unit: 'шт',
    sku: null,
    barcode: null,
    price_cents: 5500,
    quantity: 4,
    image_url: null,
    modifier_groups: [],
  },
];

beforeEach(async () => {
  vi.useRealTimers();
  navigate.mockReset();
  refreshCatalog.mockReset();
  routeState = null;
  useOfflineStatus.setState({ online: true });
  useAuthStore.setState({
    auth: makeAuthResponse({ store: { id: 7 } }),
    isAuthenticated: true,
    bootstrapped: true,
  });
  await mirror.clearMirror();
  bill = {
    id: 90,
    bill_no: 12,
    status: 'open',
    table_id: 11,
    table_name: '5',
    hall_id: 1,
    hall_name: 'Зала',
    guests: 4,
    note: null,
    customer_id: null,
    precheck_printed_at: null,
    opened_by: 1,
    opened_by_name: 'Марта',
    opened_at: '2026-09-21T18:00:00.000Z',
    closed_at: null,
    rounds: [round()],
    draft: [
      line({ id: 3, variant_id: 9, quantity: 2, product_name: 'Круасан', variant_label: '', preview_unit_price_cents: 5500 }),
    ],
    fired_total_cents: 8000,
    draft_preview_cents: 11000,
    feedback_url: 'https://the-live.shop/m/demo?t=11&k=abcdefgh#feedback',
  };
  posRequest.mockReset();
  posRequest.mockImplementation(async (method: string, path: string) => {
    if (method === 'get' && path === '/bills/90') return bill;
    throw new Error(`unexpected ${method} ${path}`);
  });
  getCatalog.mockReset();
  getCatalog.mockResolvedValue(MENU);
  listCustomers.mockReset();
  listCustomers.mockResolvedValue([]);
  getMeta.mockReset();
  getMeta.mockImplementation(async (key: string) =>
    key === 'receiptPrinterName' ? 'XP-58' : 58
  );
  printPrecheck.mockReset();
  printPrecheck.mockResolvedValue(undefined);
});

describe('BillPage', () => {
  it('keeps what is owed apart from what is only typed', async () => {
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    expect(await screen.findByTestId('bill-owed')).toHaveTextContent('80');
    // The draft is a second line, named so nobody reads it as money owed.
    expect(screen.getByTestId('bill-draft-total')).toHaveTextContent('110');
    expect(screen.getByTestId('bill-page')).toHaveTextContent('Стіл 5');
    expect(screen.getByTestId('bill-page')).toHaveTextContent('рахунок 12');
  });

  it('says «≈» as soon as one draft line cannot be priced', async () => {
    bill.draft.push(line({ id: 4, preview_unit_price_cents: null }));
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    expect(await screen.findByTestId('bill-draft-total')).toHaveTextContent('≈');
  });

  it('fires the draft once, with a client_uuid so a second tap is the same round', async () => {
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'get' && path === '/bills/90') return bill;
      if (method === 'post' && path === '/bills/90/fire') return { ...bill, draft: [] };
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-fire'));
    await waitFor(() => expect(screen.queryByTestId('bill-draft-total')).toBeNull());
    const fired = posRequest.mock.calls.find((c) => c[1] === '/bills/90/fire');
    expect(fired?.[2]).toEqual({ client_uuid: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  describe('the customer on the bill', () => {
    const IRYNA = { id: 41, name: 'Ірина Коваль', phone: '+380675550123', discount_percent: 10 };

    it('offers «+ Клієнт» while the bill has none', async () => {
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      expect(await screen.findByTestId('bill-customer')).toHaveTextContent('+ Клієнт');
      expect(screen.queryByTestId('bill-discount')).toBeNull();
    });

    it("shows the customer with their percent, and owes the sum after it", async () => {
      bill = { ...bill, customer_id: 41, customer: IRYNA };
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      const chip = await screen.findByTestId('bill-customer');
      expect(chip).toHaveTextContent('Ірина');
      expect(chip).toHaveTextContent('−10%');
      expect(screen.getByTestId('bill-owed')).toHaveTextContent('72,00');
    });

    it('puts the picked customer on the bill', async () => {
      listCustomers.mockResolvedValue([
        { ...IRYNA, store_id: 7, email: null, children_birthdays: [], created_at: '', updated_at: '' },
      ]);
      posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
        if (method === 'get' && path === '/bills/90') return bill;
        if (method === 'patch' && path === '/bills/90') {
          return { ...bill, customer_id: body?.customer_id, customer: body?.customer_id ? IRYNA : null };
        }
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-customer'));
      await userEvent.click(await screen.findByText('Ірина Коваль'));
      await waitFor(() => expect(screen.getByTestId('bill-customer')).toHaveTextContent('−10%'));
      expect(posRequest).toHaveBeenCalledWith('patch', '/bills/90', { customer_id: 41 });
    });

    it('opens a free table’s bill for its customer in one request', async () => {
      routeState = { table: { id: 11, name: '5', hall_name: 'Зала' } };
      listCustomers.mockResolvedValue([
        { ...IRYNA, store_id: 7, email: null, children_birthdays: [], created_at: '', updated_at: '' },
      ]);
      const seated = { ...bill, id: 95, rounds: [], draft: [], fired_total_cents: 0 };
      posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
        if (method === 'get' && path === '/bills') return { bills: [] };
        if (method === 'post' && path === '/bills') {
          return { bill: { ...seated, customer_id: body?.customer_id, customer: IRYNA }, created: true };
        }
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage target={{ tableId: 11 }} />, { route: '/tables/table/11' });
      await userEvent.click(await screen.findByTestId('bill-customer'));
      await userEvent.click(await screen.findByText('Ірина Коваль'));
      await waitFor(() => expect(screen.getByTestId('bill-customer')).toHaveTextContent('Ірина'));
      // The customer rides with the seat: the server checks them before it
      // makes the bill, so a refusal leaves no empty bill on the table.
      const writes = posRequest.mock.calls.filter((c) => c[0] !== 'get');
      expect(writes).toEqual([
        ['post', '/bills', { table_id: 11, customer_id: 41, client_uuid: expect.stringMatching(/^[0-9a-f-]{36}$/) }],
      ]);
    });

    it('names the customer on a bill somebody else opened a moment ago', async () => {
      routeState = { table: { id: 11, name: '5', hall_name: 'Зала' } };
      listCustomers.mockResolvedValue([
        { ...IRYNA, store_id: 7, email: null, children_birthdays: [], created_at: '', updated_at: '' },
      ]);
      // The other waiter's bill: the seat answers with it as it is, without our customer.
      const seated = { ...bill, id: 95, rounds: [], draft: [], fired_total_cents: 0 };
      posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
        if (method === 'get' && path === '/bills') return { bills: [] };
        if (method === 'post' && path === '/bills') return { bill: seated, created: false };
        if (method === 'patch' && path === '/bills/95') return { ...seated, customer_id: body?.customer_id, customer: IRYNA };
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage target={{ tableId: 11 }} />, { route: '/tables/table/11' });
      await userEvent.click(await screen.findByTestId('bill-customer'));
      await userEvent.click(await screen.findByText('Ірина Коваль'));
      await waitFor(() => expect(screen.getByTestId('bill-customer')).toHaveTextContent('Ірина'));
      const writes = posRequest.mock.calls.filter((c) => c[0] !== 'get').map((c) => `${c[0]} ${c[1]}`);
      expect(writes).toEqual(['post /bills', 'patch /bills/95']);
    });

    it('asks the pay sheet for the sum after the discount and leaves the discount to the server', async () => {
      bill = { ...bill, draft: [], customer_id: 41, customer: IRYNA };
      const posted: unknown[] = [];
      posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
        if (method === 'post' && path === '/bills/90/pay') {
          posted.push(body);
          return { bill: { ...bill, status: 'paid' }, sale_ids: [7] };
        }
        return bill;
      });
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-pay'));
      expect(screen.getByTestId('pay-discount')).toHaveTextContent('Знижка клієнта 10%');
      expect(screen.getByTestId('pay-due')).toHaveTextContent('72,00 ₴');
      await userEvent.click(screen.getByTestId('pay-submit'));
      // No `cart_discount`, no `customer_id`: the bill's own customer is the
      // sale's. What goes is which customer and percent this screen drew, so
      // the server can refuse a screen that is behind the bill.
      await waitFor(() =>
        expect(posted).toEqual([
          {
            parts: [{ payments: [{ method: 'card', amount_cents: 7200 }] }],
            shown: { customer_id: 41, discount_percent: 10 },
          },
        ])
      );
    });

    it('owes only what nobody has paid for yet, and discounts only that', async () => {
      bill = {
        ...bill,
        draft: [],
        customer_id: 41,
        customer: IRYNA,
        rounds: [
          round({
            items: [
              // One guest of a split has paid for theirs: it owes nothing and takes no discount again.
              line({ id: 2, quantity: 1, unit_price_cents: 8000, sale_id: 77 }),
              line({ id: 5, quantity: 1, unit_price_cents: 5500, product_name: 'Круасан' }),
            ],
          }),
        ],
        // The whole evening, the paid plate included — the tile's figure, not this screen's.
        fired_total_cents: 13500,
      };
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      expect(await screen.findByTestId('bill-discount')).toHaveTextContent('5,50');
      expect(screen.getByTestId('bill-owed')).toHaveTextContent('49,50');
    });

    it('takes the percent only of dishes fired without a markdown — on the bill and in the pay sheet', async () => {
      bill = {
        ...bill,
        draft: [],
        customer_id: 41,
        customer: IRYNA,
        rounds: [
          round({
            items: [
              line({ id: 2, quantity: 1, unit_price_cents: 8000 }),
              // Fired at a marked-down price: the card percent passes it by, as at the till.
              line({ id: 5, quantity: 1, unit_price_cents: 5500, compare_at_unit_cents: 7000, product_name: 'Круасан' }),
            ],
          }),
        ],
        fired_total_cents: 13500,
      };
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      expect(await screen.findByTestId('bill-discount')).toHaveTextContent('8,00');
      expect(screen.getByTestId('bill-owed')).toHaveTextContent('127,00');
      await userEvent.click(screen.getByTestId('bill-pay'));
      expect(screen.getByTestId('pay-discount')).toHaveTextContent('8,00');
      expect(screen.getByTestId('pay-due')).toHaveTextContent('127,00 ₴');
      // Only the marked-down dish: nothing comes off it.
      await userEvent.click(screen.getByTestId('pay-line-2'));
      expect(screen.queryByTestId('pay-discount')).toBeNull();
      expect(screen.getByTestId('pay-due')).toHaveTextContent('55,00 ₴');
    });

    it('shows the server’s refusal when the bill has another customer than this screen drew', async () => {
      bill = { ...bill, draft: [], customer_id: 41, customer: IRYNA };
      const changed = 'Клієнта або знижку в рахунку щойно змінили — перевірте суму й оплатіть ще раз';
      // Another tablet took the customer off a second ago: the re-read brings the bill as it is now.
      const fresh = { ...bill, customer_id: null, customer: null };
      let refused = false;
      posRequest.mockImplementation(async (method: string, path: string) => {
        if (method === 'post' && path === '/bills/90/pay') {
          refused = true;
          throw { response: { status: 409, data: { error: changed } } };
        }
        return refused ? fresh : bill;
      });
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-pay'));
      expect(screen.getByTestId('pay-due')).toHaveTextContent('72,00 ₴');
      await userEvent.click(screen.getByTestId('pay-submit'));
      expect(await screen.findByTestId('pay-error')).toHaveTextContent('щойно змінили');
      // The sheet is still up, now with the sum the server would ring.
      await waitFor(() => expect(screen.getByTestId('pay-due')).toHaveTextContent('80,00 ₴'));
      expect(screen.queryByTestId('pay-discount')).toBeNull();
    });

    it('does not put a customer the till made offline on the bill', async () => {
      // A card created without a network has an id of the device's own until it syncs.
      listCustomers.mockResolvedValue([
        { ...IRYNA, id: -3, store_id: 7, email: null, children_birthdays: [], created_at: '', updated_at: '' },
      ]);
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-customer'));
      await userEvent.click(await screen.findByText('Ірина Коваль'));
      expect(await screen.findByTestId('bill-banner')).toHaveTextContent('створено без мережі');
      expect(posRequest.mock.calls.filter((c) => c[0] !== 'get')).toEqual([]);
      expect(screen.getByTestId('bill-customer')).toHaveTextContent('+ Клієнт');
    });
  });

  describe('a bottle sold whole (ДК4-Г)', () => {
    const bottle = (over: Partial<BillLine> = {}): BillLine =>
      line({
        id: 8,
        variant_id: 40,
        quantity: 1,
        product_name: 'Хлібний дар 0,5',
        variant_label: '',
        preview_unit_price_cents: 25990,
        excise_per_unit: true,
        ...over,
      });

    it('asks for its stamp before the round goes, writes the stamp, then fires', async () => {
      bill.draft = [bottle()];
      posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
        if (method === 'get' && path === '/bills/90') return bill;
        if (method === 'put' && path === '/bills/90/items/8/excise') {
          bill = { ...bill, draft: [bottle({ excise_labels: (body as { excise_labels: string[] }).excise_labels })] };
          return bill;
        }
        if (method === 'post' && path === '/bills/90/fire') return { ...bill, draft: [] };
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      expect(await screen.findByTestId('bill-stamps-8')).toHaveTextContent('Марок 0 з 1');

      await userEvent.click(screen.getByTestId('bill-fire'));
      expect(await screen.findByTestId('excise-sheet')).toBeInTheDocument();
      expect(posRequest.mock.calls.some((c) => c[1] === '/bills/90/fire')).toBe(false);

      // The Ukrainian layout's spelling of the same stamp (#382).
      await userEvent.type(screen.getByTestId('excise-input'), 'ФТАС015604{Enter}');
      await waitFor(() => expect(screen.getByTestId('excise-done')).toHaveTextContent('На кухню'));
      const put = posRequest.mock.calls.find((c) => c[1] === '/bills/90/items/8/excise');
      expect(put?.[2]).toEqual({ excise_labels: ['ANFC015604'] });

      await userEvent.click(screen.getByTestId('excise-done'));
      await waitFor(() => expect(posRequest.mock.calls.some((c) => c[1] === '/bills/90/fire')).toBe(true));
      expect(screen.queryByTestId('excise-sheet')).toBeNull();
    });

    it('puts the server’s refusal of a stamp on the sheet, in its words', async () => {
      bill.draft = [bottle()];
      posRequest.mockImplementation(async (method: string, path: string) => {
        if (method === 'get' && path === '/bills/90') return bill;
        if (method === 'put') {
          throw { response: { status: 409, data: { error: 'Марку ANFC015604 уже продано', code: 'excise_label_taken' } } };
        }
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-stamps-8'));
      await userEvent.type(screen.getByTestId('excise-input'), 'ANFC015604{Enter}');
      expect(await screen.findByTestId('excise-error')).toHaveTextContent('Марку ANFC015604 уже продано');
    });

    it('opens the stamps when the server refuses the round for one', async () => {
      bill.draft = [bottle({ excise_labels: ['ANFC015604'] })];
      posRequest.mockImplementation(async (method: string, path: string) => {
        if (method === 'get' && path === '/bills/90') return bill;
        if (method === 'post' && path === '/bills/90/fire') {
          throw {
            response: {
              status: 409,
              data: { error: '«Хлібний дар 0,5»: скануйте акцизну марку кожної пляшки', code: 'excise_labels_needed' },
            },
          };
        }
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-fire'));
      expect(await screen.findByTestId('excise-error')).toHaveTextContent('скануйте акцизну марку кожної пляшки');
    });
  });

  it('has nothing to send when the draft is empty', async () => {
    bill.draft = [];
    bill.draft_preview_cents = 0;
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    expect(await screen.findByTestId('bill-fire')).toBeDisabled();
  });

  it('offers to take a round back until it is handed over', async () => {
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'get' && path === '/bills/90') return bill;
      if (method === 'post' && path === '/bills/90/rounds/7/cancel') {
        return { ...bill, rounds: [round({ cancelled_at: 'x' })], fired_total_cents: 0 };
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-cancel-round-7'));
    await waitFor(() =>
      expect(screen.getByTestId('bill-round-7')).toHaveAttribute('data-cancelled', 'yes')
    );
    expect(screen.getByTestId('bill-owed')).toHaveTextContent('0');
  });

  it('says which round a guest’s order sent by itself, and names nobody for a waiter’s', async () => {
    bill.rounds = [round({ id: 7 }), round({ id: 8, seq: 2, fired_by: null, fired_by_name: 'Гість · QR-меню' })];
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    expect(await screen.findByTestId('bill-round-guest-8')).toHaveTextContent('Гість · QR-меню');
    expect(screen.queryByTestId('bill-round-guest-7')).toBeNull();
  });

  it('does not offer to cancel a round the guest already has', async () => {
    bill.rounds = [round({ prep_status: 'served', served_at: 'x' })];
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await screen.findByTestId('bill-round-7');
    expect(screen.queryByTestId('bill-cancel-round-7')).toBeNull();
  });

  it('shows the server’s refusal rather than a shrug', async () => {
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'get' && path === '/bills/90') return bill;
      throw { response: { data: { error: 'Позиція вже на кухні' } } };
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-more-3'));
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('Позиція вже на кухні');
  });

  it('retypes a draft line', async () => {
    const seen: Array<[string, string, unknown]> = [];
    posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
      seen.push([method, path, body]);
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-more-3'));
    await waitFor(() =>
      expect(seen).toContainEqual(['patch', '/bills/90/items/3', { quantity: 3 }])
    );
  });

  it('removes a draft line instead of counting it down to zero', async () => {
    bill.draft = [line({ id: 3, quantity: 1 })];
    const seen: Array<[string, string, unknown]> = [];
    posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
      seen.push([method, path, body]);
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-less-3'));
    // Zero is «зняти», not a quantity — the server has no zero either.
    await waitFor(() => expect(seen).toContainEqual(['delete', '/bills/90/items/3', undefined]));
  });

  // ── К4l: меню плитками, чернетка одразу ──────────────────────────────────

  /** A POST that answers only when the test says so. */
  function deferredPost() {
    const posted: unknown[] = [];
    const answers: Array<(b: Bill) => void> = [];
    const rejects: Array<(e: unknown) => void> = [];
    posRequest.mockImplementation((method: string, path: string, body?: unknown) => {
      if (method === 'post' && path === '/bills/90/items') {
        posted.push(body);
        return new Promise<Bill>((resolve, reject) => {
          answers.push(resolve);
          rejects.push(reject);
        });
      }
      return Promise.resolve(bill);
    });
    return { posted, answers, rejects };
  }

  it('adds a dish that asks nothing in one tap, on the screen before the server answers', async () => {
    const { posted, answers } = deferredPost();
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('menu-tile-2'));
    expect(posted).toEqual([{ variant_id: 9, quantity: 1, modifiers: [], note: '' }]);
    // The fixture's draft already holds two croissants: the tap folds into
    // that line — «3×», greyed — and the tile says 3 as well.
    const row = await screen.findByTestId('bill-line-3');
    expect(row).toHaveAttribute('data-pending', 'yes');
    expect(row).toHaveTextContent('3×');
    expect(within(screen.getByTestId('menu-tile-2')).getByTestId('tile-count')).toHaveTextContent('3');
    // Nothing that fires may run on a draft the server has not confirmed.
    expect(screen.getByTestId('bill-fire')).toBeDisabled();

    answers[0]({ ...bill, draft: [{ ...bill.draft[0], quantity: 3 }] });
    await waitFor(() => expect(screen.getByTestId('bill-line-3')).toHaveAttribute('data-pending', 'no'));
    expect(screen.getByTestId('bill-fire')).toBeEnabled();
  });

  it('counts a second tap on the same dish up locally, and sends it twice', async () => {
    bill.draft = [];
    bill.draft_preview_cents = 0;
    const { posted, answers } = deferredPost();
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    const tile = await screen.findByTestId('menu-tile-2');
    await userEvent.click(tile);
    await userEvent.click(tile);
    // Both taps are on the screen at once; only one of them is on the wire —
    // the writes go out in turn, so the answers apply in the order the waiter
    // tapped (§4.13).
    expect(screen.getByTestId('bill-line-pending')).toHaveTextContent('2×');
    expect(screen.getByTestId('bill-draft-total')).toHaveTextContent('110');
    expect(posted).toHaveLength(1);
    answers[0]({ ...bill, draft: [line({ id: 4, variant_id: 9, product_name: 'Круасан', variant_label: '', preview_unit_price_cents: 5500 })], draft_preview_cents: 5500 });
    await waitFor(() => expect(posted).toHaveLength(2));
    // The first answer landed, the second tap is still folded into that row.
    const row = screen.getByTestId('bill-line-4');
    expect(row).toHaveAttribute('data-pending', 'yes');
    expect(row).toHaveTextContent('2×');
  });

  it('takes a refused tap off the screen and says why, in the server’s words', async () => {
    bill.draft = [];
    bill.draft_preview_cents = 0;
    const { rejects } = deferredPost();
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('menu-tile-2'));
    expect(screen.getByTestId('bill-line-pending')).toBeInTheDocument();
    rejects[0]({ response: { data: { error: 'Страва сьогодні в стоп-листі' } } });
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('в стоп-листі');
    await waitFor(() => expect(screen.queryByTestId('bill-line-pending')).toBeNull());
  });

  it('retypes a draft line from its row: the sheet opens on what it has and saves one PATCH (К4m)', async () => {
    bill.draft = [
      line({
        id: 3,
        variant_id: 5,
        quantity: 2,
        product_name: 'Латте',
        variant_label: 'M',
        modifiers: [{ modifier_id: 31, group_name: 'Молоко', name: 'звичайне', price_delta_cents: 0, sort_order: 0 }],
        preview_unit_price_cents: 6500,
      }),
    ];
    const seen: Array<[string, string, unknown]> = [];
    posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
      seen.push([method, path, body]);
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-line-edit-3'));
    const sheet = await screen.findByTestId('modifier-sheet');
    // What the line already has is what the sheet opens on.
    expect(within(sheet).getByTestId('modifier-variant-5')).toHaveAttribute('aria-pressed', 'true');
    expect(within(sheet).getByTestId('modifier-chip-31')).toHaveAttribute('aria-pressed', 'true');
    expect(within(sheet).getByTestId('modifier-add')).toHaveTextContent('Зберегти');
    await userEvent.click(within(sheet).getByTestId('modifier-variant-6'));
    await userEvent.click(within(sheet).getByTestId('modifier-chip-32'));
    await userEvent.type(within(sheet).getByTestId('modifier-note'), 'гарячіше');
    await userEvent.click(within(sheet).getByTestId('modifier-add'));
    await waitFor(() =>
      expect(seen).toContainEqual([
        'patch',
        '/bills/90/items/3',
        { variant_id: 6, modifiers: [32], note: 'гарячіше' },
      ])
    );
    expect(screen.queryByTestId('modifier-sheet')).toBeNull();
  });

  it('cannot retype a dish the menu no longer lists, and says so', async () => {
    bill.draft = [line({ id: 3, variant_id: 77, quantity: 1, product_name: 'Сирник', variant_label: '' })];
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-line-edit-3'));
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('немає в меню');
    expect(screen.queryByTestId('modifier-sheet')).toBeNull();
  });

  it('asks the question the dish has, and sends the answer the waiter picked', async () => {
    const posted: unknown[] = [];
    posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
      if (method === 'post' && path === '/bills/90/items') posted.push(body);
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    // Two sizes and a required group: the tap cannot be the whole order.
    await userEvent.click(await screen.findByTestId('menu-tile-1'));
    const sheet = await screen.findByTestId('modifier-sheet');
    await userEvent.click(within(sheet).getByTestId('modifier-variant-6'));
    await userEvent.click(within(sheet).getByTestId('modifier-chip-32'));
    await userEvent.click(within(sheet).getByTestId('modifier-add'));
    await waitFor(() =>
      expect(posted).toEqual([{ variant_id: 6, quantity: 1, modifiers: [32], note: '' }])
    );
  });

  it('greys a dish the kitchen stopped for the day, with its own word', async () => {
    getCatalog.mockResolvedValue([
      ...MENU.slice(0, 2),
      { ...MENU[2], stop_listed: true, stop_listed_on: new Intl.DateTimeFormat('en-CA').format(new Date()) },
    ]);
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    const tile = await screen.findByTestId('menu-tile-2');
    expect(tile).toBeDisabled();
    expect(within(tile).getByTestId('tile-badge')).toHaveTextContent('стоп');
  });

  it('on a narrow screen the bill lives on a bar and opens as a sheet', async () => {
    const matchMedia = vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    vi.stubGlobal('matchMedia', matchMedia);
    try {
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      const bar = await screen.findByTestId('bill-bar');
      expect(bar).toHaveTextContent('Чернетка · 1 позиція');
      expect(screen.getByTestId('bill-bar-fire')).toHaveTextContent('На кухню · 1');
      expect(screen.queryByTestId('bill-owed')).toBeNull();
      await userEvent.click(screen.getByTestId('bill-bar-open'));
      expect(await screen.findByTestId('bill-sheet')).toBeInTheDocument();
      expect(screen.getByTestId('bill-owed')).toHaveTextContent('80');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says so plainly when there is no network', async () => {
    useOfflineStatus.setState({ online: false });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    expect(await screen.findByTestId('bill-offline')).toHaveTextContent('Потрібна мережа');
    expect(posRequest).not.toHaveBeenCalled();
  });

  // ── К4g: розділення й передчек ───────────────────────────────────────────

  it('pays the whole bill in one receipt and leaves the table', async () => {
    bill.draft = [];
    const posted: unknown[] = [];
    posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
      if (method === 'post' && path === '/bills/90/pay') {
        posted.push(body);
        return { bill: { ...bill, status: 'paid' }, sale_ids: [7] };
      }
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-pay'));
    await userEvent.click(await screen.findByTestId('pay-submit'));
    // No `line_ids` when everything is ticked: «усе, що винні» survives
    // another waiter firing one more round between render and request.
    await waitFor(() =>
      expect(posted).toEqual([{ parts: [{ payments: [{ method: 'card', amount_cents: 8000 }] }], shown: { customer_id: null, discount_percent: 0 } }])
    );
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/tables'));
  });

  it('splits by dishes: only the ticked lines, and the table stays open', async () => {
    bill.rounds = [
      round({
        items: [
          line({ id: 2, quantity: 1, unit_price_cents: 8000 }),
          line({ id: 5, quantity: 1, unit_price_cents: 5500, product_name: 'Круасан' }),
        ],
      }),
    ];
    bill.fired_total_cents = 13500;
    bill.draft = [];
    const posted: unknown[] = [];
    posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
      if (method === 'post' && path === '/bills/90/pay') {
        posted.push(body);
        // The other plate is still owed, so the bill stays open.
        return { bill, sale_ids: [8] };
      }
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-pay'));
    await userEvent.click(await screen.findByTestId('pay-line-5'));
    expect(screen.getByTestId('pay-submit')).toHaveTextContent('частина');
    await userEvent.click(screen.getByTestId('pay-submit'));
    await waitFor(() =>
      expect(posted).toEqual([
        { parts: [{ line_ids: [2], payments: [{ method: 'card', amount_cents: 8000 }] }], shown: { customer_id: null, discount_percent: 0 } },
      ])
    );
    // Dividing the dishes is N receipts, so the waiter comes back for the rest.
    expect(navigate).not.toHaveBeenCalled();
  });

  it('carries «оплату прийнято, а чек ще не зареєстровано» to the map when paying settled the table', async () => {
    bill.draft = [];
    const warning = 'Оплату прийнято, але чек у ПРРО ще не зареєстровано — система повторить спробу сама. Не пробивайте його вдруге.';
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'post' && path === '/bills/90/pay') {
        return { bill: { ...bill, status: 'paid' }, sale_ids: [7], warning };
      }
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-pay'));
    await userEvent.click(await screen.findByTestId('pay-submit'));
    // A success with a sentence: the waiter leaves for the room and still reads it.
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/tables', { state: { note: warning, warn: true } }));
  });

  it('keeps the same warning on the bill when only part of it was paid', async () => {
    bill.draft = [];
    const warning = 'Оплату прийнято, але чек у ПРРО ще не зареєстровано — система повторить спробу сама. Не пробивайте його вдруге.';
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'post' && path === '/bills/90/pay') {
        // Not settled: a plate is still owed, so the waiter stays on the bill.
        return { bill: { ...bill, status: 'open' }, sale_ids: [7], warning };
      }
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-pay'));
    await userEvent.click(await screen.findByTestId('pay-submit'));
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('Не пробивайте його вдруге');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('shows the server’s sentence when ПРРО refused the receipt, and redraws the bill it sent back', async () => {
    bill.draft = [];
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'post' && path === '/bills/90/pay') {
        throw {
          response: {
            status: 502,
            data: {
              error: 'ПРРО відхилило чек — перевірте товари та ціни. Оплату цієї частини скасовано, страви знову в рахунку.',
              code: 'rejected',
              sale_voided: true,
              sale_kept: false,
            },
          },
        };
      }
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-pay'));
    await userEvent.click(await screen.findByTestId('pay-submit'));
    // The sentence itself — not «fiscal_failed» — and the waiter is not sent away.
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('Оплату цієї частини скасовано');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('marks a pour waiting for the bar’s stamp, and the pay sheet will not pay it (ДК5-Г)', async () => {
    bill.draft = [];
    bill.rounds = [round({ items: [line({ id: 2, variant_label: 'M · вівсяне', unit_price_cents: 8000, bottle_pending: true })] })];
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    expect(await screen.findByTestId('bill-line-2-waiting')).toHaveTextContent('Чекає марку з бару');
    await userEvent.click(await screen.findByTestId('bill-pay'));
    expect(screen.getByTestId('pay-waiting-bar')).toHaveTextContent('Бар ще не відсканував марку');
    expect(screen.getByTestId('pay-submit')).toBeDisabled();
  });

  it('shows the server’s refusal of a payment on the pay sheet itself', async () => {
    bill.draft = [];
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'post' && path === '/bills/90/pay') {
        throw {
          response: {
            status: 409,
            data: {
              error: 'Бар ще не відсканував марку нової пляшки «Горілка» — оплатити можна, щойно її відкриють',
              code: 'bottle_pending',
              item_id: 2,
            },
          },
        };
      }
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-pay'));
    await userEvent.click(await screen.findByTestId('pay-submit'));
    expect(await screen.findByTestId('pay-error')).toHaveTextContent('Бар ще не відсканував марку');
    expect(screen.getByTestId('pay-sheet')).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('splits evenly: one receipt, several payment rows that add up', async () => {
    bill.draft = [];
    const posted: Array<{ parts: Array<{ payments: Array<{ amount_cents: number }> }> }> = [];
    posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
      if (method === 'post' && path === '/bills/90/pay') {
        posted.push(body as (typeof posted)[number]);
        return { bill: { ...bill, status: 'paid' }, sale_ids: [9] };
      }
      return bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-pay'));
    await userEvent.click(await screen.findByTestId('pay-ways-more'));
    await userEvent.click(screen.getByTestId('pay-ways-more'));
    expect(screen.getByTestId('pay-ways')).toHaveTextContent('3');
    await userEvent.click(screen.getByTestId('pay-method-cash'));
    await userEvent.click(screen.getByTestId('pay-submit'));
    await waitFor(() => expect(posted).toHaveLength(1));
    const part = posted[0].parts[0];
    expect(part).not.toHaveProperty('line_ids');
    expect(part.payments).toHaveLength(3);
    expect(part.payments.reduce((a, p) => a + p.amount_cents, 0)).toBe(8000);
    expect(part.payments.every((p) => (p as { method: string }).method === 'cash')).toBe(true);
  });

  // ── Заокруглення готівки (НБУ № 25, TechDocs/POS_CASH_ROUNDING.md) ──────

  describe('cash rounding', () => {
    function roundedStore(step: number): void {
      useAuthStore.setState({
        auth: makeAuthResponse({ store: { id: 7, cash_rounding: step } }),
        isAuthenticated: true,
        bootstrapped: true,
      });
      bill.rounds = [round({ items: [line({ id: 2, quantity: 1, unit_price_cents: 8023 })] })];
      bill.fired_total_cents = 8023;
      bill.draft = [];
    }

    function capture(): Array<Record<string, unknown>> {
      const posted: Array<Record<string, unknown>> = [];
      posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
        if (method === 'post' && path === '/bills/90/pay') {
          posted.push(body as Record<string, unknown>);
          return { bill: { ...bill, status: 'paid' }, sale_ids: [7] };
        }
        return bill;
      });
      return posted;
    }

    it('rounds a cash bill and sends the step with the rounded sum', async () => {
      roundedStore(50);
      const posted = capture();
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-pay'));
      await userEvent.click(screen.getByTestId('pay-method-cash'));
      expect(screen.getByTestId('pay-rounding')).toHaveTextContent('−0,23 ₴');
      expect(screen.getByTestId('pay-due')).toHaveTextContent('80,00 ₴');
      await userEvent.click(screen.getByTestId('pay-submit'));
      await waitFor(() =>
        expect(posted).toEqual([
          { parts: [{ payments: [{ method: 'cash', amount_cents: 8000 }] }], cash_rounding: 50, shown: { customer_id: null, discount_percent: 0 } },
        ])
      );
    });

    it('never rounds a card, and then sends no step', async () => {
      roundedStore(50);
      const posted = capture();
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-pay'));
      expect(screen.queryByTestId('pay-rounding')).not.toBeInTheDocument();
      expect(screen.getByTestId('pay-due')).toHaveTextContent('80,23 ₴');
      await userEvent.click(screen.getByTestId('pay-submit'));
      await waitFor(() =>
        expect(posted).toEqual([{ parts: [{ payments: [{ method: 'card', amount_cents: 8023 }] }], shown: { customer_id: null, discount_percent: 0 } }])
      );
    });

    it('splits the sum after rounding when the guests pay cash evenly', async () => {
      roundedStore(10);
      const posted = capture();
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-pay'));
      await userEvent.click(screen.getByTestId('pay-ways-more'));
      await userEvent.click(screen.getByTestId('pay-method-cash'));
      // 80,23 → 80,20 by 10 kopecks: one receipt, so one rounding, split in two.
      expect(screen.getByTestId('pay-shares')).toHaveTextContent('40,10 ₴ + 40,10 ₴');
      await userEvent.click(screen.getByTestId('pay-submit'));
      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toMatchObject({ cash_rounding: 10 });
      const payments = (posted[0].parts as Array<{ payments: Array<{ amount_cents: number }> }>)[0].payments;
      expect(payments.map((p) => p.amount_cents)).toEqual([4010, 4010]);
    });
  });

  it('will not offer payment while the kitchen has not been told', async () => {
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    // The draft from the fixture is still untyped-but-unsent.
    expect(await screen.findByTestId('bill-pay')).toBeDisabled();
  });

  it('records the pre-bill without freezing anything', async () => {
    const seen: string[] = [];
    posRequest.mockImplementation(async (method: string, path: string) => {
      seen.push(`${method} ${path}`);
      return path === '/bills/90/precheck' ? { ...bill, precheck_printed_at: 'x' } : bill;
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('bill-precheck'));
    await waitFor(() => expect(seen).toContain('post /bills/90/precheck'));
    // The bill stays open and editable — the mark is only so the tile can
    // show it and the next waiter does not print a second one.
    expect(await screen.findByTestId('bill-precheck')).toHaveTextContent('Передчек надруковано');
    expect(screen.getByTestId('bill-fire')).toBeEnabled();
  });

  // ── К4h: друк передчека ──────────────────────────────────────────────────

  it('prints the pre-bill on a till, listing only what the rounds locked', async () => {
    posRequest.mockImplementation(async (method: string, path: string) =>
      path === '/bills/90/precheck' ? { ...bill, precheck_printed_at: 'x' } : bill
    );
    renderWithProviders(<BillPage />, { route: '/tables/90', shell: 'cashier' });
    await userEvent.click(await screen.findByTestId('bill-precheck'));
    await waitFor(() => expect(printPrecheck).toHaveBeenCalledTimes(1));
    const [printerName, doc, width] = printPrecheck.mock.calls[0];
    expect(printerName).toBe('XP-58');
    expect(width).toBe(58);
    expect(doc).toMatchObject({
      table_name: '5',
      bill_no: 12,
      guests: 4,
      total_cents: 8000,
      // The QR «Оцініть нас» (F7): the server's keyed address, passed through.
      feedback_url: 'https://the-live.shop/m/demo?t=11&k=abcdefgh#feedback',
    });
    // The draft is on the screen but never on the paper.
    expect(doc.items).toHaveLength(1);
    expect(await screen.findByTestId('bill-print-status')).toHaveTextContent('на друк');
  });

  it('on the waiter’s tablet the mark IS the whole action', async () => {
    const seen: string[] = [];
    posRequest.mockImplementation(async (method: string, path: string) => {
      seen.push(`${method} ${path}`);
      return bill;
    });
    // The web shell has no printer at all, so К4h's command never runs and
    // nothing about the bill waits on paper.
    renderWithProviders(<BillPage />, { route: '/tables/90', shell: 'web' });
    await userEvent.click(await screen.findByTestId('bill-precheck'));
    await waitFor(() => expect(seen).toContain('post /bills/90/precheck'));
    expect(printPrecheck).not.toHaveBeenCalled();
  });

  it('says what went wrong at the printer without losing the mark', async () => {
    printPrecheck.mockRejectedValue(new Error('Принтер "XP-58" не знайдено'));
    const seen: string[] = [];
    posRequest.mockImplementation(async (method: string, path: string) => {
      seen.push(`${method} ${path}`);
      return { ...bill, precheck_printed_at: 'x' };
    });
    renderWithProviders(<BillPage />, { route: '/tables/90', shell: 'cashier' });
    await userEvent.click(await screen.findByTestId('bill-precheck'));
    // The mark is what the other waiters see, so it is recorded first and
    // never held up by paper.
    await waitFor(() => expect(seen).toContain('post /bills/90/precheck'));
    expect(await screen.findByTestId('bill-print-status')).toHaveTextContent('не знайдено');
  });

  // ── К4j: дзеркало для читання ────────────────────────────────────────────

  it('reads the bill out of the till’s memory when the network goes', async () => {
    const { unmount } = renderWithProviders(<BillPage />, { route: '/tables/90', shell: 'cashier' });
    await screen.findByTestId('bill-owed');
    await waitFor(async () => expect(await mirror.loadBill(7, 90)).not.toBeNull());
    unmount();

    useOfflineStatus.setState({ online: false });
    posRequest.mockRejectedValue(new Error('offline'));
    renderWithProviders(<BillPage />, { route: '/tables/90', shell: 'cashier' });
    // A guest asking «скільки з нас?» gets an answer even mid-blink.
    expect(await screen.findByTestId('bill-stale')).toHaveTextContent('з памʼяті каси');
    expect(screen.getByTestId('bill-owed')).toHaveTextContent('80');
    expect(screen.queryByTestId('bill-offline')).toBeNull();
    // And nothing on it can be changed: the mirror is a cache, not a queue.
    expect(screen.getByTestId('bill-fire')).toBeDisabled();
    expect(screen.getByTestId('bill-pay')).toBeDisabled();
    expect(screen.getByTestId('bill-precheck')).toBeDisabled();
    expect(await screen.findByTestId('menu-tile-2')).toBeDisabled();
  });

  it('says «Потрібна мережа» rather than queueing a write', async () => {
    const { unmount } = renderWithProviders(<BillPage />, { route: '/tables/90', shell: 'cashier' });
    await screen.findByTestId('bill-owed');
    await waitFor(async () => expect(await mirror.loadBill(7, 90)).not.toBeNull());
    unmount();

    useOfflineStatus.setState({ online: false });
    const { useBill } = await import('../lib/useBill');
    expect(typeof useBill).toBe('function');
    posRequest.mockClear();
    renderWithProviders(<BillPage />, { route: '/tables/90', shell: 'cashier' });
    await screen.findByTestId('bill-stale');
    // Every write goes through `run`, and `run` refuses offline before the
    // request is even built — a round fired into a mirror wakes no kitchen.
    expect(posRequest).not.toHaveBeenCalled();
  });
});

// ── Q7: запити гостей цього столу ─────────────────────────────────────────────

describe('BillPage — guest requests (Q7)', () => {
  const askFor = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 5,
    table_id: 11,
    table_name: '5',
    hall_name: 'Зала',
    created_at: new Date(Date.now() - 2 * 60_000).toISOString(),
    expires_at: new Date(Date.now() + 28 * 60_000).toISOString(),
    has_open_bill: true,
    lines: [
      { id: 51, name: 'Борщ', caption: 'зі сметаною', quantity: 2, note: '', problem: null },
      { id: 52, name: 'Стейк', caption: '', quantity: 1, note: '', problem: null },
    ],
    ...over,
  });

  let requests: Array<Record<string, unknown>> = [];
  let roomSent: Array<Record<string, unknown>> = [];
  let roomCalls: Array<Record<string, unknown>> = [];
  let handle: (method: string, path: string, body?: unknown) => unknown = () => undefined;

  beforeEach(() => {
    requests = [askFor()];
    roomSent = [];
    roomCalls = [];
    handle = () => undefined;
    posRequest.mockImplementation(async (method: string, path: string, body?: unknown) => {
      if (method === 'get' && path === '/bills/90') return bill;
      if (method === 'get' && path === '/guest-orders') return { orders: requests, sent: roomSent, calls: roomCalls };
      const custom = handle(method, path, body);
      if (custom !== undefined) return custom;
      throw new Error(`unexpected ${method} ${path}`);
    });
  });

  const posted = (path: string): unknown[] | undefined =>
    posRequest.mock.calls.find((c) => c[0] === 'post' && c[1] === path);

  it('lists this table’s requests above the menu, and only this table’s on the cards', async () => {
    // The poll reads the whole room (Q8: a waiter on one bill must still hear
    // another table calling); the cards are this table's alone.
    requests = [askFor(), askFor({ id: 6, table_id: 12, table_name: '7', lines: [{ id: 61, name: 'Чай', caption: '', quantity: 1, note: '', problem: null }] })];
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    const list = await screen.findByTestId('bill-requests');
    expect(within(list).getByTestId('guest-order-5')).toHaveTextContent('Гість просить');
    expect(within(list).getByTestId('guest-line-51')).toHaveTextContent('Борщ');
    expect(within(list).queryByTestId('guest-order-6')).toBeNull();
    // Not on the bill yet — and it must not look like it is.
    expect(within(screen.getByTestId('bill-pane')).queryByText('Борщ')).toBeNull();
    expect(posRequest).toHaveBeenCalledWith('get', '/guest-orders', undefined);
    // The other table is one line under the header, with the way back to the room.
    expect(screen.getByTestId('bill-elsewhere')).toHaveTextContent('Стіл 7 — запит');
  });

  it('shows this table’s call and its auto-sent order on cards, answers «Іду» and «Бачу», and reloads a bill a guest opened', async () => {
    requests = [];
    roomCalls = [
      { id: 70, kind: 'bill', table_id: 11, table_name: '5', hall_name: 'Зала', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 9e5).toISOString(), has_open_bill: true },
      { id: 71, kind: 'waiter', table_id: 12, table_name: '7', hall_name: 'Зала', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 9e5).toISOString(), has_open_bill: false },
    ];
    roomSent = [
      { id: 80, table_id: 11, table_name: '5', hall_name: 'Зала', created_at: new Date().toISOString(), bill_id: 90, round_seq: 2, bill_opened_by_guest: true, total_cents: 28500, lines: [{ name: 'Сирна тарілка', caption: '', quantity: 1, note: '' }] },
    ];
    handle = (method, path) => {
      if (method === 'post' && path === '/waiter-calls/70/answer') {
        roomCalls = roomCalls.filter((c) => c.id !== 70);
        return { status: 'answered', already: false };
      }
      if (method === 'post' && path === '/guest-orders/80/seen') {
        roomSent = [];
        return { seen: true, bill_id: 90 };
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    const list = await screen.findByTestId('bill-requests');
    expect(within(list).getByTestId('guest-call-70')).toHaveTextContent('Просить рахунок');
    // Table 7's call is not this bill's card — it is the line under the header.
    expect(within(list).queryByTestId('guest-call-71')).toBeNull();
    expect(screen.getByTestId('bill-elsewhere')).toHaveTextContent('Стіл 7 — кличе офіціанта');

    await userEvent.click(within(list).getByTestId('guest-call-answer-70'));
    expect(posted('/waiter-calls/70/answer')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('guest-call-70')).toBeNull());

    const billReads = posRequest.mock.calls.filter((c) => c[0] === 'get' && c[1] === '/bills/90').length;
    await userEvent.click(screen.getByTestId('guest-sent-seen-80'));
    expect(posted('/guest-orders/80/seen')).toBeTruthy();
    await waitFor(() =>
      expect(posRequest.mock.calls.filter((c) => c[0] === 'get' && c[1] === '/bills/90').length).toBeGreaterThan(billReads)
    );
    await waitFor(() => expect(screen.queryByTestId('guest-sent-80')).toBeNull());
  });

  it('shows nothing extra when nobody at the table is asking', async () => {
    requests = [];
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await screen.findByTestId('bill-owed');
    expect(screen.queryByTestId('bill-requests')).toBeNull();
  });

  it('accepts into this bill and shows the answer without a second read', async () => {
    const accepted: Bill = {
      ...bill,
      rounds: [
        ...bill.rounds,
        round({
          id: 8,
          seq: 2,
          items: [line({ id: 20, product_name: 'Борщ', variant_label: 'зі сметаною', quantity: 2, unit_price_cents: 16500 })],
          total_cents: 33000,
        }),
      ],
      fired_total_cents: 41000,
    };
    handle = (method, path) => {
      if (method === 'post' && path === '/guest-orders/5/accept') {
        requests = [];
        return { bill: accepted, fired: true, warning: null, already: false };
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('guest-order-accept-5'));
    await waitFor(() => expect(screen.getByTestId('bill-owed')).toHaveTextContent('410'));
    expect(screen.getByTestId('bill-round-8')).toHaveTextContent('Борщ');
    expect(posted('/guest-orders/5/accept')?.[2]).toEqual({});
    // Accepting moved stock (the round went to the kitchen), so the menu beside
    // the bill re-reads what is left, like after any other round.
    await waitFor(() => expect(refreshCatalog).toHaveBeenCalled());
    // Answered, so it is no longer waiting.
    await waitFor(() => expect(screen.queryByTestId('bill-requests')).toBeNull());
  });

  it('passes the server’s warning on when the dishes are in the bill but did not go to the kitchen', async () => {
    handle = (method, path) => {
      if (method === 'post' && path === '/guest-orders/5/accept') {
        requests = [];
        return {
          bill,
          fired: false,
          warning: 'У чернетці були ваші позиції — перевірте рахунок і відправте на кухню самі',
          already: false,
        };
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('guest-order-accept-5'));
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('відправте на кухню самі');
  });

  it('names the dish that was refused and accepts the rest on the next tap', async () => {
    let attempts = 0;
    handle = (method, path) => {
      if (method === 'post' && path === '/guest-orders/5/accept') {
        attempts += 1;
        if (attempts === 1) {
          throw { response: { status: 409, data: { error: 'Стейк: сьогодні в стоп-листі', item_id: 52 } } };
        }
        requests = [];
        return { bill, fired: true, warning: null, already: false };
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('guest-order-accept-5'));
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('Стейк: сьогодні в стоп-листі');
    expect(await screen.findByTestId('guest-line-52')).toHaveAttribute('data-blocked', 'yes');

    await userEvent.click(screen.getByTestId('guest-order-accept-5'));
    await waitFor(() => expect(attempts).toBe(2));
    const accepts = posRequest.mock.calls.filter((c) => c[1] === '/guest-orders/5/accept');
    expect(accepts[1]?.[2]).toEqual({ exclude_item_ids: [52] });
    // The refused attempt left the bill as it was (the server did nothing by halves).
    expect(screen.getByTestId('bill-owed')).toHaveTextContent('80');
  });

  it('turns a request down with a reason, leaving the bill alone', async () => {
    handle = (method, path) => {
      if (method === 'post' && path === '/guest-orders/5/reject') {
        requests = [];
        return { status: 'rejected' };
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('guest-order-reject-5'));
    await userEvent.click(screen.getByTestId('guest-order-reason-5-1'));
    await waitFor(() => expect(screen.queryByTestId('bill-requests')).toBeNull());
    expect(posted('/guest-orders/5/reject')?.[2]).toEqual({
      reason: 'Кухня зараз не приймає — підійдіть до офіціанта',
    });
    expect(screen.getByTestId('bill-owed')).toHaveTextContent('80');
  });

  it('shows the server’s refusal when the request was already answered elsewhere', async () => {
    handle = (method, path) => {
      if (method === 'post' && path === '/guest-orders/5/reject') {
        throw { response: { status: 409, data: { error: 'Запит уже прийнято' } } };
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('guest-order-reject-5'));
    await userEvent.click(screen.getByTestId('guest-order-reason-none-5'));
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('Запит уже прийнято');
  });

  it('shows the note the hall map sent along when it opened this bill', async () => {
    routeState = { notice: 'Замовлення в рахунку, але не відправлено на кухню: помилка' };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('не відправлено на кухню');
  });

  it('draws the bill as before when the requests cannot be read', async () => {
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'get' && path === '/bills/90') return bill;
      throw { response: { status: 404, data: { error: 'Not found' } } };
    });
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    expect(await screen.findByTestId('bill-owed')).toHaveTextContent('80');
    expect(screen.queryByTestId('bill-requests')).toBeNull();
    expect(screen.queryByTestId('bill-banner')).toBeNull();
  });

  it('marks what of a round the waiters already carried («Роздача»)', async () => {
    bill = {
      ...bill,
      rounds: [
        round({
          prep_status: 'ready',
          items: [
            line({ id: 2, quantity: 2, unit_price_cents: 8000, served_quantity: 1 }),
            line({ id: 5, product_name: 'Круасан', variant_label: '', quantity: 1, unit_price_cents: 5500, served_quantity: 1 }),
          ],
        }),
      ],
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    expect(await screen.findByTestId('bill-round-carried-7')).toHaveTextContent('винесено 2 з 3');
    expect(screen.getByTestId('bill-line-2-carried')).toHaveTextContent('винесено 1 з 2');
    expect(screen.getByTestId('bill-line-5-carried')).toHaveTextContent('винесено');
  });

  describe('a free table and an empty bill (§4.1)', () => {
    const empty = (over: Partial<Bill> = {}): Bill => ({
      ...bill,
      rounds: [],
      draft: [],
      fired_total_cents: 0,
      draft_preview_cents: 0,
      guests: 1,
      ...over,
    });

    it('opens a free table with no bill, and seats nobody by looking', async () => {
      routeState = { table: { id: 11, name: '5', hall_name: 'Зала' } };
      posRequest.mockImplementation(async (method: string, path: string) => {
        if (method === 'get' && path === '/bills') return { bills: [] };
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage target={{ tableId: 11 }} />, { route: '/tables/table/11' });
      expect(await screen.findByTestId('bill-guests')).toHaveTextContent('Гостей: —');
      expect(screen.getByTestId('bill-page')).toHaveTextContent('Стіл 5');
      expect(screen.getByTestId('bill-page')).toHaveTextContent('стіл вільний');
      expect(screen.queryByTestId('bill-close-table')).toBeNull();
      expect(posRequest).not.toHaveBeenCalledWith('post', '/bills', expect.anything());
    });

    it('seats the table with the first dish, then puts it on the new bill', async () => {
      routeState = { table: { id: 11, name: '5', hall_name: 'Зала' } };
      posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
        if (method === 'get' && path === '/bills') return { bills: [] };
        if (method === 'post' && path === '/bills') return { bill: empty({ id: 95 }), created: true };
        if (method === 'post' && path === '/bills/95/items') {
          return empty({
            id: 95,
            draft: [line({ id: 4, variant_id: Number(body?.variant_id), product_name: 'Круасан', variant_label: '' })],
          });
        }
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage target={{ tableId: 11 }} />, { route: '/tables/table/11' });
      await userEvent.click(await screen.findByTestId('menu-tile-2'));
      await waitFor(() => expect(screen.getByTestId('bill-page')).toHaveTextContent('рахунок 12'));
      const calls = posRequest.mock.calls.filter((c) => c[0] === 'post').map((c) => c[1]);
      expect(calls).toEqual(['/bills', '/bills/95/items']);
      expect(posRequest.mock.calls.find((c) => c[1] === '/bills' && c[0] === 'post')?.[2]).toEqual(
        expect.objectContaining({ table_id: 11, client_uuid: expect.any(String) })
      );
    });

    it('sets the guests from the header', async () => {
      posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
        if (method === 'get' && path === '/bills/90') return bill;
        if (method === 'patch' && path === '/bills/90') return { ...bill, guests: Number(body?.guests) };
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      await userEvent.click(await screen.findByTestId('bill-guests'));
      await userEvent.click(await screen.findByTestId('guests-6'));
      await waitFor(() => expect(screen.getByTestId('bill-guests')).toHaveTextContent('6 гостей'));
      expect(posRequest).toHaveBeenCalledWith('patch', '/bills/90', { guests: 6 });
      expect(screen.queryByTestId('guests-sheet')).toBeNull();
    });

    it('offers «Закрити стіл» on a bill with nothing on it, and frees the table', async () => {
      bill = empty({ rounds: [round({ cancelled_at: '2026-09-21T18:05:00.000Z' })] });
      posRequest.mockImplementation(async (method: string, path: string) => {
        if (method === 'get' && path === '/bills/90') return bill;
        if (method === 'post' && path === '/bills/90/cancel') return { ...bill, status: 'cancelled' };
        throw new Error(`unexpected ${method} ${path}`);
      });
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      const close = await screen.findByTestId('bill-close-table');
      // Where «Оплатити» would be: there is nothing to pay.
      expect(screen.queryByTestId('bill-pay')).toBeNull();
      await userEvent.click(close);
      await waitFor(() => expect(navigate).toHaveBeenCalledWith('/tables', { state: { note: 'Стіл 5 вільний' } }));
      expect(posRequest.mock.calls.some((c) => c[0] === 'post' && c[1] === '/bills/90/cancel')).toBe(true);
    });

    it('never offers it while anything is on the bill', async () => {
      renderWithProviders(<BillPage />, { route: '/tables/90' });
      expect(await screen.findByTestId('bill-pay')).toBeInTheDocument();
      expect(screen.queryByTestId('bill-close-table')).toBeNull();
    });
  });
});

// ── Q11: номер, який гість залишив у QR-меню ─────────────────────────────────

describe('BillPage — a phone a guest left (Q11)', () => {
  const IRYNA = { id: 41, name: 'Ірина Коваль', phone: '+380675550123', discount_percent: 10 };
  const offer = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 300,
    table_id: 11,
    table_name: '5',
    hall_name: 'Зала',
    phone: '380675550123',
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 3 * 3600_000).toISOString(),
    customer: { id: 41, name: 'Ірина Коваль', discount_percent: 10 },
    bill_id: 90,
    ...over,
  });

  let roomPhones: Array<Record<string, unknown>> = [];
  let handle: (method: string, path: string, body?: Record<string, unknown>) => unknown = () => undefined;

  beforeEach(() => {
    roomPhones = [offer(), offer({ id: 301, table_id: 12, table_name: '7', phone: '380501112233', customer: null })];
    handle = () => undefined;
    listCustomers.mockResolvedValue([]);
    posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
      if (method === 'get' && path === '/bills/90') return bill;
      if (method === 'get' && path === '/guest-orders') return { orders: [], sent: [], calls: [], phones: roomPhones };
      const custom = handle(method, path, body);
      if (custom !== undefined) return custom;
      throw new Error(`unexpected ${method} ${path}`);
    });
  });

  it('shows this table’s phone with the card it matches; another table’s is named in «Інші столи»', async () => {
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    const card = await screen.findByTestId('guest-phone-300');
    expect(card).toHaveTextContent('+380 67 555 01 23');
    expect(card).toHaveTextContent('Ірина Коваль');
    expect(card).toHaveTextContent('знижка 10%');
    expect(within(card).getByTestId('guest-phone-link-300')).toHaveTextContent('Привʼязати');
    expect(screen.queryByTestId('guest-phone-301')).toBeNull();
    expect(screen.getByTestId('bill-elsewhere')).toHaveTextContent('Стіл 7 — залишив номер для знижки');
  });

  it('hides the offer once its card is already on the bill', async () => {
    bill = { ...bill, customer_id: 41, customer: IRYNA };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await screen.findByTestId('bill-customer');
    await waitFor(() => expect(posRequest).toHaveBeenCalledWith('get', '/guest-orders', undefined));
    expect(screen.queryByTestId('guest-phone-300')).toBeNull();
  });

  it('«Привʼязати» is ONE request naming the number the card showed, and its answer is the bill', async () => {
    handle = (method, path, body) => {
      if (method === 'post' && path === '/guest-phones/300/linked') {
        roomPhones = roomPhones.filter((p) => p.id !== 300);
        return { status: 'linked', already: false, bill: { ...bill, customer_id: body?.customer_id, customer: IRYNA } };
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('guest-phone-link-300'));
    await waitFor(() => expect(screen.getByTestId('bill-customer')).toHaveTextContent('−10%'));
    const writes = posRequest.mock.calls.filter((c) => c[0] !== 'get').map((c) => `${c[0]} ${c[1]}`);
    // No PATCH of the bill beside it: the server writes both or neither.
    expect(writes).toEqual(['post /guest-phones/300/linked']);
    expect(posRequest).toHaveBeenCalledWith('post', '/guest-phones/300/linked', { customer_id: 41, phone: '380675550123' });
    await waitFor(() => expect(screen.queryByTestId('guest-phone-300')).toBeNull());
  });

  it('a refused «Привʼязати» says why in the server’s words and leaves the bill without a customer', async () => {
    handle = (method, path) => {
      if (method === 'post' && path === '/guest-phones/300/linked') {
        throw Object.assign(new Error('Request failed'), {
          response: { status: 409, data: { error: 'Гість змінив номер — перевірте картку ще раз' } },
        });
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('guest-phone-link-300'));
    expect(await screen.findByTestId('bill-banner')).toHaveTextContent('Гість змінив номер');
    expect(posRequest.mock.calls.some((c) => c[0] === 'patch')).toBe(false);
    expect(screen.getByTestId('bill-customer')).not.toHaveTextContent('Ірина');
  });

  it('«Не зараз» sets aside the number the card showed and touches no bill', async () => {
    handle = (method, path) => {
      if (method === 'post' && path === '/guest-phones/300/dismiss') {
        roomPhones = roomPhones.filter((p) => p.id !== 300);
        return { dismissed: true };
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    await userEvent.click(await screen.findByTestId('guest-phone-dismiss-300'));
    await waitFor(() => expect(screen.queryByTestId('guest-phone-300')).toBeNull());
    const writes = posRequest.mock.calls.filter((c) => c[0] !== 'get').map((c) => `${c[0]} ${c[1]}`);
    expect(writes).toEqual(['post /guest-phones/300/dismiss']);
    expect(posRequest).toHaveBeenCalledWith('post', '/guest-phones/300/dismiss', { phone: '380675550123' });
  });

  it('with no matching card, «Створити клієнта» opens the new-client form with the number filled in', async () => {
    roomPhones = [offer({ customer: null, matches: 0 })];
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    const card = await screen.findByTestId('guest-phone-300');
    expect(card).toHaveTextContent('Такого клієнта ще немає');
    expect(within(card).queryByTestId('guest-phone-link-300')).toBeNull();
    await userEvent.click(within(card).getByTestId('guest-phone-create-300'));
    expect(await screen.findByPlaceholderText('Телефон *')).toHaveValue('+380 67 555 01 23');
  });

  it('several cards fit: «Обрати клієнта» opens the list searched by the number, and the pick is linked', async () => {
    roomPhones = [offer({ customer: null, matches: 2 })];
    listCustomers.mockResolvedValue([
      IRYNA,
      { id: 42, name: 'Ігор Савчук', phone: '48675550123', discount_percent: 0 },
    ]);
    handle = (method, path, body) => {
      if (method === 'post' && path === '/guest-phones/300/linked') {
        return { status: 'linked', already: false, bill: { ...bill, customer_id: body?.customer_id, customer: IRYNA } };
      }
      return undefined;
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    const card = await screen.findByTestId('guest-phone-300');
    expect(card).toHaveTextContent('Номер підходить 2 клієнтам');
    expect(within(card).queryByTestId('guest-phone-create-300')).toBeNull();
    await userEvent.click(within(card).getByTestId('guest-phone-pick-300'));
    // The last nine digits: what a card saved as 067… and one saved as 380 67… share.
    expect(await screen.findByPlaceholderText('Пошук…')).toHaveValue('675550123');
    await waitFor(() => expect(listCustomers).toHaveBeenCalledWith('675550123'));
    await userEvent.click(await screen.findByText('Ірина Коваль'));
    await waitFor(() =>
      expect(posRequest).toHaveBeenCalledWith('post', '/guest-phones/300/linked', { customer_id: 41, phone: '380675550123' })
    );
  });

  it('a bill that already has another customer says so, and the button says it replaces them', async () => {
    bill = {
      ...bill,
      customer_id: 55,
      customer: { id: 55, name: 'Олена Гнатюк', phone: '380931112233', discount_percent: 15 },
    };
    renderWithProviders(<BillPage />, { route: '/tables/90' });
    const card = await screen.findByTestId('guest-phone-300');
    expect(within(card).getByTestId('guest-phone-current-300')).toHaveTextContent('Зараз на рахунку Олена Гнатюк, знижка 15%');
    expect(within(card).getByTestId('guest-phone-link-300')).toHaveTextContent('Замінити клієнта');
  });
});
