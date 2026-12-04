// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LabelJob, PosShell, Product } from '@pos/platform';
import { PosShellContext } from '@pos/platform';
import { LABEL_PRINTER_KEY } from '../../../lib/labelRaster';
import { TAG_MEDIA_KEY } from '../../../lib/priceTagMedia';
import { triggerPrint } from '../../../lib/triggerPrint';
import { PriceTagsDialog } from './PriceTagsDialog';

/**
 * Labels straight to the receipt printer (clothing L2b). What this file pins
 * is the road: on the desktop till with a printer chosen, «Друкувати» makes
 * raw jobs — one a label — and never opens the print dialog; everywhere else
 * nothing changed.
 */

vi.mock('../../../lib/triggerPrint', () => ({ triggerPrint: vi.fn() }));

const listPrinters = vi.fn();
const printLabel = vi.fn<(printer: string, job: LabelJob) => Promise<void>>();
vi.mock('@pos/platform', async (original) => ({
  ...(await original<typeof import('@pos/platform')>()),
  listPrinters: () => listPrinters(),
  printLabel: (printer: string, job: LabelJob) => printLabel(printer, job),
}));

// jsdom has no canvas to draw a label on; the picture is blank rows of the
// right size. The drawing itself is driven in a real browser (e2e).
vi.mock('../../../lib/labelPaint', () => ({
  renderLabelBitmap: (
    _tag: unknown,
    _layout: unknown,
    frame: { leadRows: number; contentRows: number },
    place: { headDots: number }
  ) => {
    const rows = frame.leadRows + frame.contentRows;
    return { widthDots: place.headDots, rows, data: new Uint8Array((rows * place.headDots) / 8) };
  },
}));

beforeAll(() => {
  // The preview paints the job's dots; give it something to paint on.
  HTMLCanvasElement.prototype.getContext = (() => ({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => {},
  })) as unknown as HTMLCanvasElement['getContext'];
});

beforeEach(() => {
  listPrinters.mockReset().mockResolvedValue([
    { name: 'XP-80', is_default: true, driver: 'Generic' },
    { name: 'HP LaserJet', is_default: false, driver: 'HP' },
  ]);
  printLabel.mockReset().mockResolvedValue(undefined);
  vi.mocked(triggerPrint).mockClear();
  // The station prints on labels, as it chose last time.
  localStorage.setItem(
    TAG_MEDIA_KEY,
    JSON.stringify({ kind: 'label', paper: 58, label: { widthMm: 58, heightMm: 40, rotate: 0 } })
  );
});

afterEach(() => localStorage.clear());

function product(quantity: number): Product {
  return {
    id: 1,
    name: 'Піжама',
    kind: 'simple',
    stock_mode: 'own',
    one_off: false,
    sellable: true,
    image_url: null,
    needs_review: false,
    tags: [],
    modifier_groups: [],
    variants: [
      {
        id: 10,
        product_id: 1,
        label: 'Рожевий · 98/104',
        attributes: {},
        unit: 'шт',
        price_cents: 45000,
        compare_at_cents: null,
        cost_cents: null,
        sku: '068-130',
        barcode: '4820270362877',
        quantity,
        is_active: true,
        components: [],
      },
    ],
  } as unknown as Product;
}

function open(shell: PosShell, quantity = 1) {
  return render(
    <PosShellContext.Provider value={shell}>
      <PriceTagsDialog
        products={[product(quantity)]}
        storeName="Evelin"
        onClose={vi.fn()}
        onBarcodeGenerated={vi.fn()}
      />
    </PosShellContext.Provider>
  );
}

/** Open the label's settings and choose the receipt printer for labels. */
async function chooseDirect() {
  fireEvent.click(screen.getByRole('button', { name: 'Змінити' }));
  const select = await screen.findByLabelText('Як друкувати наліпки');
  await screen.findByRole('option', { name: 'Одразу на принтер: XP-80' });
  fireEvent.change(select, { target: { value: 'XP-80' } });
}

describe('where labels can go straight to a printer', () => {
  it('not on the web: there the print dialog is the only road', () => {
    open('web');
    fireEvent.click(screen.getByRole('button', { name: 'Змінити' }));
    expect(screen.queryByLabelText('Як друкувати наліпки')).toBeNull();
    expect(listPrinters).not.toHaveBeenCalled();
    expect(screen.getByText(/У вікні друку оберіть принтер наліпок/)).toBeInTheDocument();
  });

  it('on the desktop till it offers the system\'s printers, and the dialog stays the default', async () => {
    open('cashier');
    fireEvent.click(screen.getByRole('button', { name: 'Змінити' }));
    const select = (await screen.findByLabelText('Як друкувати наліпки')) as HTMLSelectElement;
    await screen.findByRole('option', { name: 'Одразу на принтер: HP LaserJet' });
    expect(select.value).toBe('');
    // Nothing chosen: «Друкувати» is the print dialog, as before.
    fireEvent.click(screen.getByRole('button', { name: /Друкувати 1/ }));
    await waitFor(() => expect(triggerPrint).toHaveBeenCalled());
    expect(printLabel).not.toHaveBeenCalled();
  });
});

describe('labels straight to the receipt printer', () => {
  it('prints a label as a raw job with its cut and never opens the print dialog', async () => {
    open('cashier');
    await chooseDirect();
    fireEvent.click(screen.getByRole('button', { name: /Друкувати 1/ }));

    await screen.findByText('На принтер пішло наліпок: 1.');
    expect(triggerPrint).not.toHaveBeenCalled();
    expect(document.querySelector('.price-tag-print-area')).toBeNull();
    expect(printLabel).toHaveBeenCalledTimes(1);
    const [printer, job] = printLabel.mock.calls[0]!;
    expect(printer).toBe('XP-80');
    // 58×40 with a 2 mm gap and the knife 13 mm on: 28 mm of picture, 14 mm of feed.
    expect(job).toMatchObject({ width_dots: 576, rows: 224, feed_rows: 112, cut: true });
  });

  it('remembers the printer and its numbers at this station', async () => {
    open('cashier');
    await chooseDirect();
    fireEvent.change(screen.getByLabelText('Проміжок між наліпками, мм'), { target: { value: '3,5' } });
    expect(JSON.parse(localStorage.getItem(LABEL_PRINTER_KEY)!)).toMatchObject({ printer: 'XP-80', gapMm: 3.5 });

    fireEvent.click(screen.getByRole('button', { name: 'Пробний друк' }));
    await screen.findByText('На принтер пішло наліпок: 1.');
    // The pitch followed the gap: 40 + 3,5 mm is 348 rows.
    const job = printLabel.mock.calls[0]![1];
    expect(job.rows + job.feed_rows).toBe(348);
  });

  it('says what the head cannot reach, and takes it back on the whole label', async () => {
    open('cashier');
    await chooseDirect();
    expect(screen.getByText(/Верхні 12 мм кожної наліпки лишаються порожні/)).toBeInTheDocument();
    expect(screen.getByText(/друк — нижні 28 мм/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /На всю висоту наліпки/ }));
    expect(screen.queryByText(/лишаються порожні/)).toBeNull();
    expect(screen.getByText(/друк — на всю висоту/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Друкувати 1/ }));
    await screen.findByText('На принтер пішло наліпок: 1.', undefined, { timeout: 4000 });
    // One blank label ahead of the one asked for; both a whole pitch, both cut.
    expect(printLabel.mock.calls.map(([, job]) => [job.rows, job.feed_rows, job.cut])).toEqual([
      [336, 0, true],
      [336, 0, true],
    ]);
  });

  it('refuses a label too short for the plain way instead of printing half a tag', async () => {
    localStorage.setItem(
      TAG_MEDIA_KEY,
      JSON.stringify({ kind: 'label', paper: 58, label: { widthMm: 58, heightMm: 25, rotate: 0 } })
    );
    open('cashier');
    await chooseDirect();
    expect(screen.getByRole('alert')).toHaveTextContent('Наліпка закоротка для такого друку');
    expect(screen.getByRole('button', { name: /Друкувати 1/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Пробний друк' })).toBeDisabled();
  });

  it('lines a roll up with a feed and a cut that print nothing', async () => {
    open('cashier');
    await chooseDirect();
    fireEvent.change(screen.getByLabelText('Подати, мм'), { target: { value: '7,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Подати й відрізати' }));
    await waitFor(() => expect(printLabel).toHaveBeenCalledTimes(1));
    expect(printLabel.mock.calls[0]![1]).toEqual({ width_dots: 576, rows: 0, data: '', feed_rows: 60, cut: true });
  });

  it('can be stopped between labels', async () => {
    open('cashier', 3);
    await chooseDirect();
    fireEvent.click(screen.getByRole('button', { name: /Друкувати 3/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Зупинити · 1 з 3' }));
    await screen.findByText('Зупинено: на принтер пішло 1 з 3.', undefined, { timeout: 4000 });
    expect(printLabel).toHaveBeenCalledTimes(1);
  });

  it('says what the printer said when it refuses', async () => {
    printLabel.mockRejectedValue('Принтер "XP-80" не знайдено');
    open('cashier');
    await chooseDirect();
    fireEvent.click(screen.getByRole('button', { name: /Друкувати 1/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Принтер не прийняв наліпку: Принтер "XP-80" не знайдено. Надіслано 0 з 1.'
    );
  });

  it('still prints A4 sheets through the dialog', async () => {
    open('cashier');
    await chooseDirect();
    fireEvent.click(screen.getByRole('button', { name: /Друк на А4/ }));
    await waitFor(() => expect(triggerPrint).toHaveBeenCalled());
    expect(printLabel).not.toHaveBeenCalled();
  });
});
