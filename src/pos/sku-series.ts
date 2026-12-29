// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The shop's own article numbering, read back out of the articles themselves.
 *
 * An article (`pos_variants.sku`) is the one code on a card that the shop
 * invents: the barcode is minted (`autoBarcode` → `29…`), receipt and document
 * numbers are counters we own, but the article is a convention that lives in
 * the owner's head — «0001, 0002 …» for one kind of goods, «т001, т002 …» for
 * another. Nothing records that convention, so the only honest place to read it
 * is the articles already given out.
 *
 * Hence a *suggestion*, never a mint. `generateInternalBarcode` may hand out a
 * number nobody looks at, because a barcode is machine-read and a gap in it
 * costs nothing. An article is printed on the tag and means something to the
 * person holding it: guessing the series wrong and writing it in silently is
 * worse than leaving the field empty.
 */

/** One article as the store holds it, with the asked-for tag already resolved. */
export type SkuSeriesRow = {
  sku: string;
  productName: string;
  /** True when this article's product carries the tag the caller asked about. */
  inTag?: boolean;
  /**
   * In the archive (the variant or its whole card). Such an article is still
   * taken, but it no longer says how the shop numbers its goods.
   */
  archived?: boolean;
};

export type SkuSeries = {
  /** Everything before the digits, verbatim — `''` for «0001», `'т'` for «т001». */
  prefix: string;
  /** Digits in `last`, so «0042» suggests «0043» and not «43». */
  width: number;
  /** The highest article on live goods — the archive's only when nothing in the series is live. */
  last: string;
  /** The first number after `last` that no article of the series holds, archived ones included. */
  next: string;
  /**
   * The archive's articles past `next`, written as this series would write
   * them, lowest first. A matrix numbers many variants on from `next`, and has
   * to step over these or the whole batch is refused.
   */
  taken: string[];
  /** Articles in the numbering `last` leads: the live ones, or all of an archived series. */
  count: number;
  /** How many of them sit under the tag the caller asked about. */
  inTag: number;
  /** A few product names, so the owner recognises which series this is. */
  samples: string[];
};

/**
 * Non-digits, then digits, then nothing. `068-130` is deliberately NOT a
 * series: its digits are interleaved, so "the next one" has no meaning and
 * inventing one would collide with whatever that shop's scheme actually is.
 */
const SERIES_RE = /^([^0-9]*)([0-9]+)$/;

/** Product names shown under a series. Three is enough to recognise it. */
const SAMPLE_LIMIT = 3;

/**
 * At most this many series come back. A shop has one or two; more than that
 * means stray articles, and they sort last anyway.
 */
const SERIES_LIMIT = 8;

/** A batch creates at most 200 variants, so no more taken numbers than that are worth sending. */
const TAKEN_LIMIT = 200;

/**
 * Group articles into series and say what the next number in each would be.
 *
 * Series are keyed on the prefix **verbatim**, which is why a Cyrillic «т» and
 * a Latin «t» come back as two rows rather than one. They are indistinguishable
 * on screen, but `idx_pos_variants_store_sku` compares the stored string, so
 * folding them together would suggest a number that is already taken — and
 * showing them apart is the only way the owner ever finds out the two got
 * mixed.
 *
 * The numbering is read off the LIVE goods; the archive only marks numbers as
 * taken. It used to lead as well, and one slip then steered the shop for good:
 * «0000109110», typed once and archived since, made «Наступний» offer
 * «0000109112» while the goods on sale had reached «0000379» — and archiving
 * the culprit, the one thing the owner could do about it, changed nothing.
 */
export function skuSeries(rows: SkuSeriesRow[]): SkuSeries[] {
  const groups = new Map<string, { digits: string; value: bigint; row: SkuSeriesRow }[]>();

  for (const row of rows) {
    const match = SERIES_RE.exec(row.sku);
    if (!match) continue;
    const [, prefix, digits] = match as unknown as [string, string, string];
    const bucket = groups.get(prefix);
    // BigInt, not Number: `sku` is VARCHAR(64), so a long article would lose
    // its last digits to floating point and suggest a number already in use.
    const entry = { digits, value: BigInt(digits), row };
    if (bucket) bucket.push(entry);
    else groups.set(prefix, [entry]);
  }

  const series: SkuSeries[] = [];
  for (const [prefix, entries] of groups) {
    // Highest first: the newest numbers are the ones worth showing as samples,
    // and the top one decides both the width and what comes next.
    entries.sort((a, b) => (a.value === b.value ? 0 : a.value < b.value ? 1 : -1));
    // A series with nothing live left (last season's) still continues itself.
    const live = entries.filter((entry) => !entry.row.archived);
    const numbering = live.length > 0 ? live : entries;
    // One number can stand on two live goods in two widths («0000380» and
    // «00000380», a zero too many): the width the shop mostly writes wins, not
    // whichever row the query returned first.
    const uses = (width: number) => numbering.filter((entry) => entry.digits.length === width).length;
    const top = numbering
      .filter((entry) => entry.value === numbering[0]!.value)
      .reduce((a, b) => (uses(b.digits.length) > uses(a.digits.length) ? b : a));
    const width = top.digits.length;
    // `padStart` only pads — a series that outgrows its width (0999 → 1000)
    // widens instead of being truncated back into a collision.
    const write = (value: bigint) => prefix + String(value).padStart(width, '0');

    // By value, not by spelling: «00500» in the archive also rules out
    // «0000500», which a person reads as the same number.
    const ahead = new Set(entries.map((entry) => entry.value).filter((value) => value > top.value));
    let next = top.value + 1n;
    while (ahead.has(next)) next += 1n;
    const taken = [...ahead]
      .filter((value) => value > next)
      .sort((a, b) => (a < b ? -1 : 1))
      .slice(0, TAKEN_LIMIT)
      .map(write);

    const samples: string[] = [];
    for (const entry of numbering) {
      const name = entry.row.productName.trim();
      if (!name || samples.includes(name)) continue;
      samples.push(name);
      if (samples.length === SAMPLE_LIMIT) break;
    }

    series.push({
      prefix,
      width,
      last: top.row.sku,
      next: write(next),
      taken,
      count: numbering.length,
      inTag: numbering.reduce((n, entry) => n + (entry.row.inTag ? 1 : 0), 0),
      samples,
    });
  }

  // What the card is already filed under wins: adding a T-shirt where every
  // other T-shirt is «т…» should put «т…» first. Then sheer usage, so the
  // shop's main series leads; the prefix only breaks ties, for a stable order.
  series.sort(
    (a, b) => b.inTag - a.inTag || b.count - a.count || a.prefix.localeCompare(b.prefix)
  );
  return series.slice(0, SERIES_LIMIT);
}
