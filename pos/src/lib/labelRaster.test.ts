// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LABEL_PRINTER,
  HEAD_DOTS_PER_MM,
  barcodeDots,
  bitmapBase64,
  bitmapRow,
  feedRowsAfter,
  labelFrame,
  labelJobRows,
  labelLeftDots,
  normalizeLabelPrinter,
  packLabel,
  type LabelBitmap,
  type LabelFrame,
  type LabelPrinterSettings,
} from './labelRaster';
import { scanEan13 } from '../test/scannerSim';
import type { LabelSpec } from './priceTagMedia';

const LABEL: LabelSpec = { widthMm: 58, heightMm: 40, rotate: 0 };
const PRINTER: LabelPrinterSettings = { ...DEFAULT_LABEL_PRINTER, printer: 'XP-80', gapMm: 2, cutterMm: 13 };

function frameOf(label: LabelSpec, settings: LabelPrinterSettings): LabelFrame {
  const framed = labelFrame(label, settings);
  if (!framed.ok) throw new Error('expected a frame');
  return framed.frame;
}

/** Every row the paper moves for label `i`: lead, picture, feed. */
function advance(frame: LabelFrame, i: number): number {
  return frame.leadRows + frame.contentRows + feedRowsAfter(frame, i);
}

describe('labelFrame — where a label goes between two cuts', () => {
  it('lays the tag out under the strip the head has already passed', () => {
    const frame = frameOf(LABEL, PRINTER);
    // The knife is 13 mm past the head and stands in the middle of a 2 mm gap,
    // so the head is 12 mm into the next label.
    expect(frame.topStripMm).toBe(12);
    expect(frame.spec).toEqual({ widthMm: 58, heightMm: 28, rotate: 0 });
    expect(frame.contentRows).toBe(28 * HEAD_DOTS_PER_MM);
    expect(frame.leadRows).toBe(0);
  });

  it('moves the roll exactly one label and one gap per job', () => {
    const frame = frameOf(LABEL, PRINTER);
    expect(advance(frame, 0)).toBe(42 * HEAD_DOTS_PER_MM);
    expect(advance(frame, 7)).toBe(42 * HEAD_DOTS_PER_MM);
  });

  it('a wrong head-to-knife figure moves the picture, never the cut', () => {
    for (const cutterMm of [8, 13, 17.5]) {
      const frame = frameOf(LABEL, { ...PRINTER, cutterMm });
      expect(advance(frame, 0)).toBe(336);
      expect(advance(frame, 3)).toBe(336);
    }
  });

  it('keeps every cut within half a dot over a long run when the pitch is not whole dots', () => {
    // 40 + 2,3 mm is 338,4 dots: rounded per label the cut would be 24 dots
    // (3 mm) out after sixty labels.
    const frame = frameOf(LABEL, { ...PRINTER, gapMm: 2.3 });
    let moved = 0;
    for (let i = 0; i < 60; i += 1) {
      moved += advance(frame, i);
      expect(Math.abs(moved - (i + 1) * 338.4)).toBeLessThanOrEqual(0.5);
    }
  });

  it('refuses a label the head cannot reach enough of', () => {
    const framed = labelFrame({ widthMm: 58, heightMm: 25, rotate: 0 }, PRINTER);
    expect(framed).toEqual({ ok: false, reason: 'too_short', topStripMm: 12, leftMm: 13 });
  });

  it('feeds into the label first if the knife were nearer than half a gap', () => {
    const frame = frameOf(LABEL, { ...PRINTER, cutterMm: 0, gapMm: 4 });
    expect(frame.topStripMm).toBe(0);
    expect(frame.leadRows).toBe(16);
    expect(frame.spec.heightMm).toBe(40);
    expect(advance(frame, 0)).toBe(44 * HEAD_DOTS_PER_MM);
  });

  it('keeps the turn: a label turned a quarter is laid out in the reachable height too', () => {
    expect(frameOf({ ...LABEL, rotate: 90 }, PRINTER).spec).toEqual({ widthMm: 58, heightMm: 28, rotate: 90 });
  });
});

describe('labelFrame on the whole label — the strip printed ahead', () => {
  const FULL = { ...PRINTER, fullHeight: true };

  it('lays the tag out for the whole label', () => {
    const frame = frameOf(LABEL, FULL);
    expect(frame.ahead).toBe(true);
    expect(frame.spec).toEqual(LABEL);
    expect(frame.contentRows).toBe(320);
    expect(frame.stripRows).toBe(96);
  });

  it('takes a label too short for the plain way', () => {
    expect(labelFrame({ widthMm: 58, heightMm: 25, rotate: 0 }, PRINTER).ok).toBe(false);
    expect(labelFrame({ widthMm: 58, heightMm: 25, rotate: 0 }, FULL).ok).toBe(true);
  });

  it('is the plain way when the head stands at the label\'s edge anyway', () => {
    expect(frameOf(LABEL, { ...FULL, cutterMm: 1, gapMm: 2 }).ahead).toBe(false);
  });

  /** A label whose every row is filled with its own number (1…), so rows can be told apart. */
  function numbered(frame: LabelFrame, base: number): LabelBitmap {
    const data = new Uint8Array(frame.contentRows * 72);
    for (let r = 0; r < frame.contentRows; r += 1) data.fill(((base + r) % 250) + 1, r * 72, (r + 1) * 72);
    return { widthDots: 576, rows: frame.contentRows, data };
  }
  const firstOf = (job: { rows: number; data: Uint8Array }) =>
    Array.from({ length: job.rows }, (_, r) => job.data[r * 72]!);

  it('a job is the rest of this label, the gap, and the top of the next', () => {
    const frame = frameOf(LABEL, FULL);
    const a = numbered(frame, 0);
    const b = numbered(frame, 100);
    const job = labelJobRows(frame, 1, a, b, 576);
    expect(job.feedRows).toBe(0);
    expect(job.rows).toBe(336);
    const rows = firstOf(job);
    // Rows 96…319 of this label: the head was already 96 rows into it.
    expect(rows.slice(0, 224)).toEqual(firstOf(a).slice(96));
    // The 2 mm gap, blank.
    expect(rows.slice(224, 240).every((v) => v === 0)).toBe(true);
    // Then the first 96 rows of the next one, before the cut.
    expect(rows.slice(240)).toEqual(firstOf(b).slice(0, 96));
  });

  it('starts a run by sending the label under the head out blank, with the first tag\'s top', () => {
    const frame = frameOf(LABEL, FULL);
    const first = numbered(frame, 0);
    const rows = firstOf(labelJobRows(frame, 0, null, first, 576));
    expect(rows.slice(0, 240).every((v) => v === 0)).toBe(true);
    expect(rows.slice(240)).toEqual(firstOf(first).slice(0, 96));
  });

  it('ends a run with nothing printed on the label after the last', () => {
    const frame = frameOf(LABEL, FULL);
    const rows = firstOf(labelJobRows(frame, 3, numbered(frame, 0), null, 576));
    expect(rows.slice(224).every((v) => v === 0)).toBe(true);
  });

  it('moves one pitch a job, by the run\'s count', () => {
    const frame = frameOf(LABEL, { ...FULL, gapMm: 2.3 });
    let moved = 0;
    for (let j = 0; j < 40; j += 1) {
      moved += labelJobRows(frame, j, numbered(frame, 0), null, 576).rows;
      expect(Math.abs(moved - (j + 1) * 338.4)).toBeLessThanOrEqual(0.5);
    }
  });

  it('a plain job is the label\'s own picture and its feed', () => {
    const frame = frameOf(LABEL, PRINTER);
    const picture = numbered(frame, 0);
    expect(labelJobRows(frame, 2, picture, null, 576)).toEqual({ rows: 224, data: picture.data, feedRows: 112 });
    expect(() => labelJobRows(frame, 0, null, null, 576)).toThrow();
  });
});

describe('labelLeftDots — the label across the head', () => {
  it('centres the label and moves it by the offset', () => {
    expect(labelLeftDots(58, PRINTER)).toBe((576 - 464) / 2);
    expect(labelLeftDots(58, { ...PRINTER, offsetMm: -3 })).toBe(56 - 24);
    // An 80 mm label hangs four millimetres off each end of a 72 mm head.
    expect(labelLeftDots(80, PRINTER)).toBe(-32);
  });
});

/** A box of `w × h` white dots with the listed ones black. */
function box(w: number, h: number, black: Array<[number, number]>): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (const [u, v] of black) rgba.set([0, 0, 0, 255], (v * w + u) * 4);
  return rgba;
}

/** The black dots of a bitmap as `x,y`. */
function dots(bitmap: ReturnType<typeof packLabel>): string[] {
  const out: string[] = [];
  for (let y = 0; y < bitmap.rows; y += 1) {
    bitmapRow(bitmap, y).forEach((dark, x) => dark && out.push(`${x},${y}`));
  }
  return out;
}

describe('packLabel — the drawn box as rows of the head', () => {
  // A 3 × 2 box whose top-left dot is black.
  const corner = box(3, 2, [[0, 0]]);

  it('turns the box clockwise, as the printable does', () => {
    const at = (rotate: 0 | 90 | 180 | 270) =>
      dots(packLabel(corner, 3, 2, rotate, { headDots: 8, leftDots: 0 }));
    expect(at(0)).toEqual(['0,0']);
    // A quarter clockwise: the box's top edge becomes the page's right edge.
    expect(at(90)).toEqual(['1,0']);
    expect(at(180)).toEqual(['2,1']);
    expect(at(270)).toEqual(['0,2']);
    expect(packLabel(corner, 3, 2, 90, { headDots: 8, leftDots: 0 }).rows).toBe(3);
  });

  it('places the label on the head and drops what hangs past it', () => {
    const row = box(4, 1, [[0, 0], [1, 0], [2, 0], [3, 0]]);
    expect(dots(packLabel(row, 4, 1, 0, { headDots: 16, leftDots: 5 }))).toEqual(['5,0', '6,0', '7,0', '8,0']);
    expect(dots(packLabel(row, 4, 1, 0, { headDots: 16, leftDots: -2 }))).toEqual(['0,0', '1,0']);
    expect(dots(packLabel(row, 4, 1, 0, { headDots: 16, leftDots: 14 }))).toEqual(['14,0', '15,0']);
  });

  it('pads rows to whole bytes and puts the leftmost dot in the high bit', () => {
    const bitmap = packLabel(box(1, 1, [[0, 0]]), 1, 1, 0, { headDots: 12, leftDots: 0 });
    expect(bitmap.widthDots).toBe(16);
    expect([...bitmap.data]).toEqual([0x80, 0x00]);
    expect(bitmapBase64(bitmap)).toBe(btoa(String.fromCharCode(0x80, 0x00)));
  });

  it('leaves the lead rows blank above the picture', () => {
    const bitmap = packLabel(box(1, 1, [[0, 0]]), 1, 1, 0, { headDots: 8, leftDots: 0, leadRows: 2 });
    expect(bitmap.rows).toBe(3);
    expect(dots(bitmap)).toEqual(['0,2']);
  });

  it('burns anything darker than light grey and leaves transparent dots as paper', () => {
    const rgba = new Uint8ClampedArray([
      120, 120, 120, 255, // mid grey — the antialiased edge of a thin stroke
      200, 200, 200, 255, // light grey
      0, 0, 0, 0, // transparent black
    ]);
    expect(dots(packLabel(rgba, 3, 1, 0, { headDots: 8, leftDots: 0 }))).toEqual(['0,0']);
  });
});

describe('barcodeDots — the EAN-13 in whole dots', () => {
  const CODE = '4820270362877';

  /** The symbol as one scan line across a head, `left` dots in. */
  function scanLine(roomDots: number, left: number, headDots = 576): boolean[] {
    const symbol = barcodeDots(CODE, roomDots);
    const line = new Array<boolean>(headDots).fill(false);
    for (const bar of symbol.bars) line.fill(true, left + bar.x, left + bar.x + bar.w);
    return line;
  }

  it('gives a 58 mm label three dots a module and a 40 mm one two', () => {
    expect(barcodeDots(CODE, 432)).toMatchObject({ moduleDots: 3, widthDots: 351, tooSmall: false });
    expect(barcodeDots(CODE, 288)).toMatchObject({ moduleDots: 2, widthDots: 234, tooSmall: false });
    // Never wider than three, however much room there is.
    expect(barcodeDots(CODE, 800).moduleDots).toBe(3);
  });

  it('says so when a module would be a single dot', () => {
    expect(barcodeDots(CODE, 150)).toMatchObject({ moduleDots: 1, tooSmall: true });
  });

  it('makes every bar a whole number of modules', () => {
    for (const room of [288, 432]) {
      const symbol = barcodeDots(CODE, room);
      for (const bar of symbol.bars) {
        expect(bar.x % symbol.moduleDots).toBe(0);
        expect(bar.w % symbol.moduleDots).toBe(0);
      }
    }
  });

  it('is read back by a scanner at both sizes, wherever it sits on the head', () => {
    expect(scanEan13(scanLine(432, 112))).toBe(CODE);
    expect(scanEan13(scanLine(288, 171))).toBe(CODE);
    expect(scanEan13(scanLine(288, 40, 384))).toBe(CODE);
  });
});

describe('normalizeLabelPrinter', () => {
  it('reads what was stored and falls back for what was not', () => {
    expect(normalizeLabelPrinter(null)).toEqual(DEFAULT_LABEL_PRINTER);
    expect(
      normalizeLabelPrinter({ printer: 'XP-80', headDots: '384', gapMm: '2,35', cutterMm: 99, offsetMm: -1.26 })
    ).toEqual({ printer: 'XP-80', headDots: 384, gapMm: 2.4, cutterMm: 40, offsetMm: -1.3, fullHeight: false });
    expect(normalizeLabelPrinter({ fullHeight: true }).fullHeight).toBe(true);
    expect(normalizeLabelPrinter({ fullHeight: 'yes' }).fullHeight).toBe(false);
    expect(normalizeLabelPrinter({ printer: '  ', gapMm: 'x' })).toEqual(DEFAULT_LABEL_PRINTER);
  });
});
