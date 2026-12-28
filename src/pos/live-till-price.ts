/**
 * The price of a line put aside at the till (track ЕФ, ЕФ10, Е22,
 * TechDocs/POS_LIVE_DESK.md §21.7). Pure: no database.
 *
 * A claim keeps the price of ONE unit. The till knows what a line comes to
 * after its own discount and its share of the cart's — a sum that does not
 * always divide by the quantity (3 dresses for 1000,00 ₴). Such a line becomes
 * units at two prices a kopeck apart, so what the buyer's cart adds up to on
 * the site is exactly what the till showed.
 */

import { CLAIM_MAX_QUANTITY } from './live-claims.js';

/** One claim's worth: this many units at this price (null — the card's). */
export interface PricedRun {
  quantity: number;
  price: number | null;
}

/**
 * The unit prices of a line, the dearer ones first. `total` is the line's sum
 * in kopecks; null or the card's own sum leaves the price to the card
 * (it follows a markdown made before the buyer orders).
 */
export function unitPrices(quantity: number, cardPrice: number, total: number | null): Array<number | null> {
  if (total === null || total === cardPrice * quantity) return Array.from({ length: quantity }, () => null);
  const unit = Math.floor(total / quantity);
  const dearer = total - unit * quantity;
  return Array.from({ length: quantity }, (_, i) => (i < dearer ? unit + 1 : unit));
}

/** Units in a row grouped into claims: one price each, at most `CLAIM_MAX_QUANTITY` units. */
export function runsOf(prices: ReadonlyArray<number | null>, max = CLAIM_MAX_QUANTITY): PricedRun[] {
  const runs: PricedRun[] = [];
  for (const price of prices) {
    const last = runs[runs.length - 1];
    if (last && last.price === price && last.quantity < max) last.quantity += 1;
    else runs.push({ quantity: 1, price });
  }
  return runs;
}

/** What a run of claims comes to, the card's price standing in for null. */
export function sumOf(runs: readonly PricedRun[], cardPrice: number): number {
  return runs.reduce((sum, run) => sum + (run.price ?? cardPrice) * run.quantity, 0);
}
