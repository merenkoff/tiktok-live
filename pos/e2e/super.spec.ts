import { expect, test, type Page } from '@playwright/test';
import { ALL_MODULES, CLOTHING_VERTICAL, mockPosApi } from './helpers';

/**
 * `/super` — the cross-store admin (TechDocs/POS_SUPER_ADMIN.md, redesigned in
 * TechDocs/POS_SUPER_ADMIN_V2.md): password login, the sidebar's sections, the
 * store list and a store's own page, and re-pointing a module release across
 * stores on «Модулі та релізи». The API is mocked; what is under test is the
 * pages and their use of the super client.
 */

const PASSWORD = 'e2e-super-password-1';
const OLD = 'https://cdn.jsdelivr.net/gh/o/r@module-tiktok-live-v1.0.0/tiktok-live/remote-entry.js';
const NEW = 'https://cdn.jsdelivr.net/gh/o/r@module-tiktok-live-v1.2.0/tiktok-live/remote-entry.js';

/** One lead from the café landing, as `/api/pos/super/leads` answers (TechDocs/CRM_LEADS.md). */
const lead = { status: 'new' as string, note: '' };
const TOUCH = {
  id: 70,
  created_at: '2026-10-24T09:30:00Z',
  form_id: 'vertical-kafe',
  intent: 'demo',
  product: 'kafe',
  business: null,
  page_path: '/pos/kafe',
  name_given: 'Олена',
  journey: {
    first: { ref: 'chatgpt.com', landing: '/pos/kafe' },
    visits: 2,
    ctas: [{ id: 'pricing-fix-price', p: '/pos/kafe' }, { id: 'download-windows', p: '/pos' }],
    pages: [{ p: '/pos/kafe' }, { p: '/pos' }],
    device: 'desktop',
  },
  source: 'AI-асистент: ChatGPT',
  first_source: 'AI-асистент: ChatGPT',
  signals: ['Дивився ціни', 'Завантажив касу (Windows)', '2-й візит', 'Прийшов з ChatGPT'],
  days_to_lead: 1,
};
const LEAD_ROW = () => ({
  id: 7, phone: '+380671234567', name: 'Олена', status: lead.status, note: lead.note,
  created_at: '2026-10-23T09:00:00Z', last_touch_at: '2026-10-24T09:30:00Z', touches: 1, interest: 'kafe', last: TOUCH,
});
const LEAD_CARD = () => {
  const { last: _last, ...row } = LEAD_ROW();
  return { ...row, history: [TOUCH] };
};

/** A release and a card of the module catalog, as `/api/pos/super/modules` answers (СА3-А). */
const releaseOf = (id: number, moduleId: string, version: string) => ({
  id, module_id: moduleId, version, url: `https://the-live.shop/api/modules/${moduleId}/${version}/remote-entry.js`,
  min_host_platform: 24, key_id: 'abcdef0123456789', built_at: '2026-11-20T10:00:00Z', source: 'upload', created_at: '2026-11-20T10:05:00Z',
});
const TABLES_RELEASES = [releaseOf(12, 'tables', '2.10.0'), releaseOf(11, 'tables', '2.9.3')];
const TABLES_ENTRY = (url: string) => ({
  url, title: 'Столи', routePath: '/tables', icon: 'Table',
  nav: [{ label: 'Столи', location: 'cashier-primary', order: 60, icon: 'Table', match: '/tables' }],
});

/** The tills of the two stores as the registry (СА6) reports them. */
const seen = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
const till = (over: Record<string, unknown>) => ({
  id: 1, store_id: 1, shell: 'cashier', os: 'windows', app_version: '2.11.0', platform_version: 26, api_version: 2,
  reported_at: seen(1), first_seen_at: seen(900), last_seen_at: seen(1), last_staff: 'Олена', active: true, state: 'current', blocked: [],
  ...over,
});
const DEVICES = [
  till({ id: 71 }),
  till({
    id: 72, app_version: '2.10.0', platform_version: 25, state: 'behind', last_staff: 'Ірина', last_seen_at: seen(3),
    blocked: [{ module_id: 'tables', title: 'Столи', version: '3.0.0', needs: 26 }],
  }),
  till({ id: 73, store_id: 2, app_version: null, platform_version: null, os: null, reported_at: null, state: 'silent', last_staff: null, last_seen_at: seen(50) }),
  till({ id: 74, store_id: 2, shell: 'tablet', os: 'android', last_seen_at: seen(24 * 45), active: false }),
];

/** The store session a support visit runs on: the owner's, marked, thirty minutes long. */
const SUPPORT_AUTH = () => {
  const expires = new Date(Date.now() + 30 * 60_000).toISOString();
  return {
    token: 'support-e2e',
    expires_at: expires,
    support: { expires_at: expires },
    staff: { id: 11, display_name: 'Підтримка The Live Shop', role: 'owner', blocked_sections: [] },
    store: {
      id: 1, name: 'Demo Store', slug: 'demo', currency: 'UAH', auto_print_receipt: false, vertical: CLOTHING_VERTICAL,
      enabled_modules: ALL_MODULES, module_remotes: {}, fiscal: { enabled: false, provider: null }, license_notice: null,
    },
  };
};

async function mockSuperApi(
  page: Page,
  options: {
    catalog?: boolean;
    kitchens?: boolean;
    rollouts?: boolean;
    audit?: boolean;
    leads?: boolean;
    devices?: boolean;
    storeGroups?: boolean;
    billing?: boolean;
    /** The ledger's first store is in its free launch, with «Борги» taken during it (Д21–Д22). */
    billingLaunch?: boolean;
  } = {}
) {
  lead.status = 'new';
  lead.note = '';
  // The shops the lead turned into (СА7); a server older than it says nothing about them.
  const leadStores: Array<Record<string, unknown>> = [];
  const withStores = <T extends object>(row: T) => (options.leads ? { ...row, stores: leadStores } : row);
  const calls: Array<{ path: string; body: unknown; token: string | undefined }> = [];
  let currentUrl = OLD;
  let secondModules = ['returns'];
  // «Столи» in the first store, once a tick connected it; and which of its releases is current.
  let tablesUrl: string | null = options.rollouts ? TABLES_RELEASES[1].url : null;
  let tablesCurrent = 11;
  // The journal of acts (СА5), newest first — what the server would have written.
  const journal: Array<Record<string, unknown>> = [
    {
      id: 41, created_at: '2026-11-29T10:00:00Z', action: 'store.update', store_ids: [1], module_id: null,
      changes: [{ field: 'status', from: 'onboarding', to: 'live' }], details: null, reason: null, ip: '203.0.113.7', session: 'abc123def456',
    },
    {
      id: 40, created_at: '2026-11-29T09:00:00Z', action: 'login.failed', store_ids: [], module_id: null,
      changes: [], details: null, reason: null, ip: '198.51.100.9', session: null,
    },
  ];
  // The journal of rollouts (СА3-Б), newest first.
  type Act = {
    id: number; module_id: string; release_id: number; version: string; kind: 'trial' | 'all' | 'rollback';
    made_current: boolean; previous_version: string | null; reverted_at: string | null; created_at: string;
    stores: Array<{ store_id: number; name: string; slug: string; from_version: string | null; to_version: string | null; outcome: 'updated'; error: null }>;
  };
  const acts: Act[] = [];
  const act = (kind: Act['kind'], extra: Partial<Act>): Act => {
    const row: Act = {
      id: 500 + acts.length, module_id: 'tables', release_id: 12, version: '2.10.0', kind, made_current: false,
      previous_version: null, reverted_at: null, created_at: '2026-11-30T09:00:00Z', stores: [], ...extra,
    };
    acts.unshift(row);
    return row;
  };
  const demoMoved = (from: string, to: string) => ({ store_id: 1, name: 'Demo Store', slug: 'demo', from_version: from, to_version: to, outcome: 'updated' as const, error: null });
  const trialOf = () => {
    const live = acts.filter((a) => a.kind === 'trial' && !a.reverted_at && a.release_id !== tablesCurrent);
    return live.length ? { release_id: 12, version: '2.10.0', stores: 1, since: live[live.length - 1].created_at } : null;
  };
  const catalog = () => {
    const current = TABLES_RELEASES.find((r) => r.id === tablesCurrent)!;
    const card = (id: string, title: string, extra: Record<string, unknown>) => ({
      id, title, route_path: `/${id}`, nav: [{ label: title, location: 'cashier-primary', order: 90, match: `/${id}` }], icon: null,
      kind: 'feature', verticals: [], requires: [], description: null, sort_order: 100, is_active: true,
      current: null, releases: [], stores: 0, behind: 0, ...extra,
    });
    return {
      modules: [
        card('tables', 'Столи', {
          route_path: '/tables', nav: TABLES_ENTRY('').nav, icon: 'Table',
          verticals: ['cafe'], description: 'Зали, столи й відкриті рахунки.', sort_order: 20,
          current, releases: TABLES_RELEASES, stores: tablesUrl ? 1 : 0, behind: tablesUrl && tablesUrl !== current.url ? 1 : 0,
          ...(options.rollouts ? { pinned: 0, trial: trialOf() } : {}),
        }),
        card('pass', 'Роздача', { verticals: ['cafe'], requires: ['tables'], sort_order: 21, current: releaseOf(21, 'pass', '2.9.1'), releases: [releaseOf(21, 'pass', '2.9.1')] }),
        card('stocktake', 'Інвентаризація', { sort_order: 31 }),
        card('vertical-cafe', 'Кафе', { kind: 'vertical', verticals: ['cafe'], sort_order: 10, current: releaseOf(31, 'vertical-cafe', '2.10.0'), releases: [releaseOf(31, 'vertical-cafe', '2.10.0')] }),
        card('remote-kitchen', 'Віддалена кухня', { verticals: ['cafe'], requires: ['vertical-cafe'], sort_order: 22, current: releaseOf(32, 'remote-kitchen', '2.10.1'), releases: [releaseOf(32, 'remote-kitchen', '2.10.1')] }),
      ],
      unlisted: [],
    };
  };
  // The kitchen network (СА4): a cafe that lacks both modules and a kitchen that has them.
  let kitchenLinked = false;
  const network = () => {
    const end = (id: number, name: string, slug: string, ready: boolean, phone: string | null) => ({
      id, name, slug, status: 'live', public_phone: phone, cooks: true, has_vertical_module: ready, has_module: ready,
      sellers: 2, sellers_closed: 0, accepting: true, paused_until: null, load_minutes: 0,
    });
    return {
      stores: [end(1, 'Demo Store', 'demo', kitchenLinked, null), end(3, 'Dark Kitchen', 'dark-kitchen', true, '+380 44 111 22 33')],
      links: kitchenLinked
        ? [{
            id: 5, cafe_store_id: 1, kitchen_store_id: 3, status: 'active', kitchen_title: 'Dark Kitchen',
            kitchen_phone: '+380 44 111 22 33', transit_minutes: 15, answer_seconds: 60, quote_ttl_seconds: 180,
            auto_confirm_max_min: 40, dishes: 0, week: { orders: 0, on_time: 0, untimed: 0, cancelled: 0, last_order_at: null },
          }]
        : [],
    };
  };
  const stores = () => [
    {
      id: 1, name: 'Demo Store', slug: 'demo', currency: 'UAH', created_at: '2026-01-01T00:00:00Z', vertical: 'cafe',
      enabled_modules: ['returns', 'customers'],
      module_remotes: {
        'tiktok-live': { url: currentUrl, title: 'Прямий ефір', routePath: '/live', nav: [{ label: 'Ефір', location: 'cashier-primary', order: 85 }] },
        ...(tablesUrl ? { tables: TABLES_ENTRY(tablesUrl) } : {}),
      },
      live_tiktok_username: 'demo.shop', fiscal: { enabled: true, provider: 'checkbox' }, staff_count: 3, last_sale_at: '2026-09-09T10:00:00Z',
    },
    {
      id: 2, name: 'Second Store', slug: 'second', currency: 'UAH', created_at: '2026-02-01T00:00:00Z', vertical: 'clothing',
      enabled_modules: secondModules, module_remotes: {}, live_tiktok_username: null, fiscal: { enabled: false, provider: null }, staff_count: 1, last_sale_at: null,
    },
  ];

  // Store groups (СК1): none until the operator makes one of the two stores.
  let storeGroup: Record<string, unknown> | null = null;
  const member = (id: number, name: string, slug: string) => ({
    id, name, slug, currency: 'UAH', vertical: id === 1 ? 'cafe' : 'clothing', status: 'live',
    owner: { staff_id: id * 10 + 1, display_name: 'Олена', login: 'owner@demo.shop' }, other_owners: 0,
  });

  // The operator's ledger (СА8): the first store's account, as the server would
  // judge it after every write. It starts a day overdue with «Столи» off the
  // account and no notice.
  const ledger = {
    paidUntil: '2026-11-30' as string | null,
    tables: false,
    tablesPrice: 15000,
    notice: null as { text: string; audience: string; created_at: string } | null,
    payments: [] as Array<Record<string, unknown>>,
    // The free launch (Д21): no end date yet, «Борги» taken during it and not decided on (Д22).
    launch: Boolean(options.billingLaunch),
    debtsSettled: null as string | null,
  };
  const TABLES_PRICE = { module_id: 'tables', title: 'Столи', price_cents: 15000, period: 'month' };
  const DEBTS_PRICE = { module_id: 'debts', title: 'Борги', price_cents: 40000, period: 'once' };
  const ledgerRow = () => {
    if (ledger.launch) {
      const addons = [
        { ...DEBTS_PRICE, connected: true, added_on: '2026-11-20', settled: ledger.debtsSettled },
        ...(ledger.tables ? [{ ...TABLES_PRICE, price_cents: ledger.tablesPrice, connected: true, added_on: '2026-12-01', settled: null }] : []),
      ];
      const issues = ledger.tables
        ? []
        : [{ kind: 'addon', module_id: 'tables', text: 'модуль «Столи» підключено, а в тарифі його немає', hint: 'модуль «Столи» не входить у тариф' }];
      return {
        store_id: 1, name: 'Demo Store', slug: 'demo', status: 'live', measured: true,
        account: {
          plan: 'cashalot-prro', plan_title: 'Каса + Cashalot', price_cents: 20000, tills_included: 4, paid_until: null,
          launch_free: true, launch_until: null, note: null, created_at: '2026-11-01T08:00:00Z',
        },
        addons,
        unbilled: ledger.tables ? [] : [TABLES_PRICE],
        usage: { tills: 2, tablets: 1 },
        state: 'launch',
        monthly_cents: 0,
        recurring_cents: 20000 + (ledger.tables ? ledger.tablesPrice : 0),
        days_left: null,
        launch_over: false,
        launch_once: ledger.debtsSettled ? [] : [{ module_id: 'debts', title: 'Борги', price_cents: 40000 }],
        issues,
        notice: null,
        suggested_notice: '',
      };
    }
    const overdue = ledger.paidUntil !== null && ledger.paidUntil < '2026-12-01';
    const issues = [
      ...(overdue
        ? [{ kind: 'overdue', text: 'оплату прострочено на 1 день (оплачено до 30.11.2026)', hint: 'оплату прострочено з 01.12.2026' }]
        : []),
      ...(ledger.tables
        ? []
        : [{ kind: 'addon', module_id: 'tables', text: 'модуль «Столи» підключено, а в тарифі його немає', hint: 'модуль «Столи» не входить у тариф' }]),
    ];
    return {
      store_id: 1, name: 'Demo Store', slug: 'demo', status: 'live', measured: true,
      account: { plan: 'external-prro', plan_title: 'Каса + Checkbox', price_cents: 20000, tills_included: 4, paid_until: ledger.paidUntil, note: null, created_at: '2026-11-01T08:00:00Z' },
      addons: ledger.tables ? [{ ...TABLES_PRICE, connected: true }] : [],
      unbilled: ledger.tables ? [] : [TABLES_PRICE],
      usage: { tills: 2, tablets: 1 },
      state: overdue ? 'overdue' : 'paid',
      monthly_cents: ledger.tables ? 35000 : 20000,
      days_left: overdue ? null : 29,
      issues,
      notice: ledger.notice,
      suggested_notice: issues.length
        ? `Каса працює понад оплачений тариф: ${issues.map((i) => i.hint).join('; ')}. Будь ласка, зв’яжіться з підтримкою.`
        : '',
    };
  };
  const PLANS = [
    { id: 'external-prro', title: 'Каса + Checkbox', price_cents: 20000 },
    { id: 'cashalot-prro', title: 'Каса + Cashalot', price_cents: 20000 },
    { id: 'custom', title: 'Своя домовленість', price_cents: null },
  ];
  const ledgerOf = (extra: Record<string, unknown> = {}) => ({
    ...ledgerRow(), today: '2026-12-01', payments: ledger.payments, prices: [TABLES_PRICE], plans: PLANS, ...extra,
  });

  await page.route('**/api/pos/super/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/pos\/super/, '');
    const token = req.headers()['x-pos-super-token'];
    const body = req.method() === 'GET' ? null : req.postDataJSON();
    calls.push({ path, body, token });

    if (options.storeGroups && path === '/store-groups' && req.method() === 'GET') {
      await route.fulfill({ json: { groups: storeGroup ? [storeGroup] : [] } });
      return;
    }
    if (options.storeGroups && path === '/store-groups' && req.method() === 'POST') {
      storeGroup = {
        id: 5, name: (body as { name: string }).name, plan: null, note: null,
        created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z',
        person: { id: 9, display_name: 'Олена', login: 'owner@demo.shop', last_store_id: 1 },
        currency: 'UAH', stores: [member(1, 'Demo Store', 'demo'), member(2, 'Second Store', 'second')],
      };
      await route.fulfill({ status: 201, json: { ...storeGroup, sessions_ended: 0 } });
      return;
    }
    if (options.storeGroups && path === '/store-groups/5' && req.method() === 'GET') {
      await route.fulfill(storeGroup ? { json: storeGroup } : { status: 404, json: { error: 'Мережу не знайдено' } });
      return;
    }
    if (options.storeGroups && path === '/store-groups/5/owner/password') {
      await route.fulfill({ json: { login: 'owner@demo.shop', sessions_ended: 2, stores: 2 } });
      return;
    }

    if (path === '/login') {
      if ((body as { password?: string }).password !== PASSWORD) {
        await route.fulfill({ status: 401, json: { error: 'Invalid password' } });
        return;
      }
      await route.fulfill({ json: { token: '9999999999999.e2e', expires_at: '2099-01-01T00:00:00Z' } });
      return;
    }
    if (token !== '9999999999999.e2e') {
      await route.fulfill({ status: 401, json: { error: 'Super access required' } });
      return;
    }
    if (path === '/stores/1/import/choiceqr') {
      const b = body as { url: string; apply?: boolean; offset?: number; limit?: number };
      if (!b.url.includes('.choiceqr.com')) {
        await route.fulfill({ status: 400, json: { error: 'Посилання має вести на меню ChoiceQR: https://<заклад>.choiceqr.com/menu' } });
        return;
      }
      if (!b.apply) {
        await route.fulfill({
          json: {
            place: { name: 'Корчма', address: 'вул. Тестова, 1', phone: null, hours: { '1': { open: '11:00', close: '22:00' } }, logo: true },
            tags: [
              { name: 'Перші страви', station: 'kitchen', exists: false, products: 2 },
              { name: 'Холодні напої', station: 'bar', exists: false, products: 1 },
            ],
            products: [
              { name: 'Борщ', tag: 'Перші страви', variants: [{ size: '300 г', price_cents: 15500 }], photo_url: 'x', exists: false },
              { name: 'Бульйон', tag: 'Перші страви', variants: [{ size: '300 г', price_cents: 12000 }], photo_url: null, exists: false },
              { name: 'Взвар', tag: 'Холодні напої', variants: [{ size: '1 л', price_cents: 11000 }, { size: '300 мл', price_cents: 4000 }], photo_url: 'y', exists: false },
            ],
            warnings: ['Ціна 0 ₴: Хліб — перевірте.'],
            totals: { tags_new: 2, products_new: 3, products_existing: 0, variants_new: 4, photos: 2 },
          },
        });
        return;
      }
      const first = (b.offset ?? 0) === 0;
      await route.fulfill({
        json: first
          ? { total: 3, next_offset: 2, done: false, created: ['Борщ', 'Бульйон'], skipped_existing: 0, photos_failed: [], profile: ['адреса', 'логотип'] }
          : { total: 3, next_offset: 3, done: true, created: ['Взвар'], skipped_existing: 0, photos_failed: ['Взвар'] },
      });
      return;
    }
    if (path === '/stores' && req.method() === 'POST') {
      const b = body as { name: string; slug: string; template_store_id: number | null; lead_id?: number };
      if (b.slug === 'demo') {
        await route.fulfill({ status: 409, json: { error: 'Код «demo» уже зайнятий' } });
        return;
      }
      if (b.lead_id === 7) {
        // Opened from the lead's card: the server links the store as it makes it.
        leadStores.push({ id: 3, name: b.name, slug: b.slug, linked_at: '2026-11-30T10:00:00Z', opened_at: '2026-11-30T10:00:00Z', first_sale_at: null });
        lead.status = 'client';
      }
      await route.fulfill({
        status: 201,
        json: {
          id: 3, name: b.name, slug: b.slug, currency: 'UAH', created_at: '2026-10-26T10:00:00Z', vertical: 'cafe',
          enabled_modules: ['returns'], module_remotes: {}, live_tiktok_username: null,
          fiscal: { enabled: false, provider: null }, staff_count: 1, last_sale_at: null,
        },
      });
      return;
    }
    if (path === '/stores') {
      await route.fulfill({ json: stores() });
      return;
    }
    // «Огляд» (СА2). A store's own card (`GET /stores/:id`) is left to the 404
    // below, as a server older than СА2 answers: the page then opens on «Модулі».
    if (path === '/overview') {
      await route.fulfill({
        json: {
          counts: { stores: 2, by_status: { live: 2 }, measured: 2, sold_today: 1, receipts_today: 7, attention: 1 },
          attention: [
            { store_id: 1, name: 'Demo Store', slug: 'demo', kind: 'fiscal', tone: 'danger', text: '2 документи ПРРО не зареєстровано' },
            ...(options.devices
              ? [{ store_id: 1, name: 'Demo Store', slug: 'demo', kind: 'devices', tone: 'warn', text: '1 каса не завантажує «Столи» — потрібно оновити програму на касі' }]
              : []),
            ...(options.billing && ledgerRow().issues.length > 0
              ? [{ store_id: 1, name: 'Demo Store', slug: 'demo', kind: 'billing', tone: 'warn', text: ledgerRow().issues.map((i) => i.text).join(' · ') }]
              : []),
          ],
          onboarding: [],
          ...(options.billing
            ? { billing: { mrr_cents: ledgerRow().monthly_cents, tracked: 1, untracked: 1, paying: 1, overdue: ledgerRow().state === 'overdue' ? 1 : 0, due_soon: 0, over: 1, notices: 0, stale_notices: 0 } }
            : {}),
          inbox: { leads_new: 1, printer_reports: 0 },
        },
      });
      return;
    }
    // The ledger (СА8). Without the option every path of it is the 404 below.
    if (options.billing && path === '/billing') {
      const row = ledgerRow();
      await route.fulfill({
        json: {
          today: '2026-12-01',
          stores: [
            row,
            { ...row, store_id: 2, name: 'Second Store', slug: 'second', account: null, addons: [], unbilled: [], state: 'untracked', monthly_cents: 0, days_left: null, issues: [], notice: null, suggested_notice: '' },
          ],
          summary: {
            mrr_cents: row.monthly_cents, tracked: 1, untracked: 1, paying: 1, overdue: row.state === 'overdue' ? 1 : 0, due_soon: 0,
            over: row.issues.some((i) => i.kind !== 'overdue') ? 1 : 0, notices: ledger.notice ? 1 : 0, stale_notices: 0,
          },
          prices: [TABLES_PRICE],
          plans: PLANS,
          defaults: { tills_included: 4, due_soon_days: 7, active_days: 30 },
        },
      });
      return;
    }
    if (options.billing && path === '/stores/1/billing') {
      await route.fulfill({ json: ledgerOf() });
      return;
    }
    if (options.billing && path === '/stores/1/billing/addons/tables' && req.method() === 'PUT') {
      ledger.tables = true;
      ledger.tablesPrice = (body as { price_cents?: number } | null)?.price_cents ?? 15000;
      await route.fulfill({ json: ledgerOf({ notice_lifted: false }) });
      return;
    }
    if (options.billing && path === '/stores/1/billing/addons/debts/settle' && req.method() === 'POST') {
      ledger.debtsSettled = (body as { outcome: string | null }).outcome;
      if (ledger.debtsSettled === 'paid') {
        ledger.payments.unshift({ id: 950, amount_cents: 40000, paid_on: '2026-12-01', paid_until: null, method: 'transfer', note: '«Борги» — разово', created_at: '2026-12-01T09:05:00Z' });
      }
      await route.fulfill({ json: ledgerOf() });
      return;
    }
    if (options.billing && path === '/stores/1/notice') {
      ledger.notice = req.method() === 'PUT' ? { ...(body as { text: string; audience: string }), created_at: '2026-12-01T09:00:00Z' } : null;
      await route.fulfill({ json: ledgerOf() });
      return;
    }
    if (options.billing && path === '/stores/1/billing/payments' && req.method() === 'POST') {
      const b = body as { amount_cents: number; paid_on: string; paid_until?: string; method: string; note: string | null };
      const before = ledgerRow().issues.length;
      ledger.payments.unshift({ id: 900 + ledger.payments.length, amount_cents: b.amount_cents, paid_on: b.paid_on, paid_until: b.paid_until ?? null, method: b.method, note: b.note, created_at: '2026-12-01T09:05:00Z' });
      if (b.paid_until) ledger.paidUntil = b.paid_until;
      // The store is over nothing now: the server takes the notice back itself.
      const lifted = before > 0 && ledgerRow().issues.length === 0 && ledger.notice !== null;
      if (lifted) ledger.notice = null;
      await route.fulfill({ status: 201, json: ledgerOf({ notice_lifted: lifted, payment_id: 900 }) });
      return;
    }
    // The registry of tills (СА6). Without the option `/devices` is the 404
    // below: a server older than the registry.
    if (options.devices && path === '/devices') {
      await route.fulfill({
        json: {
          devices: DEVICES,
          stores: [
            { id: 1, name: 'Demo Store', slug: 'demo', status: 'live' },
            { id: 2, name: 'Second Store', slug: 'second', status: 'live' },
          ],
          newest: { cashier: { app_version: '2.11.0', platform_version: 26 } },
          silent_max_platform: 25,
          active_days: 30,
        },
      });
      return;
    }
    // The module catalog (СА3-А). Without it — the default here — `/modules`
    // is the 404 below, as a server older than the catalog answers.
    if (options.catalog && path === '/modules' && req.method() === 'GET') {
      await route.fulfill({ json: catalog() });
      return;
    }
    if (options.catalog && path === '/modules/tables/current') {
      tablesCurrent = (body as { release_id: number }).release_id;
      await route.fulfill({ json: catalog().modules[0] });
      return;
    }
    // Rollouts (СА3-Б). Without them — the default here — these are the 404
    // below, and a module's page keeps the address form it had.
    if (options.rollouts && path === '/modules/tables/rollouts' && req.method() === 'GET') {
      await route.fulfill({ json: { rollouts: acts } });
      return;
    }
    if (options.rollouts && path === '/modules/tables/rollouts') {
      const b = body as { scope: 'stores' | 'all'; confirm?: string };
      const report = { updated: [] as unknown[], skipped: [] as unknown[], failed: [] };
      let row: Act;
      if (b.scope === 'stores') {
        tablesUrl = TABLES_RELEASES[0].url;
        row = act('trial', { stores: [demoMoved('2.9.3', '2.10.0')] });
        report.updated.push({ id: 1, slug: 'demo', name: 'Demo Store', from_version: '2.9.3', to_version: '2.10.0' });
      } else {
        if ((b.confirm ?? '').toLowerCase() !== 'столи') {
          await route.fulfill({ status: 400, json: { error: 'Щоб розкотити на всіх, введіть назву модуля: «Столи»' } });
          return;
        }
        report.skipped.push({ id: 1, slug: 'demo', name: 'Demo Store', reason: 'already', text: 'уже на цій версії' });
        tablesCurrent = 12;
        row = act('all', { made_current: true, previous_version: '2.9.3' });
      }
      await route.fulfill({ json: { rollout: row, report, module: catalog().modules[0] } });
      return;
    }
    if (options.rollouts && path === '/modules/tables/rollouts/revert') {
      for (const a of acts) if (a.kind !== 'rollback') a.reverted_at = '2026-11-30T10:00:00Z';
      tablesUrl = TABLES_RELEASES[1].url;
      tablesCurrent = 11;
      const row = act('rollback', { stores: [demoMoved('2.10.0', '2.9.3')] });
      await route.fulfill({
        json: {
          rollout: row,
          report: { updated: [{ id: 1, slug: 'demo', name: 'Demo Store', from_version: '2.10.0', to_version: '2.9.3' }], skipped: [], failed: [] },
          current_restored: '2.9.3',
          module: catalog().modules[0],
        },
      });
      return;
    }
    if (path === '/stores/1' && req.method() === 'PATCH') {
      // The server composes a ticked module's entry from its card and its current release.
      if (((body as { connect?: string[] }).connect ?? []).includes('tables')) {
        tablesUrl = TABLES_RELEASES.find((r) => r.id === tablesCurrent)!.url;
      }
      await route.fulfill({ json: stores()[0] });
      return;
    }
    if (path === '/stores/2' && req.method() === 'PATCH') {
      secondModules = (body as { enabled_modules: string[] }).enabled_modules;
      await route.fulfill({ json: stores()[1] });
      return;
    }
    // The store's 360 card, the journal and the owner's new password (СА5).
    // Without the option `/stores/1` and `/audit` are the 404 below: an older server.
    if (options.audit && path === '/stores/1' && req.method() === 'GET') {
      await route.fulfill({
        json: {
          store: stores()[0],
          timezone: 'Europe/Kyiv',
          contacts: { phone: null, email: null, address: null },
          staff: [
            { id: 11, name: 'Олена', role: 'owner', login: 'owner@demo.shop', is_active: true, last_login_at: '2026-11-28T08:00:00Z' },
            { id: 12, name: 'Ірина', role: 'seller', login: null, is_active: true, last_login_at: null },
          ],
          days: [],
          fiscal: { enabled: true, provider: 'checkbox', offline_mode: false, registers: 1, shift: null, stuck: [] },
          guests: null,
          printers: [],
          ...(options.devices ? { devices: DEVICES.filter((d) => d.store_id === 1) } : {}),
          pin_locked_until: null,
          onboarding: [],
        },
      });
      return;
    }
    if (options.audit && path === '/audit') {
      const query = new URL(req.url()).searchParams;
      const store = query.get('store_id');
      const group = query.get('group');
      const items = journal.filter(
        (row) => (!store || (row.store_ids as number[]).includes(Number(store))) && (!group || String(row.action).startsWith(`${group}.`))
      );
      await route.fulfill({ json: { items, total: items.length, failed_logins: { count: 1, addresses: 1 } } });
      return;
    }
    if (options.audit && path === '/stores/1/staff/11/support-session') {
      const { reason } = body as { reason: string };
      journal.unshift({
        id: 43, created_at: '2026-11-30T09:10:00Z', action: 'support.start', store_ids: [1], module_id: null,
        changes: [], details: { staff_id: 11, login: 'owner@demo.shop', support_id: 5 }, reason, ip: '203.0.113.7', session: 'abc123def456',
      });
      await route.fulfill({ status: 201, json: { support_id: 5, staff_id: 11, login: 'owner@demo.shop', auth: SUPPORT_AUTH() } });
      return;
    }
    if (options.audit && path === '/stores/1/staff/11/password') {
      const { reason } = body as { password: string; reason: string };
      journal.unshift({
        id: 42, created_at: '2026-11-30T09:00:00Z', action: 'store.owner_password', store_ids: [1], module_id: null,
        changes: [], details: { login: 'owner@demo.shop', sessions_ended: 2 }, reason, ip: '203.0.113.7', session: 'abc123def456',
      });
      await route.fulfill({ json: { staff_id: 11, login: 'owner@demo.shop', sessions_ended: 2 } });
      return;
    }
    // «Кухні» (СА4). Without it — the default here — `/remote-kitchen/network`
    // is the 404 below, and a store's tab is the block it was before.
    if (options.kitchens && path === '/remote-kitchen/network') {
      await route.fulfill({ json: network() });
      return;
    }
    if (options.kitchens && path === '/remote-kitchen/links' && req.method() === 'POST') {
      kitchenLinked = true;
      await route.fulfill({
        status: 201,
        json: { ...network().links[0], connected: [{ store_id: 1, modules: ['vertical-cafe', 'remote-kitchen'] }] },
      });
      return;
    }
    if (path === '/remote-kitchen/links') {
      await route.fulfill({ json: { links: [] } });
      return;
    }
    if (path === '/leads' && req.method() === 'GET') {
      const count = (status: string) => (lead.status === status ? 1 : 0);
      await route.fulfill({
        json: {
          items: [withStores(LEAD_ROW())],
          total: 1,
          counts: { new: count('new'), contacted: count('contacted'), demo: count('demo'), client: count('client'), lost: count('lost') },
        },
      });
      return;
    }
    if (path === '/leads/7' && req.method() === 'GET') {
      await route.fulfill({ json: withStores(LEAD_CARD()) });
      return;
    }
    if (path === '/leads/7' && req.method() === 'PATCH') {
      Object.assign(lead, body as object);
      await route.fulfill({ json: withStores(LEAD_CARD()) });
      return;
    }
    // СА7: the funnel, the Telegram line, the export and the lead's stores. Without
    // `leads` they are the 404 below — the page is then the list it was.
    if (options.leads && path === '/leads/funnel') {
      const days = Number(new URL(req.url()).searchParams.get('days'));
      await route.fulfill({
        json: {
          days, leads: days === 30 ? 12 : 40, contacted: 30, demo: 12, client: 5, lost: 8, with_store: 5, selling: 3,
          median_days: { lead_to_store: 6, store_to_first_sale: 2, lead_to_first_sale: 9 },
          sources: [{ source: 'AI-асистент: ChatGPT', leads: 14, clients: 3 }, { source: 'Google (пошук)', leads: 26, clients: 2 }],
          interests: [{ interest: 'kafe', leads: 25, clients: 4 }, { interest: 'odyah', leads: 15, clients: 1 }],
          onboarding: { opened: 6, selling: 4, median_days_to_first_sale: 1, waiting: [{ id: 2, name: 'Second Store', slug: 'second', days: 9 }] },
        },
      });
      return;
    }
    if (options.leads && path === '/leads/notify') {
      await route.fulfill({ json: { configured: true, with_phone: false } });
      return;
    }
    if (options.leads && path === '/leads/notify/test') {
      await route.fulfill({ json: { ok: true } });
      return;
    }
    if (options.leads && path === '/leads/export.csv') {
      await route.fulfill({
        status: 200,
        contentType: 'text/csv; charset=utf-8',
        headers: {
          'content-disposition': 'attachment; filename="leads-2026-11-30.csv"',
          'x-leads-rows': '1',
          'x-leads-truncated': '0',
          'access-control-expose-headers': 'content-disposition, x-leads-rows, x-leads-truncated',
        },
        body: String.fromCharCode(0xfeff) + 'Остання заявка;Ім’я;Телефон\r\n24.10.2026 12:30;Олена;\'+380671234567\r\n',
      });
      return;
    }
    const leadStore = /^\/leads\/7\/stores\/(\d+)$/.exec(path);
    if (options.leads && leadStore && req.method() === 'PUT') {
      const store = stores().find((x) => x.id === Number(leadStore[1]))!;
      leadStores.push({ id: store.id, name: store.name, slug: store.slug, linked_at: '2026-11-30T10:00:00Z', opened_at: store.created_at, first_sale_at: '2026-01-04T10:00:00Z' });
      lead.status = 'client';
      await route.fulfill({ json: withStores(LEAD_CARD()) });
      return;
    }
    if (options.leads && leadStore && req.method() === 'DELETE') {
      const at = leadStores.findIndex((x) => x.id === Number(leadStore[1]));
      if (at >= 0) leadStores.splice(at, 1);
      await route.fulfill({ json: withStores(LEAD_CARD()) });
      return;
    }
    if (path === '/module-remotes/repoint') {
      currentUrl = (body as { url: string }).url;
      await route.fulfill({ json: { updated: [{ id: 1, slug: 'demo' }], skipped: [{ id: 2, slug: 'second' }], failed: [] } });
      return;
    }
    await route.fulfill({ status: 404, json: { error: 'not found' } });
  });
  return calls;
}

test('the super admin logs in, sees every store and re-points a module release', async ({ page }) => {
  const calls = await mockSuperApi(page);
  await page.goto('/super');

  await page.getByLabel('Пароль').fill('wrong');
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page.getByText('Невірний пароль.')).toBeVisible();

  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();

  // The super admin opens on «Огляд»: who needs a look today, and why.
  await expect(page.getByRole('heading', { name: 'Огляд' })).toBeVisible();
  const alarm = page.getByTestId('attention-1-fiscal');
  await expect(alarm).toContainText('Demo Store');
  await expect(alarm).toContainText('2 документи ПРРО не зареєстровано');
  await expect(page.getByRole('link', { name: /Нових лідів: 1/ })).toBeVisible();

  await page.getByRole('link', { name: 'Магазини', exact: true }).click();
  await expect(page).toHaveURL(/\/super\/stores$/);
  await expect(page.getByText('Second Store').first()).toBeVisible();
  const demo = page.getByTestId('store-row-1');
  await expect(demo).toContainText('tiktok-live 1.0.0');
  await expect(demo).toContainText('Checkbox');
  await expect(demo).toContainText('demo · #1');

  // The list is searched in place, and the search lives in the address.
  await page.getByLabel('Пошук магазину').fill('second');
  await expect(page.getByTestId('store-row-1')).toBeHidden();
  await expect(page.getByTestId('store-row-2')).toBeVisible();
  await expect(page).toHaveURL(/\/super\/stores\?q=second$/);
  await page.getByLabel('Пошук магазину').fill('');

  // Re-pointing a release has its own section, with the versions table under it.
  await page.getByRole('link', { name: 'Модулі та релізи' }).click();
  await expect(page).toHaveURL(/\/super\/modules$/);
  await expect(page.getByTestId('matrix-row-1')).toContainText('1.0.0');
  await page.getByLabel('Адреса нового релізу').fill(NEW);
  await expect(page.getByText('Версія з адреси: 1.2.0')).toBeVisible();
  await page.getByRole('button', { name: 'Оновити в 1 магазині' }).click();

  // One click changes many stores, so it names them and asks first.
  const sheet = page.getByRole('alertdialog');
  await expect(sheet).toContainText('Оновити «tiktok-live» до 1.2.0 у 1 магазині?');
  await expect(sheet).toContainText('Demo Store');
  expect(calls.some((c) => c.path === '/module-remotes/repoint')).toBe(false);
  await sheet.getByRole('button', { name: 'Оновити' }).click();

  await expect(page.getByRole('status')).toContainText('Оновлено: 1 (demo)');
  await expect(page.getByRole('status')).toContainText('Пропущено (модуля немає): second');
  await expect(page.getByTestId('matrix-row-1')).toContainText('1.2.0');

  const repoint = calls.find((c) => c.path === '/module-remotes/repoint');
  expect(repoint?.token).toBe('9999999999999.e2e');
  expect(repoint?.body).toEqual({ module_id: 'tiktok-live', url: NEW, store_ids: [1] });
});

test('the super session lives in the tab: a reload keeps it, "Вийти" ends it', async ({ page }) => {
  await mockSuperApi(page);
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page.getByText('Demo Store').first()).toBeVisible();

  await page.reload();
  await expect(page.getByText('Demo Store').first()).toBeVisible();

  await page.getByRole('button', { name: 'Вийти' }).click();
  await expect(page.getByLabel('Пароль')).toBeVisible();
});

test('«Ліди» lists the site leads with where they came from, and keeps a status', async ({ page }) => {
  const calls = await mockSuperApi(page);
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page.getByText('Demo Store').first()).toBeVisible();
  // The stores list does not ask for leads it does not show.
  expect(calls.some((c) => c.path.startsWith('/leads'))).toBe(false);

  await page.getByRole('link', { name: 'Ліди' }).click();
  await expect(page).toHaveURL(/\/super\/leads$/);
  const row = page.getByTestId('lead-row-7');
  await expect(row).toContainText('Олена');
  await expect(row).toContainText('+380671234567');
  await expect(row).toContainText('Кафе');
  await expect(row).toContainText('AI-асистент: ChatGPT');
  await expect(row).toContainText('Дивився ціни');

  await row.click();
  const card = page.getByRole('dialog', { name: 'Лід' });
  await expect(card).toContainText('vertical-kafe');
  await expect(card).toContainText('pricing-fix-price → download-windows');
  await expect(card).toContainText('днів до заявки: 1');

  await card.getByRole('button', { name: 'Демо' }).click();
  await expect(card.getByRole('button', { name: 'Демо' })).toHaveAttribute('aria-pressed', 'true');
  const patch = calls.find((c) => c.path === '/leads/7' && c.body);
  expect(patch?.body).toEqual({ status: 'demo' });
  expect(patch?.token).toBe('9999999999999.e2e');

  // The chips move the lead at once, before any re-read.
  await page.keyboard.press('Escape');
  const chips = page.getByRole('group', { name: 'Статус', exact: true });
  await expect(chips.getByRole('button', { name: /^Нові/ })).toHaveText('Нові 0');
  await expect(chips.getByRole('button', { name: /^Демо/ })).toHaveText('Демо 1');

  // A chip narrows the list, and the address remembers it.
  await chips.getByRole('button', { name: /^Демо/ }).click();
  await expect(page).toHaveURL(/\/super\/leads\?status=demo$/);

  // A reload lands on the same section, with the same chip.
  await page.reload();
  await expect(page.getByRole('link', { name: 'Ліди' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('group', { name: 'Статус', exact: true }).getByRole('button', { name: /^Демо/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lead-row-7')).toContainText('Демо');
});


test('a lead becomes a store from its own card: the funnel above the list, a CSV of it, and one form that links the two', async ({ page }) => {
  const calls = await mockSuperApi(page, { leads: true });
  // A Telegram message about a new lead links straight to its card.
  await page.goto('/super/leads?lead=7');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();

  const card = page.getByRole('dialog', { name: 'Лід' });
  await expect(card).toContainText('vertical-kafe');
  const shop = card.getByTestId('lead-stores');
  await expect(shop).toContainText('Ще не клієнт');

  // «Відкрити магазин»: the «Новий магазин» form, with what the lead already said.
  await shop.getByRole('button', { name: 'Відкрити магазин' }).click();
  const dialog = page.getByRole('dialog', { name: 'Магазин для ліда' });
  await expect(dialog.getByLabel('Ім’я власника')).toHaveValue('Олена');
  await dialog.getByLabel('Назва').fill('Кава в Олени');
  await dialog.getByLabel('Логін власника').fill('olena@kava.test');
  await dialog.getByLabel('Пароль власника').fill('typed-by-the-super-admin');
  await dialog.getByRole('button', { name: 'Створити магазин' }).click();
  await expect(dialog).toBeHidden();

  // One request made the store and linked it; the lead is a client now.
  const post = calls.filter((c) => c.path === '/stores' && c.body).at(-1);
  expect(post?.body).toMatchObject({ name: 'Кава в Олени', slug: 'kava-v-oleny', owner_name: 'Олена', lead_id: 7 });
  await expect(shop.getByRole('link', { name: 'Кава в Олени' })).toHaveAttribute('href', '/super/stores/3');
  await expect(shop).toContainText('ще без продажів');
  await expect(shop.getByRole('status')).toContainText('olena@kava.test');
  await expect(page.locator('body')).not.toContainText('typed-by-the-super-admin');
  await expect(card.getByRole('button', { name: 'Клієнт' })).toHaveAttribute('aria-pressed', 'true');

  // A shop that was opened before anyone tied it to its lead.
  await shop.getByRole('button', { name: 'Прив’язати наявний' }).click();
  await shop.getByLabel('Наявний магазин').selectOption('2');
  await shop.getByRole('button', { name: 'Прив’язати', exact: true }).click();
  await expect(shop.getByRole('link', { name: 'Second Store' })).toBeVisible();
  await expect(shop).toContainText('перший чек');

  // …and untied again, after a question.
  await shop.getByRole('listitem').filter({ hasText: 'Second Store' }).getByRole('button', { name: 'Відв’язати' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Відв’язати' }).click();
  await expect(shop.getByRole('link', { name: 'Second Store' })).toBeHidden();
  expect(calls.filter((c) => c.path === '/leads/7/stores/2')).toHaveLength(2);

  // Behind the card: the row names the shop, the chips moved the lead to «Клієнти».
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await expect(page).toHaveURL(/\/super\/leads$/);
  await expect(page.getByTestId('lead-row-7')).toContainText('Кава в Олени');
  await expect(page.getByRole('group', { name: 'Статус', exact: true }).getByRole('button', { name: /^Клієнт/ })).toHaveText('Клієнт 1');

  // The funnel: four steps, how long the road takes, and the detail on demand.
  const funnel = page.getByTestId('lead-funnel');
  await expect(funnel.getByTestId('funnel-leads')).toContainText('40');
  await expect(funnel.getByTestId('funnel-client')).toContainText('13 %');
  await expect(funnel).toContainText('Від заявки до першого чека — за 9 днів');
  await funnel.getByRole('button', { name: /Докладніше/ }).click();
  await expect(funnel.getByRole('link', { name: 'Second Store' })).toHaveAttribute('href', '/super/stores/2');
  await funnel.getByRole('button', { name: '30 днів' }).click();
  await expect(page).toHaveURL(/\/super\/leads\?days=30$/);
  await expect(funnel.getByTestId('funnel-leads')).toContainText('12');

  // Telegram is set up on this server; the test message is one tap.
  const notify = page.getByTestId('lead-notify');
  await expect(notify).toContainText('увімкнено — без телефону');
  await notify.getByRole('button', { name: 'Надіслати тест' }).click();
  await expect(page.getByText('Тестове повідомлення надіслано — перевірте чат.')).toBeVisible();

  // The list as a file, fetched with the key in a header and handed to the browser.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV' }).click();
  expect((await download).suggestedFilename()).toBe('leads-2026-11-30.csv');
  await expect(page.getByText('Вивантажено лідів: 1. Це записано в журналі дій.')).toBeVisible();
  expect(calls.find((c) => c.path === '/leads/export.csv')?.token).toBe('9999999999999.e2e');
});

test('«Імпорт меню з ChoiceQR» previews the plan, then walks the chunks', async ({ page }) => {
  const calls = await mockSuperApi(page);
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  // A store has its own page; the import is a tab of a place that cooks.
  await page.getByRole('link', { name: 'Магазини', exact: true }).click();
  await page.getByRole('link', { name: 'Demo Store', exact: true }).click();
  await expect(page).toHaveURL(/\/super\/stores\/1$/);
  await page.getByRole('button', { name: 'Імпорт меню' }).click();
  await expect(page).toHaveURL(/\/super\/stores\/1\?tab=import$/);

  const box = page.getByRole('region', { name: 'Імпорт меню з ChoiceQR' });
  await box.getByLabel('Посилання на меню ChoiceQR').fill('https://evil.example/menu');
  await box.getByRole('button', { name: 'Переглянути' }).click();
  await expect(box.getByText(/меню ChoiceQR: https:/)).toBeVisible();

  await box.getByLabel('Посилання на меню ChoiceQR').fill('https://korchma.choiceqr.com/menu');
  await box.getByRole('button', { name: 'Переглянути' }).click();
  await expect(box.getByTestId('choiceqr-totals')).toContainText('карток нових: 3 (4 варіантів)');
  await expect(box.getByText('Холодні напої · бар · 1')).toBeVisible();
  await expect(box.getByText('Ціна 0 ₴: Хліб — перевірте.')).toBeVisible();

  await box.getByRole('button', { name: 'Імпортувати 3' }).click();
  await expect(box.getByRole('status')).toContainText('Імпортовано карток: 3. Профіль: адреса, логотип. Без фото: Взвар.');

  const chunks = calls.filter((c) => c.path === '/stores/1/import/choiceqr' && (c.body as { apply?: boolean }).apply);
  expect(chunks.map((c) => (c.body as { offset: number }).offset)).toEqual([0, 2]);
});

test('«Новий магазин» opens a store from a template and never shows the password back', async ({ page }) => {
  const calls = await mockSuperApi(page);
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page.getByText('Demo Store').first()).toBeVisible();

  await page.getByRole('link', { name: 'Магазини', exact: true }).click();
  await page.getByRole('button', { name: 'Новий магазин' }).click();
  const dialog = page.getByRole('dialog', { name: 'Новий магазин' });
  await dialog.getByLabel('Назва').fill('Шабля');
  // The code is suggested from the name until it is typed over.
  await expect(dialog.getByLabel('Код магазину')).toHaveValue('shablia');
  await dialog.getByLabel('Код магазину').fill('demo');
  await dialog.getByLabel('Шаблон').selectOption('1');
  await dialog.getByLabel('Логін власника').fill('owner@shablya.test');
  await dialog.getByLabel('Пароль власника').fill('short');
  await expect(dialog.getByRole('button', { name: 'Створити магазин' })).toBeDisabled();
  await dialog.getByLabel('Пароль власника').fill('typed-by-the-super-admin');

  // A taken code comes back in the server's words and keeps the form.
  await dialog.getByRole('button', { name: 'Створити магазин' }).click();
  await expect(dialog.getByText('Код «demo» уже зайнятий')).toBeVisible();

  await dialog.getByLabel('Код магазину').fill('Shablya');
  await expect(dialog.getByLabel('Код магазину')).toHaveValue('shablya');
  await dialog.getByRole('button', { name: 'Створити магазин' }).click();

  await expect(dialog).toBeHidden();
  const status = page.getByRole('status');
  await expect(status).toContainText('Магазин «Шабля» відкрито.');
  await expect(status).toContainText('shablya');
  await expect(status).toContainText('owner@shablya.test');
  await expect(page.locator('body')).not.toContainText('typed-by-the-super-admin');
  await expect(page.getByText('shablya · #3')).toBeVisible();

  const posts = calls.filter((c) => c.path === '/stores' && c.body);
  expect(posts.at(-1)).toEqual({
    path: '/stores',
    token: '9999999999999.e2e',
    body: {
      name: 'Шабля',
      slug: 'shablya',
      template_store_id: 1,
      owner_login: 'owner@shablya.test',
      owner_password: 'typed-by-the-super-admin',
    },
  });
});

test('«Мережі магазинів»: two stores of one owner become one group with one password, and a new one is shown once', async ({ page }) => {
  const calls = await mockSuperApi(page, { storeGroups: true });
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();

  await page.getByRole('link', { name: 'Мережі магазинів' }).click();
  await expect(page).toHaveURL(/\/super\/store-groups$/);
  await expect(page.getByText('Мереж ще немає.', { exact: false })).toBeVisible();

  await page.getByRole('button', { name: 'Нова мережа' }).click();
  const dialog = page.getByRole('dialog', { name: 'Нова мережа магазинів' });
  await dialog.getByLabel('Назва мережі').fill('Демо');
  await dialog.getByLabel('Demo Store').check();
  await dialog.getByLabel('Second Store').check();
  // What happens to the second store's password is said before the save.
  await expect(dialog.getByTestId('password-consequence')).toContainText('Старі логін і пароль «Second Store» перестануть діяти');
  const create = dialog.getByRole('button', { name: 'Створити мережу' });
  await expect(create).toBeDisabled();
  await dialog.getByLabel('Причина').fill('власник просить один вхід');
  await create.click();

  await expect(page).toHaveURL(/\/super\/store-groups\/5$/);
  await expect(page.getByRole('heading', { name: 'Демо' })).toBeVisible();
  await expect(page.getByTestId('group-store-1')).toContainText('Demo Store');
  await expect(page.getByTestId('group-store-2')).toContainText('Second Store');
  expect(calls.find((c) => c.path === '/store-groups' && c.body)?.body).toEqual({
    name: 'Демо',
    members: [{ store_id: 1 }, { store_id: 2 }],
    source_store_id: 1,
    reason: 'власник просить один вхід',
  });

  // A new password for the whole group: the group's own request, shown once.
  await page.getByRole('button', { name: 'Новий пароль мережі' }).click();
  const reset = page.getByRole('dialog', { name: 'Новий пароль: Олена' });
  await expect(reset).toContainText('Це пароль усієї мережі');
  await reset.getByRole('button', { name: 'Згенерувати' }).click();
  const typed = await reset.getByLabel('Новий пароль').inputValue();
  await reset.getByLabel('Причина').fill('Олена забула пароль');
  await reset.getByRole('button', { name: 'Змінити пароль' }).click();
  await expect(page.getByRole('status', { name: 'Новий пароль власника' }).getByTestId('new-password')).toHaveText(typed);
  expect(calls.find((c) => c.path === '/store-groups/5/owner/password')?.body).toEqual({
    new_password: typed,
    reason: 'Олена забула пароль',
  });
  expect(calls.some((c) => /\/staff\/\d+\/password$/.test(c.path))).toBe(false);
});

test('«Мережі магазинів» on a server that has none yet says to update it', async ({ page }) => {
  await mockSuperApi(page);
  await page.goto('/super/store-groups');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page.getByText('Сервер ще не вміє мережі магазинів — оновіть API.')).toBeVisible();
});

test('a store’s own page saves its modules in one request and asks before unsaved changes are left', async ({ page }) => {
  const calls = await mockSuperApi(page);
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();

  await page.getByRole('link', { name: 'Магазини', exact: true }).click();
  await page.getByRole('link', { name: 'Second Store', exact: true }).click();
  await expect(page).toHaveURL(/\/super\/stores\/2$/);
  await expect(page.getByTestId('store-code')).toHaveText('second · #2');
  // Nothing to save yet — no bar.
  const bar = page.getByRole('region', { name: 'Незбережені зміни' });
  await expect(bar).toBeHidden();

  await page.getByRole('checkbox', { name: /Склад/ }).check();
  await expect(bar).toContainText('Увімкнути: Склад');

  // A link out of a dirty page asks first, and «Скасувати» stays.
  await page.getByRole('link', { name: 'Ліди' }).click();
  const leave = page.getByRole('alertdialog', { name: 'Вийти без збереження?' });
  await expect(leave).toContainText('Увімкнути: Склад');
  await leave.getByRole('button', { name: 'Скасувати' }).click();
  await expect(page).toHaveURL(/\/super\/stores\/2$/);
  // So does the sidebar search, which leaves without a link.
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Пошук у супер-адміні' }).fill('demo');
  await page.keyboard.press('Enter');
  await page.getByRole('alertdialog', { name: 'Вийти без збереження?' }).getByRole('button', { name: 'Скасувати' }).click();
  await expect(page).toHaveURL(/\/super\/stores\/2$/);

  await bar.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByTestId('super-toast')).toContainText('Збережено: Second Store.');
  await expect(bar).toBeHidden();
  const patch = calls.find((c) => c.path === '/stores/2' && c.body);
  expect(patch?.body).toEqual({ vertical: 'clothing', enabled_modules: ['returns', 'stock'], module_remotes: {}, attribution: false });

  // Clean again: the search goes straight to the other store.
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Пошук у супер-адміні' }).fill('demo');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/super\/stores\/1$/);
  await expect(page.getByRole('heading', { name: 'Demo Store' })).toBeVisible();
});

test('a café buys «Столи»: one tick connects the current release, and the operator chooses which release is current', async ({ page }) => {
  const calls = await mockSuperApi(page, { catalog: true });
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await page.getByRole('link', { name: 'Магазини', exact: true }).click();
  await page.getByRole('link', { name: 'Demo Store', exact: true }).click();

  // The catalog, not a form for an address: what this café can have, with the release a tick brings.
  const tables = page.getByTestId('catalog-tables');
  await expect(tables).toContainText('Зали, столи й відкриті рахунки.');
  await expect(tables).toContainText('версія 2.9.3');
  await expect(page.getByRole('checkbox', { name: 'Модуль Інвентаризація' })).toBeDisabled();
  await expect(page.getByTestId('catalog-stocktake')).toContainText('Недоступний: немає релізу');
  // What the store runs from an address typed long ago stays, outside the catalog.
  await expect(page.getByTestId('source-tiktok-live')).toContainText('версія 1.0.0');

  const bar = page.getByRole('region', { name: 'Незбережені зміни' });
  await page.getByRole('checkbox', { name: 'Модуль Столи' }).check();
  await expect(bar).toContainText('Підключити «Столи» · версія 2.9.3');
  await bar.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByTestId('super-toast')).toContainText('Збережено: Demo Store.');
  await expect(bar).toBeHidden();

  // The request names the module; the address is the server's to put in.
  const patch = calls.find((c) => c.path === '/stores/1' && c.body);
  expect((patch?.body as { connect: string[] }).connect).toEqual(['tables']);
  expect(Object.keys((patch?.body as { module_remotes: object }).module_remotes)).toEqual(['tiktok-live']);
  await expect(page.getByRole('checkbox', { name: 'Модуль Столи' })).toBeChecked();
  await expect(tables).toContainText('версія 2.9.3');

  // «Модулі та релізи»: the catalog's cards, and the module's own page.
  await page.getByRole('link', { name: 'Модулі та релізи' }).click();
  await expect(page.getByTestId('catalog-card-tables')).toContainText('магазинів: 1');
  await page.getByTestId('catalog-card-tables').click();
  await expect(page).toHaveURL(/\/super\/modules\/tables$/);
  await expect(page.getByRole('heading', { name: 'Столи' })).toBeVisible();
  await expect(page.getByTestId('release-2.9.3')).toContainText('поточний');

  // A newer release is registered and waits: making it current is the operator's step, and moves no store.
  await page.getByTestId('release-2.10.0').getByRole('button', { name: 'Зробити поточним' }).click();
  const sheet = page.getByRole('alertdialog', { name: 'Зробити 2.10.0 поточним релізом «Столи»?' });
  await expect(sheet).toContainText('Магазини, де модуль уже є (1), лишаються на своїх версіях');
  await sheet.getByRole('button', { name: 'Зробити поточним' }).click();
  await expect(page.getByTestId('release-2.10.0')).toContainText('поточний');
  expect(calls.find((c) => c.path === '/modules/tables/current')?.body).toEqual({ release_id: 12 });
  // The store that already has «Столи» is shown as lagging, with the update form ready for it.
  await expect(page.getByRole('region', { name: 'Магазини з модулем' }).getByRole('link', { name: /Demo Store/ })).toContainText('2.9.3 · відстає');
});

test('«Кухні»: a kitchen and a cafe are linked in three steps, the modules included', async ({ page }) => {
  const calls = await mockSuperApi(page, { catalog: true, kitchens: true });
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();

  await page.getByRole('link', { name: 'Кухні', exact: true }).click();
  await expect(page).toHaveURL(/\/super\/kitchens$/);
  await expect(page.getByText(/Зв’язок ще немає\./)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Без зв’язки' })).toContainText('Dark Kitchen');

  await page.getByRole('button', { name: 'Зв’язати кухню й точку' }).click();
  const wizard = page.getByRole('dialog', { name: 'Зв’язати кухню й точку' });
  await wizard.getByRole('combobox', { name: 'Кухня' }).selectOption('3');
  await wizard.getByRole('combobox', { name: 'Точка' }).selectOption('1');
  await wizard.getByRole('button', { name: 'Далі' }).click();

  // The kitchen's own name and the phone it publishes are already there.
  await expect(wizard.getByLabel('Назва кухні для касира')).toHaveValue('Dark Kitchen');
  await expect(wizard.getByLabel('Телефон кухні')).toHaveValue('+380 44 111 22 33');
  await wizard.getByLabel('Дорога, хв').fill('15');
  await wizard.getByRole('button', { name: 'Далі' }).click();

  // What each end has, and what linking will connect — from the catalog.
  await expect(wizard.getByTestId('wizard-end-3')).toContainText('Усі модулі вже підключено.');
  await expect(wizard.getByTestId('wizard-end-1')).toContainText('Буде підключено «Кафе» · версія 2.10.0');
  await expect(wizard.getByTestId('wizard-end-1')).toContainText('Буде підключено «Віддалена кухня» · версія 2.10.1');
  await wizard.getByRole('button', { name: 'Зв’язати' }).click();

  // One request did all of it.
  await expect(page.getByTestId('wizard-done')).toContainText('«Demo Store» тепер питає кухню «Dark Kitchen».');
  await expect(page.getByTestId('wizard-done')).toContainText('Demo Store: підключено Кафе, Віддалена кухня.');
  await expect(page.getByTestId('wizard-done')).toContainText('Імпорт меню кухні');
  const post = calls.find((c) => c.path === '/remote-kitchen/links' && c.body);
  expect(post?.body).toEqual({
    cafe_store_id: 1,
    kitchen_store_id: 3,
    kitchen_title: 'Dark Kitchen',
    kitchen_phone: '+380 44 111 22 33',
    transit_minutes: 15,
    connect_modules: true,
  });
  await wizard.getByRole('button', { name: 'Готово' }).click();

  // The network now shows the kitchen with its cafe, and what the cafe's owner still has to do.
  const hub = page.getByRole('region', { name: 'Кухня Dark Kitchen' });
  await expect(hub.getByTestId('kitchen-link-5')).toContainText('касир бачить «Dark Kitchen» · дорога 15 хв');
  await expect(hub.getByTestId('kitchen-link-5')).toContainText('власник точки ще не імпортував меню кухні');
  await expect(hub.getByTestId('kitchen-link-5').getByRole('button', { name: 'Підключити' })).toHaveCount(0);

  // The same link from the cafe's own page.
  await hub.getByRole('link', { name: 'Demo Store' }).click();
  await expect(page).toHaveURL(/\/super\/stores\/1\?tab=kitchen$/);
  await expect(page.getByTestId('rk-links')).toContainText('Dark Kitchen');
});

test('a release is tried on one store, rolled out to everyone and rolled back by one button', async ({ page }) => {
  const calls = await mockSuperApi(page, { catalog: true, rollouts: true });
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await page.getByRole('link', { name: 'Модулі та релізи' }).click();
  await page.getByTestId('catalog-card-tables').click();
  await expect(page.getByTestId('release-2.9.3')).toContainText('поточний');
  const journal = page.getByRole('region', { name: 'Розкочування' });
  await expect(journal).toContainText('Ще жодного');

  // A trial first: the store is ticked by hand (it is no demo), the current release stays.
  await page.getByTestId('release-2.10.0').getByRole('button', { name: 'Розкотити…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Розкотити «Столи» 2.10.0' });
  await expect(dialog.getByRole('button', { name: /Поставити на пробу/ })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Demo Store' }).check();
  await dialog.getByRole('button', { name: 'Поставити на пробу в 1 магазині' }).click();
  await expect(page.getByRole('status', { name: 'Звіт розкочування' })).toContainText('Оновлено 1 магазин: Demo Store');
  expect(calls.find((c) => c.path === '/modules/tables/rollouts' && c.body)?.body).toEqual({ release_id: 12, scope: 'stores', store_ids: [1] });
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(page.getByTestId('release-2.10.0')).toContainText('на пробі в 1 магазині');
  await expect(page.getByTestId('release-2.9.3')).toContainText('поточний');
  await expect(journal).toContainText('На пробу');
  await expect(page.getByRole('region', { name: 'Магазини з модулем' }).getByRole('link', { name: /Demo Store/ })).toContainText('2.10.0');

  // Then everyone: the dialog opens on its second step and wants the module's name typed.
  await page.getByTestId('release-2.10.0').getByRole('button', { name: 'Розкотити…' }).click();
  await expect(dialog.getByRole('tab', { name: 'На всіх' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByTestId('rollout-plan')).toContainText('Уже на цій версії: 1');
  const go = dialog.getByRole('button', { name: 'Зробити поточним' });
  await expect(go).toBeDisabled();
  await dialog.getByLabel('Назва модуля для підтвердження').fill('Столи');
  await go.click();
  await expect(page.getByRole('status', { name: 'Звіт розкочування' })).toContainText('Поточний реліз «Столи» тепер 2.10.0');
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(page.getByTestId('release-2.10.0')).toContainText('поточний');
  await expect(journal).toContainText('став поточним замість 2.9.3');

  // And back: one button, after a question that says what returns where.
  await journal.getByRole('button', { name: 'Відкотити 2.10.0' }).click();
  const sheet = page.getByRole('alertdialog', { name: 'Відкотити 2.10.0 модуля «Столи»?' });
  await expect(sheet).toContainText('1 магазин повернеться на те, що було до розкочування (1 → 2.9.3).');
  await expect(sheet).toContainText('Поточним релізом знову стане 2.9.3.');
  await sheet.getByRole('button', { name: 'Відкотити 2.10.0' }).click();
  await expect(journal.getByRole('status', { name: 'Звіт відкату' })).toContainText('Поточний реліз знову 2.9.3.');
  expect(calls.find((c) => c.path === '/modules/tables/rollouts/revert')?.body).toEqual({ release_id: 12 });
  await expect(page.getByTestId('release-2.9.3')).toContainText('поточний');
  await expect(page.getByTestId('release-2.10.0')).toContainText('відкочено');
  await expect(page.getByRole('region', { name: 'Магазини з модулем' }).getByRole('link', { name: /Demo Store/ })).toContainText('2.9.3');
  await expect(journal.getByRole('button', { name: /Відкотити/ })).toHaveCount(0);
});

test('an owner gets a new password with a reason, and the journal says who did what from where', async ({ page }) => {
  const calls = await mockSuperApi(page, { audit: true });
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await page.getByRole('link', { name: 'Магазини', exact: true }).click();
  await page.getByRole('link', { name: /Demo Store/ }).first().click();

  // The store's card ends with what the super admin did to it.
  const history = page.getByTestId('store-history');
  await expect(history.getByTestId('audit-41')).toContainText('Статус: Підключається → Працює');

  // A new password for the owner: generated here, a reason required, shown once.
  await page.getByRole('region', { name: 'Люди' }).getByRole('button', { name: 'Новий пароль' }).click();
  const dialog = page.getByRole('dialog', { name: 'Новий пароль: Олена' });
  const set = dialog.getByRole('button', { name: 'Змінити пароль' });
  await expect(set).toBeDisabled();
  await dialog.getByRole('button', { name: 'Згенерувати' }).click();
  const typed = await dialog.getByLabel('Новий пароль').inputValue();
  expect(typed).toMatch(/^[a-zA-Z2-9]{14}$/);
  await expect(set).toBeDisabled();
  await dialog.getByLabel('Причина').fill('Олена подзвонила з номера в картці');
  await set.click();
  const done = page.getByRole('status', { name: 'Новий пароль власника' });
  await expect(done.getByTestId('new-password')).toHaveText(typed);
  await expect(done).toContainText('owner@demo.shop');
  expect(calls.find((c) => c.path === '/stores/1/staff/11/password')?.body).toEqual({ password: typed, reason: 'Олена подзвонила з номера в картці' });
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(history.getByTestId('audit-42')).toContainText('Причина: Олена подзвонила з номера в картці');
  // The password itself is nowhere on the page once the dialog is closed.
  await expect(page.getByText(typed)).toHaveCount(0);

  // «Журнал дій»: every act, the wrong passwords too, a section at a time.
  await page.getByRole('link', { name: 'Журнал дій' }).click();
  await expect(page).toHaveURL(/\/super\/audit$/);
  await expect(page.getByTestId('audit-42')).toContainText('Новий пароль власника: owner@demo.shop');
  await expect(page.getByTestId('audit-42').getByRole('link', { name: 'Demo Store' })).toHaveAttribute('href', '/super/stores/1');
  await expect(page.getByTestId('audit-40')).toContainText('Невірний пароль');
  await expect(page.getByTestId('audit-40')).toContainText('198.51.100.9');
  await page.getByRole('button', { name: 'Вхід', exact: true }).click();
  await expect(page).toHaveURL(/group=login/);
  await expect(page.getByTestId('audit-40')).toBeVisible();
  await expect(page.getByTestId('audit-42')).toHaveCount(0);
});

test('«Увійти як власник» opens the cabinet in a tab of its own, with a strip that cannot be closed, and leaves no login on the device', async ({ page, context }) => {
  const calls = await mockSuperApi(page, { audit: true });
  // The store's API, for the tab the visit opens. The session it answers `/me` with is the visit's.
  await mockPosApi(context);
  let ended = false;
  const storeCalls: string[] = [];
  await context.route('**/api/pos/me', async (route) => {
    storeCalls.push(route.request().headers()['authorization'] ?? '');
    if (ended) await route.fulfill({ status: 401, json: { error: 'Invalid or expired session' } });
    else await route.fulfill({ json: SUPPORT_AUTH() });
  });
  await context.route('**/api/pos/auth/logout', async (route) => {
    ended = true;
    await route.fulfill({ json: { ok: true } });
  });

  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await page.getByRole('link', { name: 'Магазини', exact: true }).click();
  await page.getByRole('link', { name: /Demo Store/ }).first().click();

  // Only an owner can be entered as, and not without saying why.
  const people = page.getByRole('region', { name: 'Люди' });
  await expect(people.getByRole('button', { name: 'Увійти як власник' })).toHaveCount(1);
  await people.getByRole('button', { name: 'Увійти як власник' }).click();
  const dialog = page.getByRole('dialog', { name: 'Увійти як власник: Олена' });
  await expect(dialog.getByTestId('support-rules')).toContainText('продажі, повернення, оплата рахунків і боргів');
  const begin = dialog.getByRole('button', { name: 'Почати сесію' });
  await expect(begin).toBeDisabled();
  await dialog.getByLabel('Причина').fill('Олена просила налаштувати меню');
  await begin.click();
  await expect(page.getByTestId('store-history').getByTestId('audit-43')).toContainText('Вхід у кабінет як власник: owner@demo.shop');
  expect(calls.find((c) => c.path === '/stores/1/staff/11/support-session')?.body).toEqual({ reason: 'Олена просила налаштувати меню' });

  // The click opens the cabinet in a new tab, already inside the session.
  const [cabinet] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', { name: 'Відкрити кабінет у новій вкладці' }).click(),
  ]);
  await cabinet.waitForLoadState();
  const strip = cabinet.getByRole('status', { name: 'Сесія підтримки' });
  await expect(strip).toContainText('ви в кабінеті «Demo Store» замість власника');
  await expect(strip).toContainText(/Лишилось (29:\d\d|30:00)/);
  await expect(cabinet).toHaveURL(/\/admin/);
  // Nothing of the session travelled in the address.
  expect(cabinet.url()).not.toContain('support-e2e');
  expect(storeCalls).toContain('Bearer support-e2e');

  // The visit lives in that tab alone: the device keeps no login from it, the new tab is no super admin,
  // and the operator's tab is still the super admin's and nothing else.
  expect(await cabinet.evaluate(() => [sessionStorage.getItem('pos_token'), sessionStorage.getItem('pos_super_token'), localStorage.getItem('pos_token')])).toEqual([
    'support-e2e',
    null,
    null,
  ]);
  expect(await page.evaluate(() => [sessionStorage.getItem('pos_token'), sessionStorage.getItem('pos_support_tab'), localStorage.getItem('pos_token')])).toEqual([
    null,
    null,
    null,
  ]);
  expect(await page.evaluate(() => sessionStorage.getItem('pos_super_token'))).not.toBeNull();
  await expect(page.getByRole('status', { name: 'Сесія підтримки' })).toContainText('Кабінет відкрито');

  // A reload keeps the visit — it is the tab's.
  await cabinet.reload();
  await expect(cabinet.getByRole('status', { name: 'Сесія підтримки' })).toBeVisible();

  // «Завершити» ends it on the server and in the tab, which never falls back to the login form.
  await cabinet.getByRole('button', { name: 'Завершити' }).click();
  await expect(cabinet.getByTestId('support-ended')).toContainText('Сесію підтримки завершено');
  expect(ended).toBe(true);
  await cabinet.reload();
  await expect(cabinet.getByTestId('support-ended')).toBeVisible();
  await expect(cabinet.getByLabel('Пароль')).toHaveCount(0);
});

test('«Пристрої»: the tills the stores run, the one that does not load a module, and the same on the store’s card', async ({ page }) => {
  await mockSuperApi(page, { devices: true, audit: true });
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();

  // «Огляд» says a store has a till to update.
  await expect(page.getByTestId('attention-1-devices')).toContainText('1 каса не завантажує «Столи»');

  await page.getByRole('link', { name: 'Пристрої' }).click();
  await expect(page).toHaveURL(/\/super\/devices$/);
  const desks = page.getByRole('region', { name: 'Комп’ютерні каси' });
  await expect(desks).toContainText('Остання версія 2.11.0 (платформа 26)');
  await expect(desks).toContainText('старіша: 1');
  await expect(desks).toContainText('версія невідома: 1');
  // The tablet nobody has seen for a month and a half is not among the working ones.
  await expect(page.getByTestId('device-74')).toHaveCount(0);
  await expect(page.getByTestId('device-73')).toContainText('невідома — програма не новіша за платформу 25');

  // The till that misses a module leads the list and has its own view, kept in the address.
  await expect(page.getByTestId(/^device-\d+$/).first()).toHaveAttribute('data-testid', 'device-72');
  await page.getByTestId('device-alarm').getByRole('button', { name: 'Показати' }).click();
  await expect(page).toHaveURL(/view=blocked/);
  await expect(page.getByTestId(/^device-\d+$/)).toHaveCount(1);
  const row = page.getByTestId('device-72');
  await expect(row).toContainText('2.10.0 · платформа 25');
  await expect(row).toContainText('останній вхід: Ірина');
  await expect(row).toContainText('«Столи» 3.0.0 — потрібна платформа 26');

  await page.getByRole('button', { name: /Давно не видно/ }).click();
  await expect(page.getByTestId('device-74')).toContainText('Планшет або телефон · Android');

  // The store's own card lists its tills.
  await page.getByRole('button', { name: /^Усі/ }).click();
  await page.getByTestId('device-72').getByRole('link', { name: 'Demo Store' }).click();
  await expect(page).toHaveURL(/\/super\/stores\/1/);
  const tills = page.getByRole('region', { name: 'Каси й планшети' });
  await expect(tills.getByTestId('store-device-72')).toContainText('Не завантажує «Столи» 3.0.0 — потрібна платформа 26');
  await expect(tills.getByTestId('store-device-71')).toContainText('остання версія');
});

test('«Білінг»: a store over its account is seen, told one line, and the line goes when the payment is written down', async ({ page }) => {
  const calls = await mockSuperApi(page, { billing: true });
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();

  // «Огляд»: the ledger's sums, and the store that is over its account.
  await expect(page.getByTestId('overview-billing')).toContainText('200 ₴ на місяць · прострочено: 1');
  await expect(page.getByTestId('attention-1-billing')).toContainText('оплату прострочено на 1 день');

  await page.getByRole('link', { name: 'Білінг' }).click();
  await expect(page).toHaveURL(/\/super\/billing$/);
  await expect(page.getByTestId('billing-summary')).toContainText('платять: 1 з 1');
  const row = page.getByTestId('billing-1');
  await expect(row).toContainText('Каса + Checkbox');
  await expect(row).toContainText('модуль «Столи» підключено, а в тарифі його немає');
  // The store whose account is not kept is measured against nothing.
  await expect(page.getByTestId('billing-2')).toContainText('облік не ведеться');
  await page.getByRole('button', { name: /^Понад оплачене/ }).click();
  await expect(page).toHaveURL(/view=attention/);
  await expect(page.getByTestId(/^billing-\d+$/)).toHaveCount(1);

  // The store's own tab.
  await row.getByRole('link', { name: 'Demo Store' }).click();
  await expect(page).toHaveURL(/\/super\/stores\/1\?tab=billing/);
  const standing = page.getByRole('region', { name: 'Стан' });
  await expect(standing.getByTestId('billing-issues').getByRole('listitem')).toHaveCount(2);

  // A connected paid module goes onto the account in one tap.
  await page.getByTestId('unbilled-tables').getByRole('button', { name: /Додати за 150/ }).click();
  await expect(page.getByTestId('addon-tables')).toContainText('на місяць');
  await expect(standing.getByTestId('billing-issues').getByRole('listitem')).toHaveCount(1);

  // The notice: worded from what is left, to the owner alone, shown as the till will draw it.
  await standing.getByRole('button', { name: 'Натякнути магазину…' }).click();
  const dialog = page.getByTestId('notice-dialog');
  await expect(dialog.getByLabel('Текст натяку')).toHaveValue('Каса працює понад оплачений тариф: оплату прострочено з 01.12.2026. Будь ласка, зв’яжіться з підтримкою.');
  await expect(dialog.getByRole('radio', { name: /Лише власник/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Показати магазину' }).click();
  const told = page.getByRole('region', { name: 'Натяк магазину' });
  await expect(told.getByTestId('notice-preview')).toContainText('оплату прострочено з 01.12.2026');
  await expect(told).toContainText('бачить лише власник');
  expect(calls.find((c) => c.path === '/stores/1/notice')?.body).toEqual({
    text: 'Каса працює понад оплачений тариф: оплату прострочено з 01.12.2026. Будь ласка, зв’яжіться з підтримкою.',
    audience: 'owner',
  });

  // The payment written down: the day moves on from the paid one, and the notice goes by itself.
  await standing.getByRole('button', { name: 'Записати платіж' }).click();
  const payment = page.getByTestId('payment-dialog');
  await expect(payment.getByLabel('Сума платежу')).toHaveValue('350');
  await expect(payment.getByLabel('Оплачено до')).toHaveValue('2026-12-31');
  await payment.getByRole('button', { name: 'Записати' }).click();
  await expect(page.getByText('Платіж записано. Перевищень більше немає — натяк магазину знято.')).toBeVisible();
  await expect(standing).toContainText('Перевищень немає.');
  await expect(standing).toContainText('оплачено');
  await expect(told.getByRole('button', { name: 'Написати натяк…' })).toBeVisible();
  await expect(page.getByTestId('payments')).toContainText('оплачено до 31.12.2026');
  expect(calls.find((c) => c.path === '/stores/1/billing/payments')?.body).toMatchObject({ amount_cents: 35000, paid_until: '2026-12-31', method: 'transfer' });
});

test('«Білінг»: a store in its free launch pays nothing yet, says what follows, and asks about a one-time extra (Д21–Д22)', async ({ page }) => {
  const calls = await mockSuperApi(page, { billing: true, billingLaunch: true });
  await page.goto('/super');
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await page.getByRole('link', { name: 'Білінг' }).click();
  const row = page.getByTestId('billing-1');
  await expect(row).toContainText('безкоштовний запуск');
  await expect(row).toContainText('без дати кінця');
  await expect(row).toContainText('на рішення: «Борги»');

  await row.getByRole('link', { name: 'Demo Store' }).click();
  const standing = page.getByRole('region', { name: 'Стан' });
  await expect(standing).toContainText('Після запуску');
  await expect(page.getByTestId('launch-note')).toContainText('Поки триває безкоштовний запуск, нічого не нараховується');
  const tariff = page.getByRole('region', { name: 'Тариф' });
  await expect(tariff.getByLabel('Безкоштовний запуск')).toBeChecked();
  await expect(tariff.getByLabel('Тариф', { exact: true })).toHaveValue('cashalot-prro');

  // «Столи» at this store's own price: nothing at all.
  await page.getByTestId('unbilled-tables').getByRole('button', { name: 'Інша ціна…' }).click();
  const priced = page.getByTestId('addon-price-dialog');
  await priced.getByLabel('Ціна допу').fill('0');
  await priced.getByRole('button', { name: 'Додати до тарифу' }).click();
  await expect(page.getByTestId('addon-tables')).toContainText('безкоштовно');
  expect(calls.find((c) => c.path === '/stores/1/billing/addons/tables')?.body).toEqual({ price_cents: 0, period: 'month' });

  // «Борги», taken during the launch: the owner pays once, and the payment is written with the decision.
  const decision = page.getByTestId('launch-once');
  await expect(decision).toContainText('«Борги»');
  await decision.getByRole('button', { name: 'Заплатить' }).click();
  await page.getByTestId('settle-dialog').getByRole('button', { name: /^Записати 400/ }).click();
  await expect(page.getByTestId('launch-once')).toHaveCount(0);
  await expect(page.getByTestId('addon-debts')).toContainText('оплачено разово');
  await expect(page.getByTestId('payments')).toContainText('«Борги» — разово');
  expect(calls.find((c) => c.path === '/stores/1/billing/addons/debts/settle')?.body).toMatchObject({ outcome: 'paid', method: 'transfer' });
});
