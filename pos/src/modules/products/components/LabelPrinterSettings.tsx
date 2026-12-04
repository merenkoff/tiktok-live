// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useRef, useState } from 'react';
import { Segmented } from '@pos/platform/ui';
import type { PrinterInfo } from '@pos/platform';
import {
  HEAD_DOTS_PER_MM,
  LABEL_CUTTER_RANGE_MM,
  LABEL_FEED_RANGE_MM,
  LABEL_GAP_RANGE_MM,
  LABEL_OFFSET_RANGE_MM,
  normalizeLabelPrinter,
  type LabelPrinterSettings as Settings,
} from '../../../lib/labelRaster';
import { formatMm, type LabelSpec } from '../../../lib/priceTagMedia';
import type { PriceTag } from '../../../lib/priceTag';
import { drawLabel, type DirectPlanResult } from '../lib/labelPrint';

const HEAD_OPTIONS = [
  { value: '576', label: '80 мм' },
  { value: '384', label: '58 мм' },
] as const;

/** CSS pixels in a millimetre on screen. */
const MM_PX = 96 / 25.4;
const PREVIEW_MAX = { w: 230, h: 210 };

function parseMm(text: string): number | null {
  const n = Number(text.replace(',', '.').trim());
  return text.trim() !== '' && Number.isFinite(n) ? n : null;
}

/**
 * A millimetre figure typed as text: «2,» on the way to «2,3» must not be
 * rewritten under the owner's fingers, so the number is taken when it reads as
 * one and is in range, and the box is tidied when they leave it.
 */
function MmField({
  label,
  hint,
  value,
  range,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  range: { min: number; max: number };
  onChange: (next: number) => void;
}) {
  const [text, setText] = useState(formatMm(value));
  const shown = useRef(value);
  // The value changed from outside (another field's save normalised it).
  useEffect(() => {
    if (shown.current !== value) {
      shown.current = value;
      setText(formatMm(value));
    }
  }, [value]);

  return (
    <label className="block">
      <span className="block text-[13px] text-sq-secondary mb-1">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={label}
        className="sq-input w-24 text-right tabular-nums"
        onChange={(e) => {
          setText(e.target.value);
          const n = parseMm(e.target.value);
          if (n != null && n >= range.min && n <= range.max) {
            shown.current = Math.round(n * 10) / 10;
            onChange(n);
          }
        }}
        onBlur={() => setText(formatMm(value))}
      />
      {hint && <span className="block text-[12px] text-sq-muted mt-1 leading-snug max-w-[13rem]">{hint}</span>}
    </label>
  );
}

/**
 * The label as the head will lay it down — the very dots of the job, not a
 * drawing of them — under the strip the head cannot reach.
 *
 * Grey at a side is where the label hangs past the head: an 80 mm label on a
 * head that prints 72, or a label pushed off it by the offset.
 */
export function LabelDotsPreview({
  label,
  plan,
  sample,
}: {
  label: LabelSpec;
  plan: DirectPlanResult;
  sample: PriceTag;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const scale = Math.min(1, PREVIEW_MAX.w / (label.widthMm * MM_PX), PREVIEW_MAX.h / (label.heightMm * MM_PX));
  const ok = plan.ok ? plan.plan : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !ok) return;
    try {
      const bitmap = drawLabel(sample, ok);
      const width = Math.round(label.widthMm * HEAD_DOTS_PER_MM);
      canvas.width = width;
      canvas.height = bitmap.rows;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas');
      const image = ctx.createImageData(width, bitmap.rows);
      const stride = bitmap.widthDots / 8;
      for (let y = 0; y < bitmap.rows; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const headX = x + ok.leftDots;
          const onHead = headX >= 0 && headX < ok.headDots;
          const dark = onHead && (bitmap.data[y * stride + (headX >> 3)]! & (0x80 >> (headX & 7))) !== 0;
          const shade = dark ? 0 : onHead ? 255 : 214;
          const at = (y * width + x) * 4;
          image.data[at] = shade;
          image.data[at + 1] = shade;
          image.data[at + 2] = shade;
          image.data[at + 3] = 255;
        }
      }
      ctx.putImageData(image, 0, 0);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [ok, sample, label.widthMm]);

  const w = label.widthMm * MM_PX * scale;
  const h = label.heightMm * MM_PX * scale;
  // On the whole label there is no strip to show: it is printed ahead.
  const strip = ok && !ok.frame.ahead ? ok.frame.topStripMm * MM_PX * scale : 0;

  return (
    <figure className="shrink-0 flex flex-col items-center" aria-label="Попередній вигляд наліпки">
      <figcaption className="text-[12px] text-sq-muted mb-1.5">↑ цей край виходить із принтера першим</figcaption>
      <div
        data-testid="label-dots-preview"
        className="ring-1 ring-sq-divider rounded-[3px] overflow-hidden bg-white shadow-[0_1px_4px_rgba(0,0,0,.08)] flex flex-col"
        style={{ width: w, height: h }}
      >
        {ok && (
          <>
            <div
              className="shrink-0 grid place-items-center text-[10px] leading-none text-sq-muted bg-sq-sidebar"
              style={{ height: strip }}
            >
              {strip >= 14 && 'сюди голівка не дістає'}
            </div>
            <canvas
              ref={canvasRef}
              className="block"
              style={{ width: w, height: h - strip, imageRendering: 'pixelated' }}
            />
          </>
        )}
      </div>
      <p className="text-[12px] text-sq-muted mt-1.5 tabular-nums">
        {formatMm(label.widthMm)} × {formatMm(label.heightMm)} мм
        {ok && (ok.frame.ahead ? ', друк — на всю висоту' : `, друк — нижні ${formatMm(ok.frame.spec.heightMm)} мм`)}
      </p>
      {failed && <p className="text-[12px] text-amber-700 mt-1">Не вдалося намалювати наліпку</p>}
    </figure>
  );
}

/**
 * Where labels go from this desktop till: through the print dialog, as they
 * always could, or straight to the receipt printer — and, for that road, the
 * three numbers that put the picture on the label and the cut in the gap.
 */
export function LabelPrinterSettings({
  value,
  onChange,
  printers,
  plan,
  busy,
  onFeedAndCut,
}: {
  value: Settings;
  onChange: (next: Settings) => void;
  /** Null while the system is being asked. */
  printers: PrinterInfo[] | null;
  plan: DirectPlanResult | null;
  busy: boolean;
  onFeedAndCut: (mm: number) => void;
}) {
  const [feedMm, setFeedMm] = useState(0);
  const set = (next: Partial<Settings>) => onChange(normalizeLabelPrinter({ ...value, ...next }));
  // A printer chosen earlier and unplugged since stays in the list, so the
  // choice is not silently swapped for the dialog.
  const names = (printers ?? []).map((p) => p.name);
  const listed = value.printer && !names.includes(value.printer) ? [value.printer, ...names] : names;

  return (
    <div className="space-y-3.5">
      <label className="block">
        <span className="block text-[13px] font-semibold text-sq-secondary mb-1.5">Як друкувати наліпки</span>
        <select
          className="sq-input max-w-sm"
          aria-label="Як друкувати наліпки"
          value={value.printer ?? ''}
          onChange={(e) => set({ printer: e.target.value || null })}
        >
          <option value="">Через вікно друку</option>
          {listed.map((name) => (
            <option key={name} value={name}>
              Одразу на принтер: {name}
            </option>
          ))}
        </select>
        {printers === null && <span className="block text-[12px] text-sq-muted mt-1">Шукаю принтери…</span>}
        {printers !== null && printers.length === 0 && (
          <span className="block text-[12px] text-sq-muted mt-1">Система не показала жодного принтера.</span>
        )}
      </label>

      {value.printer && (
        <>
          <p className="text-[13px] text-sq-secondary leading-snug">
            Чековий принтер із рулоном наліпок: без вікна друку, кожна наліпка — окреме завдання, після кожної —
            відріз. Датчика проміжку такий принтер не має, тож стрічку він відміряє сам: наліпка плюс проміжок.
          </p>

          <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
            <div>
              <p className="text-[13px] text-sq-secondary mb-1">Принтер</p>
              <Segmented
                ariaLabel="Ширина принтера"
                value={String(value.headDots) as '576' | '384'}
                options={HEAD_OPTIONS}
                onChange={(next) => set({ headDots: next === '384' ? 384 : 576 })}
              />
            </div>
            <MmField
              label="Проміжок між наліпками, мм"
              hint="Зріз щоразу з'їжджає на наступну наліпку — зменште; на щойно надруковану — збільште."
              value={value.gapMm}
              range={LABEL_GAP_RANGE_MM}
              onChange={(gapMm) => set({ gapMm })}
            />
            <MmField
              label="Від голівки до ножа, мм"
              hint="Низ цінника не вміщається на наліпку — збільште; унизу порожньо — зменште."
              value={value.cutterMm}
              range={LABEL_CUTTER_RANGE_MM}
              onChange={(cutterMm) => set({ cutterMm })}
            />
            <MmField
              label="Зсув по ширині, мм"
              hint="Плюс — правіше, мінус — лівіше."
              value={value.offsetMm}
              range={LABEL_OFFSET_RANGE_MM}
              onChange={(offsetMm) => set({ offsetMm })}
            />
          </div>

          {plan && !plan.ok && (
            <p className="rounded-xl bg-amber-50 text-amber-800 px-4 py-2.5 text-sm" role="alert">
              Наліпка закоротка для такого друку: верхні {formatMm(plan.topStripMm)} мм голівка не дістає, для
              цінника лишається {formatMm(Math.max(0, plan.leftMm))} мм. Увімкніть «На всю висоту наліпки» нижче
              або візьміть вищу наліпку.
            </p>
          )}
          {plan?.ok && !plan.plan.frame.ahead && plan.plan.frame.topStripMm > 0 && (
            <p className="text-[13px] text-sq-secondary leading-snug">
              Верхні {formatMm(plan.plan.frame.topStripMm)} мм кожної наліпки лишаються порожні: ніж стоїть далі за
              голівку, і коли він ріже проміжок, голівка вже на наступній наліпці. Цінник розкладено на решту
              висоти.
            </p>
          )}

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              className="mt-1 w-4 h-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]"
              checked={value.fullHeight}
              onChange={(e) => set({ fullHeight: e.target.checked })}
            />
            <span>
              <span className="block text-[15px] text-sq-text">На всю висоту наліпки</span>
              <span className="block text-[13px] text-sq-secondary leading-snug">
                Верх наступної наліпки принтер друкує ще до відрізу попередньої, тож смуга під ножем не пропадає.
                Натомість перша наліпка кожного запуску виходить порожня: її верх голівку вже проминув.
              </span>
            </span>
          </label>

          <div className="rounded-xl bg-sq-sidebar px-4 py-3 space-y-2.5">
            <p className="text-[13px] font-semibold text-sq-secondary">Виставити рулон</p>
            <div className="flex flex-wrap items-end gap-2">
              <MmField
                label="Подати, мм"
                value={feedMm}
                range={LABEL_FEED_RANGE_MM}
                onChange={(mm) => setFeedMm(Math.round(mm * 10) / 10)}
              />
              <button
                type="button"
                className="sq-btn-quiet !min-h-11"
                disabled={busy}
                onClick={() => onFeedAndCut(feedMm)}
              >
                Подати й відрізати
              </button>
            </div>
            <ol className="text-[13px] text-sq-secondary leading-snug list-decimal pl-5 space-y-1">
              <li>
                «Подати й відрізати» з 0 мм — зріз покаже, де ніж. Виміряйте від зрізу до середини найближчого
                проміжку, впишіть і натисніть ще раз: зріз стане в проміжок.
              </li>
              <li>«Пробний друк» — одна наліпка. Якщо цінник сидить не там, поправте цифри вище.</li>
              <li>
                Надрукуйте п'ять підряд. Якщо зріз потроху сповзає — змініть проміжок на стільки, на скільки він
                сповзає за одну наліпку.
              </li>
            </ol>
          </div>
        </>
      )}
    </div>
  );
}
