// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/crm.funnel.test.ts — a lead becomes a store (migration 124,
// TechDocs/CRM_LEADS.md L4; TechDocs/POS_SUPER_ADMIN_V2.md СА7):
//   - the funnel counts «reached at least this stage», and how long a shop
//     waits for its first receipt;
//   - a lead is linked to the store it turned into — one lead per store;
//   - the list leaves as a spreadsheet no cell of which is a formula, and the
//     export is in the journal;
//   - a new form reaches the operator's Telegram without the phone, unless the
//     server was told otherwise — and a message is never worth a lead.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import 'dotenv/config';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { createServer } from '../api.js';
import { csvCell, EXPORT_COLUMNS, leadCsvRow, phoneCell } from '../crm/export.js';
import { daysBetween, type FunnelLead, type FunnelStore, median, summarizeFunnel } from '../crm/funnel.js';
import * as leads from '../crm/leads.service.js';
import { resetLeadLimits } from '../crm/limits.js';
import {
  DOOR_ALERT_EVERY_MS,
  leadMessage,
  notifyDoorClosed,
  resetDoorAlertsForTests,
  setOpsSenderForTests,
  silentStoresMessage,
} from '../crm/notify.js';
import { breakJournalForTests } from '../pos/super-audit.js';
import { sendSilentStoresDigest } from '../pos/super-digest.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const day = (n: number) => new Date(Date.UTC(2026, 10, 1 + n, 12));

function lead(over: Partial<FunnelLead> = {}): FunnelLead {
  return {
    status: 'new',
    created_at: day(0),
    contacted_at: null,
    demo_at: null,
    client_at: null,
    source: 'Прямий захід',
    interest: null,
    stores: [],
    ...over,
  };
}

describe('the funnel’s arithmetic', () => {
  it('takes whole days and the middle value', () => {
    expect(daysBetween(day(0), day(3))).toBe(3);
    expect(daysBetween(day(0), new Date(day(0).getTime() + 23 * 3600_000))).toBe(0);
    // A shop that predates its lead says nothing about how long the lead took.
    expect(daysBetween(day(3), day(0))).toBeNull();
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([9, 1, 4])).toBe(4);
    expect(median([1, 2, 4, 9])).toBe(3);
  });

  it('counts «reached at least this stage»: a later stage implies the earlier ones', () => {
    const funnel = summarizeFunnel(
      30,
      [
        lead(),
        lead({ status: 'contacted' }),
        lead({ status: 'demo' }),
        // A client the buttons never called «contacted» was contacted all the same.
        lead({ status: 'client', source: 'AI-асистент: ChatGPT', interest: 'kafe' }),
        // Lost after a demo: the stamp remembers the stage the status forgot.
        lead({ status: 'lost', demo_at: day(2), source: 'AI-асистент: ChatGPT', interest: 'kafe' }),
        lead({ status: 'lost' }),
        // A store is a client, whatever the status still says.
        lead({ status: 'contacted', stores: [{ opened_at: day(4), first_sale_at: null }], interest: 'odyah' }),
      ],
      []
    );
    expect(funnel).toMatchObject({ days: 30, leads: 7, contacted: 5, demo: 4, client: 2, lost: 2, with_store: 1, selling: 0 });
    expect(funnel.sources).toEqual([
      { source: 'Прямий захід', leads: 5, clients: 1 },
      { source: 'AI-асистент: ChatGPT', leads: 2, clients: 1 },
    ]);
    expect(funnel.interests).toEqual([
      { interest: null, leads: 4, clients: 0 },
      { interest: 'kafe', leads: 2, clients: 1 },
      { interest: 'odyah', leads: 1, clients: 1 },
    ]);
  });

  it('measures the road from a form to a shop to its first receipt, by the person’s first shop', () => {
    const funnel = summarizeFunnel(
      90,
      [
        lead({ stores: [{ opened_at: day(6), first_sale_at: day(8) }] }),
        lead({
          stores: [
            { opened_at: day(20), first_sale_at: day(21) },
            { opened_at: day(2), first_sale_at: day(6) },
          ],
        }),
        lead({ stores: [{ opened_at: day(10), first_sale_at: null }] }),
        // Linked to a shop older than the form: it is a client that sells, and says
        // nothing of days — not even how fast that old shop sold.
        lead({ created_at: day(30), stores: [{ opened_at: day(1), first_sale_at: day(2) }] }),
        // An old shop and one opened for the form: the days are the new one's.
        lead({
          created_at: day(10),
          stores: [
            { opened_at: day(0), first_sale_at: day(0) },
            { opened_at: day(14), first_sale_at: day(16) },
          ],
        }),
      ],
      []
    );
    expect(funnel).toMatchObject({ with_store: 5, selling: 4 });
    // To a store [6, 2, 10, 4]; store → sale [2, 4, 2]; form → sale [8, 6, 6].
    expect(funnel.median_days).toEqual({ lead_to_store: 5, store_to_first_sale: 2, lead_to_first_sale: 6 });
    expect(summarizeFunnel(30, [], []).median_days).toEqual({ lead_to_store: null, store_to_first_sale: null, lead_to_first_sale: null });
  });

  it('says how long a new shop waits for its first receipt, and who is still waiting', () => {
    const store = (id: number, opened: number, sold: number | null): FunnelStore => ({
      id,
      name: `Магазин ${id}`,
      slug: `shop-${id}`,
      opened_at: day(opened),
      first_sale_at: sold === null ? null : day(sold),
    });
    const funnel = summarizeFunnel(30, [], [store(1, 0, 1), store(2, 0, 5), store(3, 2, null), store(4, 9, null)], day(12));
    expect(funnel.onboarding).toEqual({
      opened: 4,
      selling: 2,
      median_days_to_first_sale: 3,
      // The longest wait first.
      waiting: [
        { id: 3, name: 'Магазин 3', slug: 'shop-3', days: 10 },
        { id: 4, name: 'Магазин 4', slug: 'shop-4', days: 3 },
      ],
    });
  });
});

describe('the spreadsheet', () => {
  it('keeps a cell a cell: no formula runs, a separator is quoted', () => {
    expect(csvCell('Олена')).toBe('Олена');
    expect(csvCell(null)).toBe('');
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('каже "так"')).toBe('"каже ""так"""');
    expect(csvCell('рядок\nдругий')).toBe('"рядок\nдругий"');
    // What a visitor may type into the site's form, and a phone's own plus.
    expect(csvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"');
    expect(csvCell('+380671234567')).toBe("'+380671234567");
    expect(csvCell('-1+1')).toBe("'-1+1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  });

  it('writes a Ukrainian phone as it is dialled: no formula, no apostrophe Excel would show', () => {
    expect(phoneCell('+380671234567')).toBe('067 123 45 67');
    expect(csvCell(phoneCell('+380671234567'))).toBe('067 123 45 67');
    // A foreign number keeps its plus, and its plus is not a formula.
    expect(phoneCell('+48123456789')).toBe('+48123456789');
    expect(csvCell(phoneCell('+48123456789'))).toBe("'+48123456789");
  });

  it('writes a lead as the page shows it, in words', () => {
    const row = leadCsvRow({
      id: 1,
      phone: '+380671234567',
      name: 'Олена',
      status: 'demo',
      note: 'Передзвонити у вівторок',
      created_at: '2026-11-20T08:00:00.000Z',
      last_touch_at: '2026-11-30T12:05:00.000Z',
      touches: 2,
      stores: [{ id: 3, name: 'Шабля', slug: 'shablya', linked_at: '', opened_at: '', first_sale_at: null }],
      interest: 'kafe',
      last: {
        id: 9,
        created_at: '2026-11-30T12:05:00.000Z',
        form_id: 'vertical-kafe',
        intent: 'demo',
        product: 'kafe',
        business: null,
        page_path: '/pos/kafe',
        name_given: 'Олена',
        journey: {},
        source: 'AI-асистент: ChatGPT',
        first_source: 'Google (пошук)',
        signals: ['Дивився ціни', '3-й візит'],
        days_to_lead: 4,
      },
    });
    expect(row).toHaveLength(EXPORT_COLUMNS.length);
    expect(Object.fromEntries(EXPORT_COLUMNS.map((name, i) => [name, row[i]]))).toMatchObject({
      'Остання заявка': '30.11.2026 14:05',
      'Ім’я': 'Олена',
      Телефон: '067 123 45 67',
      Статус: 'Демо',
      'Що хоче': 'Кафе',
      Намір: 'Демо',
      'Звідки (останній візит)': 'AI-асистент: ChatGPT',
      'Уперше прийшов': 'Google (пошук)',
      Сигнали: 'Дивився ціни, 3-й візит',
      Заявок: '2',
      'Днів до заявки': '4',
      Магазини: 'Шабля (shablya)',
      Нотатка: 'Передзвонити у вівторок',
    });
  });
});

describe('the operator’s messages', () => {
  const card = (history: number): leads.LeadCard =>
    ({
      id: 17,
      phone: '+380671234567',
      name: 'Олена',
      status: 'new',
      note: '',
      created_at: '',
      last_touch_at: '',
      touches: history,
      stores: [],
      interest: 'kafe',
      history: Array.from({ length: history }, () => ({
        id: 1,
        created_at: '',
        form_id: 'vertical-kafe',
        intent: 'demo',
        product: 'kafe',
        business: null,
        page_path: '/pos/kafe',
        name_given: 'Олена',
        journey: {},
        source: 'AI-асистент: ChatGPT',
        first_source: 'Google (пошук)',
        signals: ['Дивився ціни'],
        days_to_lead: 2,
      })),
    }) as leads.LeadCard;

  it('says who, what and from where — and keeps the phone unless told to send it', () => {
    const text = leadMessage(card(1), { withPhone: false, url: 'https://pos.example/super/leads?lead=17' });
    expect(text.split('\n')).toEqual([
      'Нова заявка · кафе',
      'Олена · хоче демо',
      'Звідки: AI-асистент: ChatGPT',
      'Уперше прийшов: Google (пошук)',
      'Сигнали: Дивився ціни',
      'Сторінка: /pos/kafe',
      'https://pos.example/super/leads?lead=17',
    ]);
    expect(text).not.toContain('380');

    const again = leadMessage(card(3), { withPhone: true, url: 'u' });
    expect(again.split('\n').slice(0, 3)).toEqual(['Повторна заявка · кафе', 'Олена · хоче демо', '+380671234567']);
    expect(again).toContain('Заявок від цієї людини: 3');
  });

  it('lists the shops that went quiet, or says nothing', () => {
    expect(silentStoresMessage([], 'u')).toBeNull();
    expect(silentStoresMessage([{ name: 'Шабля', text: 'мовчить 3 дні, хоча продавав щодня' }], 'https://pos.example/super')).toBe(
      'Замовкли магазини: 1\n• Шабля — мовчить 3 дні, хоча продавав щодня\nhttps://pos.example/super'
    );
    const many = silentStoresMessage(Array.from({ length: 23 }, (_, i) => ({ name: `М${i}`, text: 'мовчить' })), 'u');
    expect(many).toContain('…і ще 3');
  });

  it('says a closed door at most once in fifteen minutes, and counts the rest into the next message', async () => {
    const said: string[] = [];
    setOpsSenderForTests(async (text) => {
      said.push(text);
      return { ok: true };
    });
    resetDoorAlertsForTests();
    try {
      const t0 = Date.UTC(2026, 10, 30, 9);
      expect(notifyDoorClosed('10.0.0.1', t0)).toBe(true);
      // A flood from many addresses: no message each.
      for (let i = 2; i <= 40; i += 1) expect(notifyDoorClosed(`10.0.0.${i}`, t0 + i * 1000)).toBe(false);
      expect(notifyDoorClosed('10.0.0.41', t0 + DOOR_ALERT_EVERY_MS + 1)).toBe(true);
      await vi.waitFor(() => expect(said).toHaveLength(2));
      expect(said[0].split('\n')[0]).toBe('Супер-адмін: вхід з адреси 10.0.0.1 закрито після невірних паролів.');
      expect(said[1]).toContain('10.0.0.41');
      expect(said[1]).toContain('(від попереднього): 39');
      // Nothing set up — nothing counted, nothing sent.
      setOpsSenderForTests(null);
      expect(notifyDoorClosed('10.0.0.42', t0 + 3 * DOOR_ALERT_EVERY_MS)).toBe(false);
    } finally {
      setOpsSenderForTests(null);
      resetDoorAlertsForTests();
    }
  });
});

// ── through the real routes ───────────────────────────────────────────────

const PASSWORD = 'correct-horse-battery-staple';
const octet = () => 1 + Math.floor(Math.random() * 250);
const IP = `10.83.${octet()}.${octet()}`;
const RUN = String(Date.now()).slice(-5);
/** A phone of this run: two digits of `n`, so 1 and 10 are two people. */
const phone = (n: number) => `+38098${RUN}${String(n).padStart(2, '0')}`;

describe.skipIf(!hasDb)('a lead becomes a store', () => {
  let site: FastifyInstance;
  let app: FastifyInstance;
  let store: TestStore;
  let other: TestStore;
  let token = '';
  const created: number[] = [];
  const sent: string[] = [];
  const envBefore = { ...process.env };

  const headers = () => ({ 'x-pos-super-token': token, 'x-real-ip': IP });
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', path: string, payload?: unknown, extra: Record<string, string> = headers()) =>
    app.inject({ method, url: `/api/pos/super${path}`, headers: extra, ...(payload === undefined ? {} : { payload: payload as object }) });
  const form = (payload: Record<string, unknown>) => site.inject({ method: 'POST', url: '/api/leads', payload });
  /** A lead of this file's own, straight through the site's form. */
  const newLead = async (n: number, extra: Record<string, unknown> = {}): Promise<number> => {
    const res = await form({ phone: phone(n), name: `Лід ${RUN}-${n}`, form_id: 'vertical-kafe', intent: 'demo', product: 'kafe', ...extra });
    expect(res.statusCode).toBe(200);
    return res.json().id as number;
  };
  const journal = async (action: string) =>
    (await pool.query(`SELECT * FROM pos_super_audit WHERE ip = $1 AND action = $2 ORDER BY id DESC`, [IP, action])).rows;

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    delete process.env.OPS_TELEGRAM_BOT_TOKEN;
    delete process.env.OPS_TELEGRAM_CHAT_ID;
    delete process.env.OPS_TELEGRAM_LEAD_PHONE;
    process.env.OPS_SUPER_URL = 'https://pos.example/super/';
    await applyPosMigrations();
    site = await createServer();
    app = await buildPosTestApp();
    store = await createTestStore('lead_shop');
    other = await createTestStore('lead_other');
    const login = await app.inject({ method: 'POST', url: '/api/pos/super/login', headers: { 'x-real-ip': IP }, payload: { password: PASSWORD } });
    token = login.json().token;
  }, 120000);

  afterAll(async () => {
    setOpsSenderForTests(null);
    await pool.query(`DELETE FROM crm_leads WHERE phone LIKE $1`, [`+38098${RUN}%`]);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip LIKE '10.83.%'`);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip LIKE '10.83.%'`);
    await site?.close();
    await app?.close();
    for (const id of [store?.storeId, other?.storeId, ...created]) await dropTestStore(id);
    process.env = envBefore;
  });

  beforeEach(() => {
    resetLeadLimits();
    resetDoorAlertsForTests();
    sent.length = 0;
    setOpsSenderForTests(null);
  });

  it('links a lead to the store it turned into: the person is a client, the store names its lead — without the phone', async () => {
    const id = await newLead(1, { journey: { first: { ref: 'https://chatgpt.com/', landing: '/pos/kafe' } } });
    expect((await call('PUT', `/leads/${id}/stores/${store.storeId}`, undefined, {})).statusCode).toBe(401);
    expect((await call('PUT', `/leads/${id}/stores/${store.storeId}`, undefined, auth(store.ownerToken))).statusCode).toBe(401);
    expect((await call('PUT', `/leads/999999999/stores/${store.storeId}`)).statusCode).toBe(404);
    expect((await call('PUT', `/leads/${id}/stores/999999999`)).statusCode).toBe(404);

    const linked = await call('PUT', `/leads/${id}/stores/${store.storeId}`);
    expect(linked.statusCode).toBe(200);
    expect(linked.json()).toMatchObject({ id, status: 'client' });
    expect(linked.json().stores).toEqual([
      { id: store.storeId, name: expect.any(String), slug: store.slug, linked_at: expect.any(String), opened_at: expect.any(String), first_sale_at: null },
    ]);
    const stamp = (await pool.query(`SELECT client_at FROM crm_leads WHERE id = $1`, [id])).rows[0].client_at;
    expect(stamp).not.toBeNull();
    // A second tap changes nothing — not even the day the person became a client.
    expect((await call('PUT', `/leads/${id}/stores/${store.storeId}`)).json().stores).toHaveLength(1);
    expect((await pool.query(`SELECT client_at FROM crm_leads WHERE id = $1`, [id])).rows[0].client_at).toEqual(stamp);

    // The list carries the stores too, and the journal names the store.
    const row = (await call('GET', `/leads?q=${encodeURIComponent(`Лід ${RUN}-1`)}`)).json().items[0];
    expect(row.stores.map((s: { id: number }) => s.id)).toEqual([store.storeId]);
    // Newest first: the second tap changed nothing, the first made a client of a new lead.
    const [again, written] = await journal('lead.link');
    expect(written.store_ids.map(Number)).toEqual([store.storeId]);
    expect(written.changes).toEqual([{ field: 'status', from: 'new', to: 'client' }]);
    expect(again.changes).toEqual([]);

    // The store's own card says where its owner came from — a name and a source, never the phone.
    const card = (await call('GET', `/stores/${store.storeId}`)).json();
    expect(card.lead).toEqual({ id, name: `Лід ${RUN}-1`, source: 'AI-асистент: ChatGPT' });
    expect(JSON.stringify(card)).not.toContain(phone(1).slice(4));
    expect((await call('GET', `/stores/${other.storeId}`)).json().lead).toBeNull();
    // …and the store's own session hears nothing of any of it.
    const me = await app.inject({ method: 'GET', url: '/api/pos/me', headers: auth(store.ownerToken) });
    expect(JSON.stringify(me.json())).not.toContain(`Лід ${RUN}-1`);

    // A first receipt that was not voided is what «sells» means.
    await pool.query(`INSERT INTO pos_sales (store_id, staff_id, receipt_number, status) VALUES ($1, $2, $3, 'voided')`, [
      store.storeId,
      store.ownerId,
      `V-${RUN}`,
    ]);
    expect((await call('GET', `/leads/${id}`)).json().stores[0].first_sale_at).toBeNull();
    await pool.query(`INSERT INTO pos_sales (store_id, staff_id, receipt_number) VALUES ($1, $2, $3)`, [store.storeId, store.ownerId, `R-${RUN}`]);
    expect((await call('GET', `/leads/${id}`)).json().stores[0].first_sale_at).toEqual(expect.any(String));
  });

  it('gives a store to one lead only, and takes the link away — the last one undoing what it did', async () => {
    const owner = await newLead(2);
    const stranger = await newLead(3);
    expect((await call('PUT', `/leads/${owner}/stores/${other.storeId}`)).statusCode).toBe(200);

    const refused = await call('PUT', `/leads/${stranger}/stores/${other.storeId}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toContain(`Лід ${RUN}-2`);
    expect((await call('GET', `/leads/${stranger}`)).json()).toMatchObject({ status: 'new', stores: [] });

    // One person may own several shops.
    const second = await createTestStore('lead_second');
    created.push(second.storeId);
    expect((await call('PUT', `/leads/${owner}/stores/${second.storeId}`)).json().stores).toHaveLength(2);

    // With another store left the person stays a client.
    const unlinked = await call('DELETE', `/leads/${owner}/stores/${other.storeId}`);
    expect(unlinked.statusCode).toBe(200);
    expect(unlinked.json()).toMatchObject({ status: 'client' });
    expect(unlinked.json().stores.map((s: { id: number }) => s.id)).toEqual([second.storeId]);
    expect((await journal('lead.unlink'))[0].store_ids.map(Number)).toEqual([other.storeId]);
    // Free again: the other lead may take it now.
    expect((await call('PUT', `/leads/${stranger}/stores/${other.storeId}`)).statusCode).toBe(200);
    expect((await call('DELETE', `/leads/999999999/stores/${other.storeId}`)).statusCode).toBe(404);

    // The last store goes: the person is back where the FIRST link found them —
    // what that link remembered passed to the second when the first went.
    const last = await call('DELETE', `/leads/${owner}/stores/${second.storeId}`);
    expect(last.json()).toMatchObject({ status: 'new', stores: [] });
    expect((await pool.query(`SELECT client_at FROM crm_leads WHERE id = $1`, [owner])).rows[0].client_at).toBeNull();
  });

  it('undoes a wrong link whole, but leaves a status the operator set since', async () => {
    const spare = await createTestStore('lead_spare');
    created.push(spare.storeId);
    const stamps = async (id: number) =>
      (await pool.query(`SELECT status, demo_at, client_at FROM crm_leads WHERE id = $1`, [id])).rows[0];

    // Shown a demo, linked to the wrong shop, unlinked: a lead at «Демо» again, never a client.
    const shown = await newLead(10);
    await call('PATCH', `/leads/${shown}`, { status: 'demo' });
    expect((await call('PUT', `/leads/${shown}/stores/${spare.storeId}`)).json()).toMatchObject({ status: 'client' });
    expect((await call('DELETE', `/leads/${shown}/stores/${spare.storeId}`)).json()).toMatchObject({ status: 'demo', stores: [] });
    expect(await stamps(shown)).toMatchObject({ status: 'demo', demo_at: expect.any(Date), client_at: null });

    // Linked, then marked «Відмова» by the operator, then unlinked: the operator's status stays;
    // the client stamp the link gave goes with it.
    const refused = await newLead(11);
    await call('PUT', `/leads/${refused}/stores/${spare.storeId}`);
    await call('PATCH', `/leads/${refused}`, { status: 'lost' });
    await call('DELETE', `/leads/${refused}/stores/${spare.storeId}`);
    expect(await stamps(refused)).toMatchObject({ status: 'lost', client_at: null });

    // Two links racing for one store: one wins, the other is refused and changes nothing.
    const [a, b] = [await newLead(12), await newLead(13)];
    const answers = await Promise.all([
      call('PUT', `/leads/${a}/stores/${spare.storeId}`),
      call('PUT', `/leads/${b}/stores/${spare.storeId}`),
    ]);
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const loser = answers[0].statusCode === 409 ? a : b;
    expect(await stamps(loser)).toMatchObject({ status: 'new', client_at: null });
    const owners = (await pool.query(`SELECT lead_id FROM crm_lead_stores WHERE store_id = $1`, [spare.storeId])).rows;
    expect(owners.map((r) => Number(r.lead_id))).toEqual([loser === a ? b : a]);
  });

  it('stamps the day a lead first reached each stage, once — and a step back takes the later stamps away', async () => {
    const id = await newLead(4);
    const stamps = async () => (await pool.query(`SELECT contacted_at, demo_at, client_at, lost_at FROM crm_leads WHERE id = $1`, [id])).rows[0];
    expect(await stamps()).toEqual({ contacted_at: null, demo_at: null, client_at: null, lost_at: null });
    await call('PATCH', `/leads/${id}`, { status: 'contacted' });
    const first = (await stamps()).contacted_at;
    expect(first).not.toBeNull();
    await call('PATCH', `/leads/${id}`, { status: 'demo' });
    await call('PATCH', `/leads/${id}`, { status: 'lost' });
    // «Відмова» is not a step back: the lead lost after a demo did see it.
    const after = await stamps();
    expect(after.contacted_at).toEqual(first);
    expect(after.demo_at).not.toBeNull();
    expect(after.lost_at).not.toBeNull();
    expect(after.client_at).toBeNull();
    // Nor is coming back from it.
    await call('PATCH', `/leads/${id}`, { status: 'contacted' });
    expect(await stamps()).toMatchObject({ contacted_at: first, demo_at: after.demo_at });

    // «Клієнт» by mistake, then back to «Демо»: the correction takes the client stamp away.
    await call('PATCH', `/leads/${id}`, { status: 'client' });
    expect((await stamps()).client_at).not.toBeNull();
    await call('PATCH', `/leads/${id}`, { status: 'demo' });
    expect(await stamps()).toMatchObject({ client_at: null, demo_at: after.demo_at });
    // Back to «Новий»: every later stamp goes; «Відмова»'s day is not a stage and stays.
    await call('PATCH', `/leads/${id}`, { status: 'new' });
    expect(await stamps()).toMatchObject({ contacted_at: null, demo_at: null, client_at: null, lost_at: after.lost_at });
  });

  it('opens a store for a lead in one request — and opens none for a lead that does not exist', async () => {
    const id = await newLead(5);
    const slug = `lead-new-${RUN}`;
    const body = { name: `Кафе з ліда ${RUN}`, slug, owner_login: `owner-${RUN}@lead.test`, owner_password: 'довгий-пароль-власника', owner_name: 'Олена' };

    const refused = await call('POST', '/stores', { ...body, lead_id: 999999999 });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toContain('не знайдено');
    expect((await pool.query(`SELECT 1 FROM pos_stores WHERE slug = $1`, [slug])).rows).toEqual([]);

    const opened = await call('POST', '/stores', { ...body, lead_id: id });
    expect(opened.statusCode).toBe(201);
    created.push(opened.json().id);
    // The answer says the link was made — the page says so when it was not.
    expect(opened.json().lead_linked).toBe(true);
    const card = (await call('GET', `/leads/${id}`)).json();
    expect(card).toMatchObject({ status: 'client' });
    expect(card.stores).toMatchObject([{ id: opened.json().id, slug, first_sale_at: null }]);
    // The journal's row of the new store keeps neither the password nor the lead's phone.
    const [row] = await journal('store.create');
    expect(JSON.stringify(row)).not.toContain('довгий-пароль-власника');
  });

  it('answers the funnel for a window it offers, with this file’s leads in it', async () => {
    expect((await call('GET', '/leads/funnel', undefined, {})).statusCode).toBe(401);
    const bad = await call('GET', '/leads/funnel?days=7');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain('30, 90, 365');

    const funnel = (await call('GET', '/leads/funnel?days=30')).json();
    expect(funnel.days).toBe(30);
    // Other files write leads into the same database, so only what must hold is held.
    expect(funnel.leads).toBeGreaterThanOrEqual(5);
    expect(funnel.contacted).toBeGreaterThanOrEqual(funnel.demo);
    expect(funnel.demo).toBeGreaterThanOrEqual(funnel.client);
    expect(funnel.client).toBeGreaterThanOrEqual(3);
    expect(funnel.with_store).toBeGreaterThanOrEqual(3);
    expect(funnel.selling).toBeGreaterThanOrEqual(1);
    expect(funnel.sources.length).toBeGreaterThan(0);
    expect(funnel.onboarding.opened).toBeGreaterThanOrEqual(funnel.onboarding.selling);
    // Counts, days and shop names: not one phone.
    expect(JSON.stringify(funnel)).not.toMatch(/\+380\d{9}/);
    expect((await call('GET', '/leads/funnel')).json().days).toBe(90);
  });

  it('hands the list over as a spreadsheet, and writes the export down', async () => {
    await form({ phone: phone(6), name: `=HYPERLINK("http://evil";"${RUN}")`, form_id: 'pos-bottom', product: 'pos' });
    expect((await call('GET', '/leads/export.csv', undefined, {})).statusCode).toBe(401);
    expect((await call('GET', '/leads/export.csv?status=nope')).statusCode).toBe(400);

    const res = await call('GET', `/leads/export.csv?q=${encodeURIComponent(RUN)}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="leads-\d{4}-\d\d-\d\d\.csv"/);
    const text = res.body;
    // Excel reads UTF-8 only behind a byte-order mark.
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).split('\r\n').filter(Boolean);
    expect(lines[0]).toBe(EXPORT_COLUMNS.join(';'));
    expect(lines.length - 1).toBe(Number(res.headers['x-leads-rows']));
    expect(lines.length - 1).toBeGreaterThanOrEqual(6);
    // A phone is text as it is dialled, with no apostrophe for Excel to show; a name that is a formula is text.
    expect(text).toContain(`;${phoneCell(phone(1))};`);
    expect(text).not.toContain("'+380");
    expect(text).toContain(`"'=HYPERLINK(""http://evil"";""${RUN}"")"`);
    expect(text).not.toMatch(/(^|;)=HYPERLINK/m);

    // The POS web is another origin: it reads the file's name and size only if CORS lets it.
    // (The server's CORS is one setting for every route, so any answer of it shows the list.)
    const cross = await site.inject({ method: 'GET', url: '/api/nowhere', headers: { origin: 'https://tauri.localhost' } });
    const exposed = String(cross.headers['access-control-expose-headers']).toLowerCase();
    for (const header of ['content-disposition', 'x-leads-rows', 'x-leads-truncated']) expect(exposed).toContain(header);

    const [row] = await journal('lead.export');
    expect(row.details).toMatchObject({ rows: lines.length - 1, truncated: false, filter: { q: RUN, status: null } });
    expect(row.session).toMatch(/^[0-9a-f]{12}$/);
    // The journal says how many rows left, not what was in them.
    expect(JSON.stringify(row)).not.toContain(phone(1).slice(4));

    // No journal, no file: every phone at once does not leave unrecorded.
    const rowsBefore = (await journal('lead.export')).length;
    breakJournalForTests(true);
    try {
      const refused = await call('GET', `/leads/export.csv?q=${encodeURIComponent(RUN)}`);
      expect(refused.statusCode).toBe(503);
      expect(refused.json().error).toContain('Журнал дій недоступний');
      expect(refused.body).not.toContain(phoneCell(phone(1)));
    } finally {
      breakJournalForTests(false);
    }
    expect(await journal('lead.export')).toHaveLength(rowsBefore);
  });

  it('tells the operator’s Telegram about a form — without the phone, and never at the form’s expense', async () => {
    // Not set up: the page says so, a test message is refused in words, and a form is just a form.
    expect((await call('GET', '/leads/notify')).json()).toEqual({ configured: false, with_phone: false });
    const unset = await call('POST', '/leads/notify/test');
    expect(unset.statusCode).toBe(502);
    expect(unset.json().error).toContain('OPS_TELEGRAM_BOT_TOKEN');
    expect(await sendSilentStoresDigest()).toBe(0);

    setOpsSenderForTests(async (text) => {
      sent.push(text);
      return { ok: true };
    });
    expect((await call('GET', '/leads/notify')).json()).toEqual({ configured: true, with_phone: false });
    expect((await call('POST', '/leads/notify/test')).json()).toEqual({ ok: true });
    expect(sent.pop()).toContain('https://pos.example/super/leads');
    expect(await journal('lead.notify_test')).toHaveLength(1);

    const id = await newLead(7, { page_path: '/pos/kafe' });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].split('\n')[0]).toBe('Нова заявка · кафе');
    expect(sent[0]).toContain(`Лід ${RUN}-7 · хоче демо`);
    expect(sent[0]).toContain(`https://pos.example/super/leads?lead=${id}`);
    expect(sent[0]).not.toContain(phone(7));

    // The server may be told to send the phone; a second form is «повторна».
    process.env.OPS_TELEGRAM_LEAD_PHONE = '1';
    await newLead(7, { form_id: 'pos-bottom' });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].split('\n')[0]).toBe('Повторна заявка · кафе');
    expect(sent[1]).toContain(phone(7));
    delete process.env.OPS_TELEGRAM_LEAD_PHONE;

    // A bot that fills the hidden field reaches nobody's phone.
    await form({ phone: phone(8), website: 'http://spam' });
    // Telegram down: the visitor's form is saved all the same, and the test button says why not.
    let thrown = 0;
    setOpsSenderForTests(async () => {
      thrown += 1;
      throw new Error('socket hang up');
    });
    expect((await form({ phone: phone(9), name: 'Без сповіщення' })).statusCode).toBe(200);
    // The message is sent after the answer: wait for it, or it would land on the next sender.
    await vi.waitFor(() => expect(thrown).toBe(1));
    setOpsSenderForTests(async () => ({ ok: false, error: 'Telegram відмовив: chat not found' }));
    const failed = await call('POST', '/leads/notify/test');
    expect(failed.statusCode).toBe(502);
    expect(failed.json().error).toBe('Telegram відмовив: chat not found');
    expect(sent).toHaveLength(2);
  });

  it('tells the operator when wrong passwords close the super admin’s door', async () => {
    setOpsSenderForTests(async (text) => {
      sent.push(text);
      return { ok: true };
    });
    const from = `10.83.${octet()}.${octet()}`;
    const attempt = () => app.inject({ method: 'POST', url: '/api/pos/super/login', headers: { 'x-real-ip': from }, payload: { password: 'nope' } });
    for (let i = 0; i < 4; i += 1) await attempt();
    expect(sent).toEqual([]);
    await attempt();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toContain(`вхід з адреси ${from} закрито`);
    expect(sent[0]).toContain('https://pos.example/super/audit?group=login');
    // Knocking on the closed door is not news.
    await attempt();
    expect(sent).toHaveLength(1);

    // Another address closing its door within the quarter hour is counted, not sent.
    const second = `10.83.${octet()}.${octet()}`;
    for (let i = 0; i < 5; i += 1) {
      await app.inject({ method: 'POST', url: '/api/pos/super/login', headers: { 'x-real-ip': second }, payload: { password: 'nope' } });
    }
    // (Its door did close — the journal says so.)
    expect((await pool.query(`SELECT 1 FROM pos_super_audit WHERE ip = $1 AND action = 'login.locked'`, [second])).rows).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });
});
