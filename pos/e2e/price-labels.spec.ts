import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test, type Page } from '@playwright/test';
import type { LabelPrinterSettings } from '../src/lib/labelRaster';
import type { PriceTag } from '../src/lib/priceTag';
import type { LabelSpec } from '../src/lib/priceTagMedia';
import { scanEan13 } from '../src/test/scannerSim';
import type { ProbeResult } from './_label-probe';

/**
 * Price labels straight to the receipt printer (clothing L2b): the picture the
 * desktop till sends is drawn on a canvas, and a canvas is the one thing the
 * unit tests cannot have. So here the real drawing code runs in a real browser
 * and what comes out — the very rows of a `print_label` job — is read the way
 * a scanner would read the paper.
 *
 * The app is not opened: the direct road exists only in the desktop shell.
 * The code under test is bundled on the spot instead (`_label-probe.ts`).
 */

const dir = path.dirname(fileURLToPath(import.meta.url));

let bundle = '';
test.beforeAll(async () => {
  const out = await build({
    entryPoints: [path.join(dir, '_label-probe.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    // The probe draws; it never prints. `@pos/platform` is the host's barrel
    // (React, the API client) and none of it is needed for a picture.
    alias: { '@pos/platform': path.join(dir, '_label-probe-platform.ts') },
    logLevel: 'silent',
  });
  bundle = out.outputFiles[0]!.text;
});

const PRINTER: LabelPrinterSettings = {
  printer: 'XP-80',
  headDots: 576,
  gapMm: 2,
  cutterMm: 13,
  offsetMm: 0,
  fullHeight: false,
};

const PYJAMAS: PriceTag = {
  storeName: 'Evelin',
  productName: 'Піжама дитяча з начосом «Ведмедик»',
  variantLabel: 'Рожевий · 98/104',
  priceCents: 45000,
  compareAtCents: 59900,
  sku: '068-130',
  barcode: '4820270362877',
  copies: 1,
};
const BODY: PriceTag = {
  storeName: 'Evelin',
  productName: 'Боді з коротким рукавом',
  variantLabel: 'Білий · 62',
  priceCents: 18900,
  compareAtCents: null,
  sku: 'т014',
  barcode: '2900000000018',
  copies: 1,
};

async function probe(page: Page, label: LabelSpec, settings: LabelPrinterSettings, tags: PriceTag[]) {
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: bundle });
  const result = await page.evaluate(
    ([l, s, t]) =>
      (window as unknown as { labelProbe: (l: LabelSpec, s: LabelPrinterSettings, t: PriceTag[]) => ProbeResult }).labelProbe(
        l,
        s,
        t
      ),
    [label, settings, tags] as const
  );
  if (!result.ok) throw new Error(`no plan: ${result.reason}`);
  return result;
}

/** A job's picture as rows of dots: true where the head burns. */
function dotsOf(job: { rows: number; data: string }, headDots: number): boolean[][] {
  const bytes = Buffer.from(job.data, 'base64');
  const stride = headDots / 8;
  expect(bytes.length).toBe(job.rows * stride);
  return Array.from({ length: job.rows }, (_, y) =>
    Array.from({ length: headDots }, (_, x) => (bytes[y * stride + (x >> 3)]! & (0x80 >> (x & 7))) !== 0)
  );
}

/** How many of the lines a scanner could sweep read `code`. */
function reads(lines: boolean[][], code: string): number {
  let count = 0;
  for (const line of lines) {
    try {
      if (scanEan13(line) === code) count += 1;
    } catch {
      // Most lines cross text or nothing; a scanner is just as silent there.
    }
  }
  return count;
}

const columns = (rows: boolean[][]): boolean[][] => rows[0]!.map((_, x) => rows.map((row) => row[x]!));

test('a 58×40 label is drawn in whole dots and its barcode reads', async ({ page }) => {
  const result = await probe(page, { widthMm: 58, heightMm: 40, rotate: 0 }, PRINTER, [PYJAMAS]);
  expect(result.warnings).toEqual([]);
  expect(result.jobs).toHaveLength(1);
  const job = result.jobs[0]!;
  // 28 mm the head can reach, then 14 mm on to the middle of the next gap.
  expect([job.rows, job.feedRows]).toEqual([224, 112]);

  const rows = dotsOf(job, result.headDots);
  // The bars are 6 mm tall: 48 rows a scanner can cross.
  expect(reads(rows, PYJAMAS.barcode!)).toBeGreaterThanOrEqual(40);

  // The name is there above the price, and nothing is printed off the label:
  // the 58 mm label sits in the middle of the 72 mm head.
  expect(rows.slice(0, 60).some((row) => row.some(Boolean))).toBe(true);
  const [from, to] = [result.leftDots, result.leftDots + 58 * 8];
  expect(rows.every((row) => row.every((dark, x) => !dark || (x >= from && x < to)))).toBe(true);
});

test('a 40 mm label gets two dots a module and still reads', async ({ page }) => {
  const result = await probe(page, { widthMm: 40, heightMm: 40, rotate: 0 }, PRINTER, [BODY]);
  expect(result.warnings).not.toContain('barcode_small');
  expect(reads(dotsOf(result.jobs[0]!, result.headDots), BODY.barcode!)).toBeGreaterThanOrEqual(40);
});

test('turned a quarter, the barcode runs along the roll and reads that way', async ({ page }) => {
  // 58×60 leaves 48 mm under the knife's strip — the barcode's length once turned.
  const result = await probe(page, { widthMm: 58, heightMm: 60, rotate: 90 }, PRINTER, [PYJAMAS]);
  expect(result.warnings).not.toContain('barcode_small');
  const rows = dotsOf(result.jobs[0]!, result.headDots);
  expect(reads(rows, PYJAMAS.barcode!)).toBe(0);
  expect(reads(columns(rows), PYJAMAS.barcode!)).toBeGreaterThanOrEqual(40);
});

test('on the whole label a tag is split across two jobs and comes out whole', async ({ page }) => {
  const label: LabelSpec = { widthMm: 58, heightMm: 40, rotate: 0 };
  const result = await probe(page, label, { ...PRINTER, fullHeight: true }, [PYJAMAS, BODY]);
  expect(result.ahead).toBe(true);
  // One blank label, then the two asked for; every job is one 42 mm pitch.
  expect(result.jobs.map((job) => [job.rows, job.feedRows])).toEqual([
    [336, 0],
    [336, 0],
    [336, 0],
  ]);

  const jobs = result.jobs.map((job) => dotsOf(job, result.headDots));
  const strip = result.stripRows;
  const blank = (rows: boolean[][]) => rows.every((row) => !row.some(Boolean));
  // The label that was under the head goes out with nothing on it…
  expect(blank(jobs[0]!.slice(0, 336 - strip))).toBe(true);
  // …and nothing is printed on the one after the last.
  expect(blank(jobs[2]!.slice(336 - strip))).toBe(true);

  // Each tag, put back together from the end of one job and the start of the
  // next, is the label drawn whole: the store's name at its top, a barcode
  // that reads further down.
  for (const [i, tag] of [PYJAMAS, BODY].entries()) {
    const whole = [...jobs[i]!.slice(336 - strip), ...jobs[i + 1]!.slice(0, result.contentRows - strip)];
    expect(whole).toHaveLength(320);
    expect(whole.slice(0, strip).some((row) => row.some(Boolean))).toBe(true);
    expect(reads(whole, tag.barcode!)).toBeGreaterThanOrEqual(40);
  }
});
