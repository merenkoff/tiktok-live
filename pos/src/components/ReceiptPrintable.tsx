// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { COPY_MARK, type ReceiptData, type ReceiptVatLine } from '../lib/printer';
import { paymentWords, withCurrency } from '../lib/paymentWords';
import { ATTRIBUTION_LINES, storeAttribution } from '../lib/attribution';

function money(cents: number) {
  return (cents / 100).toFixed(2);
}

/** Рядок 23: the rounding with its sign — it goes both ways (НБУ № 25). */
function signedMoney(cents: number) {
  return `${cents < 0 ? '-' : '+'}${money(Math.abs(cents))}`;
}

/** Рядки 21–22: «ПДВ А 20%», «Акциз Г 5%» — the tax's own name, «ПДВ» when none. */
function vatLabel(line: ReceiptVatLine) {
  return `${line.name?.trim() || 'ПДВ'} ${line.symbol} ${line.rate}%`;
}

// Rendered off-screen at all times; only visible to the browser's print engine
// via the `@media print` rules in tokens.css, so window.print() reproduces the
// same layout the ESC/POS ticket uses (see receipt.rs) instead of the app UI.
/**
 * The Live Shop's attribution — the last lines of the paper, under everything
 * else, in the receipt's own font (the licence's attribution form, п. 1).
 */
function Attribution({ receipt }: { receipt: ReceiptData }) {
  if (!(receipt.attribution ?? storeAttribution())) return null;
  return (
    <div className="receipt-print-attribution">
      {ATTRIBUTION_LINES.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}

export function ReceiptPrintable({ receipt }: { receipt: ReceiptData | null }) {
  if (!receipt) return null;

  // The provider's receipt is a finished document: print it as-is, nothing of
  // ours around it — mirrors the `provider_text` branch in receipt.rs.
  if (receipt.provider_text?.trim()) {
    return (
      <div className="receipt-print-area">
        {receipt.copy && <p className="receipt-print-copy">{COPY_MARK}</p>}
        <pre className="receipt-print-provider">{receipt.provider_text}</pre>
        <Attribution receipt={receipt} />
      </div>
    );
  }

  const header = receipt.header;
  const headerLines = header
    ? [header.org_name, header.point_name, header.address, header.tax_id_line].filter(
        (l): l is string => Boolean(l && l.trim())
      )
    : [];
  const fiscal = receipt.fiscal;
  const offline = Boolean(fiscal && (fiscal.offline || fiscal.mode === 'offline'));
  const rounding = receipt.rounding_cents ?? 0;

  return (
    <div className="receipt-print-area">
      {receipt.copy && <p className="receipt-print-copy">{COPY_MARK}</p>}
      <p className="receipt-print-store">{receipt.store_name}</p>
      {/* Рядки 1–5, in the regulation's order, from the provider's registration. */}
      {headerLines.map((line, i) => (
        <p key={i} className="receipt-print-header">
          {line}
        </p>
      ))}
      {receipt.kind === 'refund' ? (
        <>
          {/* Рядок 31 of Положення № 13: the return receipt is captioned
              «ВИДАТКОВИЙ ЧЕК» — the regulation's name for it, not ours. */}
          <p>ВИДАТКОВИЙ ЧЕК {receipt.receipt_number}</p>
          {receipt.refund_of_receipt && <p>до чека {receipt.refund_of_receipt}</p>}
        </>
      ) : (
        <>
          {receipt.order_no != null ? (
            <p className="receipt-print-order">Замовлення № {receipt.order_no}</p>
          ) : receipt.order_label ? (
            <p className="receipt-print-order">Замовлення {receipt.order_label}</p>
          ) : null}
          <p>Чек {receipt.receipt_number}</p>
        </>
      )}
      <p>{receipt.created_at}</p>
      <hr />
      {receipt.items.map((item, i) => (
        <div key={i} className="receipt-print-item">
          <p>
            {item.name} {item.variant_label}
          </p>
          <div className="receipt-print-row">
            {/* A weighed line brings its own row: kilograms to the gram, not grams as pieces. */}
            <span>{item.quantity_text ?? `${item.quantity} x ${money(item.unit_price_cents)}`}</span>
            {/* Рядок 11: the rate letter closes the line. */}
            <span>
              {money(item.line_total_cents)}
              {item.tax_symbol ? ` ${item.tax_symbol}` : ''}
            </span>
          </div>
          {item.note && <p className="receipt-print-note">{item.note}</p>}
          {/* Рядок 9: the stamp of each bottle sold whole (ДК4). */}
          {(item.excise_labels ?? []).map((label) => (
            <p key={label} className="receipt-print-note">
              Марка {label}
            </p>
          ))}
        </div>
      ))}
      <hr />
      <div className="receipt-print-row">
        <span>СУМА</span>
        <span>{money(receipt.subtotal_cents)}</span>
      </div>
      {receipt.discount_cents ? (
        <div className="receipt-print-row">
          <span>Знижка</span>
          <span>-{money(receipt.discount_cents)}</span>
        </div>
      ) : null}
      {/* НБУ № 25 п. 5 wants the sum before rounding on the paper as well. Our
          «СУМА» is before the discount, so with both a discount and a rounding
          the sum between them is printed as «УСЬОГО» (рядок 20's other word). */}
      {rounding && receipt.discount_cents ? (
        <div className="receipt-print-row">
          <span>УСЬОГО</span>
          <span>{money(receipt.total_cents)}</span>
        </div>
      ) : null}
      {(receipt.vat_lines ?? []).map((line, i) => (
        <div key={i} className="receipt-print-row">
          <span>{vatLabel(line)}</span>
          <span>{money(line.amount_cents)}</span>
        </div>
      ))}
      {/* Рядок 23, «після рядка 21» (Положення № 13 розд. II п. 9). */}
      {rounding ? (
        <div className="receipt-print-row" data-testid="receipt-rounding">
          <span>ЗАОКРУГЛЕННЯ</span>
          <span>{signedMoney(rounding)}</span>
        </div>
      ) : null}
      <div className="receipt-print-row receipt-print-total">
        <span>{receipt.kind === 'refund' ? 'ДО ПОВЕРНЕННЯ' : 'ДО СПЛАТИ'}</span>
        {/* Рядок 24: «до сплати, валюта». */}
        <span>{withCurrency(money(receipt.total_cents + rounding))}</span>
      </div>
      <hr />
      {/* Рядок 18 — the form, its sum and the currency; рядок 19 — the means,
          on its own line under it (Положення № 13 after наказ № 601). */}
      {receipt.payments.map((p, i) => {
        const words = paymentWords(p.method, p.means);
        return (
          <div key={i} className="receipt-print-payment">
            <div className="receipt-print-row">
              <span className="receipt-print-form">{words.form}</span>
              <span>{withCurrency(money(p.amount_cents))}</span>
            </div>
            <p className="receipt-print-means">{words.means}</p>
          </div>
        );
      })}
      {receipt.change_cents && receipt.change_cents > 0 ? (
        <div className="receipt-print-row">
          <span>РЕШТА</span>
          {/* Рядок 25: «решта, валюта». */}
          <span>{withCurrency(money(receipt.change_cents))}</span>
        </div>
      ) : null}
      {fiscal && (
        <>
          <hr />
          <div className="receipt-print-fiscal">
            {/* Рядок 35. */}
            <div className="receipt-print-row receipt-print-total">
              <span>ФІСКАЛЬНИЙ ЧЕК</span>
              {fiscal.producer ? <span>{fiscal.producer}</span> : null}
            </div>
            {/* Рядок 31: on every ПРРО receipt, online included. */}
            <p>{offline ? 'ОФЛАЙН' : 'ОНЛАЙН'}</p>
            <div className="receipt-print-row">
              <span>ЧЕК №</span>
              <span>{fiscal.fiscal_code}</span>
            </div>
            {fiscal.control_number && (
              <div className="receipt-print-row">
                <span>Контрольне число</span>
                <span>{fiscal.control_number}</span>
              </div>
            )}
            {fiscal.register_fiscal_number && (
              <div className="receipt-print-row">
                <span>ФН ПРРО</span>
                <span>{fiscal.register_fiscal_number}</span>
              </div>
            )}
            {fiscal.fiscal_date && <p>{fiscal.fiscal_date}</p>}
            {fiscal.tax_url ? (
              // No QR library on the web path; the link itself is clickable in
              // a saved PDF, which is what this renderer is for.
              <p className="receipt-print-tax-url">
                Перевірити: <a href={fiscal.tax_url}>{fiscal.tax_url}</a>
              </p>
            ) : (
              offline && <p>QR буде після синхронізації з ПРРО</p>
            )}
          </div>
        </>
      )}
      <hr />
      <p>Касир: {receipt.staff_name}</p>
      {receipt.customer_name && <p>Клієнт: {receipt.customer_name}</p>}
      <p className="receipt-print-thanks">
        {receipt.kind === 'refund' ? 'Кошти повернуто' : 'Дякуємо за покупку!'}
      </p>
      {receipt.kind !== 'refund' && receipt.feedback_url ? (
        // The thermal layout draws this as a QR; a PDF has no QR engine, so
        // the link itself is the invitation, clickable where it is read.
        <p className="receipt-print-feedback">
          Оцініть нас: <a href={receipt.feedback_url}>{receipt.feedback_url}</a>
        </p>
      ) : null}
      <Attribution receipt={receipt} />
    </div>
  );
}
