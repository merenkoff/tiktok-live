// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import {
  NO_NARROW,
  articleSeries,
  compareDigits,
  dayBefore,
  exactArticles,
  fittingVariants,
  hasArticles,
  isNarrowed,
  localDay,
  parseArticle,
  readNarrow,
  withRange,
  writeNarrow,
  type Narrow,
} from './listNarrow';

function variant(sku: string | null, extra: { is_active?: boolean; created_at?: string } = {}) {
  return { sku, is_active: true, ...extra };
}

function card(skus: Array<string | null>, created_at = '2026-11-10T12:00:00') {
  return { is_active: true, created_at, variants: skus.map((sku) => variant(sku)) };
}

describe('an article as a series and a number', () => {
  it('reads non-digits then digits, and nothing else', () => {
    expect(parseArticle('0000164')).toEqual({ prefix: '', digits: '0000164' });
    expect(parseArticle(' т00052 ')).toEqual({ prefix: 'т', digits: '00052' });
    expect(parseArticle('068-130')).toBeNull();
    expect(parseArticle('ABC')).toBeNull();
    expect(parseArticle(null)).toBeNull();
  });

  it('compares the digits as numbers whatever the zeros in front', () => {
    expect(compareDigits('0000200', '200')).toBe(0);
    expect(compareDigits('199', '0000200')).toBe(-1);
    expect(compareDigits('1000', '0999')).toBe(1);
    expect(compareDigits('0', '000')).toBe(0);
    // Longer than a double holds exactly.
    expect(compareDigits('90071992547409931', '90071992547409930')).toBe(1);
  });
});

describe('the series the shop numbers its goods in', () => {
  it('groups by the prefix as written, the biggest first, with the lowest and highest article', () => {
    const series = articleSeries([
      card(['0000001', '0000164', '0000200']),
      card(['т00001', 'т00052']),
      card(['0000010', null, '068-130']),
    ]);
    expect(series).toEqual([
      { prefix: '', count: 4, first: '0000001', last: '0000200' },
      { prefix: 'т', count: 2, first: 'т00001', last: 'т00052' },
    ]);
  });

  it('keeps a Cyrillic «т» and a Latin «t» apart, as the unique index does', () => {
    const series = articleSeries([card(['т001', 'т002', 't003', 't004'])]);
    expect(series.map((s) => s.prefix).sort()).toEqual(['t', 'т']);
  });

  it('does not call one stray code a series, nor count archived goods', () => {
    expect(articleSeries([card(['X1', '0001'])])).toEqual([]);
    const archived = { is_active: false, variants: [variant('0001'), variant('0002')] };
    const hidden = { is_active: true, variants: [variant('0003', { is_active: false }), variant('0004', { is_active: false })] };
    expect(articleSeries([archived, hidden])).toEqual([]);
  });
});

describe('which variants a «Відбір» keeps', () => {
  const twoSeries: Narrow = {
    ranges: [
      { prefix: '', from: '200', to: '' },
      { prefix: 'т', from: '52', to: '' },
    ],
    madeFrom: '',
    madeTo: '',
  };

  it('keeps «from 200» in one series and «from т00052» in the other, and nothing unnumbered', () => {
    const product = card(['0000164', '0000199', '0000200', '0000236', 'т00051', 'т00052', 'x9', null]);
    expect(fittingVariants(product, twoSeries).map((v) => v.sku)).toEqual(['0000200', '0000236', 'т00052']);
  });

  it('honours an upper bound and a bound typed with its zeros', () => {
    const product = card(['0000199', '0000200', '0000210', '0000211']);
    const narrow: Narrow = { ranges: [{ prefix: '', from: '0000200', to: '210' }], madeFrom: '', madeTo: '' };
    expect(fittingVariants(product, narrow).map((v) => v.sku)).toEqual(['0000200', '0000210']);
  });

  it('never keeps an archived variant', () => {
    const product = { is_active: true, variants: [variant('0000300', { is_active: false }), variant('0000301')] };
    expect(fittingVariants(product, twoSeries).map((v) => v.sku)).toEqual(['0000301']);
  });

  it('reads the day off the variant, and off the card when the variant has none', () => {
    const product = {
      is_active: true,
      created_at: '2026-10-01T12:00:00',
      variants: [variant('0001'), variant('0002', { created_at: '2026-12-03T12:00:00' })],
    };
    const december: Narrow = { ranges: [], madeFrom: '2026-12-01', madeTo: '' };
    expect(fittingVariants(product, december).map((v) => v.sku)).toEqual(['0002']);
    const october: Narrow = { ranges: [], madeFrom: '2026-10-01', madeTo: '2026-10-01' };
    expect(fittingVariants(product, october).map((v) => v.sku)).toEqual(['0001']);
  });

  it('keeps nothing whose day is unknown once days are asked for, and both rules together narrow', () => {
    const undated = { is_active: true, variants: [variant('0000300')] };
    expect(fittingVariants(undated, { ranges: [], madeFrom: '2026-01-01', madeTo: '' })).toEqual([]);
    const product = card(['0000199', '0000300'], '2026-12-02T12:00:00');
    expect(
      fittingVariants(product, { ranges: [{ prefix: '', from: '200', to: '' }], madeFrom: '2026-12-01', madeTo: '' }).map((v) => v.sku)
    ).toEqual(['0000300']);
    expect(fittingVariants(product, { ranges: [{ prefix: '', from: '200', to: '' }], madeFrom: '2026-12-03', madeTo: '' })).toEqual([]);
  });

  it('keeps every live variant when nothing is asked', () => {
    expect(isNarrowed(NO_NARROW)).toBe(false);
    expect(fittingVariants(card(['a', null]), NO_NARROW)).toHaveLength(2);
    // A row with both ends empty bounds nothing.
    expect(isNarrowed({ ranges: [{ prefix: 'т', from: '', to: '' }], madeFrom: '', madeTo: '' })).toBe(false);
  });
});

describe('editing a series row', () => {
  it('replaces that series only, strips what is not a digit, and drops an emptied row', () => {
    const one = withRange(NO_NARROW, { prefix: '', from: ' 2 0 0 ', to: '' });
    expect(one.ranges).toEqual([{ prefix: '', from: '200', to: '' }]);
    const two = withRange(one, { prefix: 'т', from: '52', to: 'т00080' });
    expect(two.ranges).toEqual([
      { prefix: '', from: '200', to: '' },
      { prefix: 'т', from: '52', to: '00080' },
    ]);
    expect(withRange(two, { prefix: '', from: '', to: '' }).ranges).toEqual([{ prefix: 'т', from: '52', to: '00080' }]);
  });
});

describe('the «Відбір» in the address', () => {
  it('leaves a plain address plain and other keys alone', () => {
    expect(readNarrow(new URLSearchParams('q=x&tag=3'))).toEqual(NO_NARROW);
    expect(writeNarrow(new URLSearchParams('q=x&tag=3'), NO_NARROW).toString()).toBe('q=x&tag=3');
  });

  it('round-trips two series and the days', () => {
    const narrow: Narrow = {
      ranges: [
        { prefix: '', from: '200', to: '' },
        { prefix: 'т', from: '52', to: '90' },
      ],
      madeFrom: '2026-12-01',
      madeTo: '',
    };
    const written = writeNarrow(new URLSearchParams('q=боді'), narrow);
    expect(written.get('q')).toBe('боді');
    expect(written.getAll('art')).toEqual(['200-:', '52-90:т']);
    expect(written.get('made')).toBe('2026-12-01..');
    expect(readNarrow(written)).toEqual(narrow);
    // Clearing takes both keys out again.
    expect(writeNarrow(written, NO_NARROW).toString()).toBe('q=%D0%B1%D0%BE%D0%B4%D1%96');
  });

  it('shrugs at junk', () => {
    expect(readNarrow(new URLSearchParams('art=abc&art=1-2&art=-:т&made=tomorrow'))).toEqual(NO_NARROW);
    expect(readNarrow(new URLSearchParams('art=5-:a1')).ranges).toEqual([]);
    expect(readNarrow(new URLSearchParams('made=..2026-12-05'))).toEqual({ ranges: [], madeFrom: '', madeTo: '2026-12-05' });
  });
});

describe('days on the device calendar', () => {
  it('reads a timestamp as its local day and counts days back across a month edge', () => {
    expect(localDay('2026-12-03T12:00:00')).toBe('2026-12-03');
    expect(localDay('')).toBe('');
    expect(localDay('nonsense')).toBe('');
    expect(dayBefore(new Date(2026, 11, 3, 15, 0), 0)).toBe('2026-12-03');
    expect(dayBefore(new Date(2026, 11, 3, 15, 0), 6)).toBe('2026-11-27');
  });
});

describe('«Точний артикул»', () => {
  it('reads several articles, folded, each once', () => {
    expect(exactArticles({ ...NO_NARROW, exact: ' 0000164,т00052;  0000164\nABC ' })).toEqual(['0000164', 'т00052', 'abc']);
    expect(exactArticles({ ...NO_NARROW, exact: ' , ' })).toEqual([]);
    expect(exactArticles(NO_NARROW)).toEqual([]);
  });

  it('keeps only a variant whose article is the whole word — never a fragment, never the bare number of a series', () => {
    const product = card(['0000164', '00001640', '0000165', '164', null]);
    const exact = (text: string) => fittingVariants(product, { ...NO_NARROW, exact: text }).map((v) => v.sku);
    expect(exact('0000164')).toEqual(['0000164']);
    expect(exact('164')).toEqual(['164']);
    expect(exact('0000164 0000165')).toEqual(['0000164', '0000165']);
    expect(exact('000016')).toEqual([]);
  });

  it('ignores case, keeps a Cyrillic «т» apart from a Latin «t», and narrows together with the other bounds', () => {
    const product = card(['T00052', 'т00052', 't00052']);
    expect(fittingVariants(product, { ...NO_NARROW, exact: 't00052' }).map((v) => v.sku)).toEqual(['T00052', 't00052']);
    const both: Narrow = { ranges: [{ prefix: '', from: '200', to: '' }], madeFrom: '', madeTo: '', exact: '0000164 0000201' };
    expect(fittingVariants(card(['0000164', '0000201']), both).map((v) => v.sku)).toEqual(['0000201']);
  });

  it('narrows only when it names something', () => {
    expect(isNarrowed({ ...NO_NARROW, exact: '  ' })).toBe(false);
    expect(isNarrowed({ ...NO_NARROW, exact: '0000164' })).toBe(true);
  });

  it('lives in the address as typed, a trailing separator included', () => {
    const written = writeNarrow(new URLSearchParams('q=x'), { ...NO_NARROW, exact: '0000164, ' });
    expect(written.toString()).toBe('q=x&sku=0000164%2C+');
    expect(readNarrow(written).exact).toBe('0000164, ');
    expect(writeNarrow(written, NO_NARROW).toString()).toBe('q=x');
    expect(readNarrow(new URLSearchParams('sku=+')).exact).toBeUndefined();
  });

  it('is offered wherever a live variant carries any article, numbered or not', () => {
    expect(hasArticles([card([null, 'ABC'])])).toBe(true);
    expect(hasArticles([card([null, ' '])])).toBe(false);
    expect(hasArticles([{ ...card(['ABC']), is_active: false }])).toBe(false);
  });
});
