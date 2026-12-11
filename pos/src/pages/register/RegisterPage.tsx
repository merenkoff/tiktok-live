// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { ReactNode, Suspense, useEffect, useMemo, useRef, useState, memo } from 'react';
import { Check, DownloadLine, Printer, Repeat, ShieldCheck } from '../../platform/glyphs';
import { api, cashierApi, cartItemCount, useAuthStore, useCartStore, useOfflineStatus, usePosShell } from '@pos/platform';
import type { CartLine } from '@pos/platform';
import { formatSignedUah, formatUah } from '../../lib/money';
import { replayNotice } from '../../lib/saleReplay';
import { storeCashRounding, type CashRoundingStep } from '../../lib/cashRounding';
import { cartNeedsSplit, registerCaption } from '../../lib/cartRegisters';
import { linesNeedingStamps } from '../../lib/excise';
import { ExciseStampSheet } from '../../components/cashier/ExciseStampSheet';
import { AgeCheckSheet } from '../../components/cashier/AgeCheckSheet';
import { adultOnlyLines, needsAgeCheck } from '../../lib/ageCheck';
import {
  bottleNeededText,
  bottleOfUid,
  bottleStampLines,
  bottlesMissingStamps,
  mergeNeeded,
  openBottlesField,
  readNeededBottles,
  setBottleStamps as withBottleStamps,
  type NeededBottle,
  type OpenBottleStamp,
} from '../../lib/bottles';
import { exchangeOutcome } from '../../lib/exchange';
import { localOrderLabel } from '../../lib/localOrderNo';
import {
  classifyCheckoutError,
  keepsModalOpen,
  type CheckoutFailure,
} from '../../lib/checkoutError';
import { DEFAULT_RECEIPT_PAPER_WIDTH, ReceiptPaperWidth, printReceipt } from '../../lib/printer';
import { buildReceiptPayload, buildRefundReceiptPayload, fiscalBlockComplete } from '../../lib/receipt';
import { usePrintableReceipt } from '../../hooks/usePrintableReceipt';
import { usePrintOnTill } from '../../hooks/usePrintOnTill';
import { getMeta } from '../../offline/db';
import { printKitchenTickets } from '../../offline/kitchenTickets';
import type { ExchangeResult, PaymentMethod, SaleDetail, SalePaymentInput } from '../../types';
import { CheckoutModal, type CheckoutSplit, type TerminalHold } from '../../components/CheckoutModal';
import { useCardTerminal } from '../../hooks/useCardTerminal';
import { ReceiptSharePanel } from './ReceiptSharePanel';
import { ExchangeCheckout } from '../../components/cashier/ExchangeCheckout';
import { ConfirmSheet } from '../../components/cashier/ConfirmSheet';
import { positionsText } from '../../lib/plural';
import { SaleSidebar } from '../../components/cashier/SaleSidebar';
import { MobileCartSheet } from '../../components/cashier/MobileCartSheet';
import { ParkCartSheet } from '../../components/cashier/ParkCartSheet';
import { ParkedCartsSheet } from '../../components/cashier/ParkedCartsSheet';
import { PreorderSheet } from '../../components/cashier/PreorderSheet';
import { cartLinesFromParked } from '../../lib/parkedCart';
import type { ParkedCart } from '../../types';
import { buildActPayload, needsAct, useCancelRungSale, usePrintableAct } from '../../modules/returns';
import { resolveSalesCatalog } from '../../modules/verticals';
import { ClothingCatalog } from '../../modules/vertical-clothing/ClothingCatalog';
import { reportModuleEvent } from '../../modules/telemetry';
import { useModuleSlots } from '../../modules/featureSlots';
import { ModuleSlots } from '../../modules/ModuleSlots';
import { CatalogBoundary } from './CatalogBoundary';
import { SplitReceiptRow } from './SplitReceiptRow';

function paymentLabel(method: PaymentMethod): string {
  return method === 'cash' ? 'Готівка' : method === 'card' ? 'Картка' : 'QR-код';
}

/** Д25: the cart changed after a sale got no answer — the earlier one may have gone through. Said once per lost sale. */
const PREVIOUS_SALE_UNANSWERED =
  'Попередній продаж не отримав відповіді від сервера і міг пройти. Перевірте «Чеки», перш ніж оплачувати цей.';
/**
 * The same cart after no answer: paying replays the first attempt rather than
 * ringing a second — unless it is the NEXT customer with the same goods, which
 * only the cashier knows, hence the button beside it.
 */
const THIS_SALE_UNANSWERED =
  'Попередня спроба такого самого продажу не отримала відповіді. «Оплатити» перевірить її — двічі не продасть. Якщо це вже інший покупець, натисніть «Це новий продаж».';

/**
 * A cart line as the server takes it — checkout, a parked cart and a pre-order
 * alike: the recipe of a counter-built bouquet, and a café line's answers as
 * sorted ids with its kitchen note. Since К3 the server keeps both on the
 * parked and the pre-ordered line, so nothing the customer asked for is
 * dropped on the way to the shelf. Only ids and counts: the server re-prices
 * from them, because a line price the till can set freely is a hole no
 * receipt shows.
 */
function wireLine(line: CartLine) {
  return {
    variant_id: line.variant_id,
    quantity: line.quantity,
    ...(line.components
      ? {
          components: line.components.map((c) => ({
            component_variant_id: c.component_variant_id,
            quantity: c.quantity,
          })),
        }
      : {}),
    ...(line.modifiers?.length ? { modifiers: line.modifiers.map((m) => m.id).sort((a, b) => a - b) } : {}),
    ...(line.note ? { note: line.note } : {}),
    // How a weighed line's weight was taken (G4_WEIGHED.md, decision 7): the
    // server refuses a weighed line without it. A parked cart does not keep
    // it — the restored line is `manual` again, the only kind in Г4.
    ...(line.weight_source ? { weight_source: line.weight_source } : {}),
    // The stamps of a bottle sold whole (ДК4): exactly one per unit.
    ...(line.excise_labels?.length ? { excise_labels: line.excise_labels } : {}),
  };
}

/**
 * One kitchen ticket for a cart rung as two receipts (track ДК): the kitchen
 * cooks the order, not the ФОП, so the lines of every receipt go together
 * under the first receipt's number and key.
 */
function kitchenSaleOf(parts: SaleDetail[]): SaleDetail {
  return { ...parts[0], items: parts.flatMap((part) => part.items) };
}


/**
 * The sell screen's frame: the cart, payment, ПРРО outcomes, the receipt and
 * the success screen. What is being sold — the tags, the grid, the scanner —
 * comes from the store's sales-vertical module; see `modules/verticals.ts`.
 *
 * The split is where it is because everything in this file is the same for a
 * clothes rail, a bucket of stems and a coffee machine, and everything on the
 * other side of it is not.
 */
/** The reason shown when «Оплатити» is held: the first module's, in the order they said it. */
function firstHold(holds: Readonly<Record<string, string>>): string | null {
  for (const reason of Object.values(holds)) if (reason) return reason;
  return null;
}

export function RegisterPage() {
  const shell = usePosShell();
  const auth = useAuthStore((s) => s.auth);
  const vertical = auth?.store.vertical?.id ?? 'clothing';
  const { Catalog: SlotCatalog, moduleId, source, reason } = useMemo(
    () => resolveSalesCatalog(vertical),
    [vertical]
  );
  // The page re-renders on every tap of the cart; the catalog's own props
  // ({ active, stockEpoch }) do not change with it, so the grid — a shop's
  // whole range of tiles — is not redrawn for each line added.
  const Catalog = useMemo(() => memo(SlotCatalog), [SlotCatalog]);

  useEffect(() => {
    // Worth one line: this is how anyone finds out a vertical's release never
    // reached a shop. Clothing legitimately has no module of its own.
    if (source === 'fallback' && vertical !== 'clothing') {
      reportModuleEvent({ type: 'vertical_catalog_fallback', moduleId, vertical, reason: reason ?? 'missing' });
    }
  }, [source, reason, moduleId, vertical]);

  /**
   * Bumped whenever a sale moves stock, so the catalog re-reads it. A counter
   * rather than a callback: the frame does not know what the catalog is
   * showing, and the catalog keeps its own tag and search state across it.
   */
  const [stockEpoch, setStockEpoch] = useState(0);

  const lines = useCartStore((s) => s.lines);
  const banner = useCartStore((s) => s.banner);
  const setQty = useCartStore((s) => s.setQty);
  const remove = useCartStore((s) => s.remove);
  const clear = useCartStore((s) => s.clear);
  const totalCents = useCartStore((s) => s.totalCents);
  const setBanner = useCartStore((s) => s.setBanner);
  const cartDiscount = useCartStore((s) => s.cartDiscount);
  const customer = useCartStore((s) => s.customer);
  const setCartDiscount = useCartStore((s) => s.setCartDiscount);
  const setCustomer = useCartStore((s) => s.setCustomer);

  const restore = useCartStore((s) => s.restore);
  const preorderId = useCartStore((s) => s.preorderId);
  // The return half of an exchange this cart is the sale half of (clothing
  // R1): drafted on «Чеки», paid here through the exchange checkout.
  const exchange = useCartStore((s) => s.exchange);
  const cancelExchange = useCartStore((s) => s.cancelExchange);
  // The remote kitchen (TechDocs/POS_REMOTE_KITCHEN.md §8): the order whose
  // time the guest agreed to. And any module's reason to hold «Оплатити» — the
  // `remote-kitchen` module's while a kitchen dish has no agreed time yet.
  const remoteOrderId = useCartStore((s) => s.remoteOrderId);
  const remoteQuotedMinutes = useCartStore((s) => s.remoteQuotedMinutes);
  const remotePhone = useCartStore((s) => s.remotePhone);
  const checkoutHold = useCartStore((s) => firstHold(s.checkoutHolds));
  const online = useOfflineStatus((s) => s.online);
  // What feature modules add to the cart (phase Г2, TechDocs/grocery/PLAN.md
  // §4): a way to finish it other than paying — the debt journal's «Під
  // запис» — and a strip about the chosen customer.
  const checkoutActions = useModuleSlots('checkout.Action');
  const customerPanels = useModuleSlots('customer.Panel');

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  // A bank terminal a module put in `checkout.cardTerminal` and this computer set up
  // on «Обладнання» (platform 27, TechDocs/POS_MODULE_SLOTS.md «Платіжний термінал»).
  const { terminal: cardTerminal, resolving: cardTerminalResolving } = useCardTerminal(checkoutOpen);
  // A card sum the terminal approved (or may have taken) for THIS cart. Kept here and not on
  // the payment screen, which closes while the sale is unfinished — for an excise stamp, a new
  // bottle, a refused receipt — so that the card is never asked for the same money twice.
  const [terminalHold, setTerminalHold] = useState<TerminalHold | null>(null);
  const cartIsEmpty = lines.length === 0;
  useEffect(() => {
    // The sale went through, or the cart was emptied: the next customer's cart starts clean.
    if (cartIsEmpty) setTerminalHold(null);
  }, [cartIsEmpty]);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  // Putting this cart aside, and the shelf of carts any till can take back.
  // See TechDocs/POS_FLORIST_BENCH.md §9.
  const [parkOpen, setParkOpen] = useState(false);
  const [parking, setParking] = useState(false);
  const [parkError, setParkError] = useState<string | null>(null);
  const [parkedOpen, setParkedOpen] = useState(false);
  const [parkedCarts, setParkedCarts] = useState<ParkedCart[]>([]);
  const [parkedLoading, setParkedLoading] = useState(false);
  const [parkedError, setParkedError] = useState<string | null>(null);
  const [parkedBusyId, setParkedBusyId] = useState<number | null>(null);
  /** The cart this sale came out of, so the server can note what it became. */
  const [fromParkedId, setFromParkedId] = useState<number | null>(null);
  // Taking an order for a day that has not happened yet (§14).
  const [preorderOpen, setPreorderOpen] = useState(false);
  const [preordering, setPreordering] = useState(false);
  const [preorderError, setPreorderError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [success, setSuccess] = useState<SaleDetail | null>(null);
  /**
   * Every receipt of a cart rung for two registers (track ДК), register 1's
   * first — `success` is the first of them. Null for an ordinary one-receipt sale.
   */
  const [splitParts, setSplitParts] = useState<SaleDetail[] | null>(null);
  /** Set over a split cart that went only partly through: what the cashier gives back. */
  const [splitNotice, setSplitNotice] = useState<{ message: string; supportCode: string | null } | null>(null);
  /**
   * The server found goods of two registers in a cart the till took for one
   * (a line restored from a parked cart carries no register): the payment
   * screen asks again, for two receipts.
   */
  const [forceSplit, setForceSplit] = useState(false);
  /**
   * The excise stamps sheet (ДК4, Д4): open while a bottle sold whole is
   * short of its stamp, before payment — or after the server refused one.
   */
  const [stampSheet, setStampSheet] = useState<{ error: string | null } | null>(null);
  const setExciseLabels = useCartStore((s) => s.setExciseLabels);
  /**
   * New bottles a pour opens (track ДК, ДК5, Д4): the server names them when
   * it refuses the sale (`bottle_needed`), their stamps go on the same sheet as
   * a whole bottle's, and every payment request carries them as
   * `open_bottles` until the cart is rung or emptied. Not cart state: the
   * stamp belongs to the bottle the bar opens, not to a line.
   */
  const [bottleNeed, setBottleNeed] = useState<NeededBottle[]>([]);
  const [bottleStamps, setBottleStamps] = useState<OpenBottleStamp[]>([]);
  const stampLines = useMemo(
    () => [...lines, ...bottleStampLines(bottleNeed, bottleStamps)],
    [lines, bottleNeed, bottleStamps]
  );
  const setStampLabels = (uid: string, labels: string[]) => {
    const bottle = bottleOfUid(uid);
    if (bottle == null) setExciseLabels(uid, labels);
    else setBottleStamps((prev) => withBottleStamps(prev, bottle, labels));
  };
  /**
   * «Покупцю є 18 років?» (migration 102, TechDocs/POS_AGE_CHECK.md): asked
   * once per receipt that holds goods sold to an adult only, where the owner
   * switched it on. The answer lasts until the cart is rung or emptied.
   */
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [ageSheet, setAgeSheet] = useState(false);
  useEffect(() => {
    if (lines.length === 0) setAgeConfirmed(false);
  }, [lines.length]);
  /** What a sale records: the «так», only where this receipt was asked. */
  const ageField = (): { age_confirmed?: boolean } =>
    ageConfirmed && adultOnlyLines(lines).length > 0 ? { age_confirmed: true } : {};
  /** «Оплатити»: the buyer's age, then the stamps where a bottle needs one, then the payment screen. */
  const openCheckout = (ageOk = ageConfirmed) => {
    if (checkoutHold) {
      setBanner(checkoutHold);
      return;
    }
    if (needsAgeCheck(lines, auth?.store.age_check, ageOk)) {
      setAgeSheet(true);
      return;
    }
    if (linesNeedingStamps(lines).length > 0 || bottlesMissingStamps(bottleNeed, bottleStamps) > 0) {
      setStampSheet({ error: null });
    } else void toPayment();
  };
  /** Where something is poured from a stamped bottle (ДК5) — read at login. */
  const pours = auth?.store.bottles === true;
  const checkingBottles = useRef(false);
  /**
   * Ask the server which new bottles this cart opens BEFORE the payment
   * screen (Д4): asked after, the cashier may already have run the card on
   * the terminal. A dry run that writes nothing. Without a network, from an
   * older API or on a pre-order (the server's lines, which never pour) the
   * payment screen opens as before, and the sale's own refusal still asks.
   */
  async function toPayment(): Promise<void> {
    if (!pours || !online || preorderId != null || lines.length === 0) {
      openPaymentScreen();
      return;
    }
    if (checkingBottles.current) return;
    checkingBottles.current = true;
    try {
      const answer = await api.posRequest<{ bottles?: unknown }>('post', '/bottles/check', {
        items: lines.map(wireLine),
        ...openBottlesField(bottleStamps),
      });
      const needed = readNeededBottles(answer?.bottles);
      if (needed.length > 0) {
        askBottleStamps({ message: bottleNeededText(needed), bottles: needed });
        return;
      }
    } catch {
      // No answer: the payment asks, as it did before this check existed.
    } finally {
      checkingBottles.current = false;
    }
    openPaymentScreen();
  }
  /**
   * The payment screen, told first when a sale from this page is still
   * waiting for its answer (TechDocs/grocery/G5A_PHONE_WRITES.md, А1, Д25):
   * the same cart replays it under its key; a changed cart is a new sale, and
   * the earlier one may have gone through.
   */
  function openPaymentScreen() {
    const scope = saleScopeOfCart();
    const waiting = cashierApi.saleAwaitingAnswer(scope);
    if (waiting === 'other') {
      setCheckoutError({ message: PREVIOUS_SALE_UNANSWERED });
      // Once per lost sale: the key stays for a replay, the warning does not repeat.
      cashierApi.noteLostSalesTold(scope);
    } else if (waiting === 'this') {
      setCheckoutError({
        message: THIS_SALE_UNANSWERED,
        action: (
          <button
            type="button"
            onClick={() => {
              cashierApi.forgetUnansweredSale(scope);
              setCheckoutError(null);
            }}
            className="mt-2 min-h-11 px-3 rounded-sq bg-sq-sidebar text-sq-text text-sm font-semibold"
            data-testid="new-sale-not-replay"
          >
            Це новий продаж
          </button>
        ),
      });
    }
    setCheckoutOpen(true);
  }
  /** What names this cart's sale for «did it get an answer» — the same fields `pay` sends. */
  function saleScopeOfCart() {
    return {
      items: lines.map(wireLine),
      cart_discount: cartDiscount,
      customer_id: customer?.id ?? null,
      parked_cart_id: fromParkedId,
      preorder_id: preorderId,
      remote_order_id: remoteOrderId,
    };
  }
  // Food and alcohol of two ФОП in one cart (track ДК): two receipts. A
  // pre-order is the server's lines and is never split (it answers 409).
  const splitMode = preorderId == null && (forceSplit || cartNeedsSplit(lines, auth?.store.fiscal));
  const roundingStep = storeCashRounding(auth?.store.cash_rounding);
  const checkoutSplit = useMemo<CheckoutSplit | null>(
    () =>
      splitMode
        ? {
            quote: (method) =>
              cashierApi
                .splitQuote({
                  items: lines.map(wireLine),
                  payments: [{ method, amount_cents: totalCents() }],
                  cart_discount: cartDiscount,
                  customer_id: customer?.id ?? null,
                  ...(method === 'cash' && roundingStep ? { cash_rounding: roundingStep } : {}),
                  ...openBottlesField(bottleStamps),
                })
                .catch((error: unknown) => {
                  // The dry run pours too (ДК5): a new bottle's stamp is asked
                  // for here, before the cashier picks an amount.
                  const failure = classifyCheckoutError(error);
                  if (failure.kind === 'bottle_needed') askBottleStamps(failure);
                  throw error;
                }),
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- askBottleStamps reads state through setters only
    [splitMode, lines, cartDiscount, customer, roundingStep, totalCents, bottleStamps]
  );
  // A cart emptied or rung leaves no reason to insist on two receipts.
  useEffect(() => {
    if (lines.length === 0) {
      setForceSplit(false);
      // Rung or emptied: the next cart opens no bottle until the server says so.
      setBottleNeed([]);
      setBottleStamps([]);
    }
  }, [lines.length]);

  /**
   * The server would open a bottle without its stamp (ДК5, Д4): back to the
   * stamps sheet, asking for every new bottle at once. Nothing was written.
   */
  function askBottleStamps(failure: { message: string; bottles: NeededBottle[] }) {
    setBottleNeed((need) => mergeNeeded(need, bottleStamps, failure.bottles));
    setCheckoutOpen(false);
    setStampSheet({ error: failure.message });
  }
  /** Set beside `success` when the sale on screen is the sale half of an exchange. */
  const [exchangeDone, setExchangeDone] = useState<ExchangeResult | null>(null);
  /**
   * The new receipt's idempotency key, one per exchange attempt. A retry after
   * a timeout re-sends the very same body, and the server replays its answer
   * rather than refunding or selling a second time; a fresh key is minted only
   * when a different exchange starts.
   */
  const exchangeSaleUuidRef = useRef<string | null>(null);
  useEffect(() => {
    exchangeSaleUuidRef.current = null;
  }, [exchange]);
  const { printAct, actPortal } = usePrintableAct();
  // «Очистити кошик» asks in the till's own sheet — see `ConfirmSheet` for why not `confirm()`.
  const [clearAsk, setClearAsk] = useState(false);
  /** The kitchen ticket's fate for this sale (К3e): status text, and whether a station printer exists. */
  const [kitchenStatus, setKitchenStatus] = useState<string | null>(null);
  const [kitchenPrinter, setKitchenPrinter] = useState(false);
  const [kitchenPrinting, setKitchenPrinting] = useState(false);
  const kitchenPrintedRef = useRef<string | null>(null);
  /** Shown inside the payment modal, which is opaque and covers everything else. */
  const [checkoutError, setCheckoutError] = useState<{
    message: string;
    supportCode?: string | null;
    action?: ReactNode;
  } | null>(null);
  /**
   * The sale on the success screen came back for a key a previous attempt had
   * sent (G5A_PHONE_WRITES.md А1): it is THAT receipt — its number, time and
   * payment — which the cashier is told, a payment that differs from the one
   * just chosen above all.
   */
  const [replayNoticeText, setReplayNoticeText] = useState<string | null>(null);
  /** Set when the sale went through but its ПРРО receipt did not. */
  const [fiscalNotice, setFiscalNotice] = useState<{
    message: string;
    supportCode: string | null;
  } | null>(null);
  // Cancelling the receipt we just rang up — the common "wrong item" fix. Under
  // ПРРО that is a full refund; the `returns` module owns the dialog and lazy-
  // loads it, so checkout stays reachable even with `returns` disabled.
  const cancelRung = useCancelRungSale();

  // What this shop is already holding, for the badge on the button. Read once
  // per till session and after anything that changes it: the point is that a
  // cashier walking up to an empty till can SEE there is a bouquet waiting,
  // rather than having to know to look. A poll would cost more than it is
  // worth — a cart parked at the other till is announced out loud anyway.
  useEffect(() => {
    let alive = true;
    void api
      .listParkedCarts()
      .then((carts) => {
        if (alive) setParkedCarts(carts);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const [printing, setPrinting] = useState(false);
  const [printStatus, setPrintStatus] = useState<string | null>(null);
  const [receiptPrinterName, setReceiptPrinterName] = useState<string | null>(null);
  const [receiptPaperWidth, setReceiptPaperWidth] =
    useState<ReceiptPaperWidth>(DEFAULT_RECEIPT_PAPER_WIDTH);
  // Guards auto-print against StrictMode / effect re-runs — keyed by receipt.
  const autoPrintedRef = useRef<Set<string>>(new Set());
  const { printToPdf, printablePortal } = usePrintableReceipt();
  // Fresh draft id per checkout session — used as the QR payment reference.
  const [saleDraftId, setSaleDraftId] = useState('');
  useEffect(() => {
    if (checkoutOpen) setSaleDraftId(crypto.randomUUID());
  }, [checkoutOpen]);

  // After a sale: load the station's receipt-printer config, then (if the store
  // has auto-print on and a thermal printer is configured) silently print once.
  // The thermal-vs-nothing decision is made from the resolved meta values here,
  // not from the async React state, so there's no flash of the wrong path.
  useEffect(() => {
    if (!success) return;
    let cancelled = false;
    void (async () => {
      const [name, mm] = await Promise.all([
        getMeta<string>('receiptPrinterName'),
        getMeta<ReceiptPaperWidth>('receiptPaperWidthMm'),
      ]);
      if (cancelled) return;
      const printerName = name ?? null;
      const paper: ReceiptPaperWidth = mm === 58 || mm === 80 ? mm : DEFAULT_RECEIPT_PAPER_WIDTH;
      setReceiptPrinterName(printerName);
      setReceiptPaperWidth(paper);

      if (!(auth?.store.auto_print_receipt ?? false)) return;
      if (!printerName) return; // web / desktop without a configured printer → no-op
      // Never auto-print an un-fiscalised receipt in a ПРРО store: the customer
      // would walk out with a slip that looks like a receipt and carries no
      // fiscal number. An offline-stamped receipt DOES carry one, so it prints
      // automatically once its контрольне число is there too — the completeness
      // rule lives in `fiscalBlockComplete`, next to the layout it governs. The
      // manual button below stays for everything else, clearly labelled.
      // A cart rung for two registers prints each receipt, each under its own
      // gate and its own ФОП's requisites (track ДК).
      const due = (splitParts ?? [success]).filter((sale) => {
        if ((auth?.store.fiscal?.enabled ?? false) && !fiscalBlockComplete(sale.fiscal)) return false;
        return !autoPrintedRef.current.has(sale.receipt_number || String(sale.id));
      });
      if (due.length === 0) return;
      for (const sale of due) autoPrintedRef.current.add(sale.receipt_number || String(sale.id));

      setPrinting(true);
      setPrintStatus(null);
      try {
        for (const sale of due) {
          await printReceipt(
            printerName,
            buildReceiptPayload(sale, {
              name: auth?.store.name ?? '',
              fiscal: auth?.store.fiscal ?? null,
              vertical: auth?.store.vertical?.id ?? null,
              feedback_url: auth?.store.feedback_url ?? null,
            }),
            paper
          );
        }
        if (!cancelled) setPrintStatus(due.length > 1 ? 'Чеки надіслано на друк' : 'Чек надіслано на друк');
      } catch (e) {
        if (!cancelled) {
          setPrintStatus(`Не вдалося надрукувати чек: ${typeof e === 'string' ? e : String(e)}`);
        }
      } finally {
        if (!cancelled) setPrinting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    success,
    splitParts,
    auth?.store.auto_print_receipt,
    auth?.store.name,
    auth?.store.vertical?.id,
    auth?.store.fiscal,
    auth?.store.feedback_url,
  ]);

  // A cancel/partial-refund against the just-rung receipt: keep the shown
  // receipt fresh, and pull a new catalog since stock moved.
  useEffect(() => {
    if (cancelRung.detail) setSuccess(cancelRung.detail);
  }, [cancelRung.detail]);
  useEffect(() => {
    if (cancelRung.result) setStockEpoch((n) => n + 1);
  }, [cancelRung.result]);

  // ── Parked carts (TechDocs/POS_FLORIST_BENCH.md §9) ──────────────────────

  /**
   * What the server said, not what axios says about it.
   *
   * Every refusal on this path is something a cashier has to act on at the
   * counter — «Кошик уже забрали», «Термін минув» — and «Request failed with
   * status code 409» tells them none of it.
   */
  function sentMessage(error: unknown, fallback: string): string {
    return (
      (error as { response?: { data?: { error?: string } } }).response?.data?.error || fallback
    );
  }


  async function park(label: string, note: string | null) {
    setParking(true);
    setParkError(null);
    try {
      await api.parkCart({
        client_uuid: crypto.randomUUID(),
        label,
        note,
        customer_id: customer?.id ?? null,
        cart_discount: cartDiscount,
        items: lines.map(wireLine),
      });
      clear();
      setParkOpen(false);
      setMobileCartOpen(false);
      // The stems this cart now holds are off the catalog, so the tiles behind
      // have to re-read — the same reason a sale bumps it.
      setStockEpoch((n) => n + 1);
      setBanner(`Відкладено: ${label}`);
      await refreshParked().catch(() => undefined);
    } catch (error) {
      setParkError(sentMessage(error, 'Не вдалося відкласти кошик'));
    } finally {
      setParking(false);
    }
  }

  async function refreshParked(): Promise<void> {
    setParkedCarts(await api.listParkedCarts());
  }

  async function openParked() {
    setParkedOpen(true);
    setParkedLoading(true);
    setParkedError(null);
    try {
      await refreshParked();
    } catch {
      setParkedError('Не вдалося завантажити відкладені кошики');
    } finally {
      setParkedLoading(false);
    }
  }

  async function pickUpParked(cart: ParkedCart) {
    setParkedBusyId(cart.id);
    setParkedError(null);
    try {
      const taken = await api.pickUpParkedCart(cart.id);
      // The real customer row, not a stub built from the two fields the list
      // carries: the cart sidebar shows the phone and the discount rules read
      // the birthdays. A failure here is not worth losing the cart over — the
      // cashier can pick the customer again.
      const restoredCustomer = taken.customer_id
        ? await api.getCustomer(taken.customer_id).catch(() => null)
        : null;
      restore({
        lines: cartLinesFromParked(taken),
        cartDiscount: taken.cart_discount,
        customer: restoredCustomer,
      });
      setFromParkedId(taken.id);
      setParkedOpen(false);
      setStockEpoch((n) => n + 1);
      setBanner(`Кошик «${taken.label}» на касі`);
    } catch (error) {
      // A 409: the other till got there first, or it lapsed while this one was
      // reading the list. Refresh rather than leave a row that is not there.
      setParkedError(sentMessage(error, 'Не вдалося забрати кошик'));
      setParkedCarts(await api.listParkedCarts().catch(() => []));
    } finally {
      setParkedBusyId(null);
    }
  }

  async function releaseParked(cart: ParkedCart) {
    setParkedBusyId(cart.id);
    try {
      await api.releaseParkedCart(cart.id);
      setParkedCarts((carts) => carts.filter((c) => c.id !== cart.id));
      setStockEpoch((n) => n + 1);
    } catch {
      setParkedError('Не вдалося повернути товар');
    } finally {
      setParkedBusyId(null);
    }
  }

  async function takePreorder(input: {
    due_at: string;
    fulfilment: 'pickup' | 'delivery';
    address: string | null;
    recipient_name: string | null;
    recipient_phone: string | null;
    card_message: string | null;
    note: string | null;
  }) {
    setPreordering(true);
    setPreorderError(null);
    try {
      await api.createPreorder({
        client_uuid: crypto.randomUUID(),
        customer_id: customer?.id ?? null,
        ...input,
        items: lines.map(wireLine),
      });
      clear();
      setPreorderOpen(false);
      setMobileCartOpen(false);
      // Deliberately NOT bumping `stockEpoch`: an order holds no stock, so the
      // tiles behind have nothing new to read.
      setBanner('Замовлення записано');
    } catch (error) {
      setPreorderError(sentMessage(error, 'Не вдалося записати замовлення'));
    } finally {
      setPreordering(false);
    }
  }

  async function pay(
    payments: SalePaymentInput[],
    opts: { clientUuid?: string; cashRounding?: CashRoundingStep } = {}
  ) {
    const cashRounding = opts.cashRounding ?? 0;
    setPaying(true);
    setCheckoutError(null);
    setReplayNoticeText(null);
    // A replay: «Перевірити ще раз», or «Оплатити» on a cart whose earlier
    // attempt got no answer — the answer is then that attempt's receipt.
    const replaying = Boolean(opts.clientUuid) || cashierApi.saleAwaitingAnswer(saleScopeOfCart()) === 'this';
    try {
      if (splitMode && (remoteOrderId != null || remotePhone != null)) {
        // One receipt pays the kitchen's order; a two-ФОП cart would be two.
        setCheckoutError({ message: 'Страви з кухні — окремим чеком: продайте товари іншого ФОП другим чеком.' });
        return;
      }
      if (splitMode) {
        await paySplit(payments, cashRounding, opts.clientUuid, replaying);
        return;
      }
      const sale = await cashierApi.completeSale(
        {
          items: lines.map(wireLine),
          payments,
          cart_discount: cartDiscount,
          customer_id: customer?.id ?? null,
          parked_cart_id: fromParkedId,
          preorder_id: preorderId,
          ...(remoteOrderId != null ? { remote_order_id: remoteOrderId } : {}),
          // The time the guest agreed to: a receipt rung just as the kitchen
          // changed it is refused rather than paying a promise nobody told them.
          ...(remoteOrderId != null && remoteQuotedMinutes != null ? { remote_quoted_minutes: remoteQuotedMinutes } : {}),
          // Agreed with the kitchen by phone, offline (РК5): queued with the receipt.
          ...(remoteOrderId == null && remotePhone != null ? { remote_phone: remotePhone } : {}),
          // The step the payment screen rounded the cash part by; the server
          // computes the sum itself and files what the customer was shown.
          ...(cashRounding ? { cash_rounding: cashRounding } : {}),
          ...openBottlesField(bottleStamps),
          ...ageField(),
        },
        { clientUuid: opts.clientUuid }
      );
      clear();
      setFromParkedId(null);
      setCheckoutOpen(false);
      setMobileCartOpen(false);
      setSuccess(sale);
      setReplayNoticeText(
        replaying ? replayNotice(sale, payments, (m) => paymentLabel(m as PaymentMethod), { checked: Boolean(opts.clientUuid) }).message : null
      );
      setFiscalNotice(null);
      setPrintStatus(null);
      setStockEpoch((n) => n + 1);
    } catch (error) {
      await handleCheckoutFailure(classifyCheckoutError(error), payments, cashRounding);
    } finally {
      setPaying(false);
    }
  }

  /**
   * A cart for two registers — two ФОП (track ДК, TechDocs/POS_DUAL_REGISTER.md):
   * one request, one receipt per register, register 1's first. Online only;
   * the same key after a timeout continues where the server stopped. Failures
   * go to `pay`'s own handler, which knows a partly rung split.
   */
  async function paySplit(
    payments: SalePaymentInput[],
    cashRounding: CashRoundingStep,
    clientUuid?: string,
    replaying = false
  ) {
    const result = await cashierApi.completeSplitSale(
      {
        items: lines.map(wireLine),
        payments,
        cart_discount: cartDiscount,
        customer_id: customer?.id ?? null,
        parked_cart_id: fromParkedId,
        ...(cashRounding ? { cash_rounding: cashRounding } : {}),
        ...openBottlesField(bottleStamps),
        ...ageField(),
      },
      { clientUuid }
    );
    const parts = result.parts.map((part) => part.sale);
    clear();
    setFromParkedId(null);
    setForceSplit(false);
    setCheckoutOpen(false);
    setMobileCartOpen(false);
    setSplitParts(parts);
    setSplitNotice(null);
    setSuccess(parts[0] ?? null);
    // Two receipts, two payments of their own: only the first one's number and time are said.
    setReplayNoticeText(
      replaying && parts[0]
        ? replayNotice({ ...parts[0], payments: [] }, [], (m) => paymentLabel(m as PaymentMethod), { checked: Boolean(clientUuid) }).message
        : null
    );
    // A receipt paid but not yet registered: the retry finishes it, the cashier is told.
    setFiscalNotice(result.warning ? { message: result.warning, supportCode: null } : null);
    setPrintStatus(null);
    setStockEpoch((n) => n + 1);
  }

  /**
   * The exchange's payment (clothing R1): the return half the dialog drafted
   * and the cart as the new receipt, one request. The customer the draft's
   * receipt named is kept unless the cashier picked another — the key is
   * omitted, and the server defaults to the original receipt's.
   */
  async function payExchange(payments: SalePaymentInput[], cashRounding: CashRoundingStep = 0) {
    if (!exchange) return;
    setPaying(true);
    setCheckoutError(null);
    const saleUuid = (exchangeSaleUuidRef.current ??= crypto.randomUUID());
    try {
      const result = await cashierApi.exchangeSale(exchange, {
        refund: exchange.refund,
        sale: {
          items: lines.map(wireLine),
          payments,
          cart_discount: cartDiscount,
          ...(customer ? { customer_id: customer.id } : {}),
          client_uuid: saleUuid,
          ...openBottlesField(bottleStamps),
          ...ageField(),
        },
        // Both halves round their own cash by this step (НБУ № 25).
        ...(cashRounding ? { cash_rounding: cashRounding } : {}),
      });
      exchangeSaleUuidRef.current = null;
      clear();
      setFromParkedId(null);
      setCheckoutOpen(false);
      setMobileCartOpen(false);
      setExchangeDone(result);
      setSuccess(result.sale);
      setFiscalNotice(null);
      setPrintStatus(null);
      setStockEpoch((n) => n + 1);
    } catch (error) {
      await handleExchangeFailure(classifyCheckoutError(error), payments, cashRounding);
    } finally {
      setPaying(false);
    }
  }

  /**
   * An exchange that did not go through whole. The one thing that must never
   * be said is «пробийте ще раз»: the return receipt may already stand — the
   * money is back with the customer — and a second exchange would refund the
   * same goods twice. So a voided new receipt turns the cart into an ordinary
   * sale with the refund named on the banner, and a kept one is the success
   * screen with the ПРРО warning, as for a plain sale.
   */
  async function handleExchangeFailure(
    failure: CheckoutFailure,
    payments: SalePaymentInput[],
    cashRounding: CashRoundingStep
  ): Promise<void> {
    const draft = exchange;
    if (failure.kind === 'fiscal_failed_kept') {
      exchangeSaleUuidRef.current = null;
      clear();
      setCheckoutOpen(false);
      setMobileCartOpen(false);
      setPrintStatus(null);
      setFiscalNotice({ message: failure.message, supportCode: failure.supportCode });
      try {
        const sale = await api.getSale(failure.saleId);
        setSuccess(sale);
        if (failure.exchange) {
          setExchangeDone({
            refund: { ...failure.exchange.refund, refund_id: failure.exchange.refundId },
            sale,
            difference_cents:
              failure.exchange.differenceCents ?? sale.total_cents - (draft?.returnedCents ?? 0),
          });
        }
      } catch {
        setSuccess(null);
        setBanner(`${failure.message} Чек №${failure.saleId}.`);
      }
      setStockEpoch((n) => n + 1);
      return;
    }

    if (failure.kind === 'fiscal_failed_voided' || failure.kind === 'exchange_sale_voided') {
      // The refund stands, the new receipt does not. The goods in the cart are
      // sold on a receipt of their own — never by starting the exchange again.
      exchangeSaleUuidRef.current = null;
      cancelExchange();
      setCheckoutOpen(false);
      const refundNumber = failure.exchange?.refund.refunds.find(
        (r) => r.id === failure.exchange?.refundId
      )?.refund_number;
      setBanner(
        `Повернення${refundNumber ? ` ${refundNumber}` : ''}${
          draft ? ` за чеком ${draft.receiptNumber}` : ''
        } оформлено, а новий чек не зареєстровано в ПРРО: ${failure.message} Пробийте товар окремим чеком.`
      );
      setStockEpoch((n) => n + 1);
      return;
    }

    if (failure.kind === 'bottle_needed') {
      askBottleStamps(failure);
      return;
    }

    if (keepsModalOpen(failure)) {
      showCheckoutRefusal(failure, () => void payExchange(payments, cashRounding));
      return;
    }

    setCheckoutOpen(false);
    if (failure.kind === 'rejected' && failure.code === 'exchange_inconsistent') {
      // One of the keys met another operation; the server asks for a fresh start.
      exchangeSaleUuidRef.current = null;
      cancelExchange();
    }
    setBanner(failure.message);
  }

  /**
   * A refusal the cashier has to read before doing anything else, inside the
   * opaque payment overlay; `retry` is the same action again, offered only
   * where that is both safe and the obvious next step.
   */
  function showCheckoutRefusal(failure: CheckoutFailure, retry: () => void): void {
    setCheckoutError({
      message:
        // Which machine holds the register is the only thing the cashier
        // needs to know to fix this; the handover itself is on «Зміна ПРРО».
        // No link: that screen belongs to the provider's bundle and does not
        // exist as a route until it has loaded.
        failure.kind === 'register_held'
          ? `${failure.message}.${
              failure.holderName ? ` Зараз касу тримає «${failure.holderName}».` : ''
            } Передати її можна на екрані «Зміна ПРРО».`
          : failure.message,
      supportCode: 'supportCode' in failure ? failure.supportCode : null,
      action:
        failure.kind === 'unknown_state' ? (
          <button
            type="button"
            onClick={retry}
            className="mt-2 min-h-11 px-3 rounded-sq bg-red-600 text-white text-sm font-semibold"
          >
            Перевірити ще раз
          </button>
        ) : undefined,
    });
  }

  /**
   * Render a checkout failure by what it means for the customer, not by status.
   *
   * The distinction that matters: did the customer pay and leave with the
   * goods? If so this is a success screen with a warning, and telling the
   * cashier to ring it again would take the money twice.
   */
  async function handleCheckoutFailure(
    failure: CheckoutFailure,
    payments: SalePaymentInput[],
    cashRounding: CashRoundingStep
  ): Promise<void> {
    if (failure.kind === 'fiscal_failed_kept') {
      // The sale stands, un-fiscalised. The body carries only the id, so pull
      // the receipt itself to show a real number and total.
      clear();
      setCheckoutOpen(false);
      setMobileCartOpen(false);
      setPrintStatus(null);
      setFiscalNotice({ message: failure.message, supportCode: failure.supportCode });
      try {
        setSuccess(await api.getSale(failure.saleId));
      } catch {
        setSuccess(null);
        setBanner(`${failure.message} Чек №${failure.saleId}.`);
      }
      setStockEpoch((n) => n + 1);
      return;
    }

    if (failure.kind === 'split_partial') {
      // Some receipts stand — paid, and printed below like any receipt. Only
      // the lines no receipt took stay in the cart, and the cashier is told
      // what to give back. Never «ring it again»: that would charge twice.
      const parts = failure.parts.map((part) => part.sale);
      const left = new Set(failure.notTakenItems);
      // A percentage stays as it was; a fixed amount keeps only the share the
      // receipts that went through did not use up.
      const usedCents = parts.reduce((sum, part) => sum + (part.cart_discount_cents ?? 0), 0);
      const leftDiscount =
        cartDiscount?.type === 'fixed'
          ? cartDiscount.value - usedCents > 0
            ? { type: 'fixed' as const, value: cartDiscount.value - usedCents }
            : null
          : cartDiscount;
      restore({
        lines: lines.filter((_, index) => left.has(index)),
        cartDiscount: leftDiscount,
        customer,
      });
      setFromParkedId(null);
      setForceSplit(false);
      setCheckoutOpen(false);
      setMobileCartOpen(false);
      setSplitParts(parts);
      setSuccess(parts[0] ?? null);
      setFiscalNotice(null);
      setSplitNotice({ message: failure.message, supportCode: failure.supportCode });
      setPrintStatus(null);
      setStockEpoch((n) => n + 1);
      return;
    }

    // A stamp missing, misread or already sold (ДК4): back to the stamps,
    // with the server's sentence naming which.
    if (failure.kind === 'rejected' && failure.code?.startsWith('excise_')) {
      setCheckoutOpen(false);
      setStampSheet({ error: failure.message });
      return;
    }

    // A pour would open a bottle the till sent no stamp for (ДК5, Д4).
    if (failure.kind === 'bottle_needed') {
      askBottleStamps(failure);
      return;
    }

    // Another till opened that bottle a moment ago: the stamps scanned here
    // are not needed. Nothing was written; paying again asks only for what
    // the server still lacks.
    if (failure.kind === 'rejected' && failure.code === 'bottle_opened_elsewhere') {
      setBottleNeed([]);
      setBottleStamps([]);
      setCheckoutError({ message: failure.message });
      return;
    }

    if (failure.kind === 'split_needed') {
      setForceSplit(true);
      setCheckoutError({ message: `${failure.message}. Оберіть спосіб оплати ще раз.` });
      return;
    }

    if (keepsModalOpen(failure)) {
      showCheckoutRefusal(failure, () =>
        void pay(payments, {
          cashRounding,
          ...(failure.kind === 'unknown_state' ? { clientUuid: failure.clientUuid } : {}),
        })
      );
      return;
    }

    // Cart survives, so the cashier can ring it again — and the next attempt
    // mints a fresh client_uuid, which is what the voided receipt needs.
    setCheckoutOpen(false);
    setBanner(
      failure.kind === 'fiscal_failed_voided' || failure.kind === 'sale_voided_replay'
        ? `${failure.message} Пробийте чек ще раз.`
        : failure.message
    );
  }

  // Keyed on the receipt number, not the object: a partial refund refreshes
  // `success` in place (same number) and must keep the cancellation state.
  useEffect(() => {
    cancelRung.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on receipt number by design (see comment above); only `cancelRung.reset` is used
  }, [success?.receipt_number, cancelRung.reset]);

  function openPark() {
    setParkError(null);
    setParkOpen(true);
  }

  function openPreorder() {
    setPreorderError(null);
    setPreorderOpen(true);
  }

  // The kitchen ticket (К3e): every café sale, the moment it is rung, to the
  // station printers. No `auto_print_receipt` gate and no ПРРО gate on
  // purpose — a paid order is made while the fiscal retry is still running,
  // and the ticket is not a receipt. Keyed on the sale, so a re-render or
  // StrictMode's second pass never sends the kitchen the same order twice.
  // A cart rung as two receipts is still one order: one ticket with every line.
  const kitchenSale = useMemo(
    () => (splitParts && splitParts.length > 1 ? kitchenSaleOf(splitParts) : success),
    [splitParts, success]
  );
  useEffect(() => {
    if (!kitchenSale || vertical !== 'cafe') return;
    const key = kitchenSale.client_uuid ?? kitchenSale.receipt_number ?? String(kitchenSale.id);
    if (kitchenPrintedRef.current === key) return;
    kitchenPrintedRef.current = key;
    setKitchenStatus(null);
    void printKitchenTickets(kitchenSale)
      .then((outcome) => {
        setKitchenPrinter(outcome !== 'no-printer');
        if (outcome === 'printed') setKitchenStatus('Тікет надіслано на кухню');
      })
      .catch((e) => {
        setKitchenPrinter(true);
        setKitchenStatus(`Не вдалося надрукувати тікет: ${typeof e === 'string' ? e : String(e)}`);
      });
  }, [kitchenSale, vertical]);

  async function printKitchenTicketAgain() {
    if (!kitchenSale) return;
    setKitchenPrinting(true);
    setKitchenStatus(null);
    try {
      const outcome = await printKitchenTickets(kitchenSale);
      setKitchenStatus(outcome === 'printed' ? 'Тікет надіслано на кухню' : 'Принтер кухні не обрано');
    } catch (e) {
      setKitchenStatus(`Не вдалося надрукувати тікет: ${typeof e === 'string' ? e : String(e)}`);
    } finally {
      setKitchenPrinting(false);
    }
  }

  /** The trade name plus the cached ПРРО requisites — everything the paper says about the store. */
  const receiptStore = () => ({
    name: auth?.store.name ?? '',
    fiscal: auth?.store.fiscal ?? null,
    vertical: auth?.store.vertical?.id ?? null,
    feedback_url: auth?.store.feedback_url ?? null,
  });

  // The receipt a phone or a browser hands over without paper (TechDocs/POS_PHONE_TILL.md,
  // Т1): the desktop has its thermal printer, every other shell gets the QR and
  // the share sheet. Built once per sale, so the picture is drawn once.
  const shareableReceipt = useMemo(
    () =>
      success && shell !== 'cashier'
        ? buildReceiptPayload(success, {
            name: auth?.store.name ?? '',
            fiscal: auth?.store.fiscal ?? null,
            vertical: auth?.store.vertical?.id ?? null,
            feedback_url: auth?.store.feedback_url ?? null,
          })
        : null,
    [success, shell, auth]
  );

  // …and its paper, on the computer's printer if the computer is on
  // (TechDocs/POS_PHONE_TILL.md Т2): every receipt of the sale.
  const tillPrintIds = useMemo(
    () =>
      success && shell !== 'cashier'
        ? (splitParts && splitParts.length > 1 ? splitParts : [success]).map((sale) => sale.id)
        : null,
    [success, splitParts, shell]
  );
  const tillPrint = usePrintOnTill(tillPrintIds);

  /** The receipt on screen — or, of a cart rung as two receipts, the one the cashier pressed. */
  async function printSuccessReceipt(sale: SaleDetail | null = success) {
    if (!sale || !receiptPrinterName) return;
    setPrinting(true);
    setPrintStatus(null);
    try {
      await printReceipt(
        receiptPrinterName,
        buildReceiptPayload(sale, receiptStore()),
        receiptPaperWidth,
      );
      setPrintStatus('Чек надіслано на друк');
    } catch (e) {
      setPrintStatus(`Не вдалося надрукувати чек: ${typeof e === 'string' ? e : String(e)}`);
    } finally {
      setPrinting(false);
    }
  }

  function printSuccessReceiptAsPdf(sale: SaleDetail | null = success) {
    if (!sale) return;
    setPrintStatus(null);
    printToPdf(buildReceiptPayload(sale, receiptStore()));
  }

  // ── The exchange's return half on the success screen (clothing R1) ──────

  /** The refund document the exchange made, as the server re-read it. */
  const exchangeRefund = exchangeDone
    ? (exchangeDone.refund.refunds.find((r) => r.id === exchangeDone.refund.refund_id) ?? null)
    : null;

  function returnReceiptPayload() {
    if (!exchangeDone || !exchangeRefund) return null;
    return buildRefundReceiptPayload(
      exchangeDone.refund,
      exchangeRefund,
      (exchangeRefund.items ?? []).map((line) => ({
        sale_item_id: line.sale_item_id,
        quantity: line.quantity,
      })),
      receiptStore(),
      exchangeDone.refund.refund_fiscal ?? null
    );
  }

  async function printReturnReceipt() {
    const payload = returnReceiptPayload();
    if (!payload) return;
    setPrintStatus(null);
    if (!receiptPrinterName) {
      printToPdf(payload);
      return;
    }
    setPrinting(true);
    try {
      await printReceipt(receiptPrinterName, payload, receiptPaperWidth);
      setPrintStatus('Видатковий чек надіслано на друк');
    } catch (e) {
      setPrintStatus(`Не вдалося надрукувати видатковий чек: ${typeof e === 'string' ? e : String(e)}`);
    } finally {
      setPrinting(false);
    }
  }

  function printExchangeAct() {
    if (!exchangeDone || !exchangeRefund) return;
    printAct(
      buildActPayload(
        exchangeDone.refund,
        exchangeRefund,
        { name: auth?.store.name ?? '', fiscal: auth?.store.fiscal ?? null },
        exchangeDone.refund.refund_fiscal?.fiscal_code ?? null
      )
    );
  }

  // The return receipt prints by itself under the same gates as a sale's —
  // the store's switch, a configured printer, and in a ПРРО store a registered
  // document — once per refund, after the sale receipt the effect above sent.
  const returnAutoPrintedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!exchangeDone || !exchangeRefund || !receiptPrinterName) return;
    if (!(auth?.store.auto_print_receipt ?? false)) return;
    if ((auth?.store.fiscal?.enabled ?? false) && exchangeDone.refund.refund_fiscal?.status !== 'done') {
      return;
    }
    const key = exchangeRefund.refund_number ?? String(exchangeRefund.id);
    if (returnAutoPrintedRef.current === key) return;
    returnAutoPrintedRef.current = key;
    void printReturnReceipt();
    // Keyed on the refund; the printer name arrives from Dexie after `success` is set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exchangeDone, receiptPrinterName]);

  if (success) {
    // Two receipts (track ДК) are one payment on screen: their sums and their
    // money together, each receipt listed under it with its own ПРРО fate.
    const shownParts = splitParts && splitParts.length > 1 ? splitParts : null;
    const allSales = shownParts ?? [success];
    const paidByMethod = new Map<PaymentMethod, number>();
    for (const sale of allSales) {
      for (const p of sale.payments) paidByMethod.set(p.method, (paidByMethod.get(p.method) ?? 0) + p.amount_cents);
    }
    const payText = [...paidByMethod]
      .map(([method, cents]) => `${paymentLabel(method)} ${formatUah(cents)}`)
      .join(' · ');
    // The number the counter calls out — «сорок два», not «R-2026-000317».
    // Shown per vertical: a clothing store has no counter to call it at. An
    // `OFF-` sale the desktop queued offline has no server number until it
    // syncs, so it shows the till's own — «К1» — and says whose it is (К3d).
    const localNo = success.order_no == null ? (success.local_order_no ?? null) : null;
    const orderCaption =
      success.order_no != null
        ? String(success.order_no)
        : localNo != null
          ? localOrderLabel(localNo)
          : null;
    const showOrderNo = vertical === 'cafe' && orderCaption != null;

    const paidCents = [...paidByMethod.values()].reduce((sum, cents) => sum + cents, 0);
    // What the customer owed: the cash part may have been rounded (НБУ № 25).
    const roundingCents = allSales.reduce((sum, sale) => sum + (sale.rounding_cents ?? 0), 0);
    const goodsCents = allSales.reduce((sum, sale) => sum + sale.total_cents, 0);
    const dueCents = goodsCents + roundingCents;
    const changeCents = Math.max(0, paidCents - dueCents);
    const payLine = [payText, changeCents > 0 ? `решта ${formatUah(changeCents)}` : '']
      .filter(Boolean)
      .join(' · ');
    const fiscalDoc = success.fiscal ?? null;
    const actionClass =
      'min-h-12 px-[18px] rounded-xl bg-white ring-1 ring-sq-divider text-[15px] font-semibold text-sq-text inline-flex items-center gap-2 disabled:opacity-50 hover:bg-sq-sidebar';

    // The frame (`CashierLayout`) is the visible height and clips: this column
    // scrolls inside it, or a phone's QR pushed «Новий продаж» below the edge
    // with no way down to it (iPhone 14 Plus / 15, 2026-11-23).
    return (
      <div className="flex-1 min-h-0 overflow-y-auto bg-sq-bg" data-testid="sale-success-scroll">
        <div className="min-h-full grid place-items-center p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div
            className="w-full max-w-[520px] bg-white rounded-[22px] shadow-[0_12px_40px_rgba(0,20,60,.12),0_0_2px_rgba(0,0,0,.1)] px-6 pt-9 pb-7 sm:px-10 sm:pb-[30px] flex flex-col items-center text-center animate-fade-up"
            data-testid="sale-success"
          >
            <div className="w-16 h-16 rounded-full bg-sq-success text-white grid place-items-center">
              <Check size={40} />
            </div>
            {showOrderNo ? (
              <>
                <p className="mt-[18px] text-sm font-semibold text-sq-secondary">Замовлення</p>
                <p
                  className="text-[88px] font-bold leading-none text-sq-heading tabular-nums mt-1"
                  data-testid="order-no"
                >
                  {orderCaption}
                </p>
                {localNo != null && (
                  <p className="text-xs text-sq-secondary mt-2" data-testid="order-no-local">
                    Номер каси — сервер призначить свій після синхронізації
                  </p>
                )}
                <p className="text-sm text-sq-muted mt-1.5">
                  {shownParts ? `Чеків: ${shownParts.length}` : `Чек ${success.receipt_number}`}
                  {success.staff_name ? ` · ${success.staff_name}` : ''}
                </p>
              </>
            ) : (
              <>
                <p className="mt-[18px] text-sm font-semibold text-sq-secondary">
                  {exchangeDone ? 'Обмін оформлено' : 'Оплачено'}
                </p>
                <h2 className="text-2xl font-bold mt-1 text-sq-heading tabular-nums">
                  {shownParts ? `Чеків: ${shownParts.length}` : success.receipt_number}
                </h2>
                {exchangeDone && (
                  <p className="text-sm text-sq-secondary mt-1 tabular-nums" data-testid="exchange-summary">
                    Повернення {exchangeRefund?.refund_number ?? '—'} за чеком {exchangeDone.refund.receipt_number}
                    {' · '}
                    {exchangeOutcome(exchangeDone.difference_cents)}
                  </p>
                )}
                {success.staff_name && <p className="text-sm text-sq-muted mt-1">{success.staff_name}</p>}
              </>
            )}
            <p className="mt-[18px] text-[34px] font-bold text-sq-heading tabular-nums leading-tight">
              {formatUah(dueCents)}
            </p>
            {roundingCents !== 0 && (
              <p className="text-[13px] text-sq-muted tabular-nums" data-testid="sale-success-rounding">
                {formatUah(goodsCents)} · заокруглення {formatSignedUah(roundingCents)}
              </p>
            )}
            {payLine && <p className="text-[15px] text-sq-secondary mt-0.5 tabular-nums">{payLine}</p>}

            {shownParts && (
              <ul className="mt-4 w-full space-y-2 text-left" data-testid="sale-split-receipts">
                {shownParts.map((sale) => (
                  <SplitReceiptRow
                    key={sale.id}
                    sale={sale}
                    caption={registerCaption(auth?.store.fiscal, sale.fiscal_register ?? 1)}
                    canPrint={Boolean(receiptPrinterName)}
                    printing={printing}
                    onPrint={() => void printSuccessReceipt(sale)}
                    onPdf={() => printSuccessReceiptAsPdf(sale)}
                  />
                ))}
              </ul>
            )}
            {splitNotice && (
              <div
                role="alert"
                className="mt-4 w-full rounded-sq bg-red-50 text-red-800 px-3 py-2 text-sm text-left"
                data-testid="sale-split-notice"
              >
                <p className="font-semibold">Не всі чеки пробито</p>
                <p className="mt-1">{splitNotice.message}</p>
                <p className="mt-1">Решта товарів лишилась у кошику.</p>
                {splitNotice.supportCode && <p className="mt-1 text-xs">Код: {splitNotice.supportCode}</p>}
              </div>
            )}
            {!shownParts && fiscalDoc?.fiscal_code && !fiscalNotice && (
              <div
                className={`mt-3 inline-flex items-center gap-2 px-3 py-2 rounded-sq text-sm ${
                  fiscalDoc.status === 'done' &&
                  fiscalDoc.mode !== 'offline' &&
                  fiscalDoc.mode !== 'provider_offline'
                    ? 'bg-sq-success/10 text-sq-success-ink'
                    : 'bg-amber-50 text-amber-800'
                }`}
                data-testid="sale-fiscal"
              >
                <ShieldCheck size={24} />
                {fiscalDoc.mode === 'offline' || fiscalDoc.mode === 'provider_offline'
                  ? `Фіскальний чек № ${fiscalDoc.fiscal_code} · офлайн`
                  : fiscalDoc.status === 'done'
                    ? `Фіскальний чек № ${fiscalDoc.fiscal_code} зареєстровано`
                    : `Фіскальний чек № ${fiscalDoc.fiscal_code} · реєструється`}
              </div>
            )}
            {/* The return receipt's own ПРРО fate — a separate document with a
                separate outcome, so it gets its own line rather than sharing the
                sale's pill. Only where the store fiscalises. */}
            {exchangeDone && (auth?.store.fiscal?.enabled ?? false) && (
              <div
                className={`mt-2 inline-flex items-center gap-2 px-3 py-2 rounded-sq text-sm ${
                  exchangeDone.refund.refund_fiscal?.status === 'done'
                    ? 'bg-sq-success/10 text-sq-success-ink'
                    : 'bg-amber-50 text-amber-800'
                }`}
                data-testid="exchange-refund-fiscal"
              >
                <ShieldCheck size={24} />
                {exchangeDone.refund.refund_fiscal?.status === 'done'
                  ? `Видатковий чек № ${exchangeDone.refund.refund_fiscal.fiscal_code ?? ''} зареєстровано`
                  : 'Видатковий чек не зареєстровано в ПРРО — реєстрація повториться автоматично'}
              </div>
            )}
            {replayNoticeText && (
              <div
                role="status"
                className="mt-5 w-full rounded-sq bg-amber-50 text-amber-900 px-3 py-2 text-sm text-left"
                data-testid="replay-notice"
              >
                {replayNoticeText}
              </div>
            )}
            {fiscalNotice && (
              <div
                role="alert"
                className="mt-5 w-full rounded-sq bg-amber-50 text-amber-900 px-3 py-2 text-sm text-left"
              >
                <p className="font-semibold">Чек не зареєстровано в ПРРО</p>
                <p className="mt-1">{fiscalNotice.message}</p>
                <p className="mt-1">Реєстрація повториться автоматично.</p>
                {fiscalNotice.supportCode && (
                  <p className="mt-1 text-xs">Код: {fiscalNotice.supportCode}</p>
                )}
              </div>
            )}
            {shareableReceipt && !shownParts && !cancelRung.result && (
              <ReceiptSharePanel
                receipt={shareableReceipt}
                taxUrl={fiscalDoc?.tax_url ?? null}
                registered={!fiscalDoc || (fiscalDoc.status === 'done' && Boolean(fiscalDoc.tax_url))}
              />
            )}
            {tillPrint.state !== 'idle' && !cancelRung.result && (
              <div
                className="mt-4 w-full flex items-center justify-center gap-3 text-[15px]"
                data-testid="till-print"
                role="status"
              >
                <span className={tillPrint.state === 'printed' ? 'text-sq-success font-semibold' : 'text-sq-secondary'}>
                  {tillPrint.state === 'waiting' && 'Друкується на касі…'}
                  {tillPrint.state === 'printed' && '✓ Надруковано на касі'}
                  {tillPrint.state === 'silent' && 'Каса не надрукувала — комп’ютер вимкнений?'}
                  {tillPrint.state === 'offline' && 'Комп’ютер каси вимкнений — паперовий чек не друкується'}
                  {tillPrint.state === 'refused' && tillPrint.refusal}
                </span>
                {(tillPrint.state === 'silent' || tillPrint.state === 'offline' || tillPrint.state === 'printed') && (
                  <button
                    type="button"
                    className="font-semibold text-sq-blue disabled:opacity-50"
                    disabled={tillPrint.busy}
                    onClick={() => void tillPrint.again()}
                  >
                    Друкувати ще раз
                  </button>
                )}
              </div>
            )}
            {cancelRung.result && (
              <p className="mt-5 w-full rounded-sq bg-red-50 text-red-700 px-3 py-2 text-sm font-semibold">
                {cancelRung.result === 'partially_refunded'
                  ? 'Частину чека повернуто — товар повернувся на склад.'
                  : 'Чек скасовано — кошти й товар повернуто.'}
              </p>
            )}

            <div className="mt-[22px] flex flex-wrap justify-center gap-2.5">
              {/* Two receipts print from their own rows above. */}
              {receiptPrinterName && !shownParts && (
                <button
                  type="button"
                  className={actionClass}
                  onClick={() => void printSuccessReceipt()}
                  disabled={printing}
                >
                  <Printer size={20} />
                  {printing ? 'Друк…' : 'Друкувати'}
                </button>
              )}
              {!shownParts && (
                <button
                  type="button"
                  className={actionClass}
                  onClick={() => printSuccessReceiptAsPdf()}
                  title={receiptPrinterName ? undefined : 'Принтер не обрано'}
                >
                  <DownloadLine size={20} />
                  PDF
                </button>
              )}
              {vertical === 'cafe' && kitchenPrinter && (
                <button
                  type="button"
                  className={actionClass}
                  onClick={() => void printKitchenTicketAgain()}
                  disabled={kitchenPrinting}
                  data-testid="print-kitchen-ticket"
                >
                  <Printer size={20} />
                  {kitchenPrinting ? 'Друк…' : 'Тікет'}
                </button>
              )}
              {exchangeDone && exchangeRefund && (
                <button
                  type="button"
                  className={actionClass}
                  onClick={() => void printReturnReceipt()}
                  disabled={printing}
                  data-testid="print-return-receipt"
                >
                  <Repeat size={20} />
                  Видатковий чек
                </button>
              )}
              {exchangeDone && exchangeRefund && needsAct(exchangeRefund.total_cents) && (
                <button type="button" className={actionClass} onClick={printExchangeAct} data-testid="print-exchange-act">
                  <Printer size={20} />
                  Акт
                </button>
              )}
            </div>
            {printStatus && <p className="text-sq-secondary text-sm mt-2">{printStatus}</p>}
            {kitchenStatus && (
              <p className="text-sq-secondary text-sm mt-2" data-testid="kitchen-status">
                {kitchenStatus}
              </p>
            )}

            {/* On a phone the QR makes the card taller than the screen: the button
                stays at the bottom of the screen until the card's own end. */}
            <div
              className={
                shell === 'cashier'
                  ? 'w-full'
                  : 'w-full sticky bottom-0 -mx-6 px-6 sm:-mx-10 sm:px-10 pb-3 bg-white z-10 box-content'
              }
            >
              <button
                type="button"
                className="pos-btn-primary mt-4 w-full min-h-14 rounded-xl text-[17px]"
                onClick={() => {
                  setSuccess(null);
                  setSplitParts(null);
                  setSplitNotice(null);
                  setExchangeDone(null);
                  setFiscalNotice(null);
                  setReplayNoticeText(null);
                  setKitchenStatus(null);
                  cancelRung.reset();
                }}
              >
                Новий продаж
              </button>
            </div>
            {fiscalNotice && (
              // Cancelling routes through a refund, and a refund against a sale
              // with no fiscal document can never itself be fiscalised — it would
              // leave an orphan no reconciler can see. Wait for the retry instead.
              <p className="mt-3 text-xs text-sq-secondary">
                Повернення буде доступне після реєстрації чека в ПРРО.
              </p>
            )}
            {/* Two receipts are two documents of two ФОП: each goes back on its own from «Чеки». */}
            {!fiscalNotice && !shownParts && cancelRung.result !== 'refunded' && cancelRung.result !== 'voided' && (
              <button
                type="button"
                className="mt-2 min-h-11 px-4 text-[15px] font-semibold text-red-600 hover:text-red-700"
                onClick={() => cancelRung.open(success)}
              >
                Скасувати чек
              </button>
            )}
          </div>
          {printablePortal}
          {actPortal}
          {cancelRung.node}
        </div>
      </div>
    );
  }

  // A weighing is one item on the counter, whatever it weighs.
  const lineCount = cartItemCount(lines);
  // Anything opaque on top of the catalog takes the scanner with it: a wedge
  // scan landing behind the payment modal would ring up an invisible item.
  // `active` is what arms the catalog's scanner wedge (that is its only use
  // in every vertical), and on the tablet the wedge's hidden input is the
  // on-screen keyboard popping up at every open. `ScanWedge` itself now
  // renders nothing under the tablet shell, but that copy is compiled into
  // each remote bundle and reaches a store only when the vertical is
  // republished — this gate on the host is what fixes the bundles already
  // out there.
  const catalogActive = shell !== 'tablet' && !checkoutOpen && !mobileCartOpen && !success && !stampSheet;

  // Never on a pre-order or an exchange: the first is a promise that is paid
  // or put back, the second is paid through its own checkout. A module that
  // finished the cart its own way gets the same aftermath as a sale — an
  // empty cart and a catalog that re-reads stock.
  const moduleActions =
    checkoutActions.length > 0 && preorderId == null && !exchange ? (
      <ModuleSlots
        slots={checkoutActions}
        slot="checkout.Action"
        props={{
          lines,
          customer,
          cartDiscount,
          totalCents: totalCents(),
          onCompleted: () => {
            clear();
            setMobileCartOpen(false);
            setStockEpoch((n) => n + 1);
          },
        }}
      />
    ) : null;
  const customerExtra =
    customer && customerPanels.length > 0 ? (
      <ModuleSlots
        slots={customerPanels}
        slot="customer.Panel"
        props={{ customerId: customer.id, place: 'cart' as const }}
      />
    ) : null;

  return (
    <>
        {banner && (
          <div className="mx-3 mt-2 rounded-sq bg-amber-50 text-amber-900 px-3 py-2 text-sm shrink-0">
            {banner}
          </div>
        )}
        {exchange && (
          <div
            className="mx-3 mt-2 rounded-sq bg-sq-selected text-sq-text px-3 py-2 text-sm flex items-center gap-3 shrink-0"
            data-testid="exchange-strip"
          >
            <Repeat size={20} />
            <p className="flex-1 min-w-0 tabular-nums">
              <span className="font-semibold">Обмін за чеком {exchange.receiptNumber}</span>
              {' · '}повертається {formatUah(exchange.returnedCents)} — додайте новий товар і натисніть «Оплатити»
            </p>
            <button
              type="button"
              className="shrink-0 min-h-9 px-2 text-sq-blue font-semibold"
              onClick={cancelExchange}
            >
              Скасувати обмін
            </button>
          </div>
        )}

        {/* `minmax(0,1fr)`, not `1fr`: a bare `1fr` never shrinks below its
            content, and a store with nine tags in the category row pushed the
            receipt off the right edge at 1366–1440 px. The row scrolls instead.
            Below `lg` too: the implicit column there is `auto`, which the same
            row widened to ~900 px on a 390 px phone, so three tiles a row came
            out ~300 px each and the grid ran off the screen. */}
        <div className="flex-1 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_360px] min-h-0">
          <CatalogBoundary
            key={moduleId}
            moduleId={moduleId}
            vertical={vertical}
            fallback={<ClothingCatalog active={catalogActive} stockEpoch={stockEpoch} />}
          >
            <Suspense
              fallback={<p className="p-3 text-sm text-sq-muted">Завантаження каталогу…</p>}
            >
              <Catalog active={catalogActive} stockEpoch={stockEpoch} />
            </Suspense>
          </CatalogBoundary>

          <div className="hidden lg:block min-h-0">
            <SaleSidebar
              staffName={auth?.staff.display_name ?? ''}
              lines={lines}
              customer={customer}
              cartDiscount={cartDiscount}
              onSetCustomer={setCustomer}
              onSetCartDiscount={setCartDiscount}
              onSetQty={setQty}
              onRemove={remove}
              onClear={() => {
                if (lines.length) setClearAsk(true);
              }}
              onCharge={() => openCheckout()}
              // An exchange is paid or abandoned — never parked, never turned
              // into an order, never picked up by another till.
              onSaveBasket={exchange ? undefined : openPark}
              onOpenParked={exchange ? undefined : () => void openParked()}
              parkedCount={parkedCarts.length}
              locked={preorderId != null}
              onCancelPreorder={clear}
              onTakePreorder={exchange ? undefined : openPreorder}
              customerExtra={customerExtra}
              moduleActions={moduleActions}
            />
          </div>
        </div>

        <div className="lg:hidden border-t border-sq-divider bg-white px-3 py-2 flex items-center gap-3 shrink-0">
          <button
            type="button"
            className="flex-1 text-left min-h-11"
            onClick={() => setMobileCartOpen(true)}
          >
            <p className="text-xs text-sq-secondary">Чек ({lineCount})</p>
            <p className="font-semibold">{formatUah(totalCents())}</p>
          </button>
          <button
            type="button"
            disabled={lines.length === 0}
            onClick={() => openCheckout()}
            className="pos-btn-primary px-4 py-2.5"
          >
            Сплатити
          </button>
        </div>

      {clearAsk && (
        <ConfirmSheet
          title="Очистити чек?"
          message={`${positionsText(lines.length)} буде прибрано з чека.`}
          confirmLabel="Очистити"
          tone="danger"
          onConfirm={() => {
            clear();
            setClearAsk(false);
          }}
          onCancel={() => setClearAsk(false)}
        />
      )}

      {checkoutOpen && exchange && (
        <ExchangeCheckout
          draft={exchange}
          newTotalCents={totalCents()}
          itemCount={lines.length}
          loading={paying}
          error={checkoutError}
          onClose={() => {
            setCheckoutError(null);
            setCheckoutOpen(false);
          }}
          onConfirm={(payments, opts) => void payExchange(payments, opts.cashRounding)}
        />
      )}
      {checkoutOpen && !exchange && (
        <CheckoutModal
          totalCents={totalCents()}
          itemCount={lines.length}
          loading={paying}
          saleRef={saleDraftId}
          error={checkoutError}
          onClose={() => {
            setCheckoutError(null);
            setCheckoutOpen(false);
          }}
          onConfirm={(payments, opts) => void pay(payments, { cashRounding: opts.cashRounding })}
          split={checkoutSplit}
          cardTerminal={checkoutSplit ? null : cardTerminal}
          cardTerminalResolving={!checkoutSplit && cardTerminalResolving}
          terminalHold={terminalHold}
          onTerminalHold={setTerminalHold}
        />
      )}

      {ageSheet && (
        <AgeCheckSheet
          items={adultOnlyLines(lines).map((l) => (l.variant_label ? `${l.product_name} · ${l.variant_label}` : l.product_name))}
          onConfirm={() => {
            setAgeSheet(false);
            setAgeConfirmed(true);
            openCheckout(true);
          }}
          onRemove={() => {
            setAgeSheet(false);
            for (const line of adultOnlyLines(lines)) remove(line.uid);
            setBanner('Алкоголь і тютюн прибрано з чека: покупцю немає 18');
          }}
          onCancel={() => setAgeSheet(false)}
        />
      )}

      {stampSheet && (
        <ExciseStampSheet
          lines={stampLines}
          error={stampSheet.error}
          onSetLabels={setStampLabels}
          onClose={() => setStampSheet(null)}
          onDone={() => {
            setStampSheet(null);
            // Through the same check: the stamps just scanned may not be all
            // the bottles the cart opens.
            openCheckout();
          }}
        />
      )}

      {preorderOpen && (
        <PreorderSheet
          totalCents={totalCents()}
          lineCount={lines.length}
          defaultRecipient={customer?.name}
          online={online}
          busy={preordering}
          error={preorderError}
          onSubmit={(input) => void takePreorder(input)}
          onClose={() => setPreorderOpen(false)}
        />
      )}

      {parkOpen && (
        <ParkCartSheet
          totalCents={totalCents()}
          lineCount={lines.length}
          defaultLabel={customer?.name}
          online={online}
          busy={parking}
          error={parkError}
          onSubmit={(label, note) => void park(label, note)}
          onClose={() => setParkOpen(false)}
        />
      )}

      {parkedOpen && (
        <ParkedCartsSheet
          carts={parkedCarts}
          loading={parkedLoading}
          error={parkedError}
          busyId={parkedBusyId}
          onPickUp={(cart) => void pickUpParked(cart)}
          onRelease={(cart) => void releaseParked(cart)}
          onClose={() => setParkedOpen(false)}
        />
      )}

      {mobileCartOpen && (
        <MobileCartSheet
          lines={lines}
          customer={customer}
          cartDiscount={cartDiscount}
          onSetCustomer={setCustomer}
          onSetCartDiscount={setCartDiscount}
          onSetQty={setQty}
          onRemove={remove}
          onClose={() => setMobileCartOpen(false)}
          onCharge={() => {
            setMobileCartOpen(false);
            openCheckout();
          }}
          onSaveBasket={exchange ? undefined : openPark}
          onOpenParked={exchange ? undefined : () => void openParked()}
          parkedCount={parkedCarts.length}
          locked={preorderId != null}
          onCancelPreorder={() => {
            clear();
            setMobileCartOpen(false);
          }}
          customerExtra={customerExtra}
          moduleActions={moduleActions}
        />
      )}

    </>
  );
}
