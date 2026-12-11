// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { FormEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  ChevronRight,
  CreditCard,
  Delete,
  QrCode,
  Split,
  X,
  type Glyph,
} from '../platform/glyphs';
import { formatSignedUah, formatUah, formatUahCompact, uahInputToCents } from '../lib/money';
import { centsToPadText, padInput, quickCashAmounts, type PadKey } from '../lib/cash';
import {
  cashRoundingDelta,
  saleRoundingCents,
  storeCashRounding,
  type CashRoundingStep,
} from '../lib/cashRounding';
import { positionsText } from '../lib/plural';
import { useDragScroll } from '../hooks/useDragScroll';
import { api, useAuthStore } from '@pos/platform';
import { displayImageUrl } from '../offline/photos';
import type { SalePaymentInput, SplitQuote } from '../types';
import { registerCaption } from '../lib/cartRegisters';
import type { CardTerminal, TerminalLastOperation, TerminalOutcome } from '../lib/cardTerminal';

/**
 * A cart whose goods go through two registers — two ФОП (track ДК,
 * TechDocs/POS_DUAL_REGISTER.md): one receipt per register, paid by ONE method
 * (Д8). The amounts come from the server's dry run (`POST /sales/split-quote`),
 * never from a client copy of the arithmetic: the discount is shared and each
 * receipt's cash is rounded by itself there.
 */
export interface CheckoutSplit {
  quote: (method: 'cash' | 'card') => Promise<SplitQuote>;
}

function quoteRefusal(error: unknown): string {
  const data = (error as { response?: { data?: { message?: unknown; error?: unknown } } })?.response?.data;
  const text =
    typeof data?.message === 'string' ? data.message : typeof data?.error === 'string' ? data.error : null;
  return text ?? 'Не вдалося порахувати чеки — перевірте мережу';
}

interface Props {
  totalCents: number;
  /** Lines in the cart — «До сплати · 3 позиції». */
  itemCount?: number;
  loading: boolean;
  /** Client-generated draft id for the open cart — used as the QR payment reference. */
  saleRef?: string;
  /**
   * A failure the cashier must read before doing anything else.
   *
   * This modal is an opaque full-screen overlay, so anything rendered behind it
   * is invisible — a checkout error shown on the cart banner never reaches the
   * person who needs it.
   */
  error?: { message: string; supportCode?: string | null; action?: ReactNode } | null;
  onClose: () => void;
  /**
   * `cashRounding` is the step the screen rounded the cash part by (НБУ № 25;
   * TechDocs/POS_CASH_ROUNDING.md) — the caller sends it with the sale so the
   * server files the sum the customer was shown.
   */
  onConfirm: (payments: SalePaymentInput[], opts: { cashRounding: CashRoundingStep }) => void;
  /** Set when the cart goes through two registers: two receipts, cash or card only. */
  split?: CheckoutSplit | null;
  /**
   * A bank terminal the card sum is sent to (the desktop till with PrivatBank's
   * terminal set on «Обладнання» — TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md).
   * Absent: the cashier runs the card on the terminal and confirms by hand.
   */
  cardTerminal?: CardTerminal | null;
  /** The modules are still being asked for a terminal — «Картка» waits rather than offer the by-hand button. */
  cardTerminalResolving?: boolean;
  /**
   * What the terminal took, or may have taken, for the cart on screen. Kept by
   * the caller because this screen closes while the sale is still unfinished —
   * for an excise stamp, a new bottle, a refused receipt — and a payment the
   * bank approved must never be asked of the card a second time. Without
   * `onTerminalHold` the screen keeps it itself, for as long as it is open.
   */
  terminalHold?: TerminalHold | null;
  onTerminalHold?: (hold: TerminalHold | null) => void;
}

/**
 * A card payment that is not a sale yet: `paid` — the bank approved it and the
 * receipt is still to be written; `unknown` — the request left and no answer
 * came, so the money MAY be gone and nothing else is offered until the cashier
 * has looked at the terminal's last operation.
 */
export type TerminalHold =
  | { kind: 'paid'; amountCents: number; providerRef: string; summary: string }
  | { kind: 'unknown'; amountCents: number; message: string };

/** Where the terminal is for the sum on screen. */
type TerminalState =
  | { phase: 'idle' }
  | { phase: 'waiting'; amountCents: number }
  | { phase: 'done'; amountCents: number; outcome: TerminalOutcome }
  | { phase: 'checking'; amountCents: number }
  | { phase: 'last'; amountCents: number; last: TerminalLastOperation | { error: string } };

/** A payment the terminal approved — kept so a sale that then fails is filed, not charged twice. */
type TerminalPaid = Extract<TerminalHold, { kind: 'paid' }>;

function outcomeText(outcome: TerminalOutcome, title: string): { text: string; tone: 'ok' | 'warn' | 'bad' } {
  switch (outcome.kind) {
    case 'approved':
      return { text: `Оплату прийнято${outcome.summary ? ` · ${outcome.summary}` : ''}`, tone: 'ok' };
    case 'declined':
      return { text: `Оплату не проведено: ${outcome.message}`, tone: 'bad' };
    case 'cancelled':
      return { text: 'Оплату скасовано на терміналі', tone: 'warn' };
    case 'busy':
      return { text: `${title} зайнятий іншою операцією — завершіть її на терміналі`, tone: 'warn' };
    case 'unreachable':
      return { text: `${title} недоступний: ${outcome.message}. Нічого не списано.`, tone: 'bad' };
    case 'unknown':
      return {
        text: `Зв’язок з терміналом обірвався (${outcome.message}) — гроші могли списатися. Перевірте останню операцію, перш ніж проводити ще раз.`,
        tone: 'bad',
      };
    case 'mismatch':
      return { text: outcome.message, tone: 'bad' };
  }
}

type Step = 'methods' | 'cash' | 'card' | 'mixed' | 'qr';

type DynamicInvoice = { src: string; invoiceId: string };

/** The card payment carries what the terminal approved, so it can be found there again. */
function withCardRef(payments: SalePaymentInput[], providerRef: string): SalePaymentInput[] {
  return payments.map((p) => (p.method === 'card' ? { ...p, provider_ref: providerRef } : p));
}

/** Where the terminal stands: what it said and what the cashier can do next. */
function TerminalPanel({
  title,
  state,
  onCancel,
  onCheckLast,
  onAcceptLast,
  onNotPaid,
}: {
  title: string;
  state: TerminalState;
  onCancel: () => void;
  onCheckLast: () => void;
  onAcceptLast: (last: TerminalLastOperation, amountCents: number) => void;
  /** The cashier looked at the terminal: this sale's payment is not there. */
  onNotPaid: () => void;
}) {
  if (state.phase === 'idle') return null;
  if (state.phase === 'waiting') {
    return (
      <div className="rounded-[14px] bg-sq-sidebar px-4 py-3 space-y-2" data-testid="checkout-terminal-waiting">
        <p className="text-[15px] font-semibold text-sq-heading">
          {title}: {formatUah(state.amountCents)} — покупець прикладає картку…
        </p>
        <button type="button" onClick={onCancel} className="sq-btn-quiet" data-testid="checkout-terminal-cancel">
          Скасувати на терміналі
        </button>
      </div>
    );
  }
  if (state.phase === 'checking') {
    return (
      <p className="text-[15px] text-sq-secondary" data-testid="checkout-terminal-checking">
        Питаємо термінал про останню операцію…
      </p>
    );
  }
  if (state.phase === 'last') {
    const last = state.last;
    if ('error' in last) {
      return (
        <div role="alert" className="rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm space-y-2" data-testid="checkout-terminal-last">
          <p>Не вдалося прочитати останню операцію: {last.error}. Подивіться її на самому терміналі.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onCheckLast} className="sq-btn-quiet">
              Перевірити ще раз
            </button>
            <button type="button" onClick={onNotPaid} className="sq-btn-quiet" data-testid="checkout-terminal-not-paid">
              Подивилась на терміналі — оплати {formatUah(state.amountCents)} немає
            </button>
          </div>
        </div>
      );
    }
    const matches = lastIsThisPayment(last, state.amountCents);
    return (
      <div className="rounded-[14px] bg-sq-sidebar px-4 py-3 space-y-2" data-testid="checkout-terminal-last">
        <p className="text-[13px] text-sq-secondary">Остання операція на терміналі</p>
        <p className="text-[15px] font-semibold text-sq-heading">{last.summary}</p>
        {matches ? (
          <button
            type="button"
            onClick={() => onAcceptLast(last, state.amountCents)}
            className="pos-btn-primary w-full min-h-12 rounded-xl"
            data-testid="checkout-terminal-accept-last"
          >
            Так, це ця оплата — провести продаж
          </button>
        ) : (
          <p className="text-[13px] text-sq-muted">
            {last.beforeThisAttempt
              ? `Це попередня операція, проведена ще до цієї спроби — гроші за цей продаж не списано, можна провести ще раз.`
              : `Це не оплата ${formatUah(state.amountCents)} — гроші за цей продаж не списано, можна провести ще раз.`}{' '}
            Якщо термінал іще чекає картку — спершу скасуйте на ньому.
          </p>
        )}
        {matches && (
          <>
            <p className="text-[13px] text-sq-muted">
              Звірте час і картку: така сама сума могла бути в попереднього покупця.
            </p>
            <button type="button" onClick={onNotPaid} className="sq-btn-quiet" data-testid="checkout-terminal-not-this">
              Ні, це інша оплата
            </button>
          </>
        )}
      </div>
    );
  }
  const said = outcomeText(state.outcome, title);
  const tone =
    said.tone === 'ok' ? 'bg-emerald-50 text-emerald-800' : said.tone === 'warn' ? 'bg-amber-50 text-amber-900' : 'bg-red-50 text-red-700';
  return (
    <div role={said.tone === 'ok' ? 'status' : 'alert'} className={`rounded-sq px-4 py-3 text-sm space-y-2 ${tone}`} data-testid="checkout-terminal-outcome">
      <p>{said.text}</p>
      {state.outcome.kind === 'unknown' && (
        <button type="button" onClick={onCheckLast} className="sq-btn-quiet" data-testid="checkout-terminal-check-last">
          Перевірити останню операцію
        </button>
      )}
    </div>
  );
}

/** The terminal's last operation is the payment the till lost the answer to. */
function lastIsThisPayment(last: TerminalLastOperation, amountCents: number): boolean {
  return last.approvedPurchase && last.amountCents === amountCents && !last.beforeThisAttempt && Boolean(last.providerRef);
}

/** Two panels side by side from `md` — methods on the left, the chosen one on the right. */
function isWide(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(min-width: 768px)').matches
    : false;
}

export function CheckoutModal({
  totalCents,
  itemCount,
  loading,
  saleRef,
  error,
  onClose,
  onConfirm,
  split = null,
  cardTerminal = null,
  cardTerminalResolving = false,
  terminalHold,
  onTerminalHold,
}: Props) {
  // What the terminal took or may have taken (see `Props.terminalHold`).
  const [ownHold, setOwnHold] = useState<TerminalHold | null>(null);
  const hold = onTerminalHold ? (terminalHold ?? null) : ownHold;
  const setHold = onTerminalHold ?? setOwnHold;
  const terminalPaid: TerminalPaid | null = hold?.kind === 'paid' ? hold : null;
  // Opened with a card sum already on the terminal: start where it is finished.
  const heldStep: Step | null = !hold || split ? null : hold.amountCents === totalCents ? 'card' : 'mixed';
  // Cash is rounded when the shop has no small coins (the owner's setting); card
  // and QR never are. Everything cash-side below works off `cashDue`.
  const roundingStep = storeCashRounding(useAuthStore((s) => s.auth?.store.cash_rounding));
  const fiscal = useAuthStore((s) => s.auth?.store.fiscal);
  // Two receipts: one quote per method, because cash is rounded per receipt and card is not.
  const [quotes, setQuotes] = useState<Partial<Record<'cash' | 'card', SplitQuote>>>({});
  const [quoteError, setQuoteError] = useState<string | null>(null);
  // Card over two terminals, step by step (Д14): how many terminals have taken theirs.
  const [cardTaken, setCardTaken] = useState(0);
  const cashQuote = split ? (quotes.cash ?? null) : null;
  const cashDue = cashQuote ? cashQuote.due_cents : totalCents + cashRoundingDelta(totalCents, roundingStep);
  // A wide till opens straight on cash, the common case, with the list beside
  // it; a phone-width screen shows the list first and one method at a time.
  const [step, setStep] = useState<Step>(() => heldStep ?? (isWide() ? 'cash' : 'methods'));
  const [cash, setCash] = useState(() =>
    centsToPadText(heldStep === 'mixed' && hold ? Math.max(0, totalCents - hold.amountCents) : cashDue)
  );
  // The amount on screen was put there by the till, not typed: the first key replaces it.
  const [fresh, setFresh] = useState(true);
  const [card, setCard] = useState(() => (heldStep === 'mixed' && hold ? centsToPadText(hold.amountCents) : '0'));

  useEffect(() => {
    if (!split || (step !== 'cash' && step !== 'card') || quotes[step]) return;
    let cancelled = false;
    const method = step;
    setQuoteError(null);
    split
      .quote(method)
      .then((quote) => {
        if (cancelled) return;
        setQuotes((prev) => ({ ...prev, [method]: quote }));
        // The amount on screen was the till's guess; the quote is the sum.
        if (method === 'cash' && fresh) setCash(centsToPadText(quote.due_cents));
      })
      .catch((failure) => {
        if (!cancelled) setQuoteError(quoteRefusal(failure));
      });
    return () => {
      cancelled = true;
    };
    // `fresh` is read once, when the quote lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [split, step, quotes]);
  const bodyRef = useDragScroll<HTMLDivElement>();
  const qrPayment = useAuthStore((s) => s.auth?.store.qr_payment);
  const qrEnabled = Boolean(qrPayment?.enabled);

  // Static QR image (uploaded in admin) — always resolved as the offline / fallback source.
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrImageLoading, setQrImageLoading] = useState(false);
  useEffect(() => {
    if (step !== 'qr') return;
    let cancelled = false;
    setQrImageLoading(true);
    void displayImageUrl(qrPayment?.static_image_url ?? null)
      .then((url) => {
        if (!cancelled) setQrImage(url);
      })
      .finally(() => {
        if (!cancelled) setQrImageLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step, qrPayment?.static_image_url]);

  // Dynamic QR (exact amount) via Opendatabot — one invoice per sale draft, cached
  // so re-entering the step never re-bills.
  const invoiceCache = useRef(new Map<string, DynamicInvoice>());
  const [dynamicInvoice, setDynamicInvoice] = useState<DynamicInvoice | null>(null);
  const [dynamicLoading, setDynamicLoading] = useState(false);
  const [dynamicFailed, setDynamicFailed] = useState(false);
  useEffect(() => {
    if (step !== 'qr') return;
    const wantDynamic = qrPayment?.mode === 'dynamic' && navigator.onLine && Boolean(saleRef);
    if (!wantDynamic || !saleRef) {
      setDynamicInvoice(null);
      setDynamicFailed(false);
      return;
    }
    const cached = invoiceCache.current.get(saleRef);
    if (cached) {
      setDynamicInvoice(cached);
      setDynamicFailed(false);
      return;
    }
    let cancelled = false;
    setDynamicLoading(true);
    setDynamicFailed(false);
    void api
      .qrInvoice(totalCents, saleRef)
      .then((inv) => {
        if (cancelled) return;
        const rec: DynamicInvoice = { src: inv.qrcode_data_uri, invoiceId: inv.invoice_id };
        invoiceCache.current.set(saleRef, rec);
        setDynamicInvoice(rec);
      })
      .catch(() => {
        if (!cancelled) setDynamicFailed(true);
      })
      .finally(() => {
        if (!cancelled) setDynamicLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step, qrPayment?.mode, saleRef, totalCents]);

  const cashCents = uahInputToCents(cash);
  const cardCents = uahInputToCents(card);
  const mixedPayments = useMemo(() => {
    const payments: SalePaymentInput[] = [];
    if (cashCents > 0) payments.push({ method: 'cash', amount_cents: cashCents });
    if (cardCents > 0) payments.push({ method: 'card', amount_cents: cardCents });
    return payments;
  }, [cashCents, cardCents]);
  // Mixed: the card is what the terminal took, only the rest is rounded — the
  // very function the server checks the payment with.
  const mixedRounding = saleRoundingCents(totalCents, mixedPayments, roundingStep);
  const mixedDue = totalCents + mixedRounding;
  const change = useMemo(() => {
    if (step === 'cash') return Math.max(0, cashCents - cashDue);
    if (step === 'mixed') return Math.max(0, cashCents + cardCents - mixedDue);
    return 0;
  }, [step, cashCents, cardCents, cashDue, mixedDue]);
  const quick = useMemo(() => quickCashAmounts(cashDue), [cashDue]);

  function confirm(payments: SalePaymentInput[]) {
    onConfirm(payments, { cashRounding: roundingStep });
  }

  function payCard() {
    if (hold || cardTerminalResolving) return;
    confirm([{ method: 'card', amount_cents: totalCents }]);
  }

  // The bank terminal, when this till has one (TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md).
  const [terminal, setTerminal] = useState<TerminalState>(() =>
    hold?.kind === 'unknown'
      ? { phase: 'done', amountCents: hold.amountCents, outcome: { kind: 'unknown', message: hold.message } }
      : { phase: 'idle' }
  );
  const terminalBusy = terminal.phase === 'waiting' || terminal.phase === 'checking';
  // «Так, гроші повернуто» is asked twice before an approved payment is forgotten.
  const [forgetAsk, setForgetAsk] = useState(false);
  /** The terminal may take `amountCents` now: nothing of another sum is held, nothing is unclear. */
  const mayCharge = (amountCents: number) => !hold || (hold.kind === 'paid' && hold.amountCents === amountCents);

  /** The card sum through the terminal; the payment list once it is approved. */
  async function chargeTerminal(amountCents: number): Promise<TerminalPaid | null> {
    // Approved already (the sale then failed or the cashier stepped back): file it, never charge twice.
    if (terminalPaid && terminalPaid.amountCents === amountCents) return terminalPaid;
    // Another sum approved, or an answer lost: never a second request on top of it.
    if (hold || !cardTerminal || terminalBusy) return null;
    setTerminal({ phase: 'waiting', amountCents });
    const outcome = await cardTerminal.purchase(amountCents);
    setTerminal({ phase: 'done', amountCents, outcome });
    if (outcome.kind === 'unknown') setHold({ kind: 'unknown', amountCents, message: outcome.message });
    if (outcome.kind !== 'approved') return null;
    const paid: TerminalPaid = { kind: 'paid', amountCents, providerRef: outcome.providerRef, summary: outcome.summary };
    setHold(paid);
    return paid;
  }

  async function payCardOnTerminal() {
    const paid = await chargeTerminal(totalCents);
    if (paid) confirm([{ method: 'card', amount_cents: totalCents, provider_ref: paid.providerRef }]);
  }

  async function checkLastOperation() {
    if (!cardTerminal || terminal.phase === 'idle') return;
    const amountCents = terminal.amountCents;
    setTerminal({ phase: 'checking', amountCents });
    const last = await cardTerminal.lastOperation();
    setTerminal({ phase: 'last', amountCents, last });
    // The terminal answered and its last operation is not this payment: the card may be asked again.
    if (!('error' in last) && !lastIsThisPayment(last, amountCents)) setHold(null);
  }

  /** The cashier's own word that the terminal holds no payment for this sale. */
  function terminalNotPaid() {
    setHold(null);
    setTerminal({ phase: 'idle' });
  }

  /** The cashier recognised the terminal's last operation as this payment. */
  function acceptLastOperation(last: TerminalLastOperation, amountCents: number) {
    if (!lastIsThisPayment(last, amountCents) || !last.providerRef) return;
    const paid: TerminalPaid = { kind: 'paid', amountCents, providerRef: last.providerRef, summary: last.summary };
    setHold(paid);
    setTerminal({
      phase: 'done',
      amountCents,
      outcome: { kind: 'approved', amountCents, providerRef: paid.providerRef, summary: paid.summary },
    });
    if (step === 'mixed') {
      confirm(withCardRef(mixedPayments, paid.providerRef));
    } else {
      confirm([{ method: 'card', amount_cents: amountCents, provider_ref: paid.providerRef }]);
    }
  }

  /** One terminal took its receipt's amount; after the last, the one request (Д14). */
  function cardTerminalDone() {
    const quote = quotes.card;
    if (!quote) return;
    if (cardTaken + 1 < quote.parts.length) {
      setCardTaken(cardTaken + 1);
      return;
    }
    confirm([{ method: 'card', amount_cents: quote.due_cents }]);
  }

  function payQr() {
    if (hold) return;
    confirm([
      { method: 'qr', amount_cents: totalCents, provider_ref: dynamicInvoice?.invoiceId ?? null },
    ]);
  }

  function submitCash(e: FormEvent) {
    e.preventDefault();
    if (split && !cashQuote) return;
    if (cashCents < cashDue || hold) return;
    confirm([{ method: 'cash', amount_cents: cashCents }]);
  }

  function submitMixed(e: FormEvent) {
    e.preventDefault();
    if (cashCents + cardCents < mixedDue || terminalBusy) return;
    if (cardCents > 0 && cardTerminalResolving) return;
    if (hold && !(hold.kind === 'paid' && hold.amountCents === cardCents)) return;
    if (terminalPaid) {
      // The bank already has this card sum — with a terminal on this screen or without.
      confirm(withCardRef(mixedPayments, terminalPaid.providerRef));
      return;
    }
    if (cardTerminal && cardCents > 0) {
      void chargeTerminal(cardCents).then((paid) => {
        if (paid) confirm(withCardRef(mixedPayments, paid.providerRef));
      });
      return;
    }
    confirm(mixedPayments);
  }

  function press(key: PadKey) {
    setCash((text) => padInput(text, key, fresh));
    setFresh(false);
  }

  function pickQuick(cents: number) {
    setCash(centsToPadText(cents));
    setFresh(true);
  }

  // Two receipts take one method (Д8), and a QR invoice is one ФОП's account.
  const methods: Array<{ step: Step; glyph: Glyph; label: string; hint: string }> = split
    ? [
        { step: 'cash', glyph: Banknote, label: 'Готівка', hint: 'рахує решту' },
        { step: 'card', glyph: CreditCard, label: 'Картка', hint: 'два термінали, по черзі' },
      ]
    : [
        { step: 'cash', glyph: Banknote, label: 'Готівка', hint: 'рахує решту' },
        { step: 'card', glyph: CreditCard, label: 'Картка', hint: 'термінал банку' },
        ...(qrEnabled
          ? [{ step: 'qr' as Step, glyph: QrCode, label: 'QR-код', hint: 'покупець сканує телефоном' }]
          : []),
        { step: 'mixed', glyph: Split, label: 'Змішана', hint: 'частина готівкою, частина карткою' },
      ];
  // What the screen shows as due: the quote of the method on screen, once there.
  const shownQuote = split && (step === 'cash' || step === 'card') ? (quotes[step] ?? null) : null;
  const cardQuote = split ? (quotes.card ?? null) : null;
  const takenCaption =
    cardQuote && cardTaken > 0
      ? cardQuote.parts
          .slice(0, cardTaken)
          .map((p) => `${formatUah(p.due_cents)} на терміналі «${registerCaption(fiscal, p.register_no, p.label)}»`)
          .join(', ')
      : null;

  const qrBusy = dynamicLoading || qrImageLoading;
  const qrSrc = dynamicInvoice?.src ?? qrImage;
  const qrHint = dynamicInvoice
    ? 'Сума вже в коді'
    : dynamicFailed
      ? 'QR з сумою недоступний — покажіть статичний код і назвіть суму'
      : qrPayment?.mode === 'dynamic' && !navigator.onLine
        ? 'Немає інтернету — статичний код, назвіть суму'
        : null;

  const short = Math.max(0, cashDue - cashCents);
  const current = methods.find((m) => m.step === step) ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Оплата"
      className="fixed inset-0 z-50 bg-sq-bg flex flex-col animate-fade-up text-sq-text"
    >
      <header className="h-[68px] shrink-0 px-4 md:px-7 flex items-center gap-2">
        {step !== 'methods' && (
          <button
            type="button"
            onClick={() => setStep('methods')}
            className="md:hidden w-11 h-11 -ml-2 rounded-full grid place-items-center text-sq-secondary"
            aria-label="Назад"
          >
            <ArrowLeft size={20} />
          </button>
        )}
        <h2 className="flex-1 text-xl font-bold text-sq-heading">Оплата</h2>
        <button
          type="button"
          onClick={onClose}
          disabled={terminalBusy}
          className="w-11 h-11 -mr-2 rounded-full grid place-items-center text-sq-secondary hover:bg-sq-empty"
          aria-label="Закрити"
        >
          <X size={20} />
        </button>
      </header>

      {takenCaption && step !== 'card' && (
        <div
          role="alert"
          className="mx-4 md:mx-7 mb-4 rounded-sq bg-amber-50 text-amber-900 px-4 py-3 text-sm shrink-0"
          data-testid="checkout-card-taken"
        >
          Уже проведено {takenCaption}. Завершіть оплату карткою або поверніть ці гроші на терміналі — чек ще не
          записано.
        </div>
      )}

      {terminalPaid && (
        <div
          role="alert"
          className="mx-4 md:mx-7 mb-4 rounded-sq bg-amber-50 text-amber-900 px-4 py-3 text-sm shrink-0 space-y-2"
          data-testid="checkout-terminal-held"
        >
          <p>
            На терміналі вже прийнято {formatUah(terminalPaid.amountCents)} карткою за цей продаж
            {terminalPaid.summary ? ` (${terminalPaid.summary})` : ''} — чек ще не записано.{' '}
            {terminalPaid.amountCents === totalCents
              ? 'Завершіть оплату в «Картка».'
              : `Сума до сплати тепер ${formatUah(totalCents)}: завершіть у «Змішана» з карткою ${formatUah(terminalPaid.amountCents)} або скасуйте цю операцію на терміналі.`}{' '}
            Іншим способом оплату не прийняти, доки цю операцію не скасовано на терміналі.
          </p>
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              if (!forgetAsk) {
                setForgetAsk(true);
                return;
              }
              setForgetAsk(false);
              setHold(null);
              setTerminal({ phase: 'idle' });
            }}
            className="sq-btn-quiet"
            data-testid="checkout-terminal-forget"
          >
            {forgetAsk ? 'Так, гроші покупцеві повернуто — забути цю оплату' : 'Цю операцію скасовано на терміналі'}
          </button>
        </div>
      )}
      {hold?.kind === 'unknown' && step !== 'card' && step !== 'mixed' && (
        <div
          role="alert"
          className="mx-4 md:mx-7 mb-4 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm shrink-0"
          data-testid="checkout-terminal-unclear"
        >
          Оплата {formatUah(hold.amountCents)} на терміналі не з’ясована — гроші могли списатися. Відкрийте «
          {hold.amountCents === totalCents ? 'Картка' : 'Змішана'}» і перевірте останню операцію, перш ніж приймати
          оплату інакше.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mx-4 md:mx-7 mb-4 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm shrink-0"
        >
          <p className="font-semibold">{error.message}</p>
          {error.supportCode && <p className="mt-1 text-xs text-red-600">Код: {error.supportCode}</p>}
          {error.action}
        </div>
      )}

      <div
        ref={bodyRef}
        className="flex-1 min-h-0 overflow-auto md:overflow-hidden px-4 md:px-7 pb-4 md:pb-7 flex flex-col md:flex-row gap-4 md:gap-6 select-none"
      >
        <section
          className={`md:w-[400px] lg:w-[460px] md:shrink-0 flex flex-col gap-4 ${
            step !== 'methods' ? 'max-md:hidden' : ''
          }`}
        >
          <div className="bg-white rounded-card shadow-card px-6 py-[22px]">
            <p className="text-sm text-sq-secondary">
              До сплати{itemCount ? ` · ${positionsText(itemCount)}` : ''}
            </p>
            <p
              className="text-[44px] lg:text-[52px] leading-tight font-bold tracking-[-0.02em] text-sq-heading tabular-nums"
              data-testid="checkout-total"
            >
              {formatUah(shownQuote ? shownQuote.due_cents : totalCents)}
            </p>
            {split && (
              <div className="mt-2 space-y-0.5 text-[15px] text-sq-secondary tabular-nums" data-testid="checkout-split">
                <p>Два ФОП — два чеки, один спосіб оплати</p>
                {shownQuote?.parts.map((p) => (
                  <p key={p.register_no} data-testid={`checkout-split-${p.register_no}`}>
                    {registerCaption(fiscal, p.register_no, p.label)} ·{' '}
                    <span className="font-semibold text-sq-text">{formatUah(p.due_cents)}</span>
                  </p>
                ))}
                {quoteError && (
                  <p role="alert" className="text-sq-danger" data-testid="checkout-split-error">
                    {quoteError}
                  </p>
                )}
              </div>
            )}
          </div>
          <ul className="bg-white rounded-card shadow-card p-2 space-y-0.5">
            {methods.map((m) => {
              const on = m.step === step;
              const Icon = m.glyph;
              return (
                <li key={m.step}>
                  <button
                    type="button"
                    disabled={loading || terminalBusy}
                    aria-label={m.label}
                    aria-pressed={on}
                    onClick={() => setStep(m.step)}
                    className={`w-full min-h-16 rounded-[14px] flex items-center gap-3.5 px-4 text-left transition-colors disabled:opacity-50 ${
                      on ? 'bg-sq-selected' : 'hover:bg-sq-sidebar'
                    }`}
                  >
                    <Icon size={24} />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[17px] font-semibold text-sq-text">{m.label}</span>
                      <span className="block text-[13px] text-sq-muted">{m.hint}</span>
                    </span>
                    <ChevronRight size={20} className="text-sq-muted shrink-0" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {current && (
          <section className="flex-1 min-w-0 bg-white rounded-card shadow-card px-5 py-5 md:px-7 md:py-6 flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <current.glyph size={48} />
              <h3 className="flex-1 text-[22px] font-bold text-sq-heading">{current.label}</h3>
              <span className="md:hidden text-lg font-bold tabular-nums text-sq-heading">
                {formatUah(totalCents)}
              </span>
            </div>

            {step === 'cash' && (
              <form onSubmit={submitCash} className="flex-1 min-h-0 flex flex-col gap-4">
                {cashDue !== totalCents && (
                  // НБУ № 25: the receipt shows both sums, so the screen does too.
                  <p className="text-[15px] text-sq-secondary tabular-nums" data-testid="checkout-cash-due">
                    Готівкою до сплати{' '}
                    <span className="font-semibold text-sq-heading">{formatUah(cashDue)}</span>
                    <span className="text-sq-muted"> · заокруглення {formatSignedUah(cashDue - totalCents)}</span>
                  </p>
                )}
                <div className="grid grid-cols-2 gap-3.5">
                  <label className="rounded-[14px] ring-2 ring-sq-blue px-4 py-3 flex flex-col cursor-text">
                    <span className="text-[13px] text-sq-secondary">Отримано</span>
                    <span className="flex items-baseline gap-1.5 text-[26px] lg:text-[30px] font-bold text-sq-heading tabular-nums">
                      <input
                        aria-label="Отримано готівкою"
                        className="min-w-0 w-full bg-transparent outline-none border-0 p-0"
                        value={cash}
                        inputMode="none"
                        autoFocus
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => {
                          setCash(e.target.value.replace(/[^\d,.]/g, '').replace('.', ','));
                          setFresh(false);
                        }}
                        data-testid="checkout-cash-input"
                      />
                      <span className="shrink-0">₴</span>
                    </span>
                  </label>
                  <div className="rounded-[14px] bg-sq-sidebar px-4 py-3 flex flex-col" data-testid="checkout-change">
                    <span className="text-[13px] text-sq-secondary">{short > 0 ? 'Не вистачає' : 'Решта'}</span>
                    <span
                      className={`text-[26px] lg:text-[30px] font-bold tabular-nums truncate ${
                        short > 0 ? 'text-sq-danger' : 'text-sq-success'
                      }`}
                    >
                      {formatUah(short > 0 ? short : change)}
                    </span>
                  </div>
                </div>

                <div className="flex gap-2">
                  {quick.map((cents) => (
                    <button
                      key={cents}
                      type="button"
                      onClick={() => pickQuick(cents)}
                      className={`flex-1 min-w-0 h-11 rounded-sq text-base font-semibold tabular-nums truncate px-1 ${
                        fresh && cents === cashCents ? 'bg-sq-selected' : 'bg-sq-empty hover:bg-sq-selected'
                      }`}
                      data-testid={`checkout-quick-${cents}`}
                    >
                      {formatUahCompact(cents)}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2 flex-1 min-h-[13rem] auto-rows-fr">
                  {(['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', 'del'] as PadKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => press(key)}
                      aria-label={key === 'del' ? 'Стерти' : undefined}
                      className="min-h-12 rounded-xl bg-sq-sidebar hover:bg-sq-selected active:bg-sq-selected text-[22px] font-semibold text-sq-text grid place-items-center"
                    >
                      {key === 'del' ? <Delete size={20} /> : key}
                    </button>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={loading || hold != null || cashCents < cashDue || (split != null && !cashQuote)}
                  className="pos-btn-primary w-full min-h-[60px] rounded-xl text-lg"
                  data-testid="checkout-cash-submit"
                >
                  {loading
                    ? 'Обробка…'
                    : change > 0
                      ? `Прийняти ${formatUah(cashCents)} · решта ${formatUah(change)}`
                      : `Прийняти ${formatUah(Math.max(cashCents, cashDue))}`}
                </button>
              </form>
            )}

            {step === 'card' && split && (
              <div className="flex-1 flex flex-col gap-4" data-testid="checkout-card-split">
                <p className="text-[15px] text-sq-secondary">
                  Два ФОП — два термінали. Проведіть кожну суму на своєму терміналі по черзі; чеки запишуться,
                  коли пройдуть усі.
                </p>
                {!cardQuote ? (
                  !quoteError && <p className="text-[15px] text-sq-muted">Рахуємо суми…</p>
                ) : (
                  <ol className="space-y-2">
                    {cardQuote.parts.map((p, i) => (
                      <li
                        key={p.register_no}
                        className={`rounded-[14px] px-4 py-3 flex items-center justify-between gap-3 ${
                          i === cardTaken ? 'bg-white ring-2 ring-sq-blue' : 'bg-sq-sidebar'
                        }`}
                        data-testid={`checkout-terminal-${p.register_no}`}
                      >
                        <span className="text-[15px] text-sq-text">
                          {i < cardTaken ? '✓ ' : ''}Термінал «{registerCaption(fiscal, p.register_no, p.label)}»
                        </span>
                        <span className="text-[26px] font-bold text-sq-heading tabular-nums">
                          {formatUah(p.due_cents)}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
                {takenCaption && (
                  <p className="text-[13px] text-amber-800" data-testid="checkout-card-taken-hint">
                    Уже проведено {takenCaption}. Якщо наступний термінал відмовить — поверніть їх на терміналі; чек
                    ще не записано.
                  </p>
                )}
                <div className="flex-1" />
                {cardQuote && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={cardTerminalDone}
                    className="pos-btn-primary w-full min-h-[60px] rounded-xl text-lg"
                    data-testid="checkout-terminal-done"
                  >
                    {loading
                      ? 'Обробка…'
                      : `Пройшла на терміналі «${registerCaption(
                          fiscal,
                          cardQuote.parts[cardTaken].register_no,
                          cardQuote.parts[cardTaken].label
                        )}» · ${formatUah(cardQuote.parts[cardTaken].due_cents)}`}
                  </button>
                )}
              </div>
            )}

            {step === 'card' && !split && (
              <div className="flex-1 flex flex-col gap-4">
                <p className="text-[15px] text-sq-secondary">
                  {cardTerminal
                    ? `Сума піде на «${cardTerminal.title}» — покупець прикладає картку, каса чекає відповідь банку.`
                    : 'Проведіть оплату на терміналі банку, потім підтвердіть її тут.'}
                </p>
                <div className="rounded-[14px] bg-sq-sidebar px-4 py-3 self-start min-w-[16rem]">
                  <p className="text-[13px] text-sq-secondary">Сума на терміналі</p>
                  <p className="text-[30px] font-bold text-sq-heading tabular-nums">{formatUah(totalCents)}</p>
                </div>
                {cardTerminal && (
                  <TerminalPanel
                    title={cardTerminal.title}
                    state={terminal}
                    onCancel={() => void cardTerminal.cancel()}
                    onCheckLast={() => void checkLastOperation()}
                    onAcceptLast={acceptLastOperation}
                    onNotPaid={terminalNotPaid}
                  />
                )}
                {!cardTerminal && hold?.kind === 'unknown' && (
                  <div role="alert" className="rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm space-y-2">
                    <p>Термінал зараз недоступний з каси — подивіться останню операцію на ньому самому.</p>
                    <button type="button" onClick={terminalNotPaid} className="sq-btn-quiet">
                      Подивилась на терміналі — оплати {formatUah(hold.amountCents)} немає
                    </button>
                  </div>
                )}
                <div className="flex-1" />
                {cardTerminal || terminalPaid?.amountCents === totalCents ? (
                  <>
                    <button
                      type="button"
                      disabled={loading || terminalBusy || !mayCharge(totalCents)}
                      onClick={() => void payCardOnTerminal()}
                      className="pos-btn-primary w-full min-h-[60px] rounded-xl text-lg"
                      data-testid="checkout-terminal-pay"
                    >
                      {loading
                        ? 'Обробка…'
                        : terminal.phase === 'waiting'
                          ? 'Чекаємо картку…'
                          : terminalPaid?.amountCents === totalCents
                            ? `Провести продаж · оплату ${formatUah(totalCents)} прийнято`
                            : `Оплатити на терміналі · ${formatUah(totalCents)}`}
                    </button>
                    {!terminalBusy && !hold && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={payCard}
                        className="sq-btn-quiet self-center"
                        data-testid="checkout-card-manual"
                      >
                        Провела на терміналі сама — підтвердити вручну
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={loading || cardTerminalResolving || hold != null}
                    onClick={payCard}
                    className="pos-btn-primary w-full min-h-[60px] rounded-xl text-lg"
                    data-testid="checkout-card-confirm"
                  >
                    {loading
                      ? 'Обробка…'
                      : cardTerminalResolving
                        ? 'Шукаємо термінал…'
                        : `Оплата карткою пройшла · ${formatUah(totalCents)}`}
                  </button>
                )}
              </div>
            )}

            {step === 'qr' && (
              <div className="flex-1 flex flex-col items-center gap-4">
                <div className="w-64 h-64 grid place-items-center rounded-[14px] ring-1 ring-sq-divider bg-white">
                  {qrBusy ? (
                    <span className="text-sm text-sq-muted">
                      {dynamicLoading ? 'Генеруємо QR…' : 'Завантаження…'}
                    </span>
                  ) : qrSrc ? (
                    <img src={qrSrc} alt="QR-код для оплати" className="w-full h-full object-contain p-2" />
                  ) : (
                    <span className="text-sm text-sq-muted text-center px-4">
                      QR-код не налаштований. Додайте зображення в «Налаштування».
                    </span>
                  )}
                </div>
                <p className="text-[15px] text-sq-secondary text-center">
                  Покажіть код покупцеві · <span className="font-semibold text-sq-text">{formatUah(totalCents)}</span>
                  {qrHint && <span className="block text-[13px] text-sq-muted mt-1">{qrHint}</span>}
                </p>
                <div className="flex-1" />
                <button
                  type="button"
                  disabled={loading || qrBusy || !qrSrc || hold != null}
                  onClick={payQr}
                  className="pos-btn-primary w-full min-h-[60px] rounded-xl text-lg"
                >
                  {loading ? 'Обробка…' : 'Підтвердити оплату'}
                </button>
              </div>
            )}

            {step === 'mixed' && (
              <form onSubmit={submitMixed} className="flex-1 flex flex-col gap-4">
                <div className="grid sm:grid-cols-2 gap-3.5">
                  <MoneyField
                    label="Готівка"
                    value={cash}
                    disabled={terminalBusy}
                    onChange={(v) => { setCash(v); setFresh(false); }}
                  />
                  {/* The card sum is the terminal's once it has it: no retyping under a request or an approval. */}
                  <MoneyField label="Картка" value={card} disabled={terminalBusy || hold != null} onChange={setCard} />
                </div>
                <p className="text-[15px] text-sq-secondary tabular-nums">
                  Разом {formatUah(cashCents + cardCents)}
                  {cashCents + cardCents < mixedDue
                    ? ` · не вистачає ${formatUah(mixedDue - cashCents - cardCents)}`
                    : change > 0
                      ? ` · решта ${formatUah(change)}`
                      : ''}
                </p>
                {mixedRounding !== 0 && (
                  <p className="text-[13px] text-sq-muted tabular-nums" data-testid="checkout-mixed-rounding">
                    Готівкову частину заокруглено на {formatSignedUah(mixedRounding)} — до сплати {formatUah(mixedDue)}
                  </p>
                )}
                {cardTerminal && (
                  <TerminalPanel
                    title={cardTerminal.title}
                    state={terminal}
                    onCancel={() => void cardTerminal.cancel()}
                    onCheckLast={() => void checkLastOperation()}
                    onAcceptLast={acceptLastOperation}
                    onNotPaid={terminalNotPaid}
                  />
                )}
                {!cardTerminal && hold?.kind === 'unknown' && (
                  <div role="alert" className="rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm space-y-2">
                    <p>Термінал зараз недоступний з каси — подивіться останню операцію на ньому самому.</p>
                    <button type="button" onClick={terminalNotPaid} className="sq-btn-quiet">
                      Подивилась на терміналі — оплати {formatUah(hold.amountCents)} немає
                    </button>
                  </div>
                )}
                <div className="flex-1" />
                <button
                  type="submit"
                  disabled={
                    loading ||
                    terminalBusy ||
                    cashCents + cardCents < mixedDue ||
                    (cardCents > 0 && cardTerminalResolving) ||
                    (hold != null && !(hold.kind === 'paid' && hold.amountCents === cardCents))
                  }
                  className="pos-btn-primary w-full min-h-[60px] rounded-xl text-lg"
                >
                  {loading
                    ? 'Обробка…'
                    : terminal.phase === 'waiting'
                      ? 'Чекаємо картку…'
                      : cardTerminal && cardCents > 0 && terminalPaid?.amountCents !== cardCents
                        ? `Картка ${formatUah(cardCents)} на терміналі${change > 0 ? ` · решта ${formatUah(change)}` : ''}`
                        : change > 0
                          ? `Прийняти · решта ${formatUah(change)}`
                          : 'Прийняти'}
                </button>
              </form>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function MoneyField({
  label,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="rounded-[14px] bg-sq-sidebar focus-within:bg-white focus-within:ring-2 focus-within:ring-sq-blue px-4 py-3 flex flex-col">
      <span className="text-[13px] text-sq-secondary">{label}</span>
      <span className="flex items-baseline gap-1.5 text-[26px] font-bold text-sq-heading tabular-nums">
        <input
          aria-label={label}
          className="min-w-0 w-full bg-transparent outline-none border-0 p-0"
          value={value}
          inputMode="decimal"
          disabled={disabled}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="shrink-0">₴</span>
      </span>
    </label>
  );
}
