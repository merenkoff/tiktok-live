// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.online-store.waybill.test.ts — the Nova Poshta waybill
// made from an order's card (ІМ3-Б, migration 132).
//
// What these tests hold:
//   - the waybill names references only: the store's sender from «Доставка»,
//     the buyer as a recipient, the order's city and warehouse; the money to
//     collect is the order's (or the sale's) and the declared value not below it;
//   - refused in words before Nova Poshta is asked: no key, no sender, pickup,
//     a TTN already there, a closed order;
//   - Nova Poshta's refusal is its own words and leaves nothing marked; NO
//     answer leaves the order in doubt, and the next waybill needs the clerk's
//     `confirm_retry`; a number typed by hand settles the doubt;
//   - the sticker comes as bytes, its address (with the key) never leaves;
//   - only a waybill the API made can be deleted, and not once shipped.
// Nova Poshta itself is `axios.post` / `axios.get`, stubbed — no network.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import axios, { AxiosError } from 'axios';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import { generateSecretsKey } from '../pos/core/secrets.js';
import { saveNovaPoshta } from '../pos/delivery/settings.service.js';
import { resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
import { parseWaybillRequest, uahText } from '../pos/online-store/waybill.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  seedProduct,
  type TestStore,
} from './helpers/pos-fixtures.js';

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const CITY = 'db5c88f5-391c-11dd-90d9-001a92567626';
const WAREHOUSE = '1ec09d88-e1c2-11e3-8c4a-0050568002cf';
const SENDER = {
  counterparty_ref: '6e9acced-d072-11e3-95eb-0050568046cd',
  contact_ref: '7e9acced-d072-11e3-95eb-0050568046cd',
  city_ref: '8d5a980d-391c-11dd-90d9-001a92567626',
  warehouse_ref: '9e9acced-d072-11e3-95eb-0050568046cd',
  name: 'ФОП Тест',
  phone: '380501112233',
};
const RECIPIENT_REF = 'aaaaaaaa-d072-11e3-95eb-0050568046cd';
const RECIPIENT_CONTACT = 'bbbbbbbb-d072-11e3-95eb-0050568046cd';
const DOC_REF = 'cccccccc-d072-11e3-95eb-0050568046cd';

type Answer = { success: boolean; data: unknown[]; errors?: string[] } | (() => never);

function stubNovaPoshta(answers: Record<string, Answer>) {
  const calls: Array<{ method: string; apiKey: string; props: Record<string, any> }> = [];
  vi.spyOn(axios, 'post').mockImplementation(async (_url: unknown, body: any) => {
    const method = `${body.modelName}.${body.calledMethod}`;
    calls.push({ method, apiKey: body.apiKey, props: body.methodProperties });
    const answer = answers[method];
    if (!answer) throw new Error(`unexpected Nova Poshta call ${method}`);
    if (typeof answer === 'function') answer();
    return { data: answer };
  });
  return calls;
}

const RECIPIENT_OK: Answer = {
  success: true,
  data: [{ Ref: RECIPIENT_REF, ContactPerson: { success: true, data: [{ Ref: RECIPIENT_CONTACT }] } }],
};
const SAVE_OK: Answer = {
  success: true,
  data: [{ Ref: DOC_REF, IntDocNumber: '20450000000123', CostOnSite: 85, EstimatedDeliveryDate: '03.12.2026' }],
};
function timeout(): never {
  throw new AxiosError('timeout of 60000ms exceeded', 'ECONNABORTED');
}

const SHEET = {
  first_name: 'Олена',
  last_name: 'Коваль',
  weight_kg: '0,5',
  description: 'Одяг',
  payer: 'recipient',
  cod: 'money_transfer',
};

describe.skipIf(!hasDb)('online store — the Nova Poshta waybill (ІМ3-Б)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let previousKey: string | undefined;

  async function newOrder(extra: Record<string, unknown> = {}): Promise<number> {
    const dress = await seedProduct(store.storeId, { name: 'Сукня', priceCents: 75050, quantity: 5 });
    const uuid = randomUUID();
    const res = await app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/orders`,
      payload: {
        client_uuid: uuid,
        buyer: { name: 'Олена Коваль', phone: '067 123 45 67' },
        delivery: { method: 'np_warehouse', city_ref: CITY, city_name: 'Малин', warehouse_ref: WAREHOUSE, warehouse_name: 'Відділення №1' },
        payment: 'cod_np',
        items: [{ variant_id: dress.variantId, quantity: 2 }],
        ...extra,
      },
    });
    expect(res.statusCode).toBe(201);
    const { rows } = await pool.query(`SELECT id FROM pos_online_orders WHERE client_uuid = $1`, [uuid]);
    return Number(rows[0].id);
  }

  const make = (id: number, payload: Record<string, unknown> = SHEET) =>
    app.inject({ method: 'POST', url: `/api/pos/online-orders/${id}/waybill`, headers: auth(store.sellerToken), payload });
  const read = async (id: number) =>
    (await app.inject({ method: 'GET', url: `/api/pos/online-orders/${id}`, headers: auth(store.sellerToken) })).json();

  beforeAll(async () => {
    await applyPosMigrations();
    previousKey = process.env.POS_SECRETS_KEY;
    process.env.POS_SECRETS_KEY = generateSecretsKey();
    store = await createTestStore('imw');
    app = await buildPosTestApp();
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify({ 'online-store': { url: 'https://example.test/remote-entry.js' } }),
    ]);
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, delivery_methods)
       VALUES ($1, TRUE, ARRAY['cod_np'], ARRAY['np_warehouse', 'pickup'])`,
      [store.storeId]
    );
  }, 120000);

  beforeEach(async () => {
    // No test reaches the real Nova Poshta: anything not stubbed fails here.
    vi.spyOn(axios, 'post').mockRejectedValue(new Error('no network in tests'));
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('no network in tests'));
    resetOnlineOrderLimits();
    await pool.query(`DELETE FROM pos_delivery_settings WHERE store_id = $1`, [store.storeId]);
    await saveNovaPoshta(store.storeId, { api_key: KEY, sender: SENDER });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (previousKey === undefined) delete process.env.POS_SECRETS_KEY;
    else process.env.POS_SECRETS_KEY = previousKey;
  });

  it('reads the sheet in words and writes Nova Poshta\'s sums without trailing zeros', () => {
    expect(parseWaybillRequest(SHEET)).toMatchObject({ weight_kg: 0.5, seats: 1, cod: 'money_transfer', payer: 'recipient' });
    expect(() => parseWaybillRequest({ ...SHEET, first_name: ' ' })).toThrow('Вкажіть імʼя отримувача.');
    expect(() => parseWaybillRequest({ ...SHEET, weight_kg: 31 })).toThrow(/до 30 кг на місце/);
    expect(() => parseWaybillRequest({ ...SHEET, size_cm: { length: 10, width: 0, height: 5 } })).toThrow(/Розміри/);
    expect(() => parseWaybillRequest({ ...SHEET, cod: 'cash' })).toThrow(/накладеного платежу/);
    expect([uahText(150000), uahText(150050), uahText(150055)]).toEqual(['1500', '1500.5', '1500.55']);
  });

  it('makes the waybill on references: the store\'s sender, the buyer, the order\'s warehouse and money', async () => {
    const id = await newOrder();
    const calls = stubNovaPoshta({ 'Counterparty.save': RECIPIENT_OK, 'InternetDocument.save': SAVE_OK });
    const res = await make(id);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ ttn: '20450000000123', waybill: { api: true, pending: false, uncertain_at: null } });

    expect(calls.map((c) => c.method)).toEqual(['Counterparty.save', 'InternetDocument.save']);
    expect(calls.every((c) => c.apiKey === KEY)).toBe(true);
    expect(calls[0].props).toMatchObject({
      FirstName: 'Олена',
      LastName: 'Коваль',
      Phone: '380671234567',
      CounterpartyType: 'PrivatePerson',
      CounterpartyProperty: 'Recipient',
    });
    const doc = calls[1].props;
    expect(doc).toMatchObject({
      Sender: SENDER.counterparty_ref,
      ContactSender: SENDER.contact_ref,
      CitySender: SENDER.city_ref,
      SenderAddress: SENDER.warehouse_ref,
      SendersPhone: SENDER.phone,
      Recipient: RECIPIENT_REF,
      ContactRecipient: RECIPIENT_CONTACT,
      CityRecipient: CITY,
      RecipientAddress: WAREHOUSE,
      RecipientsPhone: '380671234567',
      PayerType: 'Recipient',
      PaymentMethod: 'Cash',
      ServiceType: 'WarehouseWarehouse',
      CargoType: 'Parcel',
      Weight: '0.5',
      VolumeGeneral: '0.002',
      SeatsAmount: '1',
      Description: 'Одяг',
      // 2 × 750,50 = 1501 ₴ to collect; the declared value never below it.
      Cost: '1501',
      BackwardDeliveryData: [{ PayerType: 'Recipient', CargoType: 'Money', RedeliveryString: '1501' }],
    });
    expect(doc.InfoRegClientBarcodes).toMatch(/^І-\d+$/);
    expect(doc.DateTime).toMatch(/^\d{2}\.\d{2}\.\d{4}$/);

    const order = await read(id);
    const event = order.events.find((e: { kind: string }) => e.kind === 'waybill');
    expect(event.details).toMatchObject({ ttn: '20450000000123', cost_uah: 85, cod_uah: '1501', cod_kind: 'money_transfer' });

    // One waybill per order.
    const again = await make(id);
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe('has_ttn');
  });

  it('refuses in words before asking Nova Poshta: no key, no sender, pickup, a closed order, a low declared value', async () => {
    const calls = stubNovaPoshta({});
    const id = await newOrder();

    await saveNovaPoshta(store.storeId, { sender: { ...SENDER, warehouse_ref: undefined } });
    expect((await make(id)).json().code).toBe('sender_incomplete');
    await pool.query(`DELETE FROM pos_delivery_settings WHERE store_id = $1`, [store.storeId]);
    expect((await make(id)).json().code).toBe('no_key');
    await saveNovaPoshta(store.storeId, { api_key: KEY, sender: SENDER });

    const low = await make(id, { ...SHEET, declared_uah: 100 });
    expect(low.statusCode).toBe(400);
    expect(low.json().error).toMatch(/не може бути меншою за накладений платіж \(1501 грн\)/);
    expect((await read(id)).waybill.pending).toBe(false);

    const pickup = await newOrder({ delivery: { method: 'pickup' } });
    expect((await make(pickup)).json().code).toBe('pickup');

    await app.inject({
      method: 'POST',
      url: `/api/pos/online-orders/${id}/cancel`,
      headers: auth(store.sellerToken),
      payload: { reason: 'передумала' },
    });
    expect((await make(id)).json().code).toBe('closed');
    expect(calls).toHaveLength(0);
  });

  it('passes Nova Poshta\'s refusal on in its words and marks nothing', async () => {
    const id = await newOrder();
    stubNovaPoshta({
      'Counterparty.save': RECIPIENT_OK,
      'InternetDocument.save': { success: false, data: [], errors: ['Weight is invalid'] },
    });
    const res = await make(id);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ code: 'np_refused', error: 'Нова Пошта відмовила: Weight is invalid' });
    expect((await read(id))).toMatchObject({ ttn: null, waybill: { api: false, pending: false, uncertain_at: null } });
  });

  it('leaves an order with no answer in doubt: the next waybill needs the clerk\'s word, a typed number settles it', async () => {
    const id = await newOrder();
    stubNovaPoshta({ 'Counterparty.save': RECIPIENT_OK, 'InternetDocument.save': timeout });
    const res = await make(id);
    expect(res.statusCode).toBe(504);
    expect(res.json().code).toBe('waybill_uncertain');
    const doubtful = await read(id);
    expect(doubtful.waybill.uncertain_at).toBeTruthy();
    expect(doubtful.events.map((e: { kind: string }) => e.kind)).toContain('waybill_unknown');

    vi.restoreAllMocks();
    const calls = stubNovaPoshta({ 'Counterparty.save': RECIPIENT_OK, 'InternetDocument.save': SAVE_OK });
    const refused = await make(id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().code).toBe('waybill_uncertain');
    expect(calls).toHaveLength(0);

    const confirmed = await make(id, { ...SHEET, confirm_retry: true });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json().waybill.uncertain_at).toBeNull();

    // Another order in doubt, settled by typing the number found in the cabinet.
    const other = await newOrder();
    vi.restoreAllMocks();
    stubNovaPoshta({ 'Counterparty.save': RECIPIENT_OK, 'InternetDocument.save': timeout });
    await make(other);
    const typed = await app.inject({
      method: 'PATCH',
      url: `/api/pos/online-orders/${other}`,
      headers: auth(store.sellerToken),
      payload: { ttn: '20450000000999' },
    });
    expect(typed.json()).toMatchObject({ ttn: '20450000000999', waybill: { api: false, uncertain_at: null } });
  });

  it('a recipient lookup that got no answer made nothing, and says so', async () => {
    const id = await newOrder();
    stubNovaPoshta({ 'Counterparty.save': timeout });
    const res = await make(id);
    expect(res.statusCode).toBe(504);
    expect(res.json().code).toBe('np_no_answer');
    expect((await read(id)).waybill).toEqual({ api: false, pending: false, uncertain_at: null, payment_control: false });
  });

  it('refuses a second request while one is under way, and treats a stale mark as doubt', async () => {
    const id = await newOrder();
    await pool.query(`UPDATE pos_online_orders SET np_pending_at = NOW() WHERE id = $1`, [id]);
    expect((await make(id)).json().code).toBe('waybill_in_progress');
    const typed = await app.inject({
      method: 'PATCH',
      url: `/api/pos/online-orders/${id}`,
      headers: auth(store.sellerToken),
      payload: { ttn: '20450000000555' },
    });
    expect(typed.json().code).toBe('waybill_in_progress');
    await pool.query(`UPDATE pos_online_orders SET np_pending_at = NOW() - INTERVAL '10 minutes' WHERE id = $1`, [id]);
    expect((await make(id)).json().code).toBe('waybill_uncertain');
  });

  it('collects the sale\'s money for a sold order, and nothing when asked for no payment on delivery', async () => {
    const id = await newOrder();
    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: { online_order_id: id, client_uuid: randomUUID(), payments: [{ method: 'card', amount_cents: 150100 }] },
    });
    expect(sold.statusCode, sold.body).toBe(201);
    const calls = stubNovaPoshta({ 'Counterparty.save': RECIPIENT_OK, 'InternetDocument.save': SAVE_OK });
    const controlled = { ...SHEET, cod: 'payment_control', payer: 'sender', size_cm: { length: 30, width: 20, height: 10 } };
    // «Контроль оплати» needs the contract the owner ticks on «Доставка».
    const noContract = await make(id, controlled);
    expect(noContract.statusCode).toBe(409);
    expect(noContract.json().code).toBe('no_contract');
    expect(calls).toHaveLength(0);
    expect((await read(id)).waybill.payment_control).toBe(false);
    await saveNovaPoshta(store.storeId, { sender: { ...SENDER, payment_control: true } });
    expect((await read(id)).waybill.payment_control).toBe(true);
    await make(id, controlled);
    expect(calls[1].props).toMatchObject({ AfterpaymentOnGoodsCost: '1501', PayerType: 'Sender', VolumeGeneral: '0.006' });
    expect(calls[1].props.BackwardDeliveryData).toBeUndefined();

    const plain = await newOrder();
    vi.restoreAllMocks();
    const more = stubNovaPoshta({ 'Counterparty.save': RECIPIENT_OK, 'InternetDocument.save': SAVE_OK });
    await make(plain, { ...SHEET, cod: 'none', declared_uah: 200 });
    expect(more[1].props).toMatchObject({ Cost: '200' });
    expect(more[1].props.BackwardDeliveryData).toBeUndefined();
    expect(more[1].props.AfterpaymentOnGoodsCost).toBeUndefined();
  });

  it('hands the sticker over as bytes and never its address', async () => {
    const id = await newOrder();
    stubNovaPoshta({ 'Counterparty.save': RECIPIENT_OK, 'InternetDocument.save': SAVE_OK });
    await make(id);
    const urls: string[] = [];
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      urls.push(url);
      return { data: Buffer.from('%PDF-1.4 sticker'), status: 200 };
    });
    const res = await app.inject({ method: 'GET', url: `/api/pos/online-orders/${id}/waybill/label`, headers: auth(store.sellerToken) });
    expect(res.statusCode).toBe(200);
    expect(Buffer.from(res.json().pdf_base64, 'base64').toString()).toBe('%PDF-1.4 sticker');
    expect(res.body).not.toContain(KEY);
    expect(urls[0]).toContain('20450000000123');

    vi.restoreAllMocks();
    vi.spyOn(axios, 'get').mockResolvedValue({ data: Buffer.from('<html>login</html>'), status: 200 });
    const notPdf = await app.inject({ method: 'GET', url: `/api/pos/online-orders/${id}/waybill/label`, headers: auth(store.sellerToken) });
    expect(notPdf.statusCode).toBe(502);
    expect(notPdf.json().error).toMatch(/надрукуйте її в кабінеті Нової Пошти/);
    expect(notPdf.body).not.toContain(KEY);
  });

  it('deletes only a waybill the API made, and not once the parcel left', async () => {
    const id = await newOrder();
    const calls = stubNovaPoshta({
      'Counterparty.save': RECIPIENT_OK,
      'InternetDocument.save': SAVE_OK,
      'InternetDocument.delete': { success: true, data: [{ Ref: DOC_REF }] },
    });
    await make(id);
    const del = () => app.inject({ method: 'DELETE', url: `/api/pos/online-orders/${id}/waybill`, headers: auth(store.sellerToken) });
    const gone = await del();
    expect(gone.statusCode, gone.body).toBe(200);
    expect(gone.json()).toMatchObject({ ttn: null, waybill: { api: false } });
    expect(calls.at(-1)).toMatchObject({ method: 'InternetDocument.delete', props: { DocumentRefs: DOC_REF } });

    await app.inject({ method: 'PATCH', url: `/api/pos/online-orders/${id}`, headers: auth(store.sellerToken), payload: { ttn: '20450000000777' } });
    expect((await del()).json().code).toBe('not_api_waybill');
  });

  it('a second «Видалити ТТН» while Nova Poshta is asked is refused, and no answer leaves the waybill', async () => {
    const id = await newOrder();
    stubNovaPoshta({ 'Counterparty.save': RECIPIENT_OK, 'InternetDocument.save': SAVE_OK });
    expect((await make(id)).statusCode).toBe(200);
    const del = () => app.inject({ method: 'DELETE', url: `/api/pos/online-orders/${id}/waybill`, headers: auth(store.sellerToken) });

    // The second tap lands while the first waits for Nova Poshta.
    let second: { statusCode: number; json: () => any } | null = null;
    let deletes = 0;
    vi.spyOn(axios, 'post').mockImplementation(async (_url: unknown, body: any) => {
      if (`${body.modelName}.${body.calledMethod}` !== 'InternetDocument.delete') throw new Error('unexpected call');
      deletes += 1;
      if (!second) second = await del();
      return { data: { success: true, data: [{ Ref: DOC_REF }] } };
    });
    const first = await del();
    expect(first.statusCode, first.body).toBe(200);
    expect(second!.statusCode).toBe(409);
    expect(second!.json().code).toBe('waybill_in_progress');
    expect(deletes).toBe(1);
    const { rows } = await pool.query(`SELECT np_pending_at FROM pos_online_orders WHERE id = $1`, [id]);
    expect(rows[0].np_pending_at).toBeNull();

    // No answer: the number stays, the mark is lifted, the words say to look.
    const id2 = await newOrder();
    stubNovaPoshta({ 'Counterparty.save': RECIPIENT_OK, 'InternetDocument.save': SAVE_OK, 'InternetDocument.delete': timeout });
    expect((await make(id2)).statusCode).toBe(200);
    const lost = await app.inject({ method: 'DELETE', url: `/api/pos/online-orders/${id2}/waybill`, headers: auth(store.sellerToken) });
    expect(lost.statusCode).toBe(504);
    expect(lost.json().error).toMatch(/могла видалитися/);
    expect(await read(id2)).toMatchObject({ ttn: '20450000000123', waybill: { api: true, pending: false } });
  });

  it('is part of the «Інтернет-магазин» section: a seller it is closed for gets 403', async () => {
    const id = await newOrder();
    const calls = stubNovaPoshta({});
    await pool.query(`UPDATE pos_staff SET blocked_sections = ARRAY['online-store'] WHERE id = $1`, [store.sellerId]);
    try {
      const res = await make(id);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe('section_closed');
      expect(calls).toHaveLength(0);
    } finally {
      await pool.query(`UPDATE pos_staff SET blocked_sections = '{}' WHERE id = $1`, [store.sellerId]);
    }
  });
});
