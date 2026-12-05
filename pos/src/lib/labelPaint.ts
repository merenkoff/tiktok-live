// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The price label drawn on a canvas, a pixel for a dot of the head
 * (`labelRaster.ts` says why the till draws it itself).
 *
 * It is `PriceLabel` over again — the same `labelLayout` numbers, the same
 * blocks in the same order — because the two must agree: the owner picks the
 * label's size looking at one and gets the other on paper. What differs is
 * only what a 203 dpi head forces: the barcode is laid in whole dots
 * (`barcodeDots`) rather than scaled, and everything ends as black or white.
 *
 * Text is measured by the canvas it is drawn on, so a name is cut where THIS
 * machine's font ends, whichever font «Helvetica Neue, Arial, sans-serif»
 * turned out to be here.
 */

import { ATTRIBUTION_SITE } from './attribution';
import { EAN13_QUIET_LEFT } from './ean13';
import {
  LABEL_ATTRIBUTION_FONT_MM,
  LABEL_GAP_MM,
  LABEL_LINE_HEIGHT,
  priceRowFonts,
  type LabelLayout,
} from './priceLabelLayout';
import {
  HEAD_DOTS_PER_MM,
  barcodeDots,
  mmToDots,
  packLabel,
  type LabelBitmap,
  type LabelFrame,
} from './labelRaster';
import type { PriceTag } from './priceTag';
import { TAG_BARCODE_BAR_MODULES, TAG_BARCODE_HRI_BASELINE, TAG_BARCODE_HRI_MODULES, TAG_BARCODE_VIEW_MODULES } from './priceTagLayout';

const SANS = "'Helvetica Neue', Arial, sans-serif";
const MONO = "'Courier New', monospace";
const ELLIPSIS = '…';

/** Below the bars, in the printable's own proportions: 16 modules, digits 9 tall on a baseline at 14. */
const HRI_ZONE = TAG_BARCODE_VIEW_MODULES - TAG_BARCODE_BAR_MODULES;
const HRI_FONT_SHARE = TAG_BARCODE_HRI_MODULES / HRI_ZONE;
const HRI_BASELINE_SHARE = (TAG_BARCODE_HRI_BASELINE - TAG_BARCODE_BAR_MODULES) / HRI_ZONE;
/** How far the guard bars reach below the others, as a share of that zone. */
const GUARD_SHARE = 5 / HRI_ZONE;

export type Measure = (text: string) => number;

function money(cents: number): string {
  return (cents / 100).toFixed(2).replace(/\.00$/, '');
}

/** The text, or its beginning with «…», whichever fits `maxWidth`. */
export function fitLine(text: string, maxWidth: number, measure: Measure): string {
  if (text === '' || measure(text) <= maxWidth) return text;
  const chars = [...text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(chars.slice(0, mid).join('').trimEnd() + ELLIPSIS) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo === 0 ? '' : chars.slice(0, lo).join('').trimEnd() + ELLIPSIS;
}

/**
 * The text broken into at most `maxLines` lines: at spaces where it can, inside
 * a word where the word alone is wider than the label (an article glued to a
 * name does that), and with «…» on the last line when there is more.
 */
export function wrapLines(text: string, maxWidth: number, maxLines: number, measure: Measure): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  let i = 0;
  while (i < words.length) {
    const word = words[i]!;
    const candidate = line ? `${line} ${word}` : word;
    if (measure(candidate) <= maxWidth) {
      line = candidate;
      i += 1;
      continue;
    }
    if (line) {
      lines.push(line);
      line = '';
      if (lines.length === maxLines) break;
      continue;
    }
    // One word wider than the line: take what fits, leave the rest as a word.
    const chars = [...word];
    let n = 1;
    while (n < chars.length && measure(chars.slice(0, n + 1).join('')) <= maxWidth) n += 1;
    lines.push(chars.slice(0, n).join(''));
    words[i] = chars.slice(n).join('');
    if (words[i] === '') i += 1;
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) {
    lines.push(line);
    line = '';
  }
  // What did not get a line of its own: the last line is cut short with «…».
  // It cannot fit whole — the next word is exactly what did not.
  const rest = [line, ...words.slice(i)].filter(Boolean).join(' ');
  if (rest && lines.length > 0) {
    const last = lines.length - 1;
    lines[last] = fitLine(`${lines[last]} ${rest}`, maxWidth, measure);
  }
  return lines;
}

type Ctx = CanvasRenderingContext2D;

function font(ctx: Ctx, px: number, family: string, bold = false): void {
  ctx.font = `${bold ? '700 ' : ''}${px}px ${family}`;
}

/** The baseline of one line of `px` type in a line box `lineH` tall that starts at `top`. */
function baseline(ctx: Ctx, top: number, lineH: number, px: number): number {
  const m = ctx.measureText('0');
  const asc = m.fontBoundingBoxAscent || px * 0.9;
  const desc = m.fontBoundingBoxDescent || px * 0.21;
  return top + (lineH - (asc + desc)) / 2 + asc;
}

/**
 * Draw one tag into `canvas`, sized to the layout's box in dots. Black on
 * white, upright — `packLabel` turns it onto the roll.
 */
export function paintLabel(
  canvas: HTMLCanvasElement,
  tag: PriceTag,
  layout: LabelLayout
): { barcodeTooSmall: boolean } {
  const d = (mm: number) => mm * HEAD_DOTS_PER_MM;
  const W = mmToDots(layout.box.w);
  const H = mmToDots(layout.box.h);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d context is not available');

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'alphabetic';

  const { fonts, barcode } = layout;
  const lh = LABEL_LINE_HEIGHT;
  const landscape = layout.orientation === 'landscape';
  const padX = d(layout.pad.x);
  const padY = d(layout.pad.y);
  const innerW = W - 2 * padX;
  const gap = d(LABEL_GAP_MM);
  const measure: Measure = (text) => ctx.measureText(text).width;
  // Where a line of running text is anchored: the left edge, or the middle.
  const anchor = landscape ? padX : W / 2;
  const align: CanvasTextAlign = landscape ? 'left' : 'center';

  function textLine(text: string, top: number, px: number, lineH: number): void {
    ctx!.textAlign = align;
    ctx!.fillText(text, anchor, baseline(ctx!, top, lineH, px));
  }

  // ── What the bottom block needs: it is placed from the bottom edge up ────
  const price = `${money(tag.priceCents)} ₴${tag.priceUnit ? `/${tag.priceUnit}` : ''}`;
  const old = tag.compareAtCents != null ? `${money(tag.compareAtCents)} ₴` : null;
  const row = priceRowFonts(layout, price, old, tag.sku);
  const pricePx = d(row.price);
  const oldPx = d(row.old);
  const skuPx = d(fonts.sku);
  const attrPx = d(LABEL_ATTRIBUTION_FONT_MM);
  const rowH = pricePx * lh.price;
  const barcodeH = d(barcode.heightMm);
  const bottomH =
    rowH +
    gap +
    barcodeH +
    (layout.skuOwnLine ? gap + skuPx * lh.text : 0) +
    (layout.attributionRoom ? gap + attrPx * lh.text : 0);
  let by = H - padY - bottomH;

  // ── Top block: store, name, caption ──────────────────────────────────────
  // Never over the price and the barcode: on a label the layout calls cramped
  // the caption is what gives, cut off above the price row, not printed
  // through it.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, Math.max(0, by));
  ctx.clip();
  let y = padY;
  if (layout.showStore) {
    const px = d(fonts.store);
    font(ctx, px, SANS);
    textLine(fitLine(tag.storeName.toUpperCase(), innerW, measure), y, px, px * lh.text);
    y += px * lh.text + gap;
  }
  {
    const px = d(fonts.name);
    font(ctx, px, SANS, true);
    for (const line of wrapLines(tag.productName, innerW, layout.nameLines, measure)) {
      textLine(line, y, px, px * lh.name);
      y += px * lh.name;
    }
  }
  {
    // A weighed good's price per 100 g shares the caption's line, as on the printable.
    const caption = tag.perHundred
      ? [tag.variantLabel, `${money(tag.perHundred.cents)} ₴ ${tag.perHundred.label}`].filter(Boolean).join(' · ')
      : tag.variantLabel;
    const px = d(fonts.variant);
    y += gap;
    font(ctx, px, SANS);
    if (caption) textLine(fitLine(caption, innerW, measure), y, px, px * lh.text);
  }
  ctx.restore();

  // ── Bottom block ─────────────────────────────────────────────────────────

  // The price row: the article on the left in landscape, the prices right or centred.
  font(ctx, pricePx, SANS, true);
  const priceW = measure(price);
  const rowBase = baseline(ctx, by, rowH, pricePx);
  let oldW = 0;
  if (old) {
    font(ctx, oldPx, SANS);
    oldW = measure(old) + oldPx * 0.4;
  }
  const groupW = oldW + priceW;
  const groupX = landscape ? W - padX - groupW : (W - groupW) / 2;
  if (old) {
    font(ctx, oldPx, SANS);
    ctx.textAlign = 'left';
    ctx.fillText(old, groupX, rowBase);
    // A solid strike: a thermal head has no grey to draw a thin one with.
    const thick = Math.max(1, Math.round(oldPx * 0.08));
    ctx.fillRect(Math.round(groupX), Math.round(rowBase - oldPx * 0.32), Math.round(oldW - oldPx * 0.4), thick);
  }
  font(ctx, pricePx, SANS, true);
  ctx.textAlign = 'left';
  ctx.fillText(price, groupX + oldW, rowBase);
  if (landscape && tag.sku) {
    font(ctx, skuPx, MONO);
    ctx.textAlign = 'left';
    ctx.fillText(fitLine(tag.sku, Math.max(0, innerW - groupW - d(1)), measure), padX, rowBase);
  }
  by += rowH + gap;

  // The barcode, in whole dots.
  let barcodeTooSmall = false;
  if (tag.barcode) {
    const symbol = barcodeDots(tag.barcode, Math.floor(innerW));
    barcodeTooSmall = symbol.tooSmall;
    const x0 = Math.round((W - symbol.widthDots) / 2);
    const top = Math.round(by);
    const barH = Math.max(1, Math.round(d(barcode.barMm)));
    const zone = Math.max(0, barcodeH - barH);
    const guardH = barH + Math.round(zone * GUARD_SHARE);
    for (const bar of symbol.bars) ctx.fillRect(x0 + bar.x, top, bar.w, bar.guard ? guardH : barH);

    // The reading line: the first digit out in the left light margin, six
    // under each half. A digit has seven modules to itself.
    const m = symbol.moduleDots;
    const digitPx = Math.min(zone * HRI_FONT_SHARE, m * 11);
    if (digitPx >= 6) {
      const digits = [...tag.barcode];
      const base = top + barH + zone * HRI_BASELINE_SHARE;
      font(ctx, digitPx, MONO);
      ctx.textAlign = 'center';
      ctx.fillText(digits[0]!, x0 + (EAN13_QUIET_LEFT / 2) * m, base);
      digits.slice(1, 7).forEach((digit, i) => {
        ctx.fillText(digit, x0 + (EAN13_QUIET_LEFT + 3 + i * 7 + 3.5) * m, base);
      });
      digits.slice(7).forEach((digit, i) => {
        ctx.fillText(digit, x0 + (EAN13_QUIET_LEFT + 50 + i * 7 + 3.5) * m, base);
      });
    }
  } else {
    font(ctx, skuPx, MONO);
    ctx.textAlign = 'center';
    ctx.fillText('без штрихкоду', W / 2, baseline(ctx, by + (barcodeH - skuPx * lh.text) / 2, skuPx * lh.text, skuPx));
  }
  by += barcodeH;

  if (layout.skuOwnLine) {
    by += gap;
    font(ctx, skuPx, MONO);
    if (tag.sku) textLine(fitLine(tag.sku, innerW, measure), by, skuPx, skuPx * lh.text);
    by += skuPx * lh.text;
  }
  if (layout.attributionRoom) {
    by += gap;
    font(ctx, attrPx, SANS);
    ctx.textAlign = 'center';
    ctx.fillText(ATTRIBUTION_SITE, W / 2, baseline(ctx, by, attrPx * lh.text, attrPx));
  }

  return { barcodeTooSmall };
}

/**
 * One tag as the rows a job sends: drawn, turned onto the roll, placed on the
 * head. `layout` must be the layout of `frame.spec`.
 */
export function renderLabelBitmap(
  tag: PriceTag,
  layout: LabelLayout,
  frame: LabelFrame,
  place: { headDots: number; leftDots: number }
): LabelBitmap {
  const canvas = document.createElement('canvas');
  paintLabel(canvas, tag, layout);
  const ctx = canvas.getContext('2d')!;
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return packLabel(image.data, canvas.width, canvas.height, layout.rotate, {
    headDots: place.headDots,
    leftDots: place.leftDots,
    leadRows: frame.leadRows,
  });
}
