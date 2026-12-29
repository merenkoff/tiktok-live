// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, formatUah, unitPriceLabel, useAuthStore, useVertical, WEIGHED_PRICE_PER } from '@pos/platform';
import type { StockDocument, StockDocumentLine } from '@pos/platform';
import { ArrowLeft, FileText, PageHeader, Printer, SectionHead } from '@pos/platform/ui';
import { STATUS_LABEL, TYPE_GLYPH, TYPE_LABEL, isTransferDocument, statusChipClass } from '../lib/documents';
import { TRANSFERS_PATH, hasStoreGroupModule } from '../../../lib/myStores';
import { receivedTagSources } from '../lib/receivedTags';
import { confirmStubsMessage, summarizeStubs } from '../lib/stubs';
import { costPer, costUnit, shownCost, signedStockCell, stockCell, type StockUnitRow } from '../lib/stockUnits';
import { unitCostMilliOf } from '../../../lib/costUnits';
import { isWeighedUnit } from '../../products/lib/weighedUnit';
// Rendered from another module on purpose (clothing L4): the one dialog the
// product list prints with, so a tag from a receipt and a tag from the catalogue
// are the same tag. The stock remote's own stylesheet must therefore cover it —
// `vite.stock-remote.config.ts` lists the file, `check:stock-css-coverage` keeps it listed.
import { PriceTagsDialog } from '../../products/components/PriceTagsDialog';

function apiError(err: unknown): string {
  if (err && typeof err === 'object' && 'response' in err) {
    const msg = (err as { response?: { data?: { error?: string } } }).response?.data?.error;
    if (msg) return msg;
  }
  if (err instanceof Error) return err.message;
  return 'Помилка';
}

export function StockDocumentDetailPage() {
  const { id } = useParams();
  const vertical = useVertical();
  /**
   * What a line counts in. A line with a variant brings its `price_per` from
   * the join; a stub has no variant yet, but the product it becomes is sold by
   * weight exactly when its unit is one the store's vertical weighs.
   */
  const unitsOf = (line: StockDocumentLine): StockUnitRow => {
    const unit = line.unit ?? line.placeholder_unit ?? '';
    const pricePer =
      line.price_per ?? (line.is_placeholder && isWeighedUnit(vertical, unit) ? WEIGHED_PRICE_PER : 1);
    return { unit, price_per: pricePer };
  };
  const [doc, setDoc] = useState<StockDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const storeName = useAuthStore((s) => s.auth?.store.name ?? '');
  const groupModule = useAuthStore((s) => hasStoreGroupModule(s.auth?.store.module_remotes));
  const tagSources = useMemo(() => receivedTagSources(doc?.lines ?? []), [doc]);

  useEffect(() => {
    if (!id) return;
    void api
      .getStockDocument(Number(id))
      .then(setDoc)
      .catch(() => setError('Документ не знайдено'));
  }, [id]);

  async function post() {
    if (!doc) return;
    const confirmText = confirmStubsMessage(
      summarizeStubs(
        (doc.lines ?? [])
          .filter((l) => l.is_placeholder)
          .map((l) => ({ name: l.placeholder_name ?? '', product_id: l.placeholder_product_id }))
      )
    );
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError(null);
    try {
      setDoc(await api.postStockDocument(doc.id, crypto.randomUUID()));
    } catch (err) {
      setError(apiError(err));
    } finally {
      setBusy(false);
    }
  }

  async function reverse() {
    if (!doc) return;
    if (!window.confirm('Скасувати проведення цього документа?')) return;
    setBusy(true);
    try {
      const rev = await api.reverseStockDocument(doc.id);
      setDoc(await api.getStockDocument(doc.id));
      void rev;
    } catch (err) {
      setError(apiError(err));
    } finally {
      setBusy(false);
    }
  }

  if (error && !doc) {
    return (
      <div>
        <Link
          to="/admin/stock"
          className="inline-flex items-center gap-1 min-h-9 text-[15px] font-semibold text-sq-blue"
        >
          <ArrowLeft size={20} />
          Склад
        </Link>
        <p className="mt-4 text-red-600">{error}</p>
      </div>
    );
  }

  if (!doc) return <p className="text-sq-secondary text-sm">Завантаження…</p>;

  const lines = doc.lines ?? [];
  // A posted receipt, or goods that arrived from another store of the group
  // (`transfer_in`, СК6) — tagged at THIS store's prices. A draft's stubs have
  // no variant to print, and a reversal is of the same type with
  // `reversal_of_id` set.
  const canPrintTags =
    (doc.type === 'receipt' || doc.type === 'transfer_in') &&
    doc.status === 'posted' &&
    doc.reversal_of_id == null &&
    tagSources.byVariant.size > 0;

  return (
    <div className="max-w-3xl space-y-6 animate-fade-up text-sq-text">
      <PageHeader
        back={{ to: '/admin/stock', label: 'Склад' }}
        glyph={TYPE_GLYPH[doc.type] ?? FileText}
        title={doc.doc_number}
        actions={<span className={statusChipClass(doc.status)}>{STATUS_LABEL[doc.status] ?? doc.status}</span>}
        subtitle={
          <>
            <span className="tabular-nums">
              {TYPE_LABEL[doc.type] ?? doc.type} · {new Date(doc.occurred_at).toLocaleString('uk-UA')}
              {doc.reason_code ? ` · ${doc.reason_code}` : ''}
            </span>
            {doc.note && <span className="block mt-1 text-sq-text">{doc.note}</span>}
          </>
        }
      />

      {error && <p className="text-sm text-red-600">{error}</p>}

      <section>
        <SectionHead title="Товари" count={lines.length} />
        <ul>
          {lines.map((line) => {
            const isStub = Boolean(line.is_placeholder);
            const units = unitsOf(line);
            // Prices per kilogram for a weighed line.
            const price = (cents: number) => unitPriceLabel(cents, units.unit ?? '', units.price_per ?? 1);
            // The purchase price as it was typed: per kilogram or litre for
            // anything counted in grams or millilitres, to the kopeck.
            const costMilli = unitCostMilliOf(line);
            const costText =
              costMilli == null
                ? null
                : costPer(units, 'base') > 1
                  ? `${formatUah(shownCost(units, 'base', costMilli))}/${costUnit(units, 'base')}`
                  : formatUah(shownCost(units, 'base', costMilli));
            return (
              <li key={line.id} className="sq-row min-h-12 py-2 flex justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-base">
                      {/* The card page opens live cards only, so an archived line stays text. */}
                      {line.product_id != null && line.is_active !== false ? (
                        <Link
                          to={`/admin/products/${line.product_id}`}
                          className="font-semibold text-sq-blue hover:underline"
                        >
                          {line.product_name} {line.label}
                        </Link>
                      ) : (
                        <>
                          {line.product_name} {line.label}
                        </>
                      )}
                    </p>
                    {isStub && (
                      <span className="h-[22px] px-2 rounded-md inline-flex items-center bg-amber-50 text-amber-800 text-xs font-medium">
                        Новий
                      </span>
                    )}
                  </div>
                  {isStub && (
                    <p className="text-[13px] text-sq-muted">Створиться при проведенні</p>
                  )}
                  {doc.type === 'inventory' && (
                    <p className="text-[13px] text-sq-muted tabular-nums">
                      Облік {line.system_qty == null ? '—' : stockCell(line.system_qty, units)} → пораховано{' '}
                      {line.counted_qty == null ? '—' : stockCell(line.counted_qty, units)}
                    </p>
                  )}
                  {line.movement && (
                    <p
                      className="text-[13px] text-sq-secondary tabular-nums"
                      data-testid="stock-line-movement"
                    >
                      Було {stockCell(line.movement.before, units)} → стало{' '}
                      {stockCell(line.movement.after, units)} · зараз {stockCell(line.movement.now, units)}
                    </p>
                  )}
                  {costText != null && (
                    <p className="text-[13px] text-sq-muted tabular-nums" data-testid="stock-line-cost">
                      Закупка {costText}
                      {!isStub && line.price_cents != null && ` · Ціна ${price(line.price_cents)}`}
                    </p>
                  )}
                  {costText == null && !isStub && line.price_cents != null && (
                    <p className="text-[13px] text-sq-muted tabular-nums">Ціна {price(line.price_cents)}</p>
                  )}
                  {isStub && line.placeholder_price_cents != null && (
                    <p className="text-[13px] text-sq-muted tabular-nums">
                      Ціна продажу {price(line.placeholder_price_cents)}
                    </p>
                  )}
                </div>
                <p className="text-base font-semibold tabular-nums shrink-0">
                  {doc.type === 'inventory'
                    ? stockCell(line.quantity, units)
                    : doc.type === 'writeoff'
                      ? `−${stockCell(line.quantity, units)}`
                      : doc.type === 'adjustment'
                        ? signedStockCell(line.quantity, units)
                        : `+${stockCell(line.quantity, units)}`}
                </p>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="flex flex-wrap gap-2">
        {canPrintTags && (
          <button
            type="button"
            onClick={() => setTagsOpen(true)}
            className="pos-btn-primary min-h-11 px-4 rounded-sq text-[15px] gap-1.5"
          >
            <Printer size={20} />
            Друк цінників
          </button>
        )}
        {doc.status === 'draft' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void post()}
            className="pos-btn-primary min-h-11 px-4 rounded-sq text-[15px]"
          >
            Провести
          </button>
        )}
        {/* A transfer's half is never reversed alone (СК6): the transfer is, from «Переміщення». */}
        {doc.status === 'posted' && isTransferDocument(doc.type) && doc.reversal_of_id != null && (
          <p className="text-[14px] text-sq-secondary" data-testid="transfer-reversal-note">
            Це документ скасування переміщення — його вже скасовано в обох магазинах.
          </p>
        )}
        {doc.status === 'posted' && isTransferDocument(doc.type) && doc.reversal_of_id == null && (
          <p className="text-[14px] text-sq-secondary" data-testid="transfer-reverse-note">
            Переміщення скасовується цілком, в обох магазинах.{' '}
            {groupModule && (
              <Link to={TRANSFERS_PATH} className="font-semibold text-sq-blue hover:underline">
                До переміщень
              </Link>
            )}
          </p>
        )}
        {doc.status === 'posted' && doc.type !== 'inventory' && !isTransferDocument(doc.type) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void reverse()}
            className="sq-btn-quiet"
          >
            Скасувати проведення
          </button>
        )}
        {doc.type === 'inventory' && (
          <Link to={`/admin/stock/inventory/${doc.id}`} className="sq-btn-quiet">
            Відкрити підрахунок
          </Link>
        )}
      </div>

      {tagsOpen && (
        <PriceTagsDialog
          products={tagSources.products}
          received={{ docNumber: doc.doc_number, byVariant: tagSources.byVariant }}
          storeName={storeName}
          onClose={() => setTagsOpen(false)}
          // A barcode minted from the dialog lands on the variant; re-read the
          // document so its lines (and the next print) carry it.
          onBarcodeGenerated={() => void api.getStockDocument(doc.id).then(setDoc).catch(() => undefined)}
        />
      )}
    </div>
  );
}
