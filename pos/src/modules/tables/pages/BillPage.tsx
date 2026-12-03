// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The bill of one table (phases К4f, К4l — TechDocs/POS_TABLES.md §3.2).
//
// The table's workstation: the menu on one side, the bill on the other. A
// tap on a tile puts the dish on the draft at once (§4.13), a tap on «На
// кухню» sends it. On a wide screen the two sit side by side; on a narrow
// one the menu takes the screen and the bill lives on a bar beneath it,
// opening as a sheet — the till's own phone layout.
//
// The one thing this screen must never blur is which of its two sums is
// money:
//
//   «До сплати» is what the rounds LOCKED when they fired. Real.
//   «Чернетка»  is what the untyped half would come to TODAY. Not owed.
//
// Adding them into one figure would be the very thing §4.3 forbids — a bill
// that quietly reprices itself mid-dinner. So they are two lines, named apart,
// and the draft one carries «≈» whenever any of its lines cannot be priced yet.
//
// «На кухню» is the only button that changes the world: it locks the prices,
// moves the stock and puts the ticket on the pass. It carries a `client_uuid`
// so a second tap on a bad connection is the same round, not dinner twice.
//
// What this table's guests have asked for from the QR menu (Q7) sits above
// the menu, not inside the bill: it is not on the bill yet, and it must not
// look like it is. Accepting goes through the same serial queue as every other
// write, so it can never overtake the taps before it.
//
// A free table opens here with NO bill (§4.1): the menu, an empty draft and
// «Гостей: —». The first dish or the guests' count seats the table; until then
// the map keeps it free. A bill with nothing on it — opened and left alone, or
// every round taken back — offers «Закрити стіл» where «Оплатити» would be.
//
// Calls and orders that went straight to the kitchen (Q8/Q9) sit there too,
// for this table. The poll reads the WHOLE room and filters here, for one
// reason: a waiter on table 3's bill must still learn that table 5 is calling.
// The rest of the room is one line under the header («Інші столи…» → «До
// залу») and the same chime as on the map.
//
// The customer sits in the header beside the guests (the till's «Клієнт
// чека», same picker): «+ Клієнт», or «Ірина К. −10%». Naming one seats a
// free table, like the guests' count. Their card percent shows as its own
// line above «До сплати», on the pay sheet and on the pre-bill, and the
// server takes it off when the bill is paid — the screen only shows the sum.

import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  DEFAULT_RECEIPT_PAPER_WIDTH,
  getMeta,
  printPrecheck,
  useAuthStore,
  useOfflineStatus,
  usePosShell,
  useVertical,
} from '@pos/platform';
import type { CatalogItem, ReceiptPaperWidth } from '@pos/platform';
import { ArrowLeft, CustomerPicker, ExciseStampSheet, ModifierSheet } from '@pos/platform/ui';
import type { ExciseStampLine } from '@pos/platform/ui';
import { BillBar } from '../components/BillBar';
import { BillPane } from '../components/BillPane';
import { BillSheet } from '../components/BillSheet';
import { GuestAlertsPanel } from '../components/GuestAlertsPanel';
import { GuestOrdersPanel } from '../components/GuestOrdersPanel';
import { GuestPhoneCard } from '../components/GuestPhoneCard';
import type { AcceptOutcome } from '../components/GuestOrdersPanel';
import { GuestsSheet } from '../components/GuestsSheet';
import { MenuCatalog } from '../components/MenuCatalog';
import { PaySheet } from '../components/PaySheet';
import { countsByProduct, draftSummary, draftView, rowsNeedingStamps } from '../lib/draft';
import type { DraftLineView } from '../lib/draft';
import { isEmptyBill } from '../lib/bill';
import { isSettled, lineCents, payableLines } from '../lib/pay';
import { buildPrecheck } from '../lib/precheck';
import {
  customerDiscountCents,
  customerDiscountLabel,
  customerPercent,
  discountableCents,
  formatGuestPhone,
  phoneSearchTerm,
  isSyncedCustomer,
  shortCustomerName,
  shownCustomer,
} from '../lib/customer';
import { useBill } from '../lib/useBill';
import type { BillTarget } from '../lib/useBill';
import { useGuestOrders } from '../lib/useGuestOrders';
import { useIsWide } from '../lib/useIsWide';
import { guestsLabel, seatedFor } from '../lib/hallMap';
import { alertKeys, elsewhere, refusedLineId } from '../lib/guestOrders';
import { useChimeSetting, useNotifyChime } from '../lib/useNotifyChime';
import { serverMessage } from '../lib/useHallMap';
import * as tablesApi from '../lib/tablesApi';
import type { PayPart } from '../lib/tablesApi';
import { newUuid } from '../lib/uuid';
import type { Bill, GuestOrder, GuestPhone, LowFeedback, SentGuestOrder, WaiterCall } from '../lib/types';

/** The table's name and hall, for a screen that may have no bill to read them from. */
interface TableInfo {
  name: string;
  hall_name: string;
}

/**
 * Where the header's «Стіл 5 · Зала» comes from: the bill once there is one;
 * before that what the map handed over on the way in, or — on a link opened
 * cold — the room as the server lays it out.
 */
function useTableInfo(tableId: number | null, bill: Bill | null, handed: TableInfo | null, online: boolean): TableInfo | null {
  const [looked, setLooked] = useState<TableInfo | null>(null);
  const known = bill != null || handed != null;
  useEffect(() => {
    if (known || tableId == null || !online) return;
    let live = true;
    tablesApi
      .listHalls()
      .then(({ halls }) => {
        const hall = halls.find((h) => h.tables.some((t) => t.id === tableId));
        const table = hall?.tables.find((t) => t.id === tableId);
        if (live && hall && table) setLooked({ name: table.name, hall_name: hall.name });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [known, tableId, online]);
  if (bill) return { name: bill.table_name, hall_name: bill.hall_name };
  return handed ?? looked;
}

export function BillPage({ target: given }: { target?: BillTarget } = {}): JSX.Element {
  const params = useParams<{ billId: string }>();
  const target: BillTarget = given ?? { billId: Number(params.billId) };
  const targetTableId = 'tableId' in target ? target.tableId : null;
  const online = useOfflineStatus((s) => s.online);
  const shell = usePosShell();
  const storeId = useAuthStore((s) => s.auth?.store.id ?? null);
  // НБУ № 25: the store's cash-rounding step, from the login (absent from an
  // older backend — and then nothing rounds).
  const cashRoundingStep = useAuthStore((s) => s.auth?.store.cash_rounding ?? 0);
  // A second register — another ФОП's (track ДК): the pay sheet asks the server
  // how a part splits into receipts, and offers no «порівну» (Д6).
  const dualRegister = useAuthStore((s) => (s.auth?.store.fiscal?.registers?.length ?? 0) > 0);
  const {
    bill,
    loading,
    error,
    banner,
    busy,
    pending,
    epoch,
    stale,
    savedAt,
    clearBanner,
    notice,
    reload,
    addLine,
    setGuests,
    setCustomer,
    run,
    runFree,
  } = useBill(
    target,
    // The till and the tablet PWA keep a copy so a blink of the Wi-Fi does not
    // take the bill off the screen mid-dinner; the web shell has no offline
    // runtime to read one back (§4.12).
    { online, mirrored: shell !== 'web', storeId }
  );
  const [guestsOpen, setGuestsOpen] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  /** A guest's number no card has yet: the picker opens on «Новий» with it typed. */
  // A guest's number that needs the customer list: no card has it yet
  // («Створити клієнта», the form already holding the number) or several do
  // («Обрати клієнта», the list already searched by it).
  const [phonePick, setPhonePick] = useState<{ offer: GuestPhone; mode: 'create' | 'pick' } | null>(null);
  const wide = useIsWide();
  const vertical = useVertical();
  const sizeLabel = vertical.attributes.find((a) => a.key === 'size')?.label ?? 'Розмір';
  const [sheetOpen, setSheetOpen] = useState(false);
  const [paying, setPaying] = useState(false);
  // The draft row being retyped on the sheet, with the product's variants
  // looked up in the menu's own rows (К4m).
  const [editing, setEditing] = useState<{ row: DraftLineView; variants: CatalogItem[] } | null>(null);
  const [printStatus, setPrintStatus] = useState<string | null>(null);
  // The excise stamps sheet (ДК4-Г, Д4): open while a bottle in the draft is
  // short of its stamp — from «На кухню», a row's «Марок k з N», or the
  // server's refusal to fire, whose sentence it shows first.
  const [stampSheet, setStampSheet] = useState<{ error: string | null } | null>(null);
  const [answering, setAnswering] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  // The whole room's, once there is a table to stand at: this table's go on
  // the cards, the rest into the «Інші столи» line and the chime.
  const tableId = bill?.table_id ?? targetTableId;
  const {
    orders: roomRequests,
    sent: roomSent,
    calls: roomCalls,
    feedback: roomFeedback,
    phones: roomPhones,
    loaded: feedLoaded,
    refresh: refreshRequests,
  } = useGuestOrders({ online: online && tableId != null });
  const requests = useMemo(() => roomRequests.filter((o) => o.table_id === tableId), [roomRequests, tableId]);
  const tableSent = useMemo(() => roomSent.filter((o) => o.table_id === tableId), [roomSent, tableId]);
  const tableCalls = useMemo(() => roomCalls.filter((c) => c.table_id === tableId), [roomCalls, tableId]);
  const tableFeedback = useMemo(() => roomFeedback.filter((f) => f.table_id === tableId), [roomFeedback, tableId]);
  // A number whose card is already on the bill has nothing left to offer —
  // gone at once, before the server's next read says so.
  const billCustomerId = bill?.customer?.id ?? null;
  const tablePhones = useMemo(
    () => roomPhones.filter((p) => p.table_id === tableId && !(p.customer && p.customer.id === billCustomerId)),
    [roomPhones, tableId, billCustomerId]
  );
  const others = useMemo(
    () => elsewhere({ orders: roomRequests, sent: roomSent, calls: roomCalls, phones: roomPhones }, tableId),
    [roomRequests, roomSent, roomCalls, roomPhones, tableId]
  );
  // A number left at ANY table rings here too: this screen is where a waiter
  // is while the rest of the room goes on.
  const feedKeys = useMemo(
    () => alertKeys({ orders: roomRequests, sent: roomSent, calls: roomCalls, phones: roomPhones }),
    [roomRequests, roomSent, roomCalls, roomPhones]
  );
  const [chime] = useChimeSetting();
  useNotifyChime(feedKeys, feedLoaded, chime);

  // The hall map sends the server's warning along when accepting a request
  // left something for this screen to finish («відправте на кухню самі»).
  const arrivalState = location.state as { notice?: unknown; table?: unknown } | null;
  const arrival = arrivalState?.notice;
  useEffect(() => {
    if (typeof arrival === 'string' && arrival) notice(arrival);
  }, [arrival, notice]);
  // The map hands the table's name over with a free table, so the header has
  // something to say before any bill exists.
  const handedRaw = arrivalState?.table as { name?: unknown; hall_name?: unknown } | undefined;
  const handed: TableInfo | null =
    handedRaw && typeof handedRaw.name === 'string'
      ? { name: handedRaw.name, hall_name: typeof handedRaw.hall_name === 'string' ? handedRaw.hall_name : '' }
      : null;
  const table = useTableInfo(tableId, bill, handed, online);

  const draft = useMemo(() => (bill ? draftView(bill.draft, pending) : []), [bill, pending]);
  const summary = useMemo(() => draftSummary(draft), [draft]);
  const owedLines = useMemo(() => (bill ? payableLines(bill) : []), [bill]);
  // The count on each tile needs the catalog's own grouping, which lives in
  // the menu; the menu hands its rows up through this and reads the counts back.
  const [grouped, setGrouped] = useState<ReadonlyArray<readonly [number, readonly CatalogItem[]]>>([]);
  const counts = useMemo(() => countsByProduct(draft, grouped), [draft, grouped]);
  // The sheet stamps only rows the server already holds: a stamp is written to
  // a line id, and «На кухню» waits for every tap to be answered anyway.
  const stampLines = useMemo<ExciseStampLine[]>(
    () =>
      draft
        .filter((row) => row.excisePerUnit && row.id != null)
        .map((row) => ({
          uid: row.key,
          product_name: row.product_name,
          quantity: row.quantity,
          excise_per_unit: true,
          excise_labels: row.exciseLabels,
        })),
    [draft]
  );

  // Offline with nothing remembered. With a mirror the bill is drawn below
  // instead — readable, marked as a memory, and with every write refused.
  if (!online && !stale && !loading) {
    return (
      <div className="p-4" data-testid="bill-offline">
        <div className="sq-card p-6 text-center">
          <p className="text-lg font-semibold">Потрібна мережа</p>
          <p className="mt-1 text-sm text-sq-muted">
            Рахунок живе на сервері — без звʼязку його не змінити.
          </p>
        </div>
      </div>
    );
  }

  if (loading) return <p className="p-6 text-center text-sm text-sq-muted">Завантаження…</p>;

  // A table-only screen with no bill is the empty table, not an error.
  if (error || (!bill && targetTableId == null)) {
    return (
      <div className="p-4">
        <div className="sq-card p-6 text-center">
          <p className="text-sm">{error ?? 'Рахунок не знайдено'}</p>
          <button type="button" className="sq-btn-primary mt-3" onClick={() => void reload()}>
            Повторити
          </button>
        </div>
      </div>
    );
  }

  /**
   * Pay, then leave if the table is settled.
   *
   * Whether it IS settled is read off the bill the server answered with, not
   * guessed from what was sent: a part may fail after an earlier one was
   * rung, and the lines still without a `sale_id` are the only honest answer
   * to «що лишилось».
   */
  const pay = async (parts: PayPart[], cashRounding = 0): Promise<void> => {
    // An object rather than two `let`s: TypeScript cannot see the closure
    // assign them, and would narrow both to their initial value below.
    const outcome = { settled: false, warning: null as string | null };
    const ok = await run(async (id) => {
      // With what the pay sheet drew: the server refuses a payment whose
      // screen is behind the bill's customer rather than ring another sum.
      const paid = await tablesApi.payBill(id, parts, cashRounding, shownCustomer(bill));
      outcome.settled = isSettled(paid.bill);
      outcome.warning = paid.warning ?? null;
      return paid.bill;
    }, { stock: true });
    if (!ok) return;
    setPaying(false);
    // «Оплату прийнято, але чек ще не зареєстровано»: a success with a
    // sentence. It goes with the waiter to the map when the table is settled,
    // and onto the bill when it is not — it must not be lost either way.
    if (outcome.settled) {
      if (outcome.warning) navigate('/tables', { state: { note: outcome.warning, warn: true } });
      else navigate('/tables');
    } else if (outcome.warning) {
      notice(outcome.warning);
    }
  };

  /**
   * The pre-bill: mark it on the server, and on a till also print it.
   *
   * The mark is the part that matters to everyone else — it is what the
   * table's tile shows, so the next waiter does not read the sum out twice —
   * so it is recorded first and never held up by paper. The waiter's tablet
   * has no printer at all; there the mark IS the whole action, and К4h's
   * Rust command simply never runs.
   */
  const precheck = async (): Promise<void> => {
    if (!bill) return;
    setPrintStatus(null);
    const ok = await run((id) => tablesApi.markPrecheck(id));
    if (!ok || shell !== 'cashier') return;
    try {
      const [name, mm] = await Promise.all([
        getMeta<string>('receiptPrinterName'),
        getMeta<ReceiptPaperWidth>('receiptPaperWidthMm'),
      ]);
      if (!name) return; // a till with no thermal printer configured
      await printPrecheck(
        name,
        buildPrecheck(bill),
        mm === 58 || mm === 80 ? mm : DEFAULT_RECEIPT_PAPER_WIDTH
      );
      setPrintStatus('Передчек надіслано на друк');
    } catch (err) {
      setPrintStatus(err instanceof Error ? err.message : 'Не вдалося надрукувати');
    }
  };

  const fire = (): void => {
    setSheetOpen(false);
    if (rowsNeedingStamps(draft).length > 0) {
      setStampSheet({ error: null });
      return;
    }
    void run(
      async (id) => {
        try {
          return await tablesApi.fireRound(id, newUuid());
        } catch (err) {
          // A stamp the server counts differently (another tablet scanned or
          // took one off meanwhile): back to the stamps, in its words.
          const code = (err as { response?: { data?: { code?: unknown } } })?.response?.data?.code;
          if (typeof code === 'string' && code.startsWith('excise_')) {
            setStampSheet({ error: serverMessage(err, 'Скануйте акцизні марки') });
          }
          throw err;
        }
      },
      { stock: true }
    );
  };

  /** One line's stamps, as the sheet now has them — written through the bill's one queue. */
  const setStamps = (uid: string, labels: string[]): void => {
    const row = draft.find((r) => r.key === uid);
    if (row?.id == null) return;
    const lineId = row.id;
    setStampSheet({ error: null });
    void run(async (id) => {
      try {
        return await tablesApi.setExciseLabels(id, lineId, labels);
      } catch (err) {
        setStampSheet({ error: serverMessage(err, 'Не вдалося зберегти марку') });
        throw err;
      }
    });
  };

  const less = (row: DraftLineView): void => {
    if (row.id == null) return;
    const lineId = row.id;
    void run((id) =>
      row.quantity > 1 ? tablesApi.setQuantity(id, lineId, row.quantity - 1) : tablesApi.removeLine(id, lineId)
    );
  };

  const more = (row: DraftLineView): void => {
    if (row.id == null) return;
    const lineId = row.id;
    void run((id) => tablesApi.setQuantity(id, lineId, row.quantity + 1));
  };

  /**
   * Open the sheet on a draft row — its answers, its note, its size — and
   * send the result as one PATCH. The product's variants come from the menu
   * the page already has; a dish the menu no longer lists cannot be retyped,
   * only taken off, and the bill says so instead of opening an empty sheet.
   */
  const edit = (row: DraftLineView): void => {
    if (row.id == null) return;
    const group = grouped.find(([, items]) => items.some((i) => i.variant_id === row.variant_id));
    if (!group) {
      notice('Страви вже немає в меню — зніміть рядок і додайте іншу');
      return;
    }
    setEditing({ row, variants: [...group[1]] });
  };

  const saveEdit = (item: CatalogItem, modifiers: number[], note: string): void => {
    const lineId = editing?.row.id;
    setEditing(null);
    if (lineId == null) return;
    void run((id) => tablesApi.updateLine(id, lineId, { variant_id: item.variant_id, modifiers, note }));
  };

  /**
   * Accept a guest's request into THIS bill, through the write queue: the
   * answer is the bill as it stands, so the new lines (and the round, when the
   * draft held nothing else) appear without a second read. A refusal names the
   * request line the server could not add, and the card marks it.
   */
  const acceptRequest = async (order: GuestOrder, excludeLineIds: number[]): Promise<AcceptOutcome> => {
    const result: { warning: string | null; refused: number | null } = { warning: null, refused: null };
    // Free of the bill: accepting opens it itself when the table has none.
    const ok = await runFree(
      async () => {
        try {
          const done = await tablesApi.acceptGuestOrder(order.id, excludeLineIds);
          result.warning = done.warning;
          return done.bill;
        } catch (err) {
          result.refused = refusedLineId(err);
          throw err;
        }
      },
      { stock: true }
    );
    void refreshRequests();
    if (ok && result.warning) notice(result.warning);
    return { ok, refusedLineId: result.refused };
  };

  /** «Іду» to this table's call; it does not touch the bill. */
  const answerCall = async (call: WaiterCall): Promise<boolean> => {
    if (!online) {
      notice('Потрібна мережа');
      return false;
    }
    try {
      await tablesApi.answerWaiterCall(call.id);
      return true;
    } catch (err) {
      notice(serverMessage(err, 'Не вдалося відповісти на виклик'));
      return false;
    } finally {
      void refreshRequests();
    }
  };

  /**
   * «Привʼязати» on a phone a guest left (Q11). One request: the server puts
   * the card on this table's bill — seating a free table for it — and closes
   * the offer together, or refuses both in words (the guest took the number
   * back, typed another one, the visit ended) and the bill stays as it was.
   * Through the write queue, so it cannot overtake the taps before it, and its
   * answer is the bill as it stands.
   */
  const linkPhone = async (offer: GuestPhone, customerId: number): Promise<boolean> => {
    if (!online) {
      notice('Потрібна мережа');
      return false;
    }
    // «Створити клієнта» from the guest's number may make the card on this
    // device only; the bill cannot name it until it syncs (as in the header).
    if (!isSyncedCustomer(customerId)) {
      notice('Цього клієнта створено без мережі, і він ще не дійшов до сервера. Зачекайте, поки каса синхронізується, і оберіть його ще раз');
      return false;
    }
    const ok = await runFree(async () => (await tablesApi.linkGuestPhone(offer.id, customerId, offer.phone)).bill);
    // Either way the card on screen is stale now: linked, or no longer what it said.
    void refreshRequests();
    return ok;
  };

  /** «Не зараз» on a guest's phone: off this screen and every other. */
  const dismissPhone = async (offer: GuestPhone): Promise<boolean> => {
    if (!online) {
      notice('Потрібна мережа');
      return false;
    }
    try {
      await tablesApi.dismissGuestPhone(offer.id, offer.phone);
      return true;
    } catch (err) {
      notice(serverMessage(err, 'Не вдалося відкласти'));
      return false;
    } finally {
      void refreshRequests();
    }
  };

  /** «Бачу» on a low score from this table: the waiter went over. */
  const seeFeedback = async (low: LowFeedback): Promise<boolean> => {
    if (!online) {
      notice('Потрібна мережа');
      return false;
    }
    try {
      await tablesApi.markFeedbackSeen(low.id);
      return true;
    } catch (err) {
      notice(serverMessage(err, 'Не вдалося позначити'));
      return false;
    } finally {
      void refreshRequests();
    }
  };

  /** «Бачу»: the round is already on this bill; if the guest opened it, the table becomes this waiter's. */
  const seeSent = async (order: SentGuestOrder): Promise<boolean> => {
    if (!online) {
      notice('Потрібна мережа');
      return false;
    }
    try {
      await tablesApi.markGuestOrderSeen(order.id);
      if (order.bill_opened_by_guest) void reload();
      return true;
    } catch (err) {
      notice(serverMessage(err, 'Не вдалося позначити'));
      return false;
    } finally {
      void refreshRequests();
    }
  };

  const rejectRequest = async (order: GuestOrder, reason: string | null): Promise<boolean> => {
    if (!online) {
      notice('Потрібна мережа');
      return false;
    }
    setAnswering(true);
    clearBanner();
    try {
      await tablesApi.rejectGuestOrder(order.id, reason ?? undefined);
      void refreshRequests();
      return true;
    } catch (err) {
      notice(serverMessage(err, 'Не вдалося відхилити запит'));
      void refreshRequests();
      return false;
    } finally {
      setAnswering(false);
    }
  };

  /** «Закрити стіл»: the bill holds nothing, so closing it loses nothing — the table is free again. */
  const closeTable = async (): Promise<void> => {
    setSheetOpen(false);
    const ok = await run((id) => tablesApi.cancelBill(id));
    if (ok) navigate('/tables', { state: { note: `Стіл ${table?.name ?? ''} вільний` } });
  };

  /** The picker's answer: a customer, or «Без клієнта». Nothing to write when it is the same one. */
  const changeCustomer = (customerId: number | null): void => {
    setCustomerOpen(false);
    if (customerId === (bill?.customer_id ?? null)) return;
    // A card the till made without a network lives on this device under an id
    // of its own until it syncs; the bill is the server's and cannot name it.
    if (customerId != null && !isSyncedCustomer(customerId)) {
      notice('Цього клієнта створено без мережі, і він ще не дійшов до сервера. Зачекайте, поки каса синхронізується, і оберіть його ще раз');
      return;
    }
    void setCustomer(customerId);
  };

  const changeGuests = async (n: number): Promise<void> => {
    setGuestsOpen(false);
    await setGuests(n);
  };

  // Offered only when the server would agree: nothing alive, nothing typed,
  // nothing on a receipt, and no tap still on its way.
  const canClose = bill != null && isEmptyBill(bill) && pending.length === 0 && !stale;
  const tableName = table?.name ?? '';
  // What is owed after the customer's card percent — the server's own sum:
  // of the dishes nobody has paid for yet (a split's paid lines owe nothing
  // and take no discount twice), the percent passing by a dish that was
  // fired under a markdown. `fired_total_cents` is the whole evening, which
  // is the tile's figure, not this one.
  const percent = customerPercent(bill);
  const unpaid = owedLines.map(({ line }) => line);
  const unpaidCents = unpaid.reduce((sum, line) => sum + lineCents(line), 0);
  const discountCents = customerDiscountCents(discountableCents(unpaid), percent);
  const owedCents = unpaidCents - discountCents;
  const customer = bill?.customer ?? null;

  const pane = (
    <BillPane
      rounds={bill?.rounds ?? []}
      precheckPrinted={bill?.precheck_printed_at != null}
      draft={draft}
      summary={summary}
      owedCents={owedCents}
      discount={discountCents > 0 ? { label: customerDiscountLabel(percent), cents: discountCents } : null}
      busy={busy}
      online={online}
      hasPending={pending.length > 0}
      canPay={owedLines.length > 0}
      canPrecheck={owedLines.length > 0}
      printStatus={printStatus}
      onLess={less}
      onMore={more}
      onEdit={edit}
      onStamps={() => {
        setSheetOpen(false);
        setStampSheet({ error: null });
      }}
      onCancelRound={(roundId) => void run((id) => tablesApi.cancelRound(id, roundId), { stock: true })}
      onFire={fire}
      onPay={() => {
        setSheetOpen(false);
        // The sheet shows the banner as its own refusal line: start it clean.
        clearBanner();
        setPaying(true);
      }}
      onPrecheck={() => void precheck()}
      canClose={canClose}
      onCloseTable={() => void closeTable()}
    />
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col" data-testid="bill-page">
      <header className="flex shrink-0 items-center gap-3.5 px-4 md:px-6 min-h-[68px] py-2 shadow-[0_1px_0_#E6E8EC]">
        <button
          type="button"
          className="shrink-0 min-h-11 -ml-1 pr-1 inline-flex items-center gap-1 text-[15px] font-semibold text-sq-blue"
          onClick={() => navigate('/tables')}
        >
          <ArrowLeft size={20} />
          {table?.hall_name || 'Зала'}
        </button>
        <div className={`min-w-0 flex-1 ${wide ? '' : 'text-center'}`}>
          <p className="truncate text-xl font-bold text-sq-heading">Стіл {tableName}</p>
          <p className="truncate text-[13px] text-sq-muted">
            {/* The count is a button: the guests are set here, and setting them seats a free table. */}
            <button
              type="button"
              className="font-semibold text-sq-blue disabled:text-sq-muted"
              data-testid="bill-guests"
              disabled={!online || busy || stale}
              onClick={() => setGuestsOpen(true)}
            >
              {bill ? guestsLabel(bill.guests) : 'Гостей: —'}
            </button>
            {bill
              ? ` · ${bill.opened_by_name} · ${seatedFor(bill.opened_at, new Date().toISOString())} · рахунок ${bill.bill_no}`
              : ' · стіл вільний'}
          </p>
        </div>
        {/* The customer: the till's «Клієнт чека». Naming one seats a free table. */}
        <button
          type="button"
          className={`shrink-0 max-w-[45%] md:max-w-[240px] min-h-11 inline-flex items-center gap-1.5 rounded-full px-3.5 text-[14px] font-semibold disabled:opacity-40 ${
            customer ? 'bg-white ring-1 ring-sq-divider text-sq-heading' : 'bg-sq-blue/[0.08] text-sq-blue'
          }`}
          data-testid="bill-customer"
          disabled={!online || busy || stale}
          onClick={() => setCustomerOpen(true)}
          title={customer ? [customer.name, customer.phone].filter(Boolean).join(' · ') : undefined}
        >
          {customer ? (
            <>
              <span className="truncate">{wide ? customer.name : shortCustomerName(customer)}</span>
              {percent > 0 && <span className="shrink-0 text-sq-success-ink">−{percent}%</span>}
            </>
          ) : (
            '+ Клієнт'
          )}
        </button>
      </header>

      {stale && (
        <p className="mx-4 md:mx-6 mt-2 rounded-sq bg-amber-50 text-amber-900 px-3 py-2 text-sm" data-testid="bill-stale">
          Немає звʼязку — рахунок з памʼяті каси
          {savedAt == null
            ? ''
            : `, станом на ${String(new Date(savedAt).getHours()).padStart(2, '0')}:${String(
                new Date(savedAt).getMinutes()
              ).padStart(2, '0')}`}
          . Змінити його можна лише онлайн.
        </p>
      )}

      {banner && (
        <p className="mx-4 md:mx-6 mt-2 rounded-sq bg-red-50 text-red-700 px-3 py-2 text-sm" data-testid="bill-banner">
          {banner}{' '}
          <button type="button" className="sq-link" onClick={clearBanner}>
            Зрозуміло
          </button>
        </p>
      )}

      {others.length > 0 && (
        <p
          className="mx-4 md:mx-6 mt-2 flex items-center gap-3 rounded-sq bg-sq-blue/[0.06] px-3 py-2 text-sm text-sq-text"
          data-testid="bill-elsewhere"
        >
          <span className="min-w-0 flex-1 truncate">
            Інші столи:{' '}
            {others
              .slice(0, 3)
              .map((o) => `Стіл ${o.table_name} — ${o.words}`)
              .join(' · ')}
            {others.length > 3 ? ` · і ще ${others.length - 3}` : ''}
          </span>
          <button type="button" className="sq-link shrink-0 font-semibold" onClick={() => navigate('/tables')}>
            До залу
          </button>
        </p>
      )}

      {(requests.length > 0 ||
        tableCalls.length > 0 ||
        tableSent.length > 0 ||
        tableFeedback.length > 0 ||
        tablePhones.length > 0) && (
        <section className="mx-4 md:mx-6 mt-2 max-h-[40vh] shrink-0 overflow-auto space-y-2.5" data-testid="bill-requests">
          {tablePhones.map((offer) => (
            <GuestPhoneCard
              key={offer.id}
              phone={offer}
              busy={busy || answering}
              current={bill?.customer ?? null}
              onLink={(o) => (o.customer ? linkPhone(o, o.customer.id) : Promise.resolve(false))}
              onCreate={(o) => setPhonePick({ offer: o, mode: 'create' })}
              onPick={(o) => setPhonePick({ offer: o, mode: 'pick' })}
              onDismiss={dismissPhone}
            />
          ))}
          <GuestAlertsPanel
            calls={tableCalls}
            sent={tableSent}
            feedback={tableFeedback}
            showTable={false}
            busy={busy || answering}
            onAnswer={answerCall}
            onSeen={seeSent}
            onSeenFeedback={seeFeedback}
          />
          <GuestOrdersPanel
            orders={requests}
            showTable={false}
            busy={busy || answering}
            onAccept={acceptRequest}
            onReject={rejectRequest}
          />
        </section>
      )}

      <div className={`min-h-0 flex-1 ${wide ? 'grid grid-cols-[minmax(0,1fr)_372px]' : 'flex flex-col'}`}>
        <MenuCatalog
          counts={counts}
          online={online}
          active={online && !paying && !sheetOpen && !editing}
          canScan={shell === 'cashier'}
          epoch={epoch}
          onAdd={addLine}
          onRows={setGrouped}
        />
        {wide && (
          <aside className="flex min-h-0 flex-col bg-sq-sidebar shadow-[-1px_0_0_#E6E8EC]">{pane}</aside>
        )}
      </div>

      {!wide && (
        <BillBar
          draft={draft}
          rounds={bill?.rounds ?? []}
          summary={summary}
          owedCents={owedCents}
          discountPercent={discountCents > 0 ? percent : 0}
          hasPending={pending.length > 0}
          busy={busy}
          online={online}
          onOpen={() => setSheetOpen(true)}
          onFire={fire}
          onCloseTable={canClose ? () => void closeTable() : undefined}
        />
      )}

      {!wide && sheetOpen && (
        <BillSheet
          title={bill ? `Стіл ${tableName} · рахунок ${bill.bill_no}` : `Стіл ${tableName}`}
          onClose={() => setSheetOpen(false)}
        >
          {pane}
        </BillSheet>
      )}

      {paying && bill && (
        <PaySheet
          bill={bill}
          busy={busy}
          cashRoundingStep={cashRoundingStep}
          onClose={() => setPaying(false)}
          onPay={(p, step) => void pay(p, step)}
          quote={dualRegister ? (p, step) => tablesApi.payQuote(bill.id, p, step) : null}
          discountPercent={percent}
          // The opaque sheet covers the bill's banner: a refusal is read here.
          error={banner}
        />
      )}

      {stampSheet && (
        <ExciseStampSheet
          lines={stampLines}
          error={stampSheet.error}
          busy={busy}
          doneLabel="На кухню"
          onSetLabels={setStamps}
          onClose={() => setStampSheet(null)}
          onDone={() => {
            setStampSheet(null);
            fire();
          }}
        />
      )}

      {customerOpen && (
        <CustomerPicker
          currentId={bill?.customer_id ?? null}
          onSelect={(c) => changeCustomer(c?.id ?? null)}
          onClose={() => setCustomerOpen(false)}
        />
      )}

      {phonePick && (
        <CustomerPicker
          currentId={bill?.customer_id ?? null}
          initialPhone={phonePick.mode === 'create' ? formatGuestPhone(phonePick.offer.phone) : undefined}
          initialQuery={phonePick.mode === 'pick' ? phoneSearchTerm(phonePick.offer.phone) : undefined}
          onSelect={(c) => {
            const { offer } = phonePick;
            setPhonePick(null);
            if (c) void linkPhone(offer, c.id);
          }}
          onClose={() => setPhonePick(null)}
        />
      )}

      {guestsOpen && (
        <GuestsSheet
          title={`Стіл ${tableName}`}
          current={bill?.guests ?? null}
          busy={busy}
          onPick={(n) => void changeGuests(n)}
          onClose={() => setGuestsOpen(false)}
        />
      )}

      {editing && (
        // Over everything, the bill sheet included: the modifier sheet
        // positions itself `absolute` inside whatever it is given.
        <div className="fixed inset-0 z-50">
          <ModifierSheet
            productName={editing.row.product_name}
            variants={editing.variants}
            variantLabel={sizeLabel}
            initialVariantId={editing.row.variant_id}
            initialModifierIds={editing.row.modifierIds}
            initialNote={editing.row.note}
            submitLabel="Зберегти"
            withQuantity={false}
            onAdd={({ item, modifiers, note }) => saveEdit(item, modifiers, note)}
            onClose={() => setEditing(null)}
          />
        </div>
      )}
    </div>
  );
}
