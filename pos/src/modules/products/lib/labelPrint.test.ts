// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LabelJob } from '@pos/platform';
import { DEFAULT_LABEL_PRINTER, type LabelPrinterSettings } from '../../../lib/labelRaster';
import type { PriceTag } from '../../../lib/priceTag';
import type { LabelSpec } from '../../../lib/priceTagMedia';

const printLabel = vi.fn<(printer: string, job: LabelJob) => Promise<void>>();
vi.mock('@pos/platform', () => ({ printLabel: (printer: string, job: LabelJob) => printLabel(printer, job) }));

// jsdom has no canvas. The picture is replaced by rows that say whose they
// are: every byte of a tag's label is the tag's price in hryvnias.
const renderLabelBitmap = vi.fn(
  (tag: PriceTag, _layout: unknown, frame: { leadRows: number; contentRows: number }, place: { headDots: number }) => {
    const rows = frame.leadRows + frame.contentRows;
    return {
      widthDots: place.headDots,
      rows,
      data: new Uint8Array((rows * place.headDots) / 8).fill(tag.priceCents / 100),
    };
  }
);
vi.mock('../../../lib/labelPaint', () => ({
  renderLabelBitmap: (...args: Parameters<typeof renderLabelBitmap>) => renderLabelBitmap(...args),
}));

const { feedAndCut, labelPauseMs, planDirect, printLabelsDirect } = await import('./labelPrint');

const LABEL: LabelSpec = { widthMm: 58, heightMm: 40, rotate: 0 };
const PRINTER: LabelPrinterSettings = { ...DEFAULT_LABEL_PRINTER, printer: 'XP-80' };

function tag(priceUah: number, copies: number): PriceTag {
  return {
    storeName: 'Evelin',
    productName: 'Піжама',
    variantLabel: '98/104',
    priceCents: priceUah * 100,
    compareAtCents: null,
    sku: null,
    barcode: '4820270362877',
    copies,
  };
}

function planOf(settings: LabelPrinterSettings = PRINTER, label: LabelSpec = LABEL) {
  const result = planDirect(label, settings);
  if (!result.ok) throw new Error('expected a plan');
  return result.plan;
}

/** The first byte of every row of a job's picture. */
function rowsOf(job: LabelJob): number[] {
  const bytes = Uint8Array.from(atob(job.data), (c) => c.charCodeAt(0));
  const stride = job.width_dots / 8;
  return Array.from({ length: job.rows }, (_, r) => bytes[r * stride]!);
}

const noPause = () => Promise.resolve();

beforeEach(() => {
  printLabel.mockReset().mockResolvedValue(undefined);
  renderLabelBitmap.mockClear();
});

describe('planDirect', () => {
  it('lays the tag out for what the head can reach and centres it on the head', () => {
    const plan = planOf();
    expect(plan.layout.page).toEqual({ w: 58, h: 28 });
    expect(plan.leftDots).toBe(56);
    expect(plan.headDots).toBe(576);
    expect(plan.warnings).toEqual([]);
  });

  it('says when the label is too short for the plain way', () => {
    expect(planDirect({ widthMm: 58, heightMm: 25, rotate: 0 }, PRINTER)).toMatchObject({
      ok: false,
      reason: 'too_short',
    });
  });

  it('warns about a barcode that would be a dot a module', () => {
    // Turned a quarter, the barcode runs along the 28 mm that are left.
    expect(planOf(PRINTER, { ...LABEL, rotate: 90 }).warnings).toContain('barcode_small');
  });
});

describe('printLabelsDirect — one job a label, each with its cut', () => {
  it('sends every copy in order as its own job that ends in a cut', async () => {
    const sent = await printLabelsDirect('XP-80', [tag(450, 2), tag(690, 1)], planOf(), { pause: noPause });
    expect(sent).toBe(3);
    expect(printLabel).toHaveBeenCalledTimes(3);
    const jobs = printLabel.mock.calls.map(([printer, job]) => ({ printer, job }));
    expect(jobs.every((j) => j.printer === 'XP-80' && j.job.cut)).toBe(true);
    expect(jobs.map((j) => rowsOf(j.job)[0])).toEqual([450 & 0xff, 450 & 0xff, 690 & 0xff]);
    // 28 mm of picture and 14 mm on to the next gap: 42 mm a label.
    expect(jobs.map((j) => [j.job.width_dots, j.job.rows, j.job.feed_rows])).toEqual([
      [576, 224, 112],
      [576, 224, 112],
      [576, 224, 112],
    ]);
  });

  it('draws a tag once however many copies it has', async () => {
    await printLabelsDirect('XP-80', [tag(450, 5)], planOf(), { pause: noPause });
    expect(renderLabelBitmap).toHaveBeenCalledTimes(1);
    expect(printLabel).toHaveBeenCalledTimes(5);
  });

  it('waits for one label to come out before handing over the next', async () => {
    const order: string[] = [];
    printLabel.mockImplementation(async () => {
      order.push('job');
    });
    const plan = planOf();
    await printLabelsDirect('XP-80', [tag(450, 3)], plan, {
      pause: async (ms) => {
        order.push(`pause ${ms}`);
      },
    });
    const wait = `pause ${labelPauseMs(plan.frame)}`;
    expect(order).toEqual(['job', wait, 'job', wait, 'job']);
    expect(labelPauseMs(plan.frame)).toBe(1300);
  });

  it('stops between labels when asked and says how many went', async () => {
    let asked = 0;
    const progress: Array<[number, number]> = [];
    const sent = await printLabelsDirect('XP-80', [tag(450, 6)], planOf(), {
      pause: noPause,
      shouldStop: () => (asked += 1) > 2,
      onProgress: (done, total) => progress.push([done, total]),
    });
    expect(sent).toBe(2);
    expect(printLabel).toHaveBeenCalledTimes(2);
    expect(progress).toEqual([
      [1, 6],
      [2, 6],
    ]);
  });

  it('passes the printer\'s refusal on and sends nothing after it', async () => {
    printLabel.mockResolvedValueOnce(undefined).mockRejectedValueOnce('Принтер "XP-80" не знайдено');
    await expect(printLabelsDirect('XP-80', [tag(450, 4)], planOf(), { pause: noPause })).rejects.toBe(
      'Принтер "XP-80" не знайдено'
    );
    expect(printLabel).toHaveBeenCalledTimes(2);
  });

  it('sends nothing for nothing', async () => {
    expect(await printLabelsDirect('XP-80', [tag(450, 0)], planOf(), { pause: noPause })).toBe(0);
    expect(printLabel).not.toHaveBeenCalled();
  });
});

describe('printLabelsDirect on the whole label', () => {
  const FULL = { ...PRINTER, fullHeight: true };

  it('sends one blank label first, then every tag whole across two jobs', async () => {
    const progress: number[] = [];
    const sent = await printLabelsDirect('XP-80', [tag(450, 1), tag(690, 1)], planOf(FULL), {
      pause: noPause,
      onProgress: (done) => progress.push(done),
    });
    expect(sent).toBe(2);
    expect(progress).toEqual([1, 2]);
    expect(printLabel).toHaveBeenCalledTimes(3);
    const jobs = printLabel.mock.calls.map(([, job]) => job);
    expect(jobs.every((job) => job.cut && job.rows === 336 && job.feed_rows === 0)).toBe(true);

    const a = 450 & 0xff;
    const b = 690 & 0xff;
    const [blank, first, second] = jobs.map(rowsOf);
    // The label under the head goes out blank, carrying the first tag's top strip.
    expect(blank!.slice(0, 240).every((v) => v === 0)).toBe(true);
    expect(blank!.slice(240).every((v) => v === a)).toBe(true);
    // The rest of the first tag, the gap, the top of the second.
    expect(first!.slice(0, 224).every((v) => v === a)).toBe(true);
    expect(first!.slice(224, 240).every((v) => v === 0)).toBe(true);
    expect(first!.slice(240).every((v) => v === b)).toBe(true);
    // The rest of the second, and nothing on the label after it.
    expect(second!.slice(0, 224).every((v) => v === b)).toBe(true);
    expect(second!.slice(224).every((v) => v === 0)).toBe(true);
  });

  it('counts labels, not jobs, when stopped', async () => {
    let asked = 0;
    const sent = await printLabelsDirect('XP-80', [tag(450, 5)], planOf(FULL), {
      pause: noPause,
      shouldStop: () => (asked += 1) > 3,
    });
    expect(printLabel).toHaveBeenCalledTimes(3);
    expect(sent).toBe(2);
  });
});

describe('feedAndCut — lining a roll up', () => {
  it('is a job with no picture: blank rows and a cut', async () => {
    await feedAndCut({ ...PRINTER, printer: 'XP-80' }, 7.5);
    expect(printLabel).toHaveBeenCalledWith('XP-80', { width_dots: 576, rows: 0, data: '', feed_rows: 60, cut: true });
  });

  it('keeps the distance within what one go may move', async () => {
    await feedAndCut({ ...PRINTER, printer: 'XP-80', headDots: 384 }, 500);
    expect(printLabel.mock.calls[0]![1]).toMatchObject({ width_dots: 384, feed_rows: 800 });
    await feedAndCut({ ...PRINTER, printer: 'XP-80' }, -4);
    expect(printLabel.mock.calls[1]![1]).toMatchObject({ feed_rows: 0, cut: true });
  });
});
