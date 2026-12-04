// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * Price labels straight to the receipt printer, one job a label
 * (clothing L2b; `lib/labelRaster.ts` has the geometry and the reasons).
 *
 * «One after another» is meant literally. Every label is its own raw job that
 * ends in its own cut, and the next one is not handed to the system until the
 * printer has had time for the last: the spooler takes a job in milliseconds,
 * so without the pause sixty labels would be queued before the first is out
 * and «Зупинити» would stop nothing — on a roll that turned out to be lined
 * up wrong, that is sixty labels in the bin.
 */

import { printLabel } from '@pos/platform';
import { labelLayout, type LabelLayout, type LabelWarning } from '../../../lib/priceLabelLayout';
import {
  HEAD_DOTS_PER_MM,
  LABEL_FEED_RANGE_MM,
  barcodeDots,
  bytesBase64,
  labelFrame,
  labelJobRows,
  labelLeftDots,
  mmToDots,
  type LabelBitmap,
  type LabelFrame,
  type LabelPrinterSettings,
} from '../../../lib/labelRaster';
import { renderLabelBitmap } from '../../../lib/labelPaint';
import { expandCopies, type PriceTag } from '../../../lib/priceTag';
import type { LabelSpec } from '../../../lib/priceTagMedia';

export interface DirectPlan {
  frame: LabelFrame;
  /** The layout of what the head can reach — `frame.spec`, not the whole label. */
  layout: LabelLayout;
  /** Where the label's left edge falls on the head. */
  leftDots: number;
  headDots: number;
  /**
   * The layout's own, except that the barcode is judged in dots: it is small
   * when a module would be a single dot, whatever the millimetres say.
   */
  warnings: LabelWarning[];
}

export type DirectPlanResult =
  | { ok: true; plan: DirectPlan }
  | { ok: false; reason: 'too_short'; topStripMm: number; leftMm: number };

/** How the chosen label goes through the chosen printer, or why it cannot. */
export function planDirect(
  label: LabelSpec,
  settings: LabelPrinterSettings,
  opts: { attribution?: boolean } = {}
): DirectPlanResult {
  const framed = labelFrame(label, settings);
  if (!framed.ok) return framed;
  const layout = labelLayout(framed.frame.spec, opts);
  const roomDots = Math.floor((layout.box.w - 2 * layout.pad.x) * HEAD_DOTS_PER_MM);
  const warnings: LabelWarning[] = [];
  if (barcodeDots('2900000000018', roomDots).tooSmall) warnings.push('barcode_small');
  if (layout.warnings.includes('cramped')) warnings.push('cramped');
  return {
    ok: true,
    plan: {
      frame: framed.frame,
      layout,
      leftDots: labelLeftDots(label.widthMm, settings),
      headDots: settings.headDots,
      warnings,
    },
  };
}

/** One tag as the rows a job sends. */
export function drawLabel(tag: PriceTag, plan: DirectPlan): LabelBitmap {
  return renderLabelBitmap(tag, plan.layout, plan.frame, { headDots: plan.headDots, leftDots: plan.leftDots });
}

/**
 * How long one label takes to come out and be cut, generously: 60 mm a second
 * is slower than any of these printers runs, and a knife takes about half a
 * second. Only used to pace the queue.
 */
export function labelPauseMs(frame: LabelFrame): number {
  return Math.round(600 + (frame.pitchDots / HEAD_DOTS_PER_MM / 60) * 1000);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Print every copy of every tag, in order, each as its own job with its own
 * cut. Resolves with how many labels went to the printer — fewer than asked
 * when `shouldStop` said so; rejects with the printer's own error, the labels
 * already sent staying sent.
 *
 * On the whole label (`plan.frame.ahead`) there is one job more than there
 * are labels: the first sends out, blank, the label whose top strip the head
 * had already passed, and carries the strip of the first tag (`labelJobRows`).
 */
export async function printLabelsDirect(
  printerName: string,
  tags: PriceTag[],
  plan: DirectPlan,
  opts: {
    onProgress?: (sent: number, total: number) => void;
    shouldStop?: () => boolean;
    /** Replaced in tests; the real pause is `labelPauseMs`. */
    pause?: (ms: number) => Promise<void>;
  } = {}
): Promise<number> {
  const all = expandCopies(tags);
  const pause = opts.pause ?? sleep;
  const { frame } = plan;
  // Copies of one tag are one picture.
  const drawn = new Map<PriceTag, LabelBitmap>();
  const pictureOf = (tag: PriceTag | undefined): LabelBitmap | null => {
    if (!tag) return null;
    let bitmap = drawn.get(tag);
    if (!bitmap) {
      bitmap = drawLabel(tag, plan);
      drawn.set(tag, bitmap);
    }
    return bitmap;
  };
  const encoded = new Map<Uint8Array, string>();
  const base64Of = (data: Uint8Array): string => {
    let text = encoded.get(data);
    if (text === undefined) {
      text = bytesBase64(data);
      encoded.set(data, text);
    }
    return text;
  };

  // Job `j` frees label `j` — or, ahead, label `j − 1`, job 0 being the blank one.
  const lead = frame.ahead ? 1 : 0;
  const jobs = all.length === 0 ? 0 : all.length + lead;
  let sent = 0;
  for (let j = 0; j < jobs; j += 1) {
    if (opts.shouldStop?.()) break;
    const job = labelJobRows(frame, j, pictureOf(all[j - lead]), pictureOf(all[j - lead + 1]), plan.headDots);
    await printLabel(printerName, {
      width_dots: Math.ceil(plan.headDots / 8) * 8,
      rows: job.rows,
      data: base64Of(job.data),
      // By the run's count, not the label's own rounding: see `feedRowsAfter`.
      feed_rows: job.feedRows,
      cut: true,
    });
    if (j >= lead) {
      sent += 1;
      opts.onProgress?.(sent, all.length);
    }
    if (j < jobs - 1) await pause(labelPauseMs(frame));
  }
  return sent;
}

/**
 * Move the roll on by `mm` and cut — how a new roll is lined up: the first
 * cut shows where the knife is, the second, after the measured distance, puts
 * it in a gap.
 */
export function feedAndCut(settings: LabelPrinterSettings & { printer: string }, mm: number): Promise<void> {
  const bounded = Math.min(LABEL_FEED_RANGE_MM.max, Math.max(LABEL_FEED_RANGE_MM.min, mm));
  return printLabel(settings.printer, {
    width_dots: Math.ceil(settings.headDots / 8) * 8,
    rows: 0,
    data: '',
    feed_rows: mmToDots(bounded),
    cut: true,
  });
}
