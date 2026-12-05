// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * A price label as the dots of a receipt printer's head (clothing L2b,
 * `TechDocs/POS_CLOTHING.md`).
 *
 * The print dialog was the wrong road for the desktop till: its webview does
 * not honour `@page size`, so the label went to the driver as an ordinary page
 * that the driver then scaled and rasterised as it saw fit — a window nobody
 * asked for, and a squeezed picture. Here the label is drawn by us, one dot of
 * the picture for one dot of the head, and sent as a raw job like a receipt;
 * nothing between this file and the paper is allowed an opinion about size.
 *
 * The printer is the receipt printer the till already has, loaded with a roll
 * of labels that have gaps between them. It has no gap sensor, so the paper is
 * moved by counting: every label is exactly one pitch (label + gap) of rows,
 * and the cut after it lands where the cut before it did, one pitch on. The
 * owner lines the roll up once («Подати й відрізати») and tunes the gap until
 * the cut stays between the labels.
 *
 * One fact shapes everything below: **the knife is past the head.** After a
 * cut made in a gap, the head is already `cutterMm − gapMm / 2` inside the
 * next label, and a receipt printer cannot pull paper back. So once a label
 * has been cut off, the top strip of the one after it is out of reach. Two
 * ways to live with that, the owner's choice (`fullHeight`):
 *
 *  - the plain one: the tag is laid out for the height that is left, under
 *    the strip. Nothing is wasted, every label is a job that needs nothing
 *    from its neighbours, and the tag is that much smaller;
 *  - on the whole label: the strip of the NEXT label is printed before the
 *    cut that frees this one — the head is standing on it anyway. The tag
 *    keeps the label's full height; the price is one blank label at the start
 *    of every run, the one whose strip had already gone by.
 *
 * Pure: geometry, bits and the barcode's bars. The drawing itself needs a
 * canvas and lives in `labelPaint.ts`.
 */

import { EAN13_GUARD_BARS, EAN13_QUIET_LEFT, EAN13_TOTAL_MODULES, ean13Bars } from './ean13';
import { LABEL_HEIGHT_MM, type LabelSpec, type TagRotation } from './priceTagMedia';

/** 203 dpi, the head of every receipt printer the tills have met. */
export const HEAD_DOTS_PER_MM = 8;

/** The head of an 80 mm printer (72 mm) and of a 58 mm one (48 mm), in dots. */
export const LABEL_HEADS = [576, 384] as const;
export type LabelHeadDots = (typeof LABEL_HEADS)[number];

export interface LabelPrinterSettings {
  /** The OS printer labels go to raw. Null — through the print dialog, as before. */
  printer: string | null;
  headDots: LabelHeadDots;
  /** Backing paper between two labels, along the roll. */
  gapMm: number;
  /** From the head's line of dots to the knife. */
  cutterMm: number;
  /** Across the head, from centred: + to the right, − to the left. */
  offsetMm: number;
  /**
   * Print each label's top strip ahead of the cut before it, so the tag has
   * the whole label; the first label of a run then comes out blank.
   */
  fullHeight: boolean;
}

/**
 * 13 mm is where the knife sits on the 80 mm receipt printers we have had on
 * the bench; the owner corrects it by looking at one test label. 2 mm is the
 * gap most rolls of price labels are wound with.
 */
export const DEFAULT_LABEL_PRINTER: LabelPrinterSettings = {
  printer: null,
  headDots: 576,
  gapMm: 2,
  cutterMm: 13,
  offsetMm: 0,
  fullHeight: false,
};

export const LABEL_GAP_RANGE_MM = { min: 0, max: 20 } as const;
export const LABEL_CUTTER_RANGE_MM = { min: 0, max: 40 } as const;
export const LABEL_OFFSET_RANGE_MM = { min: -40, max: 40 } as const;
/** How far «Подати й відрізати» may move the roll in one go. */
export const LABEL_FEED_RANGE_MM = { min: 0, max: 100 } as const;

export const LABEL_PRINTER_KEY = 'pos.priceLabelPrinter';

function num(value: unknown, range: { min: number; max: number }, fallback: number): number {
  if (value == null || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n)) return fallback;
  // A tenth of a millimetre is under one dot; finer is noise.
  return Math.min(range.max, Math.max(range.min, Math.round(n * 10) / 10));
}

export function normalizeLabelPrinter(input: unknown): LabelPrinterSettings {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const d = DEFAULT_LABEL_PRINTER;
  return {
    printer: typeof raw.printer === 'string' && raw.printer.trim() !== '' ? raw.printer : null,
    headDots: Number(raw.headDots) === 384 ? 384 : 576,
    gapMm: num(raw.gapMm, LABEL_GAP_RANGE_MM, d.gapMm),
    cutterMm: num(raw.cutterMm, LABEL_CUTTER_RANGE_MM, d.cutterMm),
    offsetMm: num(raw.offsetMm, LABEL_OFFSET_RANGE_MM, d.offsetMm),
    fullHeight: raw.fullHeight === true,
  };
}

/** Station-local, like the label's size: it describes the printer beside this screen. */
export function loadLabelPrinter(): LabelPrinterSettings {
  try {
    const stored = localStorage.getItem(LABEL_PRINTER_KEY);
    return stored ? normalizeLabelPrinter(JSON.parse(stored)) : DEFAULT_LABEL_PRINTER;
  } catch {
    return DEFAULT_LABEL_PRINTER;
  }
}

export function saveLabelPrinter(settings: LabelPrinterSettings): void {
  try {
    localStorage.setItem(LABEL_PRINTER_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing: the choice just does not stick.
  }
}

export function mmToDots(mm: number): number {
  return Math.round(mm * HEAD_DOTS_PER_MM);
}

export interface LabelFrame {
  /**
   * What the tag is laid out for: the label's width and either the height the
   * head can still reach after a cut, or — `ahead` — the whole label.
   */
  spec: LabelSpec;
  /** The strip at the top of a label that has passed the head by the time the cut before it is made. */
  topStripMm: number;
  /** That strip in rows. */
  stripRows: number;
  /**
   * Blank rows before the picture. Zero on every real printer; non-zero only
   * if the knife were nearer the head than half a gap, when the head would
   * stand in the gap after a cut.
   */
  leadRows: number;
  /** Rows of the picture: `spec.heightMm` in dots. */
  contentRows: number;
  /** One label and one gap, in dots — not rounded, see `feedRowsAfter`. */
  pitchDots: number;
  /**
   * The strip is printed ahead: each job ends with the top of the next label,
   * and a run starts by sending the label under the head out blank.
   */
  ahead: boolean;
}

export type LabelFrameResult =
  | { ok: true; frame: LabelFrame }
  /** The strip under the knife leaves less than the smallest label the layout draws. */
  | { ok: false; reason: 'too_short'; topStripMm: number; leftMm: number };

/**
 * Where one label's picture goes between two cuts.
 *
 * The roll stands as the last cut left it: the middle of a gap at the knife,
 * the head `cutterMm` back. From there a job prints and feeds on until the
 * middle of the NEXT gap is at the knife — one pitch in all, whatever
 * `cutterMm` says. That last part matters: a wrong `cutterMm` only moves the
 * picture up or down the label and can never make the cut drift; only the gap
 * can, and the gap is the number the owner tunes.
 */
export function labelFrame(label: LabelSpec, settings: LabelPrinterSettings): LabelFrameResult {
  const headIn = settings.cutterMm - settings.gapMm / 2;
  const topStripMm = Math.max(0, Math.round(headIn * 100) / 100);
  const leadMm = Math.max(0, -headIn);
  const pitchDots = (label.heightMm + settings.gapMm) * HEAD_DOTS_PER_MM;
  // Nothing to print ahead when the head stands at the label's edge anyway.
  const ahead = settings.fullHeight && topStripMm > 0 && topStripMm < label.heightMm;
  if (ahead) {
    return {
      ok: true,
      frame: {
        spec: { widthMm: label.widthMm, heightMm: label.heightMm, rotate: label.rotate },
        topStripMm,
        stripRows: mmToDots(topStripMm),
        leadRows: 0,
        contentRows: mmToDots(label.heightMm),
        pitchDots,
        ahead: true,
      },
    };
  }
  const leftMm = Math.round((label.heightMm - topStripMm) * 100) / 100;
  if (leftMm < LABEL_HEIGHT_MM.min) return { ok: false, reason: 'too_short', topStripMm, leftMm };
  return {
    ok: true,
    frame: {
      spec: { widthMm: label.widthMm, heightMm: leftMm, rotate: label.rotate },
      topStripMm,
      stripRows: mmToDots(topStripMm),
      leadRows: mmToDots(leadMm),
      contentRows: mmToDots(leftMm),
      pitchDots,
      ahead: false,
    },
  };
}

/** Rows the roll moves for job number `index` (from 0) of a run: one pitch, by the run's count. */
function pitchRows(frame: LabelFrame, index: number): number {
  return Math.round((index + 1) * frame.pitchDots) - Math.round(index * frame.pitchDots);
}

/**
 * Blank rows after label number `index` (from 0) of one run, so that the run
 * has moved exactly `(index + 1)` pitches by its cut.
 *
 * A pitch is rarely a whole number of dots (58 + 2,3 mm is 482,4), and
 * rounding each label on its own would walk the cut off the gap by up to half
 * a dot a label — four millimetres over sixty labels. Rounding the running
 * total instead keeps every cut within half a dot of where it belongs.
 */
export function feedRowsAfter(frame: LabelFrame, index: number): number {
  return Math.max(0, pitchRows(frame, index) - frame.leadRows - frame.contentRows);
}

/** Where the label's left edge falls on the head; negative when it hangs past it. */
export function labelLeftDots(labelWidthMm: number, settings: LabelPrinterSettings): number {
  return Math.round((settings.headDots - labelWidthMm * HEAD_DOTS_PER_MM) / 2 + settings.offsetMm * HEAD_DOTS_PER_MM);
}

/** One bit per dot, rows padded to whole bytes, the leftmost dot in the high bit; 1 is black. */
export interface LabelBitmap {
  widthDots: number;
  rows: number;
  data: Uint8Array;
}

/**
 * Anything darker than light grey burns. A thermal head has no greys, and a
 * thin stroke of small type is mostly antialiasing: cut at the middle, 13-dot
 * letters lose their hairlines and come out broken.
 */
export const LABEL_INK_THRESHOLD = 170;

/**
 * Turn the drawn box into the head's rows.
 *
 * The tag is drawn upright in its own box (`LabelLayout.box`); this puts it on
 * the label as the roll carries it — turned clockwise by `rotate`, the same
 * way `labelTransform` turns the printable — and on the head at `leftDots`.
 * Dots that fall off either end of the head are dropped: an 80 mm label is
 * wider than the 72 mm the head prints.
 */
export function packLabel(
  rgba: ArrayLike<number>,
  boxW: number,
  boxH: number,
  rotate: TagRotation,
  opts: { headDots: number; leftDots: number; leadRows?: number; threshold?: number }
): LabelBitmap {
  const turned = rotate === 90 || rotate === 270;
  const pageW = turned ? boxH : boxW;
  const pageH = turned ? boxW : boxH;
  const lead = opts.leadRows ?? 0;
  const threshold = opts.threshold ?? LABEL_INK_THRESHOLD;
  const stride = Math.ceil(opts.headDots / 8);
  const rows = lead + pageH;
  const data = new Uint8Array(stride * rows);

  for (let y = 0; y < pageH; y += 1) {
    for (let x = 0; x < pageW; x += 1) {
      const headX = x + opts.leftDots;
      if (headX < 0 || headX >= opts.headDots) continue;
      let u: number;
      let v: number;
      switch (rotate) {
        case 90:
          u = y;
          v = boxH - 1 - x;
          break;
        case 180:
          u = boxW - 1 - x;
          v = boxH - 1 - y;
          break;
        case 270:
          u = boxW - 1 - y;
          v = x;
          break;
        default:
          u = x;
          v = y;
      }
      const at = (v * boxW + u) * 4;
      const alpha = rgba[at + 3]! / 255;
      // Over white: a transparent dot is paper.
      const luma =
        (0.299 * rgba[at]! + 0.587 * rgba[at + 1]! + 0.114 * rgba[at + 2]!) * alpha + 255 * (1 - alpha);
      if (luma < threshold) data[(lead + y) * stride + (headX >> 3)]! |= 0x80 >> (headX & 7);
    }
  }
  return { widthDots: stride * 8, rows, data };
}

/** One row of a bitmap as a scan line: true where the head burns. */
export function bitmapRow(bitmap: LabelBitmap, row: number): boolean[] {
  const stride = bitmap.widthDots / 8;
  const out = new Array<boolean>(bitmap.widthDots);
  for (let x = 0; x < bitmap.widthDots; x += 1) {
    out[x] = (bitmap.data[row * stride + (x >> 3)]! & (0x80 >> (x & 7))) !== 0;
  }
  return out;
}

/** What one job carries: rows of picture, then blank rows, then the cut. */
export interface LabelJobRows {
  rows: number;
  data: Uint8Array;
  feedRows: number;
}

/**
 * The rows of job number `index` of a run.
 *
 * Plain (`!frame.ahead`): job `index` is label `index` — its picture, then the
 * feed to the next gap.
 *
 * Ahead: the head starts each job a strip deep in a label, so a job is the
 * REST of `current` (from the strip down), the gap, and the strip of `next`,
 * printed before the cut because the head is on it. Job 0 has no `current`:
 * it sends out the label whose strip went by unprinted when the last run
 * ended, blank. The last job has no `next`. Either way a job is exactly one
 * pitch of rows.
 */
export function labelJobRows(
  frame: LabelFrame,
  index: number,
  current: LabelBitmap | null,
  next: LabelBitmap | null,
  headDots: number
): LabelJobRows {
  if (!frame.ahead) {
    if (!current) throw new Error('a plain label job needs its picture');
    return { rows: current.rows, data: current.data, feedRows: feedRowsAfter(frame, index) };
  }
  const stride = Math.ceil(headDots / 8);
  const strip = Math.min(frame.stripRows, frame.contentRows);
  const rows = Math.max(pitchRows(frame, index), frame.contentRows);
  const data = new Uint8Array(rows * stride);
  if (current) data.set(current.data.subarray(strip * stride, frame.contentRows * stride), 0);
  // The gap between is whatever the pitch leaves; it stays blank.
  if (next) data.set(next.data.subarray(0, strip * stride), (rows - strip) * stride);
  return { rows, data, feedRows: 0 };
}

export interface BarcodeDots {
  /** Dots in one module — a whole number, which is the point. */
  moduleDots: number;
  /** The whole symbol with both light margins: 117 modules. */
  widthDots: number;
  /** Each bar: where it starts inside the symbol and how wide it is, in dots. */
  bars: Array<{ x: number; w: number; guard: boolean }>;
  /** A module of one dot (0,125 mm) is below anything a hand scanner reads. */
  tooSmall: boolean;
}

/** The widest module the label gets: 3 dots is 0,375 mm, 114 % of the GS1 nominal. */
export const LABEL_MAX_MODULE_DOTS = 3;

/**
 * The EAN-13 in whole dots.
 *
 * Through the print dialog a module was whatever the page's scale made it —
 * 2,6 dots, say — and the driver snapped each edge to the nearest dot, so bars
 * of one nominal width came out two and three dots wide in the same symbol.
 * Here a module is 2 or 3 dots exactly, every bar a whole multiple of it.
 *
 * Two dots (0,25 mm) is a little under the GS1 floor of 0,264 mm and is what
 * every receipt printer's own barcode command prints; hand scanners read it.
 */
export function barcodeDots(code: string, roomDots: number): BarcodeDots {
  const moduleDots = Math.max(1, Math.min(LABEL_MAX_MODULE_DOTS, Math.floor(roomDots / EAN13_TOTAL_MODULES)));
  return {
    moduleDots,
    widthDots: EAN13_TOTAL_MODULES * moduleDots,
    bars: ean13Bars(code).map(([start, width]) => ({
      x: (EAN13_QUIET_LEFT + start) * moduleDots,
      w: width * moduleDots,
      guard: EAN13_GUARD_BARS.includes(start),
    })),
    tooSmall: moduleDots < 2,
  };
}

/** Rows of dots as base64 — what the `print_label` command takes. */
export function bytesBase64(data: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < data.length; i += chunk) {
    binary += String.fromCharCode(...data.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function bitmapBase64(bitmap: LabelBitmap): string {
  return bytesBase64(bitmap.data);
}
