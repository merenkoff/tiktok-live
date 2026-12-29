// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/sales.service.ts

import { pool } from '../db.js';
import {
  consumeStockForSaleItem,
  isDerivedComposite,
  priceOfComposition,
  returnStockForSaleItem,
  validateComponents,
} from './composites.service.js';
import type { ComponentInput } from './composites.service.js';
import type {
  CartDiscountInput,
  CompleteSaleItemInput,
  CompleteSalePaymentInput,
  RefundItemInput,
  RefundMethod,
  RefundReasonCode,
  PrepStatus,
} from './types.js';
import type { FiscalTaxLine } from './fiscal/types.js';
import { claimExciseLabels, ExciseError, moveBillLabelsToSale, readExciseLabels } from './excise.js';
import { writeOffPostedTx } from './stock.service.js';
import { storeClock } from './core/storeClock.js';
import { dailyCounterKey, nextCounterValue } from './core/counters.js';
import * as preorders from './preorders.service.js';
import * as onlineOrders from './online-store/orders.service.js';
import * as orderPayment from './acquiring/order-payment.js';
import * as bills from './bills.service.js';
import * as debtLines from './debt-lines.service.js';
import * as remoteKitchen from './remote-kitchen.service.js';
import * as modifiers from './modifiers.service.js';
import type { LineModifierSnapshot, ModifierGroup } from './modifiers.service.js';
import { parseCashRoundingStep, refundRoundingCents, saleRoundingCents } from './cashRounding.js';
import { lineAmountCents, refundLineAmount } from './lineMoney.js';
import {
  assertWeighedLine,
  formatQuantity,
  isWeighed,
  requireWeightSource,
  WeighedLineError,
  type WeightSource,
} from './weighed.js';
import {
  activeRegisters,
  FiscalRegisterMismatchError,
  registersOfLines,
} from './fiscal/routing.js';
import {
  assertNoShortfall,
  assertNoWaitingPours,
  detachPoursFromSale,
  newPourContext,
  pourFactsOfSale,
  readOpenBottles,
  returnLinePours,
  undoSalePours,
} from './bottles.service.js';

/** The biggest sum an INTEGER money column holds — a line past it is refused in words. */
const MAX_LINE_CENTS = 2_147_483_647;

/**
 * The caption for a bouquet assembled at the counter: how many stems went in.
 *
 * Kept deliberately short — it is snapshotted into `pos_sale_items.
 * variant_label`, which a 32-character ПРРО receipt prints next to the product
 * name. The recipe itself lives in `pos_sale_item_components`, and the till and
 * the refund screen read it from there; this is only what a printed line can
 * afford to say.
 */
export function customBouquetLabel(components: ComponentInput[]): string {
  const stems = components.reduce((sum, row) => sum + row.quantity, 0);
  return `${stems} ${pluralStems(stems)}`;
}

function pluralStems(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return 'стебел';
  switch (n % 10) {
    case 1:
      return 'стебло';
    case 2:
    case 3:
    case 4:
      return 'стебла';
    default:
      return 'стебел';
  }
}

/** Allocate cart discount only across lines without product discount (compare_at). */
export function allocateCartDiscount(
  lines: Array<{ pre_discount_total: number; has_product_discount: boolean }>,
  cartDiscount: CartDiscountInput | null | undefined
): { lineDiscounts: number[]; cartDiscountCents: number } {
  const lineDiscounts = lines.map(() => 0);
  if (!cartDiscount) return { lineDiscounts, cartDiscountCents: 0 };

  const eligibleIdx: number[] = [];
  let eligibleSum = 0;
  lines.forEach((line, i) => {
    if (!line.has_product_discount && line.pre_discount_total > 0) {
      eligibleIdx.push(i);
      eligibleSum += line.pre_discount_total;
    }
  });
  if (eligibleIdx.length === 0 || eligibleSum <= 0) {
    return { lineDiscounts, cartDiscountCents: 0 };
  }

  let cartDiscountCents: number;
  if (cartDiscount.type === 'percent') {
    const pct = cartDiscount.value;
    if (pct < 0 || pct > 100) throw new Error('Invalid percent discount');
    cartDiscountCents = Math.round((eligibleSum * pct) / 100);
  } else if (cartDiscount.type === 'fixed') {
    if (cartDiscount.value < 0) throw new Error('Invalid fixed discount');
    cartDiscountCents = Math.min(cartDiscount.value, eligibleSum);
  } else {
    throw new Error('Invalid cart discount type');
  }

  if (cartDiscountCents <= 0) return { lineDiscounts, cartDiscountCents: 0 };

  let allocated = 0;
  for (let k = 0; k < eligibleIdx.length; k++) {
    const i = eligibleIdx[k];
    if (k === eligibleIdx.length - 1) {
      lineDiscounts[i] = cartDiscountCents - allocated;
    } else {
      const share = Math.floor(
        (cartDiscountCents * lines[i].pre_discount_total) / eligibleSum
      );
      lineDiscounts[i] = share;
      allocated += share;
    }
  }

  return { lineDiscounts, cartDiscountCents };
}

// Lives in `lineMoney.ts` so the «під запис» lines can share it (073); kept
// exported from here for every caller that always imported it from here.
export { refundLineAmount };

/** An ordinary cart line as a till sends it, before it is priced. */
export interface PlainLineInput {
  variant_id: number;
  quantity: number;
  modifiers: number[];
  note: string;
  /** Raw from the request; checked by `pricePlainLine` for a weighed line only. */
  weight_source?: unknown;
  /** The stamps scanned for this line's units (ДК4-Б), normalised. */
  excise_labels?: string[];
}

/**
 * Merge ordinary cart lines the way a sale always has — by variant, by the
 * modifiers they carry and by the kitchen note — EXCEPT a weighed one
 * (migration 075): every weighing is its own line, because R(350 г) + R(200 г)
 * is not always R(550 г) and the receipt must say what the till showed
 * (TechDocs/grocery/G4_WEIGHED.md, decision 5). `weighed` answers for a variant,
 * so the caller merges only once it has read them. First-seen order is kept.
 */
export function mergePlainLines<T extends PlainLineInput>(
  lines: readonly T[],
  weighed: (variantId: number) => boolean
): T[] {
  const merged = new Map<string, T>();
  const out: T[] = [];
  for (const line of lines) {
    // A line with its own stamps is its own line too (ДК4-Б): the stamps are
    // the bottles, and the request named them for exactly these units.
    if (weighed(line.variant_id) || (line.excise_labels?.length ?? 0) > 0) {
      out.push({ ...line });
      continue;
    }
    const key = `${line.variant_id}|${line.modifiers.join(',')}|${line.note}`;
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += line.quantity;
    } else {
      const copy = { ...line };
      merged.set(key, copy);
      out.push(copy);
    }
  }
  return out;
}

/**
 * Draw the next per-store document number from `pos_store_counters`.
 *
 * This used to be `COUNT(*) + 1` over the document table. Two tills in one
 * store checking out at the same moment each counted in their own snapshot,
 * produced the same number, and the loser died on the
 * `(store_id, receipt_number)` unique index — a completed sale lost at the
 * till. The counter row serialises them instead: `UPDATE … RETURNING` takes a
 * row lock, so the second transaction waits and gets the next value.
 *
 * The counter is seeded from the highest number already issued (not from
 * `COUNT`), so numbering stays continuous for stores that were trading before
 * this change and never reuses a number. Same mechanism the stock documents
 * have always used — see `nextDocNumber` in stock-documents.service.ts.
 */
async function nextDocumentNumber(
  client: { query: typeof pool.query },
  storeId: number,
  opts: { counterKey: string; prefix: string; table: string; column: string }
): Promise<string> {
  // Seed from the highest number already issued. The pattern is anchored to
  // this document's own prefix and capped at nine digits: anything that does
  // not look like one of our numbers is ignored rather than parsed into an
  // out-of-range seed (`next_value` is an int4).
  await client.query(
    `INSERT INTO pos_store_counters (store_id, counter_key, next_value)
     VALUES (
       $1,
       $2,
       (SELECT COALESCE(MAX(substring(${opts.column} from ('^' || $3 || '-([0-9]{1,9})$'))::int), 0) + 1
        FROM ${opts.table} WHERE store_id = $1)
     )
     ON CONFLICT (store_id, counter_key) DO NOTHING`,
    [storeId, opts.counterKey, opts.prefix]
  );
  const result = await client.query(
    `UPDATE pos_store_counters
     SET next_value = next_value + 1
     WHERE store_id = $1 AND counter_key = $2
     RETURNING next_value - 1 AS seq`,
    [storeId, opts.counterKey]
  );
  const seq = Number(result.rows[0].seq);
  return `${opts.prefix}-${String(seq).padStart(5, '0')}`;
}

async function nextReceiptNumber(
  client: { query: typeof pool.query },
  storeId: number
): Promise<string> {
  return nextDocumentNumber(client, storeId, {
    counterKey: 'sale',
    prefix: 'R',
    table: 'pos_sales',
    column: 'receipt_number',
  });
}

/**
 * The order number the barista calls out: 1, 2, 3… restarting every day the
 * store's own clock says has begun (migration 047). The counter itself lives
 * in `core/counters.ts`, shared with the bill number a waiter reads off a
 * table tile (052) — same day-keyed shape, so the two cannot drift. Inside
 * the sale's transaction, so a rolled-back sale gives its number back.
 */
function nextOrderNo(
  client: { query: typeof pool.query },
  storeId: number,
  today: string
): Promise<number> {
  return nextCounterValue(client, storeId, dailyCounterKey('order', today));
}

/** Refunds are their own documents, so they carry their own numbering. */
async function nextRefundNumber(
  client: { query: typeof pool.query },
  storeId: number
): Promise<string> {
  return nextDocumentNumber(client, storeId, {
    counterKey: 'refund',
    prefix: 'RF',
    table: 'pos_refunds',
    column: 'refund_number',
  });
}

export async function getSaleByClientUuid(storeId: number, clientUuid: string) {
  const result = await pool.query(
    `SELECT id FROM pos_sales WHERE store_id = $1 AND client_uuid = $2`,
    [storeId, clientUuid]
  );
  if (result.rows.length === 0) return null;
  return getSale(storeId, Number(result.rows[0].id));
}

export interface CompleteSaleParams {
  storeId: number;
  staffId: number;
  items: CompleteSaleItemInput[];
  payments: CompleteSalePaymentInput[];
  note?: string;
  cart_discount?: CartDiscountInput | null;
  customer_id?: number | null;
  client_uuid?: string | null;
  /** `'pending'` when the caller is about to fiscalise this sale. See the INSERT. */
  fiscal_status?: 'none' | 'pending';
  /**
   * A pre-order being handed over (`preorders.service.ts`, фаза B6).
   *
   * Its lines are read from the order at the price the shop promised, and are
   * added to whatever else the customer picked up at the counter. The caller
   * names an id and nothing else: the numbers come out of a table this server
   * wrote when the order was taken, which is what keeps the price lock from
   * being the freely settable line price §3.5 refuses.
   */
  preorder_id?: number | null;
  /**
   * An order from the store's website being sold (track ІМ, migration 131).
   * The pre-order's rule: the lines and their prices are the order's, read
   * here; the receipt carries nothing else; the order stops holding its goods
   * in this same transaction, because the sale moves them.
   */
  online_order_id?: number | null;
  /**
   * The desktop till replaying a sale it rang while offline (`sync.ts`,
   * café phase К3). The customer left hours ago with a paper ticket, so the
   * sale is stamped `served` instead of landing on the kitchen board as a
   * fresh order (migration 049), and the day's stop-list does not refuse
   * it (К3b). It relaxes a menu rule and marks kitchen state — never money.
   */
  offline_replay?: boolean;
  /**
   * A table bill being paid (К4d, migration 052).
   *
   * Its lines go through the very same locked branch a pre-order does — the
   * price was fixed when the round was fired and must not be re-derived — and
   * the caller names ids, never numbers, for the same reason: what is owed
   * comes out of a table this server wrote.
   *
   * One difference, and it is the whole of К4d: the stock ALREADY MOVED when
   * the round was fired, so these lines copy their snapshot across instead of
   * writing off a second time. `line_ids` absent means every fired line of the
   * bill that nobody has paid for yet; naming a subset is a split.
   */
  bill_part?: { bill_id: number; line_ids?: number[] } | null;
  /**
   * A remote-kitchen order this receipt pays (117, TechDocs/POS_REMOTE_KITCHEN.md
   * РК2). Each of the order's lines must be on the receipt as a plain line of
   * the same dish and quantity; those lines move no CAFE stock (the kitchen's
   * moves instead), and the order goes to the kitchen in this same transaction.
   */
  remote_order_id?: number | null;
  /**
   * The time the guest agreed to for `remote_order_id`, as the till showed it
   * (РК4): refused when the order's time is another — the kitchen corrected
   * it in the seconds before the till heard. Null (an older till) checks nothing.
   */
  remote_quoted_minutes?: number | null;
  /**
   * Kitchen dishes sold on the kitchen's word by phone while the till had no
   * network (РК5, POS_REMOTE_KITCHEN.md §8): the receipt's lines the kitchen
   * cooks become a paid kitchen order here, in this transaction, and move no
   * cafe stock. Never refuses the sale — a receipt already handed over must
   * file whatever happened to the kitchen's record. Ignored beside
   * `remote_order_id`.
   */
  remote_phone?: remoteKitchen.PhoneAgreement | null;
  /**
   * A repayment of goods taken «під запис» (migration 073, grocery Г3).
   *
   * The same locked branch as `bill_part`, for the same reason: the price and
   * the discount were fixed when the goods were given, and the goods — and
   * their stock — left then. So each line copies its snapshot across instead
   * of writing off again, and carries the exact sum the customer's statement
   * showed (`fixed_total_cents`). `line_ids` absent pays everything still
   * open; present, it must be the oldest lines (decision Д4). Nothing else
   * may ride on such a receipt: no walk-in goods, no fresh discount.
   *
   * `part` adds some units of the NEXT line, counted in pieces (078,
   * G3_DEBTS.md §11) — with it and no `line_ids`, nothing is paid whole.
   *
   * `chain_id` makes the receipt the «чек післяплати» of that line's ПРРО
   * prepayment chain (079, §11 «Крок 2»): one line alone, its chain's earlier
   * documents all registered, and the sale carries the chain's number.
   * `chain_provider` on an ordinary receipt is the provider whose chains close
   * on a receipt of their own: a line that took a «внесок» through it since
   * the till read the statement is refused rather than closed here.
   */
  debt_part?: {
    customer_id: number;
    line_ids?: number[];
    part?: { line_id: number; quantity: number } | null;
    chain_id?: string | null;
    chain_provider?: string | null;
  } | null;
  /**
   * The cash-rounding step the till showed the customer (0, 10 or 50 kopecks;
   * НБУ № 25, TechDocs/POS_CASH_ROUNDING.md). The till names the step and
   * this server computes the amount — and any of the three is accepted, not
   * only the store's current setting, because a sale rung offline under
   * yesterday's setting must land the way its receipt was printed. Absent is
   * 0: a till built before rounding gets exactly what it always got.
   */
  cash_rounding?: unknown;
  /**
   * The store register this sale is fiscalised through (ДК2,
   * POS_DUAL_REGISTER.md §4.2) — 1 when absent. Every line must belong to
   * it: a register-2 product is another ФОП's goods and may not ride on
   * register 1's receipt, whichever path wrote the sale.
   */
  fiscal_register?: number;
  /**
   * The bottles this sale opens, by their stamps (ДК5, Д4):
   * `[{ variant_id, excise_label }]`, scanned after a `bottle_needed` refusal.
   * A stamp the sale turns out not to need opens nothing.
   */
  open_bottles?: unknown;
  /**
   * The cashier answered «так» to «Покупцю є 18 років?» for this receipt
   * (migration 102, TechDocs/POS_AGE_CHECK.md). Recorded only, never required:
   * an older till sends nothing and still sells.
   */
  age_confirmed?: unknown;
}

type DbClient = { query: typeof pool.query };

/** A cart line priced, before the cart discount is shared out. */
export interface SaleDraftLine {
  variant_id: number;
  product_name: string;
  variant_label: string;
  unit: string;
  quantity: number;
  unit_price_cents: number;
  compare_at_unit_cents: number | null;
  pre_discount_total: number;
  has_product_discount: boolean;
  /** Present only on a bouquet assembled at the counter. */
  components?: ComponentInput[];
  /** Kitchen note; '' when none. */
  note?: string;
  /** What the line chose, when it chose anything (migration 046). */
  modifiers?: LineModifierSnapshot[];
  /** What those choices write off, per one unit, authored. */
  modifier_components?: ComponentInput[];
  /**
   * The bill line behind this one (К4d). Its presence is the signal that
   * the stock already moved when the round was fired, so this line copies
   * the snapshot instead of writing off again.
   */
  bill_item_id?: number;
  /** The «під запис» line this one pays (073) — the same signal as `bill_item_id`. */
  debt_item_id?: number;
  /** The stamps of this line's units, scanned at the till (ДК4-Б). */
  excise_labels?: string[];
  /** What a repayment line comes to, fixed when the goods were given (073). */
  fixed_total_cents?: number;
  /** On the receipt that closes a «під запис» line: what came earlier as «внески» (078). */
  debt_prepaid_cents?: number;
  /**
   * What `unit_price_cents` is for (migration 075): 1, or 1000 for a weighed
   * line — grams at a price per kilogram. Absent means 1.
   */
  price_per?: number;
  /** How a weighed line's weight was taken; present exactly when it is weighed. */
  weight_source?: WeightSource;
}

/** The columns of a variant row a walk-in line is priced from. */
export interface PricedVariantRow {
  price_cents: unknown;
  compare_at_cents: unknown;
  label: unknown;
  unit: unknown;
  product_name: unknown;
  /** 1000 for a weighed variant (migration 075); absent reads as 1. */
  price_per?: unknown;
}

/**
 * One walk-in cart line, priced the way a sale prices it.
 *
 * Exported because goods given «під запис» (073) must cost exactly what the
 * same cart would at the till, and a second copy of this arithmetic would
 * drift at the first edit. `groups` are the product's modifier questions.
 */
export function pricePlainLine(
  variant: PricedVariantRow,
  groups: ModifierGroup[],
  line: PlainLineInput
): SaleDraftLine {
  const pricePer = Number(variant.price_per ?? 1);
  const weighed = isWeighed(pricePer);
  // A till that sends no weight source does not know weighed goods: it priced
  // this line as `quantity` pieces and showed the customer that sum. Said first,
  // before anything it could not have got right anyway (G4_WEIGHED.md, decision 7).
  const weightSource = weighed ? requireWeightSource(line.weight_source) : undefined;
  if (weighed && line.modifiers.length > 0) {
    throw new WeighedLineError(
      `«${String(variant.product_name ?? '')}» — ваговий товар, він продається без модифікаторів`
    );
  }
  // A weighed line asks no questions: its product is priced by the kilo, and a
  // group the owner hung on it would otherwise refuse every weighing.
  const chosen = weighed
    ? modifiers.resolveLineModifiers([], [])
    : modifiers.resolveLineModifiers(
        modifiers.groupsForVariant(groups, String(variant.label ?? '')),
        line.modifiers
      );
  // The card price plus the deltas — never a sum of ingredients, which is
  // the opposite of a bouquet and deliberately so (POS_CAFE.md §4.1). A
  // delta may be negative; the result may not.
  const unit = Number(variant.price_cents) + chosen.deltaCents;
  if (unit < 0) throw new Error('Modifiers cannot take the line price below zero');
  // Shifted by the same sum, so the receipt's markdown stays what the card
  // says; a delta that only moved the price would print a bigger or a
  // negative discount.
  const compareAt =
    variant.compare_at_cents == null ? null : Number(variant.compare_at_cents) + chosen.deltaCents;
  // The one sum (lineMoney.ts): exact for pieces, half a kopeck up for grams at
  // a price per kilogram.
  const pre = lineAmountCents(line.quantity, unit, pricePer);
  if (weighed) {
    assertWeighedLine({
      productName: String(variant.product_name ?? ''),
      quantity: line.quantity,
      amountCents: pre,
    });
  }
  return {
    variant_id: line.variant_id,
    product_name: String(variant.product_name ?? ''),
    // The caption is whatever the store's vertical already derived onto the
    // row, plus the modifiers chosen; the sale snapshots it, so a later
    // variant edit cannot rewrite history on a printed receipt.
    variant_label: modifiers.lineCaption(String(variant.label ?? ''), chosen.names),
    unit: String(variant.unit ?? ''),
    quantity: line.quantity,
    unit_price_cents: unit,
    compare_at_unit_cents: compareAt,
    pre_discount_total: pre,
    note: line.note,
    ...(chosen.snapshot.length > 0
      ? { modifiers: chosen.snapshot, modifier_components: chosen.components }
      : {}),
    has_product_discount: compareAt != null,
    price_per: pricePer,
    ...(weightSource ? { weight_source: weightSource } : {}),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What `completeSaleTx` hands back; the wrapper re-reads the row through `getSale`. */
export interface CompleteSaleTxResult {
  saleId: number;
  receiptNumber: string;
  totalCents: number;
}

export async function completeSale(params: CompleteSaleParams) {
  const clientUuid = params.client_uuid?.trim() || null;
  if (clientUuid) {
    const existing = await getSaleByClientUuid(params.storeId, clientUuid);
    if (existing) return existing;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { saleId } = await completeSaleTx(client, params);
    await client.query('COMMIT');
    return getSale(params.storeId, saleId);
  } catch (error) {
    await client.query('ROLLBACK');
    const unique =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code: string }).code === '23505';
    if (unique && clientUuid) {
      const existing = await getSaleByClientUuid(params.storeId, clientUuid);
      if (existing) return existing;
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The sale's writes, inside a transaction the caller owns.
 *
 * `completeSale` is this plus BEGIN/COMMIT and the `client_uuid` pre-check;
 * `exchangeSale` runs it after `refundSaleTx` on the same connection, so the
 * return and the sale of an exchange commit together or not at all.
 */
export async function completeSaleTx(
  client: DbClient,
  params: CompleteSaleParams & {
    /** The refund this sale completes an exchange of (migration 064). */
    exchange_refund_id?: number | null;
  }
): Promise<CompleteSaleTxResult> {
  if (
    !params.items?.length &&
    !params.preorder_id &&
    !params.bill_part &&
    !params.debt_part &&
    !params.online_order_id
  ) {
    throw new Error('Cart is empty');
  }
  // An order paid on the website brings its own payment (below).
  if (!params.payments?.length && !params.online_order_id) throw new Error('Payment required');
  const clientUuid = params.client_uuid?.trim() || null;

  // A repayment is a receipt for goods the customer already has, at the
  // prices and discounts fixed when they took them (073). Anything else on
  // the same receipt would either be charged twice or priced by today.
  if (params.debt_part) {
    if (params.items?.length || params.preorder_id || params.bill_part || params.cart_discount) {
      throw new debtLines.DebtError(
        'Чек погашення боргу — окремий: без інших товарів, замовлень і знижки'
      );
    }
    if (params.customer_id != null && Number(params.customer_id) !== Number(params.debt_part.customer_id)) {
      throw new debtLines.DebtError('Борг гасить той самий покупець, за яким його записано');
    }
    params = { ...params, customer_id: params.debt_part.customer_id };
  }

  // A website order is a receipt of its own: its lines at the prices the
  // buyer saw, its buyer as the customer.
  let onlineLines: onlineOrders.OrderSaleLines['lines'] = [];
  let onlineAfterClose = false;
  let onlinePaid: orderPayment.PaidAttempt | null = null;
  if (params.online_order_id) {
    if (params.items?.length || params.preorder_id || params.bill_part || params.debt_part) {
      throw new onlineOrders.OnlineOrderError(
        'Замовлення з сайту — окремий чек: без інших товарів, замовлень і рахунків'
      );
    }
    // Paid by card on the website (track ОП): the money is LiqPay's record,
    // never the till's — one card payment of what the buyer paid, no cash, no
    // rounding, whatever the caller sent (an older till may not know). The
    // order is locked before its attempt — the order of the payment
    // notification's own locks, so the two never wait on each other.
    // Except a desktop's offline sale: its receipt is already printed (and
    // stamped) with what the cashier took, so the sale keeps those payments
    // and the attempt is marked for the owner when they are not that card.
    const onlineOrderId = params.online_order_id;
    await client.query(`SELECT 1 FROM pos_online_orders WHERE id = $1 AND store_id = $2 FOR UPDATE`, [
      onlineOrderId,
      params.storeId,
    ]);
    onlinePaid = await orderPayment.paidAttemptTx(client, params.storeId, onlineOrderId);
    if (onlinePaid && params.offline_replay !== true) {
      params = {
        ...params,
        payments: [{ method: 'card', amount_cents: onlinePaid.amountCents, provider_ref: onlinePaid.providerRef }],
        cash_rounding: 0,
      };
    }
    const order = await onlineOrders.lockedOrderLines(client, params.storeId, onlineOrderId, {
      offlineReplay: params.offline_replay === true,
      paidOnline: onlinePaid !== null,
    });
    if (!params.payments?.length) throw new Error('Payment required');
    onlineAfterClose = order.afterClose;
    onlineLines = order.lines;
    if (params.customer_id == null && order.customerId != null) {
      params = { ...params, customer_id: order.customerId };
    }
  }

  if (params.customer_id) {
    const customer = await client.query(
      `SELECT 1 FROM pos_customers WHERE id = $1 AND store_id = $2`,
      [params.customer_id, params.storeId]
    );
    if (customer.rows.length === 0) throw new Error('Customer not found');
  }

  // Two kinds of cart line. Ordinary ones merge by variant — and by the
  // modifiers and the kitchen note they carry: a latte on oat milk and a latte
  // on ordinary milk are two lines, two identical ones are one line of two,
  // and the same set named in a different order is the same set. A line
  // carrying its own composition — a bouquet the cashier put together at the
  // counter — stays its own line: two custom bouquets off the same catalogue
  // card are two different bouquets, and merging them would lose one of the
  // two recipes. So does a weighed line (migration 075), which is why the
  // ordinary ones are only collected here and merged once the variants are
  // read (`mergePlainLines`).
  const rawPlain: PlainLineInput[] = [];
  const customItems: Array<{ variant_id: number; quantity: number; components: ComponentInput[] }> =
    [];
  for (const [index, item] of (params.items ?? []).entries()) {
    // Whole base units, always — 350 g is quantity 350. A fraction used to reach
    // the INTEGER column and come back as a database error with no words.
    if (!item.variant_id || !Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error('Invalid cart item');
    }
    const modifierIds = modifiers.normalizeModifierIds(item.modifiers);
    const note = modifiers.cleanLineNote(item.note);
    if (item.components?.length) {
      // A bouquet's price is its stems'; a delta on top of that has no meaning.
      if (modifierIds.length > 0) {
        throw new Error('A line assembled at the counter cannot carry modifiers');
      }
      customItems.push({
        variant_id: item.variant_id,
        quantity: item.quantity,
        components: item.components,
      });
      continue;
    }
    const exciseLabels = readExciseLabels(item.excise_labels, `Рядок ${index + 1}`);
    rawPlain.push({
      variant_id: item.variant_id,
      quantity: item.quantity,
      modifiers: modifierIds,
      note,
      weight_source: item.weight_source,
      ...(exciseLabels.length > 0 ? { excise_labels: exciseLabels } : {}),
    });
  }

  let paymentsTotal = 0;
  for (const payment of params.payments) {
    if (payment.amount_cents <= 0) throw new Error('Invalid payment amount');
    if (payment.method !== 'cash' && payment.method !== 'card' && payment.method !== 'qr') {
      throw new Error('Invalid payment method');
    }
    paymentsTotal += payment.amount_cents;
  }


  // The store's day and vertical, read once inside the transaction: the
  // order counter's day and the kitchen stamp below must agree with each
  // other and with the row the INSERT is about to join.
  const clock = await storeClock(client, params.storeId);

  // A pre-order's lines, at the price the shop promised. Read here rather
  // than taken from the request: the caller named an id, and these numbers
  // are ones this server wrote when the order was taken.
  //
  // Closed in the same transaction, so the hand-over and the receipt commit
  // together. Two tills reaching for the same bouquet is then a row-level
  // race one of them loses, and a checkout that fails afterwards needs no
  // compensating «put it back».
  const locked: Array<
    preorders.LockedLine & {
      bill_item_id?: number;
      debt_item_id?: number;
      fixed_total_cents?: number;
      debt_prepaid_cents?: number;
      price_per?: number;
      weight_source?: WeightSource | null;
      /** The unit the line was locked in — a «під запис» line's own snapshot. */
      unit?: string;
      /** A table's dish fired under a markdown: a cart discount passes it by. */
      has_product_discount?: boolean;
    }
  > = params.preorder_id
    ? await preorders.lockedLines(client, params.storeId, params.preorder_id)
    : [];
  if (params.preorder_id) {
    if (locked.length === 0) throw new Error('Preorder has no lines');
    await preorders.claimForSale(client, {
      storeId: params.storeId,
      preorderId: params.preorder_id,
      staffId: params.staffId,
    });
  }

  locked.push(...onlineLines);

  // The bill's share of this receipt, read the same way and for the same
  // reason. `lockedBillLines` also takes the lines for this sale, so two
  // tills splitting the same bill cannot both claim the same plate.
  if (params.bill_part) {
    const billLines = await bills.lockedBillLines(client, {
      storeId: params.storeId,
      billId: params.bill_part.bill_id,
      lineIds: params.bill_part.line_ids,
    });
    if (billLines.length === 0) throw new Error('Bill has nothing left to pay');
    locked.push(...billLines);
  }

  // The customer's debt lines, the same way again. `lockedDebtLines` locks
  // the customer first, so two tills cannot both pay the same goods, and
  // refuses anything but the oldest lines still open.
  if (params.debt_part) {
    locked.push(
      ...(await debtLines.lockedDebtLines(client, {
        storeId: params.storeId,
        customerId: params.debt_part.customer_id,
        lineIds: params.debt_part.line_ids,
        part: params.debt_part.part ?? null,
        chainId: params.debt_part.chain_id ?? null,
        chainProvider: params.debt_part.chain_provider ?? null,
      }))
    );
  }

  const variantIds = [
    ...new Set([
      ...rawPlain.map((line) => line.variant_id),
      ...customItems.map((item) => item.variant_id),
      ...locked.map((line) => line.variant_id),
    ]),
  ];
  // Archived goods are read too. A line whose price was locked earlier — a
  // pre-order, a fired round, goods taken «під запис» weeks ago — is owed
  // whatever the owner has since done to the card; only goods rung from the
  // shelf now must still be on it.
  const variantsResult = await client.query(
    `SELECT v.id, v.price_cents, v.compare_at_cents, v.label, v.unit, v.is_active, v.price_per,
            p.id AS product_id, p.name AS product_name,
            p.stop_listed_on::text AS stop_listed_on, p.fiscal_register,
            p.fiscal_excise, p.excise_per_unit
     FROM pos_variants v
     JOIN pos_products p ON p.id = v.product_id
     WHERE v.store_id = $1 AND v.id = ANY($2::bigint[])`,
    [params.storeId, variantIds]
  );

  if (variantsResult.rows.length !== variantIds.length) {
    throw new Error('Some variants not found or inactive');
  }

  const variantMap = new Map(variantsResult.rows.map((row) => [Number(row.id), row]));

  // Every line on this receipt belongs to the register it is fiscalised
  // through (ДК2) — and a line that pours from a stamped bottle belongs to
  // that bottle's register, whatever its own card says (ДК5, Д20). Checked
  // only where a second register is switched on — every other store reads
  // one extra row and moves on.
  const fiscalRegister = params.fiscal_register ?? 1;
  const activeExtra = await activeRegisters(client, params.storeId);
  if (activeExtra.size > 0 || fiscalRegister !== 1) {
    const routed = [
      ...rawPlain.map((line) => ({ variant_id: line.variant_id, modifiers: line.modifiers })),
      ...customItems.map((item) => ({ variant_id: item.variant_id })),
      ...locked.map((line) =>
        line.bill_item_id
          ? { variant_id: line.variant_id, bill_item_id: line.bill_item_id }
          : {
              variant_id: line.variant_id,
              modifiers: (line.modifiers ?? [])
                .map((m) => m.modifier_id)
                .filter((id): id is number => id != null),
            }
      ),
    ];
    const nameOf = (line: { variant_id: number }) => String(variantMap.get(line.variant_id)?.product_name ?? '');
    const found = await registersOfLines(client, params.storeId, routed, nameOf);
    routed.forEach((line, index) => {
      if (found[index] !== fiscalRegister) {
        throw new FiscalRegisterMismatchError(
          `«${nameOf(line)}» пробивається через касу ${found[index]}, а цей чек — касою ${fiscalRegister}`,
          fiscalRegister,
          found[index]
        );
      }
    });
  }

  // A table's dish whose pour still waits for the bar's scan is not paid
  // (ДК5-Б, Д18) — checked here too, so no path that pays a bill skips it.
  await assertNoWaitingPours(
    client,
    params.storeId,
    locked.map((line) => line.bill_item_id).filter((id): id is number => id != null)
  );

  // What this sale pours from the bar's open bottles (ДК5): the till names
  // the stamps of any it opens, and a bottle it would open without one
  // refuses the whole sale below (Д4). A replay of a sale the desktop rang
  // offline is never refused — the goods left — so its pours wait for the
  // bar's scan like a table's round (Д18).
  const pour = newPourContext({
    storeId: params.storeId,
    staffId: params.staffId,
    mode: params.offline_replay ? 'queue' : 'strict',
    labels: readOpenBottles(params.open_bottles),
  });
  // Now that the variants say which lines are weighed, the ordinary ones merge.
  const plainLines = mergePlainLines(rawPlain, (variantId) =>
    isWeighed(variantMap.get(variantId)?.price_per)
  );
  for (const variantId of [
    ...plainLines.map((line) => line.variant_id),
    ...customItems.map((item) => item.variant_id),
  ]) {
    if (variantMap.get(variantId)!.is_active !== true) {
      throw new Error('Some variants not found or inactive');
    }
  }

  // A bottle sold whole carries its own stamp (ДК4-Б, Д4): one per unit,
  // scanned where it is sold — a till line names them, a table's line had
  // them scanned before its round fired. Nothing that cannot carry them
  // (a pre-order, a bouquet) sells such goods.
  for (const line of plainLines) {
    const row = variantMap.get(line.variant_id)!;
    const labels = line.excise_labels ?? [];
    if (row.excise_per_unit) {
      if (labels.length !== line.quantity) {
        throw new ExciseError(
          `«${row.product_name}»: скануйте акцизну марку кожної пляшки — потрібно ${line.quantity}, є ${labels.length}`,
          'excise_labels_needed',
          409,
          { variant_id: line.variant_id, needed: line.quantity, have: labels.length }
        );
      }
    } else if (labels.length > 0) {
      throw new ExciseError(
        `«${row.product_name}» продається без акцизної марки на кожну одиницю`,
        'excise_label_not_needed',
        400,
        { variant_id: line.variant_id }
      );
    }
  }
  for (const line of [...customItems, ...locked.filter((l) => !l.bill_item_id)]) {
    const row = variantMap.get(line.variant_id)!;
    if (row.excise_per_unit) {
      throw new ExciseError(
        `«${row.product_name}» продається лише з каси зі скануванням марки`,
        'excise_labels_needed',
        409,
        { variant_id: line.variant_id, needed: line.quantity, have: 0 }
      );
    }
  }

  // The day's stop-list (migration 050, К3b): a stale second till that still
  // shows the tile is told in so many words. Never a replay — the goods left
  // while the till was offline — and never a pre-order's locked line, which
  // was promised before the dish was pulled.
  if (!params.offline_replay) {
    const rung = [
      ...plainLines.map((line) => line.variant_id),
      ...customItems.map((item) => item.variant_id),
    ];
    for (const variantId of rung) {
      const row = variantMap.get(variantId)!;
      if (row.stop_listed_on != null && row.stop_listed_on === clock.today) {
        throw new Error(`«${row.product_name}» сьогодні в стоп-листі`);
      }
    }
  }
  let subtotal = 0;
  const draftLines: SaleDraftLine[] = [];

  // Every product's questions, once. A line naming no modifiers is checked
  // too: a required group is required whichever client is asking, and an
  // older till that has never heard of modifiers must not sell a latte with
  // no milk in it.
  const groupsByProduct = await modifiers.loadGroupsForProducts(
    client,
    params.storeId,
    [...new Set(plainLines.map((line) => Number(variantMap.get(line.variant_id)!.product_id)))],
    { activeOnly: true }
  );

  for (const line of plainLines) {
    const variant = variantMap.get(line.variant_id)!;
    const draft = pricePlainLine(variant, groupsByProduct.get(Number(variant.product_id)) ?? [], line);
    subtotal += draft.pre_discount_total;
    draftLines.push(line.excise_labels?.length ? { ...draft, excise_labels: line.excise_labels } : draft);
  }

  for (const line of locked) {
    const variant = variantMap.get(line.variant_id)!;
    // Never merged with a walk-in line of the same variant: the promised
    // price applies to the order's roses and today's to the ones the
    // customer picked up at the counter, and merging would silently pick one.
    // At the basis the price was locked at — per kilogram for goods weighed
    // when they were taken «під запис» (075); a pre-order or a bill never
    // takes a weighed line, so theirs is always 1.
    const lockedPricePer = line.price_per ?? 1;
    const pre = lineAmountCents(line.quantity, line.unit_price_cents, lockedPricePer);
    subtotal += pre;
    const components = line.components?.length
      ? await validateComponents(client, params.storeId, line.variant_id, line.components)
      : undefined;
    // The answers as promised (К3f): names and deltas from the order,
    // never re-resolved — a renamed answer must not rewrite a promise, and
    // the lock already carries the deltas. What they write off comes from
    // the live rows by id; a deleted answer writes off nothing.
    const promised = await modifiers.promisedLineModifiers(
      client,
      params.storeId,
      line.modifiers
    );
    draftLines.push({
      variant_id: line.variant_id,
      product_name: variant.product_name,
      variant_label: modifiers.lineCaption(
        components ? customBouquetLabel(components) : (variant.label ?? ''),
        promised.names
      ),
      // The line's own unit where it kept one (a «під запис» line, 075): its
      // price was locked per that unit, and a card edited since must not make
      // a gram line read as pieces.
      unit: line.unit || (variant.unit ?? ''),
      quantity: line.quantity,
      unit_price_cents: line.unit_price_cents,
      // A promised price is not a markdown off today's card, and showing one
      // would put a discount on the receipt that nobody gave.
      compare_at_unit_cents: null,
      pre_discount_total: pre,
      note: line.note,
      // A table's dish that was under a markdown when its round fired keeps
      // that price and takes no cart discount on top — the till's own rule
      // (`allocateCartDiscount`). A pre-order or a debt line never says so.
      has_product_discount: line.has_product_discount === true,
      ...(components ? { components } : {}),
      ...(promised.snapshot.length > 0
        ? { modifiers: promised.snapshot, modifier_components: promised.components }
        : {}),
      ...(line.bill_item_id ? { bill_item_id: line.bill_item_id } : {}),
      ...(line.debt_item_id
        ? {
            debt_item_id: line.debt_item_id,
            fixed_total_cents: line.fixed_total_cents,
            debt_prepaid_cents: line.debt_prepaid_cents ?? 0,
          }
        : {}),
      price_per: lockedPricePer,
      ...(line.weight_source ? { weight_source: line.weight_source } : {}),
    });
  }

  for (const item of customItems) {
    const variant = variantMap.get(item.variant_id)!;
    const components = await validateComponents(
      client,
      params.storeId,
      item.variant_id,
      item.components
    );
    // Only a composite assembled at sale time can be rung with its own
    // recipe: one with its own stock was already built, and a simple product
    // has nothing to assemble.
    if (!(await isDerivedComposite(client, params.storeId, item.variant_id))) {
      throw new Error(`Variant ${item.variant_id} cannot be assembled at the till`);
    }
    const unit = await priceOfComposition(client, params.storeId, components);
    const pre = unit * item.quantity;
    subtotal += pre;
    draftLines.push({
      variant_id: item.variant_id,
      product_name: variant.product_name,
      // NOT the catalogue card's caption. That card is «Букет на замовлення ·
      // Червоний» for every custom bouquet ever rung on it, and the ПРРО
      // receipt, the sales list and the refund screen would all show the same
      // meaningless line. What actually distinguishes this one is what went
      // into it, so the caption counts that.
      variant_label: customBouquetLabel(components),
      unit: variant.unit ?? '',
      quantity: item.quantity,
      unit_price_cents: unit,
      // The catalogue card's compare-at would be about a different bouquet.
      compare_at_unit_cents: null,
      pre_discount_total: pre,
      has_product_discount: false,
      components,
    });
  }

  const { lineDiscounts, cartDiscountCents: sharedDiscountCents } = allocateCartDiscount(
    draftLines,
    params.cart_discount
  );
  // A repayment line (073) carries the discount it was given at the handover
  // as a fixed sum, so the receipt's line comes to exactly what the
  // customer's statement said. Re-sharing a discount here instead would move
  // money between lines the customer already read.
  let carriedDiscountCents = 0;
  draftLines.forEach((line, i) => {
    if (line.fixed_total_cents != null) {
      lineDiscounts[i] = line.pre_discount_total - line.fixed_total_cents;
      carriedDiscountCents += lineDiscounts[i];
    }
  });
  const cartDiscountCents = sharedDiscountCents + carriedDiscountCents;

  const lineItems = draftLines.map((line, i) => ({
    ...line,
    line_discount_cents: lineDiscounts[i],
    line_total_cents: line.pre_discount_total - lineDiscounts[i],
  }));
  // A line, or the receipt, past what an INTEGER column holds — 999 kg of
  // something dear, or a typo — is refused in words rather than by the INSERT.
  if (subtotal > MAX_LINE_CENTS || lineItems.some((line) => line.pre_discount_total > MAX_LINE_CENTS)) {
    throw new Error('Сума чека завелика — перевірте кількість і вагу');
  }

  const total = lineItems.reduce((s, l) => s + l.line_total_cents, 0);

  // The cash part of the receipt, rounded the way the till rounded it. Not a
  // discount (НБУ № 25): `total` and every line stay what the goods came to,
  // and the customer owes `total + roundingCents`.
  const roundingStep = parseCashRoundingStep(params.cash_rounding);
  const paysCash = params.payments.some((payment) => payment.method === 'cash');
  const roundingCents = saleRoundingCents(total, params.payments, roundingStep);

  if (paymentsTotal < total + roundingCents) {
    throw new Error('Insufficient payment');
  }

  const discountType = params.cart_discount?.type ?? (carriedDiscountCents > 0 ? 'fixed' : null);
  const discountValue =
    params.cart_discount != null
      ? params.cart_discount.value
      : carriedDiscountCents > 0
        ? carriedDiscountCents
        : null;

  const receiptNumber = await nextReceiptNumber(client, params.storeId);
  const orderNo = await nextOrderNo(client, params.storeId, clock.today);
  // Kitchen state (migration 049). Only a kitchen vertical puts a sale on
  // the board, and two kinds of sale are already made by the time they are
  // rung — `new` again would ask the kitchen to cook them twice:
  //
  //   * one the desktop till replays after selling offline, handed over on
  //     a paper ticket hours ago;
  //   * **a table bill's receipt**. For a table the kitchen's unit of work
  //     is the ROUND, fired from `rounds.service.ts` and shown on the board
  //     by `openRounds` — paying is only the receipt for food that was
  //     eaten. Without this the dinner reappeared in «В роботі» the moment
  //     it was paid for, and a split by dishes put it there once PER
  //     RECEIPT. A bill payment never carries fresh items either
  //     (`bill-payment.ts` always sends `items: []`), so there is nothing
  //     here for a cook to make.
  //
  // Stamped inside the transaction, like `fiscal_status`, so no follow-up
  // UPDATE can be lost.
  //   * a repayment of goods taken «під запис» (073): the goods are already
  //     with the customer, whatever they were.
  const toBoard =
    clock.vertical.kitchen && !params.offline_replay && !params.bill_part && !params.debt_part;
  const saleResult = await client.query(
    `INSERT INTO pos_sales
       (store_id, staff_id, receipt_number, status, subtotal_cents, total_cents, note,
        customer_id, cart_discount_type, cart_discount_value, cart_discount_cents, client_uuid,
        fiscal_status, order_no, prep_status, served_at, exchange_refund_id,
        cash_rounding, rounding_cents, fiscal_chain_id, fiscal_register, age_confirmed)
     VALUES ($1, $2, $3, 'completed', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             $14::text, CASE WHEN $14::text = 'new' THEN NULL ELSE NOW() END, $15,
             $16, $17, $18, $19, $20)
     RETURNING *`,
    [
      params.storeId,
      params.staffId,
      receiptNumber,
      subtotal,
      total,
      params.note ?? null,
      params.customer_id ?? null,
      discountType,
      discountValue,
      cartDiscountCents,
      clientUuid,
      // Stamped INSIDE this transaction, never by a follow-up UPDATE: a crash
      // between COMMIT and the fiscalisation call must not leave a
      // fiscalisable sale looking like 'none', which no reconciler would ever
      // find. Silently un-fiscalised revenue is the worst outcome available.
      params.fiscal_status ?? 'none',
      orderNo,
      toBoard ? 'new' : 'served',
      // The refund this sale is the second half of (migration 064). Written
      // here, in the one INSERT, so an exchange never exists as two unlinked
      // documents even for the length of a follow-up UPDATE.
      params.exchange_refund_id ?? null,
      // The step only where there was cash to round: a card receipt was
      // never subject to the rule, whatever the till had switched on.
      paysCash ? roundingStep : 0,
      roundingCents,
      // The «чек післяплати» of a «під запис» line's ПРРО chain (079).
      params.debt_part?.chain_id ?? null,
      fiscalRegister,
      params.age_confirmed === true,
    ]
  );
  const sale = saleResult.rows[0];
  const saleId = Number(sale.id);

  // The website order this receipt closes (ІМ2): sold in the same
  // transaction, so it stops holding the goods the sale is about to move.
  if (params.online_order_id) {
    await onlineOrders.markOrderSoldTx(
      client,
      params.storeId,
      params.online_order_id,
      saleId,
      params.staffId,
      onlineAfterClose
    );
    if (onlinePaid) {
      await orderPayment.attachSaleTx(
        client,
        onlinePaid.id,
        saleId,
        params.offline_replay === true && !orderPayment.isThatCard(params.payments ?? [], onlinePaid)
          ? 'offline_sale_payment'
          : null
      );
    }
  }

  // A remote-kitchen order this receipt pays (РК2): its lines are matched to
  // the receipt's plain lines one by one — same dish, same quantity — and the
  // matched ones skip the cafe's shelf below. Locked here, so two tills
  // cannot both pay the same order.
  let remoteUnclaimed = params.remote_order_id
    ? await remoteKitchen.remoteLinesForSaleTx(
        client,
        params.storeId,
        params.remote_order_id,
        params.remote_quoted_minutes ?? null
      )
    : [];
  // Agreed by phone offline (РК5, §8): the kitchen's part becomes its order
  // now, and its lines are matched below exactly like a paid order's.
  let phoneOrderId: number | null = null;
  if (!params.remote_order_id && params.remote_phone) {
    const phone = await remoteKitchen.phoneOrderForSaleTx(
      client,
      { storeId: params.storeId, staffId: params.staffId },
      params.remote_phone,
      lineItems
        .filter((line) => !line.bill_item_id && !line.debt_item_id && !line.components)
        .map((line) => ({
          variantId: line.variant_id,
          quantity: line.quantity,
          modifiers: line.modifiers ?? [],
          note: line.note,
        }))
    );
    if (phone) {
      phoneOrderId = phone.orderId;
      remoteUnclaimed = phone.lines;
    }
  }
  // A dish the remote kitchen cooks is sold only with the kitchen's order
  // (РК5): rung as an ordinary cafe dish, no kitchen would ever hear of it —
  // a cashier the owner kept off «Віддалена кухня», a till older than the
  // module, a scan. Judged for what the till rings now; never for an offline
  // replay (the goods left hours ago: record, do not judge), a table's or a
  // debt's locked lines, a pre-order handed over, or a receipt the kitchen
  // agreed to by phone (its lines are the kitchen's order above; if that order
  // could not be written, the receipt still stands — the call was the yes).
  const kitchenDishes =
    !params.offline_replay &&
    !params.remote_phone &&
    !params.bill_part &&
    !params.debt_part &&
    !params.preorder_id &&
    !params.online_order_id
      ? await remoteKitchen.linkedCafeVariantsTx(
          client,
          params.storeId,
          lineItems.filter((line) => !line.bill_item_id && !line.debt_item_id).map((line) => line.variant_id)
        )
      : new Map<number, string>();

  for (const line of lineItems) {
    const itemResult = await client.query(
      `INSERT INTO pos_sale_items
         (sale_id, store_id, variant_id, product_name, variant_label, unit,
          quantity, unit_price_cents, line_total_cents,
          compare_at_unit_cents, line_discount_cents, note, bill_item_id, debt_item_id,
          price_per, weight_source, debt_prepaid_cents)
       VALUES ($1, $2, $3, $4, $5, $11, $6, $7, $8, $9, $10, $12, $13, $14, $15, $16, $17)
       RETURNING id`,
      [
        saleId,
        params.storeId,
        line.variant_id,
        line.product_name,
        line.variant_label,
        line.quantity,
        line.unit_price_cents,
        line.line_total_cents,
        line.compare_at_unit_cents,
        line.line_discount_cents,
        line.unit,
        line.note ?? '',
        line.bill_item_id ?? null,
        line.debt_item_id ?? null,
        // The basis the price was locked at and how the weight was taken
        // (075): a receipt from last year must not change meaning.
        line.price_per ?? 1,
        line.weight_source ?? null,
        line.debt_prepaid_cents ?? 0,
      ]
    );
    const saleItemId = Number(itemResult.rows[0].id);

    // The stamps (ДК4-Б): scanned at the till onto this line, or carried over
    // from the table's line this receipt pays.
    if (line.excise_labels?.length) {
      await claimExciseLabels(client, {
        storeId: params.storeId,
        labels: line.excise_labels,
        saleItemId,
        staffId: params.staffId,
      });
    }
    if (line.bill_item_id) {
      await moveBillLabelsToSale(client, params.storeId, line.bill_item_id, saleItemId);
    }

    // What the line chose, by name and delta: a group renamed next week
    // must not rewrite a printed receipt.
    for (const chosen of line.modifiers ?? []) {
      await client.query(
        `INSERT INTO pos_sale_item_modifiers
           (store_id, sale_item_id, modifier_id, group_name, name, price_delta_cents, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          params.storeId,
          saleItemId,
          chosen.modifier_id,
          chosen.group_name,
          chosen.name,
          chosen.price_delta_cents,
          chosen.sort_order,
        ]
      );
    }

    // A dish the remote kitchen cooks (РК2): it comes off the KITCHEN's shelf
    // when the order is paid just below, so the cafe moves nothing for it.
    // Matched by dish, count AND answers: a pizza with double cheese on the
    // receipt is not the plain one the kitchen was asked about.
    if (remoteUnclaimed.length > 0 && !line.bill_item_id && !line.debt_item_id && !line.components) {
      const lineModifiers = line.modifiers ?? [];
      const at = remoteUnclaimed.findIndex((remote) =>
        remoteKitchen.sameRemoteDish(remote, {
          variantId: line.variant_id,
          quantity: line.quantity,
          modifierIds: remoteKitchen.modifierIdsOf(lineModifiers),
        })
      );
      if (at >= 0) {
        const remote = remoteUnclaimed.splice(at, 1)[0];
        await remoteKitchen.claimRemoteLineTx(client, saleItemId, remote.id, lineModifiers);
        continue;
      }
    }
    const kitchenDish = !line.bill_item_id && !line.debt_item_id ? kitchenDishes.get(line.variant_id) : undefined;
    if (kitchenDish !== undefined) {
      throw new remoteKitchen.RemoteKitchenConflict(
        `«${kitchenDish}» готує віддалена кухня — спершу запитайте кухню («З кухні»)`
      );
    }

    // A line of a table bill: its round already took the stock, so moving it
    // again would write dinner off twice. What it took is copied across
    // verbatim, and the refund reverses the copy — never the recipe.
    if (line.bill_item_id) {
      await bills.attachPaidLine(client, {
        storeId: params.storeId,
        billItemId: line.bill_item_id,
        saleId,
        saleItemId,
      });
      continue;
    }

    // Goods paid off «під запис» (073): they left, with their stock, when
    // they were given. The same copy-across as a table's line.
    if (line.debt_item_id) {
      await debtLines.attachPaidDebtLine(client, {
        storeId: params.storeId,
        debtItemId: line.debt_item_id,
        saleId,
        saleItemId,
        quantity: line.quantity,
      });
      continue;
    }

    // Composite-aware: a derived composite (a bouquet assembled when it
    // sells) writes off its components and records what it took on this line,
    // so the refund below can give back exactly that.
    await consumeStockForSaleItem(client, {
      storeId: params.storeId,
      saleId,
      saleItemId,
      variantId: line.variant_id,
      quantity: line.quantity,
      staffId: params.staffId,
      components: line.components,
      extra: line.modifier_components,
      pour,
    });
  }
  // A bottle this sale would open without its stamp: every one named at once (Д4).
  await assertNoShortfall(client, pour);

  if (params.remote_order_id) {
    if (remoteUnclaimed.length > 0) {
      throw new remoteKitchen.RemoteKitchenConflict(
        'Кошик не збігається із замовленням кухні — оновіть замовлення або приберіть страву'
      );
    }
    await remoteKitchen.markPaidTx(
      client,
      { storeId: params.storeId, staffId: params.staffId },
      params.remote_order_id,
      saleId
    );
  }
  if (phoneOrderId != null && params.remote_phone) {
    await remoteKitchen.markPhonePaidTx(
      client,
      { storeId: params.storeId, staffId: params.staffId },
      phoneOrderId,
      saleId,
      params.remote_phone
    );
  }

  // Row 19 of the receipt (160): «Інтернет еквайринг» where the payment above is
  // the attempt's, put there by this function — never on the caller's word, and
  // never on an offline sale, whose paper already says what it says.
  const means = onlinePaid && params.offline_replay !== true ? orderPayment.ONLINE_PAYMENT_MEANS : null;
  for (const payment of params.payments) {
    await client.query(
      `INSERT INTO pos_payments (sale_id, store_id, method, amount_cents, provider_ref, means)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [saleId, params.storeId, payment.method, payment.amount_cents, payment.provider_ref ?? null, means]
    );
  }

  // The journal says the debt went down by what the goods came to — not by
  // the cash rounding, which is the till's business, not the customer's debt.
  if (params.debt_part) {
    await debtLines.recordPaymentEntry(client, {
      storeId: params.storeId,
      customerId: params.debt_part.customer_id,
      saleId,
      staffId: params.staffId,
      amountCents: total,
    });
  }

  return { saleId, receiptNumber, totalCents: total };
}

/**
 * A «внесок» toward a «під запис» line (078, G3_DEBTS.md §11), inside a
 * transaction the caller owns — after the receipt the same request rang, if
 * it rang one. Numbered from the store's receipt counter like any receipt,
 * so the till's «Чеки» list it in order.
 */
export async function recordDebtPrepaymentTx(
  client: DbClient,
  params: {
    storeId: number;
    staffId: number;
    customerId: number;
    lineId: number;
    amountCents: number;
    method: 'cash' | 'card';
    clientUuid: string;
    /** The store registers it through its provider's prepayment chain (079). */
    chain?: { provider: string } | null;
  }
): Promise<debtLines.RecordedPrepayment> {
  const receiptNumber = await nextReceiptNumber(client, params.storeId);
  return debtLines.recordPrepaymentTx(client, { ...params, receiptNumber });
}

/**
 * Project a refund as un-fiscalised.
 *
 * Used when fiscalisation failed before a ledger row existed — the refund is
 * then invisible to the retry cron and to `listAttentionDocs`, both of which
 * work off `pos_fiscal_receipts`, so the projection is the only place its state
 * can be recorded at all.
 */
export async function markRefundFiscalFailed(
  storeId: number,
  refundId: number
): Promise<void> {
  await pool.query(
    `UPDATE pos_refunds SET fiscal_status = 'failed' WHERE id = $1 AND store_id = $2`,
    [refundId, storeId]
  );
}

/** The kitchen columns of a `pos_sales` row (migration 049), as the wire reports them. */
function kitchenFields(sale: Record<string, unknown>): {
  prep_status: PrepStatus;
  ready_at: string | null;
  served_at: string | null;
} {
  const raw = sale.prep_status;
  return {
    prep_status: raw === 'new' || raw === 'ready' ? raw : 'served',
    ready_at: sale.ready_at ? new Date(sale.ready_at as string).toISOString() : null,
    served_at: sale.served_at ? new Date(sale.served_at as string).toISOString() : null,
  };
}

export async function getSale(storeId: number, saleId: number) {
  const saleResult = await pool.query(
    `SELECT s.*, st.display_name AS staff_name,
            c.name AS customer_name, c.phone AS customer_phone
     FROM pos_sales s
     JOIN pos_staff st ON st.id = s.staff_id
     LEFT JOIN pos_customers c ON c.id = s.customer_id
     WHERE s.id = $1 AND s.store_id = $2`,
    [saleId, storeId]
  );
  if (saleResult.rows.length === 0) return null;
  const sale = saleResult.rows[0];

  // With the product's excise flag (ДК4): the receipt adds the excise letter
  // to an excise line's, and beer — excise without a stamp — says so only here.
  const items = await pool.query(
    `SELECT si.*, p.fiscal_excise
       FROM pos_sale_items si
       LEFT JOIN pos_variants v ON v.id = si.variant_id
       LEFT JOIN pos_products p ON p.id = v.product_id
      WHERE si.sale_id = $1
      ORDER BY si.id`,
    [saleId]
  );
  // The stamps each line sold with (ДК4-Б): those it still holds, and those a
  // return gave back — the till prints the first and offers them to a return.
  const stampRows = await pool.query(
    `SELECT l.sale_item_id, l.label, l.refund_id IS NOT NULL AS returned
       FROM pos_excise_labels l
       JOIN pos_sale_items si ON si.id = l.sale_item_id
      WHERE si.sale_id = $1 AND (l.released_at IS NULL OR l.refund_id IS NOT NULL)
      ORDER BY l.id`,
    [saleId]
  );
  const stampsByItem = new Map<number, { held: string[]; returned: string[] }>();
  for (const row of stampRows.rows) {
    const id = Number(row.sale_item_id);
    const entry = stampsByItem.get(id) ?? { held: [], returned: [] };
    (row.returned ? entry.returned : entry.held).push(String(row.label));
    stampsByItem.set(id, entry);
  }
  // The stamps of the bar's bottles this sale's pours opened (ДК5): printed
  // under the line like a whole bottle's, never offered for a return to pick
  // (`excise_labels` is that list), and whether the line pours at all — such
  // a line is excise goods (Д20).
  const bottleFacts = await pourFactsOfSale(pool, storeId, saleId);
  // What each line actually took off the shelf. Present only for composites —
  // and for a bouquet assembled at the counter this is the ONLY place its
  // recipe exists, so the receipt and the refund screen read it from here.
  const components = await pool.query(
    `SELECT c.sale_item_id, c.component_variant_id, c.quantity_per_unit,
            p.name AS product_name, v.label, v.unit
     FROM pos_sale_item_components c
     JOIN pos_sale_items i ON i.id = c.sale_item_id
     JOIN pos_variants v ON v.id = c.component_variant_id
     JOIN pos_products p ON p.id = v.product_id
     WHERE i.sale_id = $1
     ORDER BY c.sale_item_id, c.sort_order, c.id`,
    [saleId]
  );
  const componentsByItem = new Map<number, Array<Record<string, unknown>>>();
  for (const row of components.rows) {
    const itemId = Number(row.sale_item_id);
    const list = componentsByItem.get(itemId) ?? [];
    list.push({
      component_variant_id: Number(row.component_variant_id),
      quantity_per_unit: Number(row.quantity_per_unit),
      product_name: row.product_name,
      label: row.label ?? '',
      unit: row.unit ?? '',
    });
    componentsByItem.set(itemId, list);
  }
  // What each line chose, as it was named at the time (migration 046).
  const chosen = await pool.query(
    `SELECT m.sale_item_id, m.modifier_id, m.group_name, m.name, m.price_delta_cents
     FROM pos_sale_item_modifiers m
     JOIN pos_sale_items i ON i.id = m.sale_item_id
     WHERE i.sale_id = $1
     ORDER BY m.sale_item_id, m.sort_order, m.id`,
    [saleId]
  );
  const modifiersByItem = new Map<number, Array<Record<string, unknown>>>();
  for (const row of chosen.rows) {
    const itemId = Number(row.sale_item_id);
    const list = modifiersByItem.get(itemId) ?? [];
    list.push({
      modifier_id: row.modifier_id == null ? null : Number(row.modifier_id),
      group_name: row.group_name,
      name: row.name,
      price_delta_cents: Number(row.price_delta_cents),
    });
    modifiersByItem.set(itemId, list);
  }

  const payments = await pool.query(
    `SELECT * FROM pos_payments WHERE sale_id = $1 ORDER BY id`,
    [saleId]
  );
  const refunds = await pool.query(
    `SELECT r.*, st.display_name AS staff_name,
            d.doc_number AS writeoff_doc_number,
            xs.id AS exchange_sale_id, xs.receipt_number AS exchange_sale_number,
            xs.status AS exchange_sale_status
     FROM pos_refunds r
     JOIN pos_staff st ON st.id = r.staff_id
     LEFT JOIN pos_stock_documents d ON d.id = r.writeoff_document_id
     -- The sale half of an exchange this refund opened (migration 064); a
     -- voided one freed the slot and is not the exchange any more.
     LEFT JOIN pos_sales xs ON xs.exchange_refund_id = r.id AND xs.status <> 'voided'
     WHERE r.sale_id = $1
     ORDER BY r.id`,
    [saleId]
  );
  const refundIds = refunds.rows.map((row) => Number(row.id));
  // The refund's own lines and its own fiscal document: the act of issuing
  // money names the goods, and a receipt card re-opened a week later must be
  // able to say whether the return receipt was registered.
  const refundItems = refundIds.length
    ? await pool.query(
        `SELECT * FROM pos_refund_items WHERE refund_id = ANY($1::bigint[]) ORDER BY id`,
        [refundIds]
      )
    : { rows: [] as Record<string, unknown>[] };
  const refundItemsByRefund = new Map<
    number,
    Array<{
      sale_item_id: number;
      variant_id: number;
      quantity: number;
      unit_price_cents: number;
      line_total_cents: number;
    }>
  >();
  for (const row of refundItems.rows) {
    const refundId = Number(row.refund_id);
    const list = refundItemsByRefund.get(refundId) ?? [];
    list.push({
      sale_item_id: Number(row.sale_item_id),
      variant_id: Number(row.variant_id),
      quantity: Number(row.quantity),
      unit_price_cents: Number(row.unit_price_cents),
      line_total_cents: Number(row.line_total_cents),
    });
    refundItemsByRefund.set(refundId, list);
  }
  const refundFiscalRows = refundIds.length
    ? await pool.query(
        `SELECT refund_id, fiscal_code, fiscal_date, tax_url, qr_payload, receipt_text, vat_cents,
                tax_rows, status, mode, control_number, error_code, error_message
         FROM pos_fiscal_receipts
         WHERE refund_id = ANY($1::bigint[]) AND doc_type = 'refund'`,
        [refundIds]
      )
    : { rows: [] as Record<string, unknown>[] };
  const refundFiscalByRefund = new Map(
    refundFiscalRows.rows.map((row) => [Number(row.refund_id), row])
  );
  // The other half, when THIS sale is the sale of an exchange: the refund it
  // completes and the receipt the goods came back from.
  const exchangeOf = sale.exchange_refund_id
    ? await pool.query(
        `SELECT r.id AS refund_id, r.refund_number, r.total_cents,
                os.id AS sale_id, os.receipt_number
         FROM pos_refunds r
         JOIN pos_sales os ON os.id = r.sale_id
         WHERE r.id = $1 AND r.store_id = $2`,
        [sale.exchange_refund_id, storeId]
      )
    : { rows: [] as Record<string, unknown>[] };

  // The ПРРО result, when this store fiscalises. Plain fields on the sale, not
  // a separate lookup for the client: the ESC/POS ticket is rendered in Rust
  // and the offline receipt mirror is host-owned, so neither could ever reach a
  // module-provided renderer. See TechDocs/prro/POS_FISCAL_PRRO.md §1.
  const fiscalRow = await pool.query(
    `SELECT fiscal_code, fiscal_date, tax_url, qr_payload, receipt_text, vat_cents,
            tax_rows, status, mode, control_number, error_code, error_message
     FROM pos_fiscal_receipts
     WHERE sale_id = $1 AND doc_type = 'sale'`,
    [saleId]
  );
  const fiscal = fiscalRow.rows[0] ?? null;

  // A «внесок» (078): which «під запис» line the money went to.
  const debtPrepayment = sale.debt_prepay_item_id
    ? await pool.query(
        `SELECT id, product_name, variant_label FROM pos_debt_items WHERE id = $1 AND store_id = $2`,
        [sale.debt_prepay_item_id, storeId]
      )
    : null;
  const prepaidLine = debtPrepayment?.rows[0];

  return {
    id: Number(sale.id),
    store_id: Number(sale.store_id),
    staff_id: Number(sale.staff_id),
    staff_name: sale.staff_name,
    customer_id: sale.customer_id == null ? null : Number(sale.customer_id),
    customer_name: sale.customer_name ?? null,
    customer_phone: sale.customer_phone ?? null,
    receipt_number: sale.receipt_number,
    order_no: sale.order_no == null ? null : Number(sale.order_no),
    client_uuid: sale.client_uuid ?? null,
    status: sale.status,
    ...kitchenFields(sale),
    subtotal_cents: Number(sale.subtotal_cents),
    total_cents: Number(sale.total_cents),
    cart_discount_type: sale.cart_discount_type ?? null,
    cart_discount_value:
      sale.cart_discount_value == null ? null : Number(sale.cart_discount_value),
    cart_discount_cents: Number(sale.cart_discount_cents ?? 0),
    // Cash rounding (migration 071): the customer paid `total_cents +
    // rounding_cents`; `cash_rounding` is the step, 0 when nothing was rounded.
    cash_rounding: Number(sale.cash_rounding ?? 0),
    rounding_cents: Number(sale.rounding_cents ?? 0),
    refunded_cents: Number(sale.refunded_cents),
    note: sale.note,
    created_at: sale.created_at,
    voided_at: sale.voided_at,
    fiscal_status: sale.fiscal_status ?? 'none',
    fiscal: fiscalViewFromRow(fiscal),
    // The register the sale went through (migration 089, track ДК): its
    // receipt — reprinted, refunded, printed on the bar's printer — carries
    // that register's ФОП. Listed by hand like every field here; without it
    // a register-2 receipt printed register 1's requisites.
    fiscal_register: Number(sale.fiscal_register ?? 1),
    // The cashier confirmed the buyer is 18 or older (migration 102).
    age_confirmed: sale.age_confirmed === true,
    // Set on the sale half of an exchange (migration 064).
    exchange_of: exchangeOf.rows[0]
      ? {
          refund_id: Number(exchangeOf.rows[0].refund_id),
          refund_number: (exchangeOf.rows[0].refund_number as string | null) ?? null,
          refund_total_cents: Number(exchangeOf.rows[0].total_cents),
          sale_id: Number(exchangeOf.rows[0].sale_id),
          receipt_number: String(exchangeOf.rows[0].receipt_number),
        }
      : null,
    // A receipt that pays off goods taken «під запис» (migration 073): the
    // goods left earlier, so its lines moved no stock of their own. A
    // «внесок» (078) is one too, with no lines at all — money toward one.
    repays_debt: items.rows.some((row) => row.debt_item_id != null) || sale.debt_prepay_item_id != null,
    // A document of a «під запис» line's ПРРО prepayment chain (079): the
    // number the provider prints in the receipt's header and footer.
    fiscal_chain_id: (sale.fiscal_chain_id as string | null) ?? null,
    debt_prepayment: prepaidLine
      ? {
          line_id: Number(prepaidLine.id),
          product_name: String(prepaidLine.product_name ?? ''),
          variant_label: String(prepaidLine.variant_label ?? ''),
          amount_cents: Number(sale.total_cents),
        }
      : null,
    items: items.rows.map((row) => ({
      id: Number(row.id),
      variant_id: Number(row.variant_id),
      product_name: row.product_name,
      variant_label: row.variant_label,
      unit: row.unit ?? '',
      quantity: Number(row.quantity),
      unit_price_cents: Number(row.unit_price_cents),
      compare_at_unit_cents:
        row.compare_at_unit_cents == null ? null : Number(row.compare_at_unit_cents),
      line_discount_cents: Number(row.line_discount_cents ?? 0),
      line_total_cents: Number(row.line_total_cents),
      refunded_quantity: Number(row.refunded_quantity),
      // 1000 for a weighed line: `quantity` in g/ml, `unit_price_cents` per
      // kg/l, and how the weight was taken (migration 075).
      price_per: Number(row.price_per ?? 1),
      weight_source: (row.weight_source as WeightSource | null) ?? null,
      components: componentsByItem.get(Number(row.id)) ?? [],
      modifiers: modifiersByItem.get(Number(row.id)) ?? [],
      note: typeof row.note === 'string' ? row.note : '',
      // Paid toward this «під запис» line earlier as «внески» (078): part of
      // the goods' price that is not in this receipt's sum.
      debt_prepaid_cents: Number(row.debt_prepaid_cents ?? 0),
      // A dish a remote kitchen cooks (117): it is the KITCHEN's to make and
      // print, so the cafe's own kitchen ticket leaves it out.
      ...(row.remote_order_item_id != null ? { remote_order_item_id: Number(row.remote_order_item_id) } : {}),
      ...(row.fiscal_excise || bottleFacts.has(Number(row.id)) ? { excise: true } : {}),
      ...(bottleFacts.get(Number(row.id))?.labels.length
        ? { bottle_labels: bottleFacts.get(Number(row.id))!.labels }
        : {}),
      ...(stampsByItem.has(Number(row.id))
        ? {
            excise_labels: stampsByItem.get(Number(row.id))!.held,
            excise_labels_returned: stampsByItem.get(Number(row.id))!.returned,
          }
        : {}),
    })),
    payments: payments.rows.map((row) => ({
      id: Number(row.id),
      method: row.method,
      amount_cents: Number(row.amount_cents),
      confirmed_at: row.confirmed_at ? new Date(row.confirmed_at).toISOString() : null,
      // Only where the method does not say it (160): the ПРРО document and the paper read it.
      ...(row.means ? { means: row.means as string } : {}),
    })),
    refunds: refunds.rows.map((row) => ({
      id: Number(row.id),
      refund_number: row.refund_number ?? null,
      client_uuid: row.client_uuid ?? null,
      method: row.method ?? null,
      total_cents: Number(row.total_cents),
      cash_rounding: Number(row.cash_rounding ?? 0),
      rounding_cents: Number(row.rounding_cents ?? 0),
      reason: row.reason,
      reason_code: (row.reason_code as RefundReasonCode | null) ?? null,
      buyer_name: (row.buyer_name as string | null) ?? null,
      buyer_document: (row.buyer_document as string | null) ?? null,
      writeoff_doc_number: (row.writeoff_doc_number as string | null) ?? null,
      fiscal_status: (row.fiscal_status as string | null) ?? 'none',
      fiscal: fiscalViewFromRow(refundFiscalByRefund.get(Number(row.id)) ?? null),
      exchange_sale: row.exchange_sale_id
        ? {
            id: Number(row.exchange_sale_id),
            receipt_number: String(row.exchange_sale_number),
            status: String(row.exchange_sale_status),
          }
        : null,
      items: refundItemsByRefund.get(Number(row.id)) ?? [],
      staff_name: row.staff_name,
      created_at: row.created_at,
    })),
  };
}

/**
 * A `pos_fiscal_receipts` row as the till reads it — on the sale and, since
 * migration 064, on each refund too.
 *
 * `mode` and `control_number` matter to the till, not just to the ledger: an
 * offline-stamped receipt already carries a real tax-office number, and the
 * paper it prints is a different document from an online one (see
 * TechDocs/prro/POS_FISCAL_OFFLINE.md §4). Without them a re-opened sale looks like
 * an ordinary `pending` one.
 */
function fiscalViewFromRow(fiscal: Record<string, unknown> | null) {
  if (!fiscal) return null;
  return {
    status: fiscal.status as string,
    // Three values since contract v2 — collapsing `provider_offline` into
    // `online` would have a re-read sale print «ОНЛАЙН» on a receipt the
    // checkout answer called offline.
    mode:
      fiscal.mode === 'offline' || fiscal.mode === 'provider_offline'
        ? (fiscal.mode as 'offline' | 'provider_offline')
        : ('online' as const),
    control_number: (fiscal.control_number as string | null) ?? null,
    fiscal_code: (fiscal.fiscal_code as string | null) ?? null,
    fiscal_date: fiscal.fiscal_date
      ? new Date(fiscal.fiscal_date as string | Date).toISOString()
      : null,
    tax_url: (fiscal.tax_url as string | null) ?? null,
    qr_payload: (fiscal.qr_payload as string | null) ?? null,
    receipt_text: (fiscal.receipt_text as string | null) ?? null,
    // What the provider registered as VAT (Cashalot); the till prints it over
    // its own arithmetic. Null where the adapter computes none (Checkbox).
    vat_cents: fiscal.vat_cents === null || fiscal.vat_cents === undefined ? null : Number(fiscal.vat_cents),
    // Every tax row registered — VAT and the retail excise (ДК4); null for a
    // document from before, and for a provider that reports none.
    tax_rows: Array.isArray(fiscal.tax_rows) ? (fiscal.tax_rows as FiscalTaxLine[]) : null,
    error_code: (fiscal.error_code as string | null) ?? null,
    error_message: (fiscal.error_message as string | null) ?? null,
  };
}

export interface ListSalesOptions {
  /** Page size, 1..200; default 50. */
  limit?: number;
  /** Rows to skip — «Показати ще» on the receipts screens. */
  offset?: number;
  /** Store-local `YYYY-MM-DD`, inclusive on both ends; `timezone` says whose day. */
  from?: string;
  to?: string;
  timezone?: string;
  /** What the cashier typed or scanned — see `saleSearchConditions`. */
  q?: string;
}

/** The longest search phrase worth sending to the database. */
export const SALE_SEARCH_MAX = 80;

/** `%` and `_` typed by a human are characters, not wildcards. */
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * The receipt search (clothing R3). One box on the till and in the owner's
 * «Продажі» takes whatever is at hand about a sale:
 *
 *   * a receipt number — whole («R-00042») or just its digits («42», which
 *     is the TAIL of the number, so «2» does not drag in R-00012 and R-00020);
 *   * a café's daily order number;
 *   * a product's barcode (a scan lands here too), article or name, or a
 *     variant's caption — the sale carries the name and caption it was rung
 *     with, the barcode/article come from the variant;
 *   * the customer's name or phone (digits typed match the phone's digits,
 *     so «067» finds «+38 (067) …»);
 *   * the fiscal number ПРРО gave the receipt.
 *
 * Returns the SQL fragment and pushes its parameters; empty when there is
 * nothing to search for.
 */
function saleSearchConditions(q: string, params: unknown[]): string | null {
  const needle = q.trim().slice(0, SALE_SEARCH_MAX);
  if (!needle) return null;
  const or: string[] = [];
  params.push(`%${escapeLike(needle)}%`);
  const like = `$${params.length}`;
  params.push(needle);
  const exact = `$${params.length}`;

  const digits = /^\d+$/.test(needle);
  if (digits) {
    params.push(`-0*${needle}$`);
    or.push(`s.receipt_number ~ $${params.length}`);
    if (needle.length <= 9) {
      params.push(Number(needle));
      or.push(`s.order_no = $${params.length}`);
    }
  } else {
    or.push(`s.receipt_number ILIKE ${like} ESCAPE '\\'`);
    or.push(`c.name ILIKE ${like} ESCAPE '\\'`);
  }
  // A phone is matched on its digits, however either side was typed («+38
  // (067) 123-45-67» finds «380671234567») — but only from four digits up:
  // «2» is a receipt number's tail, and every phone in the shop contains a 2.
  const phoneDigits = /^[\d+\-() ]+$/.test(needle) ? needle.replace(/\D/g, '') : '';
  if (phoneDigits.length >= 4) {
    params.push(`%${phoneDigits}%`);
    or.push(`regexp_replace(COALESCE(c.phone, ''), '\\D', '', 'g') LIKE $${params.length}`);
  }
  or.push(`EXISTS (
    SELECT 1 FROM pos_sale_items si
    LEFT JOIN pos_variants v ON v.id = si.variant_id
    WHERE si.sale_id = s.id
      AND (si.product_name ILIKE ${like} ESCAPE '\\'
        OR si.variant_label ILIKE ${like} ESCAPE '\\'
        OR v.sku ILIKE ${like} ESCAPE '\\'
        OR v.barcode = ${exact})
  )`);
  or.push(`EXISTS (
    SELECT 1 FROM pos_fiscal_receipts fr
    WHERE fr.sale_id = s.id AND fr.doc_type = 'sale'
      AND (fr.fiscal_code = ${exact} OR fr.provider_doc_id = ${exact})
  )`);
  return `(${or.join(' OR ')})`;
}

export async function listSales(storeId: number, opts: ListSalesOptions = {}) {
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 200));
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const timezone = opts.timezone ?? 'Europe/Kyiv';
  const params: unknown[] = [storeId];
  const conditions = ['s.store_id = $1'];

  // Store-local days, like the analytics window: a receipt rung at 00:30 in
  // Kyiv belongs to that day, whatever UTC says.
  if (opts.from) {
    params.push(opts.from, timezone);
    conditions.push(
      `s.created_at >= ($${params.length - 1}::date)::timestamp AT TIME ZONE $${params.length}`
    );
  }
  if (opts.to) {
    params.push(opts.to, timezone);
    conditions.push(
      `s.created_at < (($${params.length - 1}::date + INTERVAL '1 day'))::timestamp AT TIME ZONE $${params.length}`
    );
  }
  if (opts.q) {
    const search = saleSearchConditions(opts.q, params);
    if (search) conditions.push(search);
  }

  params.push(limit, offset);
  const result = await pool.query(
    `SELECT s.*, st.display_name AS staff_name, c.name AS customer_name,
            EXISTS (
              SELECT 1 FROM pos_payments p
              WHERE p.sale_id = s.id AND p.method = 'qr' AND p.confirmed_at IS NULL
            ) AS qr_pending,
            -- Exchange badges (migration 064): the receipt this sale swapped
            -- goods from, and the receipt a refund of this sale became.
            (SELECT os.receipt_number
             FROM pos_refunds xr JOIN pos_sales os ON os.id = xr.sale_id
             WHERE xr.id = s.exchange_refund_id) AS exchange_of_receipt_number,
            (SELECT xs.receipt_number
             FROM pos_sales xs JOIN pos_refunds r2 ON r2.id = xs.exchange_refund_id
             WHERE r2.sale_id = s.id AND xs.status <> 'voided'
             ORDER BY xs.id DESC LIMIT 1) AS exchange_sale_number
     FROM pos_sales s
     JOIN pos_staff st ON st.id = s.staff_id
     LEFT JOIN pos_customers c ON c.id = s.customer_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY s.created_at DESC, s.id DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return result.rows.map((sale) => ({
    id: Number(sale.id),
    receipt_number: sale.receipt_number,
    order_no: sale.order_no == null ? null : Number(sale.order_no),
    client_uuid: sale.client_uuid ?? null,
    status: sale.status,
    ...kitchenFields(sale),
    total_cents: Number(sale.total_cents),
    rounding_cents: Number(sale.rounding_cents ?? 0),
    refunded_cents: Number(sale.refunded_cents),
    staff_name: sale.staff_name,
    customer_name: sale.customer_name ?? null,
    created_at: sale.created_at,
    qr_pending: Boolean(sale.qr_pending),
    // Projection, not a join: 99% of rows belong to stores that do not
    // fiscalise, and the receipts list stays a zero-join query for them.
    fiscal_status: sale.fiscal_status ?? 'none',
    exchange_of_receipt_number: (sale.exchange_of_receipt_number as string | null) ?? null,
    exchange_sale_number: (sale.exchange_sale_number as string | null) ?? null,
    // A «внесок» toward goods taken «під запис» (078): no goods lines, so the
    // receipts list says what it is rather than show an empty receipt.
    debt_prepayment: sale.debt_prepay_item_id != null,
  }));
}

/**
 * Discards a receipt outright, returning every line to stock.
 *
 * Reserved for the pre-fiscalisation case: once ПРРО is wired up a receipt the
 * tax service has seen can no longer be cancelled, only refunded, so the UI
 * goes through `refundSale` instead. Kept because that "not fiscalised yet"
 * path is exactly what fiscalisation will need.
 */
export async function voidSale(params: {
  storeId: number;
  saleId: number;
  staffId: number;
}) {
  const client = await pool.connect();
  let alreadyVoided = false;
  try {
    await client.query('BEGIN');

    const saleResult = await client.query(
      `SELECT * FROM pos_sales WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [params.saleId, params.storeId]
    );
    if (saleResult.rows.length === 0) throw new Error('Sale not found');
    const sale = saleResult.rows[0];

    // Idempotent by design: the offline cashier queues voids in its outbox and
    // may replay the same request after a network blip. Re-voiding is a no-op
    // that returns the sale, not an error — mirrors completeSale/client_uuid.
    if (sale.status === 'voided') {
      await client.query('ROLLBACK');
      alreadyVoided = true;
      return getSale(params.storeId, params.saleId);
    }
    if (sale.status !== 'completed') {
      throw new Error('Only completed sales can be voided');
    }
    if (Number(sale.refunded_cents) > 0) {
      throw new Error('Cannot void a sale with refunds');
    }

    // A receipt that paid a remote-kitchen order (РК2) paid nothing after all:
    // an order still in the kitchen is cancelled there, its stock goes back.
    await remoteKitchen.onCafeSaleVoidedTx(
      client,
      { storeId: params.storeId, staffId: params.staffId },
      params.saleId
    );
    // A website order this receipt closed is unsold again (ІМ2) and holds
    // its goods as an order of its status does.
    // A card payment from the website this receipt took is free again (ОП2-В):
    // the next sale of the order takes it, never the buyer's money twice.
    await orderPayment.detachVoidedSaleTx(client, params.storeId, params.saleId);
    await onlineOrders.onSaleVoidedTx(client, params.storeId, params.saleId, params.staffId);

    // A receipt for goods whose stock moved EARLIER — a table bill's part
    // (the round took it) or a repayment of goods taken «під запис» (the
    // handover took it) — is undone by giving its lines back, never its stock:
    // the dish was cooked and eaten, the bread is in the customer's kitchen.
    // Crediting it back would invent goods, and the lines would stay «paid»
    // by a dead receipt. This is the path ПРРО's refusal takes too (`abortSale`).
    if (await releasePartLines(client, params)) {
      await client.query(
        `UPDATE pos_sales SET status = 'voided', voided_at = NOW() WHERE id = $1`,
        [params.saleId]
      );
      await client.query('COMMIT');
      return getSale(params.storeId, params.saleId);
    }

    const items = await client.query(
      `SELECT * FROM pos_sale_items WHERE sale_id = $1 FOR UPDATE`,
      [params.saleId]
    );

    for (const item of items.rows) {
      // A remote-kitchen dish (РК2) took nothing off this store's shelf; what
      // the kitchen took comes back only if its order is cancelled there.
      if (item.remote_order_item_id != null) continue;
      await returnStockForSaleItem(client, {
        storeId: params.storeId,
        saleItemId: Number(item.id),
        variantId: Number(item.variant_id),
        quantity: Number(item.quantity),
        reason: 'void',
        staffId: params.staffId,
        referenceType: 'sale',
        referenceId: params.saleId,
      });
    }

    await client.query(
      `UPDATE pos_sales
       SET status = 'voided', voided_at = NOW()
       WHERE id = $1`,
      [params.saleId]
    );
    // Nor did it pour (ДК5): its millilitres go back into the bottles still
    // open, and a stamp it carried goes to the next pour.
    await undoSalePours(client, params.storeId, params.saleId);
    // A voided receipt sold nothing: its bottles' stamps may sell again (ДК4-Б).
    await client.query(
      `UPDATE pos_excise_labels SET released_at = NOW()
        WHERE sale_item_id IN (SELECT id FROM pos_sale_items WHERE sale_id = $1) AND released_at IS NULL`,
      [params.saleId]
    );

    await client.query('COMMIT');
    return getSale(params.storeId, params.saleId);
  } catch (error) {
    if (!alreadyVoided) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Give a receipt's lines back to whatever they paid, if they paid a table bill
 * or a «під запис» debt. True when they did — the caller then voids the sale
 * without touching stock (see `voidSale`).
 *
 * The lines' own snapshots of what they took off the shelf stay where they are,
 * and so does the receipt's copy: that row belongs to a voided receipt now, and
 * its link is history.
 */
async function releasePartLines(
  client: DbClient,
  params: { storeId: number; saleId: number; staffId: number }
): Promise<boolean> {
  const kind = await client.query(
    `SELECT bool_or(bill_item_id IS NOT NULL) AS bill, bool_or(debt_item_id IS NOT NULL) AS debt
       FROM pos_sale_items WHERE sale_id = $1`,
    [params.saleId]
  );
  // A «внесок» (078) has no lines of its own — only the sale row says what it paid.
  const prepay = await client.query(
    `SELECT 1 FROM pos_sales WHERE id = $1 AND debt_prepay_item_id IS NOT NULL`,
    [params.saleId]
  );
  const bill = kind.rows[0]?.bill === true;
  const debt = kind.rows[0]?.debt === true || prepay.rows.length > 0;
  if (bill) {
    // Plates go back to a bill only while it is open. A closed bill has freed
    // its table — there may be a new one on it — so plates handed back to it
    // could never be paid, and the money is better given back as a refund.
    // ПРРО's refusal never meets this: it undoes a part while the bill is
    // still being paid, and the bill closes only after every part went through.
    const closed = await client.query(
      `SELECT 1 FROM pos_bill_items i JOIN pos_bills b ON b.id = i.bill_id
        WHERE i.store_id = $1 AND i.sale_id = $2 AND b.status <> 'open' LIMIT 1`,
      [params.storeId, params.saleId]
    );
    if (closed.rows.length > 0) {
      throw new Error('Рахунок столу вже закрито — цей чек можна лише повернути');
    }
    await bills.releasePaidLines(client, { storeId: params.storeId, saleId: params.saleId });
    // And what they poured is the bill's again (ДК5-Б).
    await detachPoursFromSale(client, params.storeId, params.saleId);
    // The bottles are owed for again on the bill: their stamps stay with its lines (ДК4-Б).
    await client.query(
      `UPDATE pos_excise_labels SET sale_item_id = NULL
        WHERE sale_item_id IN (SELECT id FROM pos_sale_items WHERE sale_id = $1)
          AND bill_item_id IS NOT NULL AND released_at IS NULL`,
      [params.saleId]
    );
  }
  if (debt) await debtLines.releaseDebtLinesForSale(client, params);
  return bill || debt;
}

const REFUND_METHODS: RefundMethod[] = ['cash', 'card', 'qr'];

export const REFUND_REASON_CODES: readonly RefundReasonCode[] = [
  'size',
  'color',
  'style',
  'defect',
  'other',
];

/** How a payment method reads on a receipt, in the instrumental. */
const PAID_BY: Record<RefundMethod, string> = {
  cash: 'готівкою',
  card: 'карткою',
  qr: 'за QR-кодом',
};
/** …and how the money goes back the same way. */
const RETURNED_BY: Record<RefundMethod, string> = {
  cash: 'теж готівкою',
  card: 'теж на картку',
  qr: 'теж безготівково',
};

const BUYER_NAME_MAX = 120;
const BUYER_DOCUMENT_MAX = 200;

export async function getRefundByClientUuid(storeId: number, clientUuid: string) {
  const result = await pool.query(
    `SELECT sale_id FROM pos_refunds WHERE store_id = $1 AND client_uuid = $2`,
    [storeId, clientUuid]
  );
  if (result.rows.length === 0) return null;
  return getSale(storeId, Number(result.rows[0].sale_id));
}

/** The refund row itself, by its idempotency key — what a replay has to fiscalise. */
export async function getRefundRowByClientUuid(
  storeId: number,
  clientUuid: string
): Promise<{ id: number; sale_id: number; fiscal_status: string; client_uuid: string } | null> {
  const result = await pool.query(
    `SELECT id, sale_id, fiscal_status, client_uuid
     FROM pos_refunds WHERE store_id = $1 AND client_uuid = $2`,
    [storeId, clientUuid]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    sale_id: Number(row.sale_id),
    fiscal_status: String(row.fiscal_status ?? 'none'),
    client_uuid: String(row.client_uuid),
  };
}

export interface RefundSaleParams {
  storeId: number;
  saleId: number;
  staffId: number;
  items: RefundItemInput[];
  /** Free text — the cashier's comment, kept beside the code. */
  reason?: string | null;
  method?: RefundMethod | null;
  client_uuid?: string | null;
  /** `'pending'` when the caller is about to fiscalise this refund. */
  fiscal_status?: 'none' | 'pending';
  /** Why the goods came back (migration 064); `defect` writes them off. */
  reason_code?: RefundReasonCode | null;
  /** For the «Акт про видачу коштів» — optional, the buyer may decline. */
  buyer_name?: string | null;
  buyer_document?: string | null;
  /**
   * The cash-rounding step for money handed back in cash (НБУ № 25, пп. 4 and
   * 4-1 round «загальних сум розрахунків в акті про видачу коштів» as well).
   * Same contract as `CompleteSaleParams.cash_rounding`; ignored unless the
   * refund goes back in cash.
   */
  cash_rounding?: unknown;
  /**
   * The receipt that closed a «під запис» line through its ПРРО prepayment
   * chain, refunded with every «внесок» of that chain (G3_DEBTS.md §11,
   * 2-Б): its line, paid partly by «внески», may come back — whole only.
   */
  chain_return?: boolean;
}

export interface RefundSaleTxResult {
  refundId: number;
  refundNumber: string;
  /** What the goods came to — the fiscal lines sum to it. */
  totalCents: number;
  /** Signed; the cash handed back is `totalCents + roundingCents`. */
  roundingCents: number;
  /** The step it was rounded by (0 when it was not). */
  cashRounding: number;
  method: RefundMethod | null;
  /** The original sale's customer, so an exchange can keep them by default. */
  saleCustomerId: number | null;
  receiptNumber: string;
  lines: Array<{ sale_item_id: number; quantity: number; amount_cents: number }>;
  writeoffDocumentId: number | null;
}

export async function refundSale(params: RefundSaleParams) {
  if (!params.items?.length) throw new Error('Refund items required');

  const clientUuid = params.client_uuid?.trim() || null;
  if (clientUuid) {
    const existing = await getRefundByClientUuid(params.storeId, clientUuid);
    if (existing) return existing;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await refundSaleTx(client, params);
    await client.query('COMMIT');
    return getSale(params.storeId, params.saleId);
  } catch (error) {
    await client.query('ROLLBACK');
    // Two tills replaying the same refund can collide on the client_uuid index.
    const unique =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code: string }).code === '23505';
    if (unique && clientUuid) {
      const existing = await getRefundByClientUuid(params.storeId, clientUuid);
      if (existing) return existing;
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The method the money goes back by, checked against how the sale was paid.
 *
 * The tax office's line (and the acquirer's): what was paid by card is
 * returned to the card, what was paid in cash is returned in cash. A sale paid
 * two ways may be refunded by either of them; a sale with no payment rows
 * (seeded data) keeps the old anything-goes behaviour.
 */
function resolveRefundMethod(
  requested: RefundMethod | null,
  paid: RefundMethod[]
): RefundMethod | null {
  if (requested && !REFUND_METHODS.includes(requested)) {
    throw new Error('Invalid refund method');
  }
  if (paid.length === 0) return requested;
  if (requested == null) {
    if (paid.length === 1) return paid[0];
    throw new Error('Оберіть спосіб повернення');
  }
  if (paid.includes(requested)) return requested;
  if (paid.length === 1) {
    throw new Error(`Чек оплачено ${PAID_BY[paid[0]]} — повернення ${RETURNED_BY[paid[0]]}`);
  }
  throw new Error(
    `Чек оплачено ${paid.map((m) => PAID_BY[m]).join(' та ')} — оберіть один із цих способів`
  );
}

function cleanBuyerField(value: string | null | undefined, max: number, what: string): string | null {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length > max) throw new Error(`${what} задовгий — до ${max} символів`);
  return trimmed;
}

/**
 * The refund's writes, inside a transaction the caller owns.
 *
 * Besides what `refundSale` always did (the document, the lines, the stock
 * back on the shelf, the sale's status) this is where the refund's own facts
 * are checked and kept — the method against the sale's payments, the reason
 * code, the buyer for the act — and where a `defect` return takes the goods
 * off the shelf again through a posted write-off, in the same transaction,
 * so a torn jacket is never counted as sellable even for a moment.
 */
export async function refundSaleTx(
  client: DbClient,
  params: RefundSaleParams
): Promise<RefundSaleTxResult> {
  if (!params.items?.length) throw new Error('Refund items required');
  const clientUuid = params.client_uuid?.trim() || null;

  const reasonCode = params.reason_code ?? null;
  if (reasonCode != null && !REFUND_REASON_CODES.includes(reasonCode)) {
    throw new Error('Невідома причина повернення');
  }
  const buyerName = cleanBuyerField(params.buyer_name, BUYER_NAME_MAX, 'ПІБ покупця');
  const buyerDocument = cleanBuyerField(
    params.buyer_document,
    BUYER_DOCUMENT_MAX,
    'Документ покупця'
  );

  const saleResult = await client.query(
    `SELECT * FROM pos_sales WHERE id = $1 AND store_id = $2 FOR UPDATE`,
    [params.saleId, params.storeId]
  );
  if (saleResult.rows.length === 0) throw new Error('Sale not found');
  const sale = saleResult.rows[0];
  if (sale.status === 'voided') throw new Error('Cannot refund a voided sale');
  if (sale.status === 'refunded') throw new Error('Sale already fully refunded');
  // Money toward goods taken «під запис» (078), not a sale of goods: it is
  // undone by voiding it, which gives it back to the customer's debt.
  if (sale.debt_prepay_item_id != null) {
    throw new Error(
      sale.fiscal_chain_id
        ? 'Внесок за борг не повертають окремо — у «Борги» «Скасувати внески» поверне всі внески за цей товар разом'
        : 'Внесок за борг не повертають — його скасовують, і сума знову стає боргом'
    );
  }

  const paidResult = await client.query(
    `SELECT DISTINCT method FROM pos_payments WHERE sale_id = $1`,
    [params.saleId]
  );
  const paidSet = new Set(paidResult.rows.map((row) => String(row.method)));
  // In the till's own order (готівка, картка, QR), so the sentence reads the
  // same whichever way the rows came back.
  const paid = REFUND_METHODS.filter((m) => paidSet.has(m));
  const method = resolveRefundMethod(params.method ?? null, paid);

  const itemsResult = await client.query(
    `SELECT * FROM pos_sale_items WHERE sale_id = $1 FOR UPDATE`,
    [params.saleId]
  );
  const itemMap = new Map(itemsResult.rows.map((row) => [Number(row.id), row]));
  // The stamps each line still holds (ДК4-Б): a bottle that comes back names its own.
  const stampRows = await client.query(
    `SELECT l.sale_item_id, l.label FROM pos_excise_labels l
      JOIN pos_sale_items si ON si.id = l.sale_item_id
     WHERE si.sale_id = $1 AND l.released_at IS NULL`,
    [params.saleId]
  );
  const stampsOf = new Map<number, string[]>();
  for (const row of stampRows.rows) {
    const id = Number(row.sale_item_id);
    stampsOf.set(id, [...(stampsOf.get(id) ?? []), String(row.label)]);
  }

  let refundTotal = 0;
  const refundLines: Array<{
    sale_item_id: number;
    variant_id: number;
    quantity: number;
    unit_price_cents: number;
    line_total_cents: number;
    excise_labels: string[];
    /** Every unit still standing comes back: the line no longer stands. */
    whole: boolean;
  }> = [];

  for (const input of params.items) {
    const item = itemMap.get(input.sale_item_id);
    if (!item) throw new Error(`Sale item ${input.sale_item_id} not found`);
    if (input.quantity <= 0) throw new Error('Invalid refund quantity');
    const already = Number(item.refunded_quantity);
    const available = Number(item.quantity) - already;
    // Its price came in several payments — «внески» and this receipt (078,
    // G3_DEBTS.md §11) — and a refund of this receipt alone would hand back
    // only part of what the customer paid for it. Through a ПРРО prepayment
    // chain the whole chain comes back together, the goods whole (2-Б).
    if (Number(item.debt_prepaid_cents ?? 0) > 0) {
      if (!params.chain_return) {
        throw new Error(
          sale.fiscal_chain_id
            ? 'Цей товар оплачено частинами через ПРРО — його повертають у «Борги», у виписці покупця: ПРРО поверне всі чеки за нього разом'
            : 'Цей товар оплачено частинами — повернути його можна, лише скасувавши чек погашення і внески'
        );
      }
      if (input.quantity !== available) throw new Error('Товар, оплачений частинами, повертається лише цілим');
    }
    if (input.quantity > available) {
      throw new Error(`Cannot refund more than available for item ${input.sale_item_id}`);
    }
    // A weighed line comes back whole (075, TechDocs/grocery/G4_WEIGHED.md,
    // decision 8). The return receipt must come to exactly what the provider
    // makes of price × quantity, and only the sale line's own weight is sure
    // to; part of it can miss by a kopeck nothing on a return line may absorb.
    if (isWeighed(item.price_per) && input.quantity !== available) {
      throw new Error(
        `Ваговий товар повертається лише цілим рядком — ${formatQuantity(
          available,
          String(item.unit ?? ''),
          Number(item.price_per)
        )}`
      );
    }

    // A line sold with stamps gives back the stamps of the bottles that came
    // back (Д16): picked from its own, one per unit. They go on the return
    // receipt and may be sold again.
    const held = stampsOf.get(Number(item.id)) ?? [];
    const returning = readExciseLabels(input.excise_labels, `«${item.product_name}»`);
    if (held.length > 0) {
      if (returning.length !== input.quantity || returning.some((label) => !held.includes(label))) {
        throw new ExciseError(
          `«${item.product_name}»: оберіть марки пляшок, що повертаються — ${input.quantity} з ${held.join(', ')}`,
          'excise_labels_needed',
          409,
          { sale_item_id: Number(item.id), needed: input.quantity, choices: held }
        );
      }
    } else if (returning.length > 0) {
      throw new ExciseError(
        `«${item.product_name}» продано без акцизних марок`,
        'excise_label_not_needed',
        400,
        { sale_item_id: Number(item.id) }
      );
    }

    // Refund against the discounted line total, and cumulatively, so the
    // units of a line always add back up to exactly what was charged.
    const lineTotal = refundLineAmount(
      Number(item.line_total_cents),
      Number(item.quantity),
      already,
      input.quantity
    );
    refundTotal += lineTotal;
    refundLines.push({
      sale_item_id: Number(item.id),
      variant_id: Number(item.variant_id),
      quantity: input.quantity,
      unit_price_cents: Number(item.unit_price_cents),
      line_total_cents: lineTotal,
      excise_labels: returning,
      whole: input.quantity === available,
    });
  }

  // Only cash handed back is rounded; the refund's total and its lines stay
  // what the goods came to, which is what `refunded_cents` below adds up.
  const roundingStep = parseCashRoundingStep(params.cash_rounding);
  const roundingCents = refundRoundingCents(refundTotal, method, roundingStep);
  const appliedStep = method === 'cash' ? roundingStep : 0;

  const refundNumber = await nextRefundNumber(client, params.storeId);
  const refundResult = await client.query(
    `INSERT INTO pos_refunds
       (sale_id, store_id, staff_id, total_cents, reason, client_uuid, refund_number, method,
        fiscal_status, reason_code, buyer_name, buyer_document, cash_rounding, rounding_cents)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING id`,
    [
      params.saleId,
      params.storeId,
      params.staffId,
      refundTotal,
      params.reason?.trim() || null,
      clientUuid,
      refundNumber,
      method,
      params.fiscal_status ?? 'none',
      reasonCode,
      buyerName,
      buyerDocument,
      appliedStep,
      roundingCents,
    ]
  );
  const refundId = Number(refundResult.rows[0].id);

  for (const line of refundLines) {
    await client.query(
      `INSERT INTO pos_refund_items
         (refund_id, sale_item_id, variant_id, quantity, unit_price_cents, line_total_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        refundId,
        line.sale_item_id,
        line.variant_id,
        line.quantity,
        line.unit_price_cents,
        line.line_total_cents,
      ]
    );

    await client.query(
      `UPDATE pos_sale_items
       SET refunded_quantity = refunded_quantity + $1
       WHERE id = $2`,
      [line.quantity, line.sale_item_id]
    );
    if (line.excise_labels.length > 0) {
      await client.query(
        `UPDATE pos_excise_labels SET released_at = NOW(), refund_id = $1
          WHERE sale_item_id = $2 AND label = ANY($3::text[]) AND released_at IS NULL`,
        [refundId, line.sale_item_id, line.excise_labels]
      );
    }

    // A remote-kitchen dish (РК2) took nothing off this store's shelf, so a
    // refund gives nothing back to it either.
    const remoteLine = await client.query(
      `SELECT 1 FROM pos_sale_items WHERE id = $1 AND remote_order_item_id IS NOT NULL`,
      [line.sale_item_id]
    );
    if (remoteLine.rows.length === 0) {
      await returnStockForSaleItem(client, {
        storeId: params.storeId,
        saleItemId: line.sale_item_id,
        variantId: line.variant_id,
        quantity: line.quantity,
        reason: 'refund',
        staffId: params.staffId,
        referenceType: 'refund',
        referenceId: refundId,
      });
    }
    // A pour returned whole no longer stands (ДК5): the bottle's stamp it
    // carried goes on this return and to the next pour from that bottle.
    if (line.whole) {
      await returnLinePours(client, {
        storeId: params.storeId,
        saleItemId: line.sale_item_id,
        refundId,
      });
    }
  }

  // Defective goods do not go back on the shelf. The return above already
  // credited exactly what the sale took (components of a composite included,
  // through the snapshot), so the write-off is read back from those very
  // movements rather than re-derived from the recipe — and lands as a posted
  // document the owner can see priced in the loss report and reverse if the
  // item turns out to be fine.
  let writeoffDocumentId: number | null = null;
  if (reasonCode === 'defect') {
    const moved = await client.query(
      `SELECT variant_id, SUM(delta)::int AS quantity
       FROM pos_stock_movements
       WHERE store_id = $1 AND reason = 'refund'
         AND reference_type = 'refund' AND reference_id = $2
       GROUP BY variant_id
       ORDER BY variant_id`,
      [params.storeId, refundId]
    );
    const lines = moved.rows
      .map((row) => ({ variantId: Number(row.variant_id), quantity: Number(row.quantity) }))
      .filter((row) => row.quantity > 0);
    if (lines.length > 0) {
      const doc = await writeOffPostedTx(client, {
        storeId: params.storeId,
        staffId: params.staffId,
        reasonCode: 'damaged',
        note: `Брак за чеком ${sale.receipt_number} · повернення ${refundNumber}`,
        clientUuid,
        lines,
      });
      writeoffDocumentId = doc.documentId;
      await client.query(`UPDATE pos_refunds SET writeoff_document_id = $1 WHERE id = $2`, [
        writeoffDocumentId,
        refundId,
      ]);
    }
  }

  const newRefunded = Number(sale.refunded_cents) + refundTotal;
  const fullyRefunded = newRefunded >= Number(sale.total_cents);
  await client.query(
    `UPDATE pos_sales
     SET refunded_cents = $1,
         status = $2
     WHERE id = $3`,
    [newRefunded, fullyRefunded ? 'refunded' : 'partially_refunded', params.saleId]
  );

  return {
    refundId,
    refundNumber,
    totalCents: refundTotal,
    roundingCents,
    cashRounding: appliedStep,
    method,
    saleCustomerId: sale.customer_id == null ? null : Number(sale.customer_id),
    receiptNumber: String(sale.receipt_number),
    lines: refundLines.map((line) => ({
      sale_item_id: line.sale_item_id,
      quantity: line.quantity,
      amount_cents: line.line_total_cents,
    })),
    writeoffDocumentId,
  };
}

/**
 * A «внесок» given back as money, inside the caller's transaction
 * (G3_DEBTS.md §11, 2-Б): a refund with no goods lines, for its whole sum,
 * by the method it was paid with. Only a «внесок» of a ПРРО prepayment chain
 * comes back this way — the provider returns a chain whole, so the caller
 * refunds every «внесок» of it at once; one that never reached ПРРО is voided
 * instead. What it does to the debt is the caller's.
 */
export async function refundPrepaymentTx(
  client: DbClient,
  params: {
    storeId: number;
    staffId: number;
    saleId: number;
    client_uuid: string;
    reason: string;
    buyer_name?: string | null;
    fiscal_status: 'none' | 'pending';
  }
): Promise<RefundSaleTxResult> {
  const saleResult = await client.query(
    `SELECT * FROM pos_sales WHERE id = $1 AND store_id = $2 FOR UPDATE`,
    [params.saleId, params.storeId]
  );
  const sale = saleResult.rows[0];
  if (!sale) throw new Error('Sale not found');
  if (sale.debt_prepay_item_id == null) throw new Error('Це не внесок за борг');
  if (sale.status !== 'completed') throw new Error(`Внесок ${sale.receipt_number} уже повернуто або скасовано`);

  const paidResult = await client.query(`SELECT DISTINCT method FROM pos_payments WHERE sale_id = $1`, [
    params.saleId,
  ]);
  const paidSet = new Set(paidResult.rows.map((row) => String(row.method)));
  const method = resolveRefundMethod(
    null,
    REFUND_METHODS.filter((m) => paidSet.has(m))
  );
  // What was taken is what goes back — the «внесок»'s own cash rounding, if
  // it had one, with it.
  const totalCents = Number(sale.total_cents);
  const roundingCents = Number(sale.rounding_cents ?? 0);
  const cashRounding = Number(sale.cash_rounding ?? 0);

  const refundNumber = await nextRefundNumber(client, params.storeId);
  const refundResult = await client.query(
    `INSERT INTO pos_refunds
       (sale_id, store_id, staff_id, total_cents, reason, client_uuid, refund_number, method,
        fiscal_status, buyer_name, cash_rounding, rounding_cents)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      params.saleId,
      params.storeId,
      params.staffId,
      totalCents,
      params.reason,
      params.client_uuid,
      refundNumber,
      method,
      params.fiscal_status,
      params.buyer_name?.trim() || null,
      cashRounding,
      roundingCents,
    ]
  );
  await client.query(
    `UPDATE pos_sales SET refunded_cents = total_cents, status = 'refunded' WHERE id = $1`,
    [params.saleId]
  );
  return {
    refundId: Number(refundResult.rows[0].id),
    refundNumber,
    totalCents,
    roundingCents,
    cashRounding,
    method,
    saleCustomerId: sale.customer_id == null ? null : Number(sale.customer_id),
    receiptNumber: String(sale.receipt_number),
    lines: [],
    writeoffDocumentId: null,
  };
}

export interface ExchangeSaleParams {
  storeId: number;
  staffId: number;
  /** The receipt the goods come back from. */
  saleId: number;
  refund: {
    items: RefundItemInput[];
    method: RefundMethod | null;
    reason_code?: RefundReasonCode | null;
    reason?: string | null;
    buyer_name?: string | null;
    buyer_document?: string | null;
    client_uuid: string;
  };
  sale: {
    items: CompleteSaleItemInput[];
    payments: CompleteSalePaymentInput[];
    cart_discount?: CartDiscountInput | null;
    /** Absent = the original sale's customer; `null` = nobody. */
    customer_id?: number | null;
    note?: string;
    /** Stamps of bottles the new goods open (ДК5, Д4), after a `bottle_needed` refusal. */
    open_bottles?: unknown;
    /** «Покупцю є 18» answered for the new receipt (migration 102). */
    age_confirmed?: unknown;
    client_uuid: string;
  };
  /** `'pending'` when the caller is about to fiscalise both halves. */
  fiscal_status?: 'none' | 'pending';
  /**
   * The till's cash-rounding step, for both halves: each is its own document,
   * so each rounds its own cash part (TechDocs/POS_CASH_ROUNDING.md, Д9).
   */
  cash_rounding?: unknown;
}

/** The register a sale was fiscalised through (migration 089), read in the caller's transaction. */
async function saleRegisterTx(client: DbClient, storeId: number, saleId: number): Promise<number> {
  const result = await client.query(
    `SELECT fiscal_register FROM pos_sales WHERE id = $1 AND store_id = $2`,
    [saleId, storeId]
  );
  return Number(result.rows[0]?.fiscal_register ?? 1);
}

/**
 * An exchange: a refund of what came back and a sale of what left, in ONE
 * transaction (TechDocs/POS_CLOTHING.md R1).
 *
 * Under ПРРО these are two fiscal documents and nothing here changes that —
 * the return receipt is the refund's, the sale receipt is the new sale's, each
 * for its full amount, and only the till's screen talks about the difference.
 * What the single transaction buys is that a sale half refused for an
 * ordinary reason (a size that just sold out, an inactive variant, a short
 * payment) leaves no refund behind: no RF number spent, no stock moved, no
 * write-off posted. Both halves carry their own `client_uuid`; the route
 * resolves a replay before calling this, so a 23505 here is a genuine race
 * and is simply rethrown.
 */
export async function exchangeSale(
  params: ExchangeSaleParams
): Promise<{ refundId: number; newSaleId: number }> {
  const refundUuid = (params.refund.client_uuid ?? '').trim().toLowerCase();
  const saleUuid = (params.sale.client_uuid ?? '').trim().toLowerCase();
  if (!UUID_RE.test(refundUuid) || !UUID_RE.test(saleUuid)) {
    throw new Error('client_uuid обовʼязковий для обміну — окремий для повернення і для продажу');
  }
  if (refundUuid === saleUuid) {
    throw new Error('client_uuid повернення і продажу мають відрізнятися');
  }
  if (!params.sale.items?.length) throw new Error('Оберіть новий товар');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const refund = await refundSaleTx(client, {
      storeId: params.storeId,
      saleId: params.saleId,
      staffId: params.staffId,
      items: params.refund.items,
      method: params.refund.method,
      reason: params.refund.reason,
      reason_code: params.refund.reason_code,
      buyer_name: params.refund.buyer_name,
      buyer_document: params.refund.buyer_document,
      client_uuid: refundUuid,
      fiscal_status: params.fiscal_status,
      cash_rounding: params.cash_rounding,
    });
    const customerId =
      params.sale.customer_id === undefined ? refund.saleCustomerId : params.sale.customer_id;
    const sale = await completeSaleTx(client, {
      storeId: params.storeId,
      staffId: params.staffId,
      items: params.sale.items,
      payments: params.sale.payments,
      cart_discount: params.sale.cart_discount,
      customer_id: customerId,
      note: params.sale.note,
      client_uuid: saleUuid,
      open_bottles: params.sale.open_bottles,
      age_confirmed: params.sale.age_confirmed,
      fiscal_status: params.fiscal_status,
      exchange_refund_id: refund.refundId,
      cash_rounding: params.cash_rounding,
      // Both documents go through the register that sold the original (the
      // route opened its gate there), so the new goods must belong to it
      // too — another register's goods are another ФОП's sale (ДК2).
      fiscal_register: await saleRegisterTx(client, params.storeId, params.saleId),
    });
    await client.query('COMMIT');
    return { refundId: refund.refundId, newSaleId: sale.saleId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
