// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { parseSize, sizeHint } from '../../../lib/sizeLadder';
import {
  articleAfter,
  axesOfVariants,
  buildCells,
  canonicalColour,
  cellKey,
  colourVocabulary,
  DEFAULT_SCALE_ID,
  detectScale,
  existingKeys,
  foldKey,
  planArticles,
  scaleById,
  SIZE_SCALES,
  supportsMatrix,
  tidy,
} from './variantMatrix';

const scale = (id: string) => scaleById(id).sizes;

describe('SIZE_SCALES — children first', () => {
  it('starts with the children\'s scales, and the first is the default', () => {
    expect(SIZE_SCALES.slice(0, 6).map((s) => s.id)).toEqual([
      'baby-height',
      'kid-height',
      'months',
      'years',
      'height-pairs',
      'adult',
    ]);
    expect(DEFAULT_SCALE_ID).toBe('baby-height');
  });

  it('knows a baby\'s heights, in steps of six', () => {
    expect(scale('baby-height')).toEqual(['56', '62', '68', '74', '80', '86', '92']);
  });

  it('knows a child\'s heights up to 164', () => {
    const sizes = scale('kid-height');
    expect(sizes[0]).toBe('92');
    expect(sizes.at(-1)).toBe('164');
    expect(sizes).toHaveLength(13);
  });

  it('writes pairs of heights the way the shop does: neighbours, a hyphen, no spaces', () => {
    const pairs = scale('height-pairs');
    expect(pairs.slice(0, 4)).toEqual(['56-62', '62-68', '68-74', '74-80']);
    expect(pairs).toContain('98-104');
    expect(pairs.at(-1)).toBe('158-164');
    // Each pair starts where the last one ended.
    for (let i = 1; i < pairs.length; i++) {
      expect(pairs[i]!.split('-')[0]).toBe(pairs[i - 1]!.split('-')[1]);
    }
  });

  it('words an age with its unit and as a range — never a bare digit', () => {
    expect(scale('months')).toEqual(['0–3 міс', '3–6 міс', '6–9 міс', '9–12 міс', '12–18 міс', '18–24 міс']);
    const years = scale('years');
    expect(years).toHaveLength(13);
    expect(years.slice(0, 4)).toEqual(['1–2 роки', '2–3 роки', '3–4 роки', '4–5 років']);
    expect(years.at(-1)).toBe('13–14 років');
  });

  it('gives every children\'s size a hint in the other system, and reads every age label back', () => {
    for (const id of ['baby-height', 'kid-height', 'months', 'years', 'height-pairs']) {
      for (const size of scale(id)) {
        expect(parseSize(size), `${id}: ${size}`).not.toBeNull();
        expect(sizeHint(size), `${id}: ${size}`).not.toBeNull();
      }
    }
  });

  it('gives an adult letter or a shoe size no hint: it is not a child\'s size', () => {
    for (const id of ['adult', 'trousers', 'kids-shoes', 'shoes', 'one']) {
      for (const size of scale(id)) expect(sizeHint(size), `${id}: ${size}`).toBeNull();
    }
  });

  it('opens a device that remembered the old «years in pairs» scale on the years scale', () => {
    expect(scaleById('year-pairs').id).toBe('years');
  });

  it('keeps the adult letters, trousers and both kinds of shoes', () => {
    expect(scale('adult')).toEqual(['XS', 'S', 'M', 'L', 'XL', 'XXL']);
    expect(scale('trousers')[0]).toBe('26');
    expect(scale('kids-shoes')[0]).toBe('16');
    expect(scale('shoes').at(-1)).toBe('45');
    expect(scale('one')).toEqual(['Універсальний']);
  });

  it('has no duplicate size inside one scale, and no empty one', () => {
    for (const s of SIZE_SCALES) {
      expect(s.sizes.length).toBeGreaterThan(0);
      expect(new Set(s.sizes).size).toBe(s.sizes.length);
    }
  });

  it('falls back to the first scale for an id it does not know', () => {
    expect(scaleById('nope').id).toBe('baby-height');
    expect(scaleById(null).id).toBe('baby-height');
  });
});

describe('supportsMatrix', () => {
  it('needs both colour and size', () => {
    expect(supportsMatrix([{ key: 'color' }, { key: 'size' }])).toBe(true);
    expect(supportsMatrix([{ key: 'color' }, { key: 'length_cm' }, { key: 'country' }])).toBe(false);
    expect(supportsMatrix([{ key: 'size' }])).toBe(false);
    expect(supportsMatrix([])).toBe(false);
    expect(supportsMatrix(undefined)).toBe(false);
  });
});

describe('tidy and foldKey', () => {
  it('collapses whitespace', () => {
    expect(tidy('  світло   рожевий ')).toBe('світло рожевий');
  });

  it('reads one size or colour however it was typed', () => {
    expect(foldKey('98/104')).toBe(foldKey('98-104'));
    expect(foldKey('98–104')).toBe(foldKey('98-104'));
    expect(foldKey('  Малиновий ')).toBe(foldKey('малиновий'));
    expect(foldKey('98-104')).not.toBe(foldKey('98'));
  });
});

describe('colourVocabulary', () => {
  const v = (color: unknown, is_active = true) => ({ is_active, attributes: { color } });

  it('counts colours across the store, most used first', () => {
    const vocab = colourVocabulary([
      { variants: [v('блакитний'), v('блакитний'), v('рожевий')] },
      { variants: [v('блакитний'), v('беж')] },
    ]);
    expect(vocab).toEqual([
      { name: 'блакитний', count: 3 },
      { name: 'беж', count: 1 },
      { name: 'рожевий', count: 1 },
    ]);
  });

  it('merges spellings that differ by case, keeping the most common one', () => {
    const vocab = colourVocabulary([
      { variants: [v('малиновий'), v('малиновий'), v('Малиновий'), v(' малиновий ')] },
    ]);
    expect(vocab).toEqual([{ name: 'малиновий', count: 4 }]);
  });

  it('ignores archived cards and variants, and variants with no colour', () => {
    const vocab = colourVocabulary([
      { is_active: false, variants: [v('зелений')] },
      { variants: [v('сірий', false), v(undefined), v(''), v('   '), v(7)] },
    ]);
    expect(vocab).toEqual([]);
  });
});

describe('canonicalColour', () => {
  const vocab = [
    { name: 'блакитний', count: 5 },
    { name: 'світло-рожевий', count: 2 },
  ];

  it('reuses the store\'s own spelling, whatever the case and spacing typed', () => {
    expect(canonicalColour('Блакитний', vocab)).toBe('блакитний');
    expect(canonicalColour('  БЛАКИТНИЙ ', vocab)).toBe('блакитний');
    expect(canonicalColour('Світло-Рожевий', vocab)).toBe('світло-рожевий');
  });

  it('keeps a new colour as typed, tidied', () => {
    expect(canonicalColour('  Пудровий   беж ', vocab)).toBe('Пудровий беж');
  });

  it('gives nothing for nothing', () => {
    expect(canonicalColour('   ', vocab)).toBe('');
  });
});

describe('buildCells', () => {
  it('is every colour by every size, colour by colour', () => {
    expect(buildCells(['блакитний', 'рожевий'], ['86', '92'])).toEqual([
      { color: 'блакитний', size: '86' },
      { color: 'блакитний', size: '92' },
      { color: 'рожевий', size: '86' },
      { color: 'рожевий', size: '92' },
    ]);
  });

  it('is one row per size when there is no colour, and per colour when there is no size', () => {
    expect(buildCells([], ['86', '92'])).toEqual([
      { color: '', size: '86' },
      { color: '', size: '92' },
    ]);
    expect(buildCells(['сірий'], [])).toEqual([{ color: 'сірий', size: '' }]);
  });

  it('is one plain variant when nothing was chosen', () => {
    expect(buildCells([], [])).toEqual([{ color: '', size: '' }]);
  });
});

describe('existingKeys and cellKey', () => {
  it('marks what the card already has, however the colour and the pair were written', () => {
    const have = existingKeys([
      { attributes: { color: 'Блакитний', size: '98-104' } },
      { attributes: { color: 'рожевий', size: '86' } },
      { is_active: false, attributes: { color: 'зелений', size: '86' } },
    ]);

    expect(have.has(cellKey({ color: 'блакитний', size: '98/104' }))).toBe(true);
    expect(have.has(cellKey({ color: ' рожевий ', size: '86' }))).toBe(true);
    // An archived variant is gone from the till: making it again is not a twin.
    expect(have.has(cellKey({ color: 'зелений', size: '86' }))).toBe(false);
    expect(have.has(cellKey({ color: 'рожевий', size: '92' }))).toBe(false);
  });

  it('treats a missing attribute as empty', () => {
    const have = existingKeys([{ attributes: { size: '86' } }, { attributes: null }]);
    expect(have.has(cellKey({ color: '', size: '86' }))).toBe(true);
    expect(have.has(cellKey({ color: '', size: '' }))).toBe(true);
  });
});

describe('detectScale — the scale a card already lives on (clothing S1)', () => {
  it('picks the scale that knows the most of the sizes', () => {
    expect(detectScale(['86', '92', '98']).id).toBe('baby-height');
    expect(detectScale(['110', '116', '122', '128']).id).toBe('kid-height');
    expect(detectScale(['S', 'M', 'L']).id).toBe('adult');
    expect(detectScale(['3–6 міс', '6–9 міс']).id).toBe('months');
  });

  it('reads a pair or a separator however the shop wrote it', () => {
    expect(detectScale(['98/104', '110–116']).id).toBe('height-pairs');
  });

  it('breaks a tie towards the earlier, children’s, scale', () => {
    // 92 is on both height scales; the baby one comes first.
    expect(detectScale(['92']).id).toBe('baby-height');
  });

  it('falls back to the default when no scale knows any of them, or there are none', () => {
    expect(detectScale(['Великий', 'Малий']).id).toBe(DEFAULT_SCALE_ID);
    expect(detectScale([]).id).toBe(DEFAULT_SCALE_ID);
  });
});

describe('axesOfVariants — a card’s own colours and sizes', () => {
  it('lists each colour and each size once, in the card’s order, tidied', () => {
    const { colours, sizes } = axesOfVariants([
      { attributes: { color: 'Синій', size: '86' } },
      { attributes: { color: 'Синій ', size: '92' } },
      { attributes: { color: 'рожевий', size: '86' } },
      { attributes: { color: 'Рожевий', size: '98-104' } },
    ]);
    expect(colours).toEqual(['Синій', 'рожевий']);
    expect(sizes).toEqual(['86', '92', '98-104']);
  });

  it('skips archived variants and a missing attribute', () => {
    const { colours, sizes } = axesOfVariants([
      { is_active: false, attributes: { color: 'Чорний', size: 'XL' } },
      { attributes: { size: 'M' } },
      { attributes: {} },
    ]);
    expect(colours).toEqual([]);
    expect(sizes).toEqual(['M']);
  });
});

describe('articleAfter — counting on from an article', () => {
  it.each([
    ['0043', 0, '0043'],
    ['0043', 1, '0044'],
    ['т015', 3, 'т018'],
    // The width is kept, and outgrown rather than wrapped into a number already taken.
    ['0999', 1, '1000'],
    ['т99', 1, 'т100'],
    // Only the digits it ENDS with: the owner typed this one, so the column fills down.
    ['068-130', 1, '068-131'],
    ['  0043 ', 2, '0045'],
    // Longer than a double holds exactly — the last digits must survive.
    ['A90071992547409930', 1, 'A90071992547409931'],
  ])('%s + %i → %s', (start, step, want) => {
    expect(articleAfter(start, step)).toBe(want);
  });

  it.each(['', 'літо', '0043-а', '   '])('has no next of «%s»', (start) => {
    expect(articleAfter(start, 1)).toBeNull();
  });
});

describe('planArticles — an article of its own for every row of the matrix', () => {
  it('numbers nothing when no first article was given', () => {
    expect(planArticles('', [undefined, undefined])).toEqual({ skus: ['', ''], problem: null });
  });

  it('counts on from the first article, one number a row', () => {
    expect(planArticles('0043', [undefined, undefined, undefined])).toEqual({
      skus: ['0043', '0044', '0045'],
      problem: null,
    });
  });

  it('keeps a row\'s own article and leaves no gap for it', () => {
    expect(planArticles('т015', [undefined, 'літо-1', undefined]).skus).toEqual(['т015', 'літо-1', 'т016']);
  });

  it('steps over a number a row claimed by hand, so the batch never holds a pair', () => {
    expect(planArticles('0043', [undefined, '0044', undefined, '0043']).skus).toEqual(['0045', '0044', '0046', '0043']);
  });

  it('steps over the numbers the archive holds, or the whole batch would be refused', () => {
    expect(planArticles('0043', [undefined, undefined, undefined], ['0044', '0045', '0047']).skus).toEqual([
      '0043',
      '0046',
      '0048',
    ]);
  });

  it('leaves a taken first article as typed — the server says it is taken', () => {
    expect(planArticles('0044', [undefined, undefined], ['0044', '0045']).skus).toEqual(['0044', '0046']);
  });

  it('keeps the articles typed in the rows when there is no first one', () => {
    expect(planArticles('', ['a-1', undefined])).toEqual({ skus: ['a-1', ''], problem: null });
  });

  it('refuses the same article typed into two rows, naming it', () => {
    expect(planArticles('0043', ['т1', ' т1 ']).problem).toBe(
      'Артикул «т1» повторюється — у кожного варіанта має бути свій'
    );
  });

  it('gives one row an article that ends in no number, exactly as typed', () => {
    expect(planArticles('літо', [undefined])).toEqual({ skus: ['літо'], problem: null });
    expect(planArticles('літо', ['a', undefined, 'b']).skus).toEqual(['a', 'літо', 'b']);
  });

  it('cannot count on from an article with no number in it', () => {
    const plan = planArticles('літо', [undefined, undefined]);
    expect(plan.problem).toMatch(/^Артикул має закінчуватися числом/);
  });

  it('refuses a numberless first article a row already carries', () => {
    expect(planArticles('літо', ['літо', undefined]).problem).toBe(
      'Артикул «літо» повторюється — у кожного варіанта має бути свій'
    );
  });
});
