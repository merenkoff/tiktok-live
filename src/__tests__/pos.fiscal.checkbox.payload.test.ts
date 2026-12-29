// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import type { CheckboxReceipt } from '../pos/fiscal/providers/checkbox/client.js';
import {
  mapSellPayload,
  mapServicePayload,
  toFiscalResult,
} from '../pos/fiscal/providers/checkbox/payload.js';
import type { FiscalDocLine, FiscalRefundDoc, FiscalSaleDoc, FiscalServiceDoc } from '../pos/fiscal/types.js';

function line(overrides: Partial<FiscalDocLine> = {}): FiscalDocLine {
  return {
    name: 'Футболка (M)',
    quantityMilli: 1000,
    unitPriceCents: 20000,
    lineTotalCents: 18000, // discounted from 20000
    discountCents: 2000,
    taxCode: '8',
    barcode: null,
    uktzed: null,
    sourceLineRef: '1',
    ...overrides,
  };
}

function saleDoc(overrides: Partial<FiscalSaleDoc> = {}): FiscalSaleDoc {
  return {
    kind: 'sale',
    requestId: 'req-1',
    ourNumber: 'R-00001',
    cashierName: 'Оля',
    lines: [line()],
    payments: [{ method: 'cash', amountCents: 18000 }],
    totalCents: 18000,
    discountCents: 2000,
    ...overrides,
  };
}

describe('mapSellPayload — sale', () => {
  it('sends the pre-discount price plus a derived VALUE discount, not total_sum', () => {
    // total_sum (Checkbox's price×quantity override) is organization-gated —
    // a real sandbox sell failed live with `organization.option_disabled`
    // when this test org had it off. discounts[{mode:'VALUE'}] is the base
    // mechanism every organization supports.
    const payload = mapSellPayload(saleDoc());
    expect(payload.goods[0].good.price).toBe(20000);
    expect(payload.goods[0]).not.toHaveProperty('total_sum');
    expect(payload.goods[0].discounts).toEqual([{ type: 'DISCOUNT', mode: 'VALUE', value: 2000 }]);
  });

  it('omits discounts entirely when the line has none', () => {
    const payload = mapSellPayload(saleDoc({ lines: [line({ unitPriceCents: 18000, lineTotalCents: 18000, discountCents: 0 })] }));
    expect(payload.goods[0]).not.toHaveProperty('discounts');
  });

  it('derives the discount from the price/total delta, not from discountCents — matters for refunds', () => {
    // mapping.ts always zeroes discountCents on a refund line even when the
    // original sale had one; trusting it here would understate the discount.
    const payload = mapSellPayload(
      saleDoc({ lines: [line({ unitPriceCents: 20000, lineTotalCents: 15000, discountCents: 0 })] })
    );
    expect(payload.goods[0].discounts).toEqual([{ type: 'DISCOUNT', mode: 'VALUE', value: 5000 }]);
  });

  it('carries the requestId as the receipt id and the cashier name', () => {
    const payload = mapSellPayload(saleDoc({ requestId: 'abc-123', cashierName: 'Іван' }));
    expect(payload.id).toBe('abc-123');
    expect(payload.cashier_name).toBe('Іван');
  });

  it('converts a string tax code to a numeric array', () => {
    const payload = mapSellPayload(saleDoc({ lines: [line({ taxCode: '8' })] }));
    expect(payload.goods[0].good.tax).toEqual([8]);
  });

  it('omits tax entirely when the line has no resolved tax code', () => {
    const payload = mapSellPayload(saleDoc({ lines: [line({ taxCode: null })] }));
    expect(payload.goods[0].good).not.toHaveProperty('tax');
  });

  it('does not mark sale lines as returns', () => {
    const payload = mapSellPayload(saleDoc());
    expect(payload.goods[0].is_return).toBeUndefined();
  });

  it('labels a card paid on the website, and no other payment (ОП3)', () => {
    const site = mapSellPayload(saleDoc({ payments: [{ method: 'card', amountCents: 18000, means: 'internet_acquiring' }] }));
    expect(site.payments).toEqual([{ type: 'CASHLESS', value: 18000, label: 'Інтернет еквайринг' }]);
    const till = mapSellPayload(saleDoc({ payments: [{ method: 'card', amountCents: 18000 }] }));
    expect(till.payments).toEqual([{ type: 'CASHLESS', value: 18000 }]);
  });

  it('maps card and qr payments both to CASHLESS', () => {
    const card = mapSellPayload(saleDoc({ payments: [{ method: 'card', amountCents: 18000 }] }));
    const qr = mapSellPayload(saleDoc({ payments: [{ method: 'qr', amountCents: 18000 }] }));
    expect(card.payments[0]).toEqual({ type: 'CASHLESS', value: 18000 });
    expect(qr.payments[0]).toEqual({ type: 'CASHLESS', value: 18000 });
  });

  it('maps cash payments to CASH', () => {
    const payload = mapSellPayload(saleDoc());
    expect(payload.payments[0]).toEqual({ type: 'CASH', value: 18000 });
  });
});

describe('mapSellPayload — weighed lines (TechDocs/grocery/G4_WEIGHED.md)', () => {
  const cheese = (overrides: Partial<FiscalDocLine> = {}) =>
    line({
      name: 'Сир твердий',
      quantityMilli: 350,
      unitPriceCents: 18990,
      lineTotalCents: 6647,
      discountCents: 0,
      unit: 'кг',
      ...overrides,
    });

  it('sends the grams as the quantity and the price per kilogram, with no discount for the half kopeck', () => {
    // 350 × 189,90 / 1000 = 66,465 → 66,47 by the same `lineAmountCents` the
    // sale used, so the line needs no discount to come to its own sum.
    const payload = mapSellPayload(saleDoc({ lines: [cheese()], totalCents: 6647, discountCents: 0 }));
    expect(payload.goods[0].quantity).toBe(350);
    expect(payload.goods[0].good.price).toBe(18990);
    expect(payload.goods[0]).not.toHaveProperty('discounts');
  });

  it('derives a weighed line\'s discount from the rounded price × quantity', () => {
    const payload = mapSellPayload(
      saleDoc({ lines: [cheese({ lineTotalCents: 5982, discountCents: 665 })], totalCents: 5982 })
    );
    expect(payload.goods[0].discounts).toEqual([{ type: 'DISCOUNT', mode: 'VALUE', value: 665 }]);
  });

  it('refuses a line that comes to more than its price × quantity rather than send an unverified extra charge', () => {
    expect(() =>
      mapSellPayload(saleDoc({ lines: [cheese({ lineTotalCents: 6648 })], totalCents: 6648 }))
    ).toThrow(/more than its price × quantity 6647/);
  });
});

describe('mapSellPayload — refund', () => {
  function refundDoc(overrides: Partial<FiscalRefundDoc> = {}): FiscalRefundDoc {
    return {
      kind: 'refund',
      requestId: 'req-2',
      ourNumber: 'RF-00001',
      cashierName: 'Оля',
      lines: [line({ discountCents: 0 })],
      payments: [{ method: 'cash', amountCents: 18000 }],
      totalCents: 18000,
      discountCents: 0,
      relatedProviderDocId: 'orig-receipt-id',
      relatedOurNumber: 'R-00001',
      ...overrides,
    };
  }

  it('marks every line as a return', () => {
    const payload = mapSellPayload(refundDoc());
    expect(payload.goods[0].is_return).toBe(true);
  });

  it('references the original sale via related_receipt_id', () => {
    const payload = mapSellPayload(refundDoc({ relatedProviderDocId: 'orig-id-xyz' }));
    expect(payload.related_receipt_id).toBe('orig-id-xyz');
  });
});

describe('mapSellPayload — cash rounding (TechDocs/POS_CASH_ROUNDING.md)', () => {
  it('sends no rounding_mode for a receipt without rounding, as before', () => {
    expect('rounding_mode' in mapSellPayload(saleDoc())).toBe(false);
    expect('rounding_mode' in mapSellPayload(saleDoc({ cashRounding: null }))).toBe(false);
    expect(
      'rounding_mode' in mapSellPayload(saleDoc({ cashRounding: { step: 50, amountCents: 0 } }))
    ).toBe(false);
  });

  it('names the НБУ rule the till rounded by', () => {
    const fifty = mapSellPayload(
      saleDoc({
        totalCents: 22123,
        lines: [line({ unitPriceCents: 22123, lineTotalCents: 22123, discountCents: 0 })],
        payments: [{ method: 'cash', amountCents: 50000 }],
        cashRounding: { step: 50, amountCents: -23 },
      })
    );
    expect(fifty.rounding_mode).toBe('ROUND_50');
    // The cash row is what was handed over: Checkbox rounds the total and
    // works the change out itself.
    expect(fifty.payments).toEqual([{ type: 'CASH', value: 50000 }]);
    expect(fifty.goods[0].good.price).toBe(22123);

    const ten = mapSellPayload(saleDoc({ cashRounding: { step: 10, amountCents: -3 } }));
    expect(ten.rounding_mode).toBe('ROUND_10');
  });

  it('carries the mode on a return receipt too', () => {
    const payload = mapSellPayload({
      kind: 'refund',
      requestId: 'req-r',
      ourNumber: 'RF-00002',
      cashierName: 'Оля',
      lines: [line({ unitPriceCents: 22123, lineTotalCents: 22123, discountCents: 0 })],
      payments: [{ method: 'cash', amountCents: 22100 }],
      totalCents: 22123,
      discountCents: 0,
      relatedProviderDocId: 'orig',
      relatedOurNumber: 'R-00001',
      cashRounding: { step: 50, amountCents: -23 },
    });
    expect(payload.rounding_mode).toBe('ROUND_50');
    expect(payload.payments).toEqual([{ type: 'CASH', value: 22100 }]);
  });

  it("reads the provider's round_sum back", () => {
    const base = { id: 'r1', status: 'DONE', fiscal_code: 'F', fiscal_date: null, tax_url: null, transaction: null } as CheckboxReceipt;
    expect(toFiscalResult({ ...base, round_sum: -23 }).roundingCents).toBe(-23);
    expect(toFiscalResult(base).roundingCents).toBeNull();
  });
});

describe('mapServicePayload', () => {
  function serviceDoc(overrides: Partial<FiscalServiceDoc> = {}): FiscalServiceDoc {
    return {
      kind: 'service_in',
      requestId: 'req-3',
      ourNumber: 'S-00001',
      cashierName: 'Оля',
      amountCents: 5000,
      ...overrides,
    };
  }

  it('sends a positive value for service_in (cash deposited)', () => {
    const payload = mapServicePayload(serviceDoc({ kind: 'service_in', amountCents: 5000 }));
    expect(payload.payment).toEqual({ type: 'CASH', value: 5000 });
  });

  it('sends a negative value for service_out (cash withdrawn)', () => {
    const payload = mapServicePayload(serviceDoc({ kind: 'service_out', amountCents: 5000 }));
    expect(payload.payment).toEqual({ type: 'CASH', value: -5000 });
  });

  it('carries the requestId as the receipt id', () => {
    const payload = mapServicePayload(serviceDoc({ requestId: 'svc-req-9' }));
    expect(payload.id).toBe('svc-req-9');
  });
});

describe('toFiscalResult', () => {
  function receipt(overrides: Partial<CheckboxReceipt> = {}): CheckboxReceipt {
    return {
      id: 'receipt-1',
      status: 'DONE',
      fiscal_code: 'TEST-abc123',
      fiscal_date: '2026-09-09T10:28:55.512968+00:00',
      tax_url: 'https://cabinet.tax.gov.ua/cashregs/check?id=TEST-abc123',
      transaction: null,
      ...overrides,
    };
  }

  it('maps the provider doc id, fiscal code, and date', () => {
    const result = toFiscalResult(receipt());
    expect(result.providerDocId).toBe('receipt-1');
    expect(result.fiscalCode).toBe('TEST-abc123');
    expect(result.fiscalDate).toBe('2026-09-09T10:28:55.512968+00:00');
  });

  it('uses tax_url as both taxUrl and qrPayload — Checkbox gives no separate raw QR data', () => {
    const result = toFiscalResult(receipt({ tax_url: 'https://cabinet.tax.gov.ua/x' }));
    expect(result.taxUrl).toBe('https://cabinet.tax.gov.ua/x');
    expect(result.qrPayload).toBe('https://cabinet.tax.gov.ua/x');
  });

  it('keeps the raw receipt for support diagnosis', () => {
    const r = receipt();
    expect(toFiscalResult(r).raw).toBe(r);
  });

  it('accepts a still-CREATED receipt with a null fiscal code, honestly reflecting that state', () => {
    const result = toFiscalResult(receipt({ status: 'CREATED', fiscal_code: null, tax_url: null }));
    expect(result.fiscalCode).toBeNull();
  });
});
