// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The hall map — the waiter's home screen (phase К4e, TechDocs/POS_TABLES.md
// §3.1).
//
// A tap on an occupied table opens its bill. A tap on a free one only ASKS
// (§4.1): «Скільки гостей?» — a number seats the table, «Пізніше» opens the
// bill screen on the table alone and the first dish seats it. A table somebody
// merely looked at stays free on everyone's map, instead of reading «0 ₴ ·
// 2:40» until somebody remembers to close it.
//
// The layout is the owner's, in grid CELLS: a table's `pos_x`/`pos_y` and its
// width and height are cell coordinates (§4.8), so the same room reads the
// same on a laptop and on a tablet. Tables may overlap — a sofa stands
// against a wall — and nothing here tries to prevent it.
//
// The requests guests send from the QR menu (Q7) are listed above the room,
// not only badged on their tiles: a FREE table has no bill to open, so the map
// is where its request is answered — and answering it is the one thing here
// that seats a table for the waiter, because accepting opens the bill.
//
// Above the requests, the louder two (Q8/Q9): calls — «Іду» answers them, and
// the guest's phone reads «Офіціант іде» — and orders the owner let go
// straight to the kitchen, which are already cooking and want a «Бачу». Each
// new one rings (`useNotifyChime`), unless the waiter switched the sound off.
//
// Writes are online only, and the screen says so rather than pretending: the
// bill lives on the server (§4.10). Reads are not: К4j gives the till a
// read-only mirror, so when the Wi-Fi blinks the waiter still sees which
// tables are taken, for how long and for how much — with «станом на» over it,
// because a map that might be minutes old must never pass for a live one.

import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore, useOfflineStatus, usePosShell } from '@pos/platform';
import { Bell } from '@pos/platform/ui';
import { GuestAlertsPanel } from '../components/GuestAlertsPanel';
import { GuestOrdersPanel } from '../components/GuestOrdersPanel';
import { GuestPhoneNotice } from '../components/GuestPhoneCard';
import type { AcceptOutcome } from '../components/GuestOrdersPanel';
import { GuestsSheet } from '../components/GuestsSheet';
import { TableTile, ToneLegend } from '../components/TableTile';
import { hallExtent, seatsOfHall, visibleHalls } from '../lib/hallMap';
import type { TableSeat } from '../lib/hallMap';
import { alertCount, alertKeys, alertsByTable, feedHeadline, refusedLineId } from '../lib/guestOrders';
import type { GuestOrder, GuestPhone, LowFeedback, SentGuestOrder, WaiterCall } from '../lib/types';
import { useGuestOrders } from '../lib/useGuestOrders';
import { useChimeSetting, useNotifyChime } from '../lib/useNotifyChime';
import { serverMessage, useHallMap } from '../lib/useHallMap';
import * as tablesApi from '../lib/tablesApi';
import { newUuid } from '../lib/uuid';

/** `20:41` on the device clock — what «станом на» reads. */
function savedAtLabel(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function HallMapPage(): JSX.Element {
  const online = useOfflineStatus((s) => s.online);
  const shell = usePosShell();
  const storeId = useAuthStore((s) => s.auth?.store.id ?? null);
  const meId = useAuthStore((s) => s.auth?.staff.id ?? null);
  const { halls, bills, now, loading, error, stale, savedAt, refresh } = useHallMap({
    online,
    // The till and the tablet PWA keep a copy; the web shell has no offline
    // runtime at all (§4.12), so a mirror written there could never be read
    // back.
    mirrored: shell !== 'web',
    storeId,
  });
  const { orders: requests, sent, calls, feedback, phones, loaded, refresh: refreshRequests } = useGuestOrders({ online });
  const [chime, setChime] = useChimeSetting();
  const [hallId, setHallId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  // The free table whose «Скільки гостей?» is open, with the key that makes a
  // repeated seat (a timeout, a double tap) the same bill.
  const [seating, setSeating] = useState<{ seat: TableSeat; uuid: string } | null>(null);
  // A success worth a line («прийнято»), which is not an error and must not
  // wear the red of one. `warn` is the amber variant: a success that leaves
  // something to know («оплату прийнято, а чек ще не зареєстровано»).
  const [note, setNoteState] = useState<{ text: string; warn: boolean } | null>(null);
  const setNote = (text: string | null, warn = false): void => setNoteState(text == null ? null : { text, warn });
  const navigate = useNavigate();
  const location = useLocation();

  // The bill screen hands its last word to the map when paying settled the
  // table (`BillPage.pay`): the waiter leaves for the room and must still read
  // that a receipt is being registered.
  const arrival = location.state as { note?: unknown; warn?: unknown } | null;
  const arrivalNote = typeof arrival?.note === 'string' ? arrival.note : null;
  const arrivalWarn = arrival?.warn === true;
  useEffect(() => {
    if (arrivalNote) setNoteState({ text: arrivalNote, warn: arrivalWarn });
  }, [arrivalNote, arrivalWarn]);

  const alerts = useMemo(
    () => alertsByTable({ orders: requests, sent, calls, feedback, phones }),
    [requests, sent, calls, feedback, phones]
  );
  const keys = useMemo(
    () => alertKeys({ orders: requests, sent, calls, feedback, phones }),
    [requests, sent, calls, feedback, phones]
  );
  useNotifyChime(keys, loaded, chime);
  const anyAlert = requests.length + sent.length + calls.length + feedback.length + phones.length > 0;
  // A phone a guest left (Q11) is answered on the table's own screen: linking
  // writes that bill. A free table opens without being seated.
  const openPhone = (phone: GuestPhone): void => {
    void navigate(phone.bill_id != null ? `/tables/${phone.bill_id}` : `/tables/table/${phone.table_id}`);
  };

  useEffect(() => {
    if (note == null) return;
    // A warning is read once and acted on (or not) — eight seconds is too
    // short for «не пробивайте вдруге», so it stays until the next action.
    if (note.warn) return;
    const id = setTimeout(() => setNoteState(null), 8000);
    return () => clearTimeout(id);
  }, [note]);

  const rooms = useMemo(() => visibleHalls(halls, bills), [halls, bills]);
  const current = rooms.find((h) => h.id === hallId) ?? rooms[0] ?? null;
  const seats = useMemo(
    () => (current ? seatsOfHall(current, bills) : []),
    [current, bills]
  );
  const extent = useMemo(() => hallExtent(seats), [seats]);

  function open(seat: TableSeat): void {
    if (busy) return;
    // An occupied table is only read — which works from the mirror too, so a
    // blink of the Wi-Fi still shows the waiter what table 5 ordered.
    if (seat.bill) {
      navigate(`/tables/${seat.bill.id}`);
      return;
    }
    // Seating a table is a write, and a write needs the server — the mirror
    // is a cache, not a queue (§4.10). Said here, before the request times
    // out somewhere the waiter cannot see.
    if (!online) {
      setBanner('Потрібна мережа, щоб відкрити стіл');
      return;
    }
    setBanner(null);
    setSeating({ seat, uuid: newUuid() });
  }

  /** The table, with no bill yet: the screen opens on it and the first dish seats it. */
  function later(seat: TableSeat): void {
    setSeating(null);
    navigate(`/tables/table/${seat.table.id}`, {
      state: { table: { id: seat.table.id, name: seat.table.name, hall_name: current?.name ?? '' } },
    });
  }

  /** «4» on «Скільки гостей?»: that is what seats the table. */
  async function seatWith(guests: number): Promise<void> {
    if (!seating || busy) return;
    if (!online) {
      setSeating(null);
      setBanner('Потрібна мережа, щоб відкрити стіл');
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      const opened = await tablesApi.seatTable(seating.seat.table.id, { guests, clientUuid: seating.uuid });
      // Somebody seated it a moment ago with another count: ours is the newer word.
      if (!opened.created && opened.bill.guests !== guests) {
        await tablesApi.updateBill(opened.bill.id, { guests });
      }
      setSeating(null);
      navigate(`/tables/${opened.bill.id}`);
    } catch (err) {
      setSeating(null);
      setBanner(serverMessage(err, 'Не вдалося відкрити стіл'));
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  /**
   * Accept a guest's request: its lines go into the table's bill under this
   * waiter's name, and to the kitchen when the draft held nothing of the
   * waiter's own. When it could not go all the way — the round did not go out,
   * or the waiter had lines of their own in the draft — the bill opens with the
   * server's warning on it, because that is where the rest of the job is.
   */
  async function acceptRequest(order: GuestOrder, excludeLineIds: number[]): Promise<AcceptOutcome> {
    if (busy) return { ok: false };
    if (!online) {
      setBanner('Потрібна мережа, щоб прийняти запит');
      return { ok: false };
    }
    setBusy(true);
    setBanner(null);
    setNote(null);
    try {
      const done = await tablesApi.acceptGuestOrder(order.id, excludeLineIds);
      void refreshRequests();
      void refresh();
      if (done.warning) {
        navigate(`/tables/${done.bill.id}`, { state: { notice: done.warning } });
      } else {
        setNote(
          done.already
            ? `Стіл ${order.table_name}: запит уже було прийнято`
            : `Стіл ${order.table_name}: прийнято — замовлення на кухні`
        );
      }
      return { ok: true };
    } catch (err) {
      // The server's words say which dish and why («сьогодні в стоп-листі»);
      // the card marks the line the server named, so the next tap can go
      // without it.
      setBanner(serverMessage(err, 'Не вдалося прийняти запит'));
      void refreshRequests();
      return { ok: false, refusedLineId: refusedLineId(err) };
    } finally {
      setBusy(false);
    }
  }

  /** «Іду»: the guest's phone reads «Офіціант іде» on its next poll. */
  async function answerCall(call: WaiterCall): Promise<boolean> {
    if (!online) {
      setBanner('Потрібна мережа, щоб відповісти гостю');
      return false;
    }
    setBanner(null);
    try {
      await tablesApi.answerWaiterCall(call.id);
      setNote(`Стіл ${call.table_name}: гість бачить «Офіціант іде»`);
      return true;
    } catch (err) {
      // The guest took it back, or fifteen minutes passed: the server says which.
      setBanner(serverMessage(err, 'Не вдалося відповісти на виклик'));
      return false;
    } finally {
      void refreshRequests();
    }
  }

  /** «Бачу» on a low score: the waiter went over to the table; the owner sees it handled under their name. */
  async function seeFeedback(low: LowFeedback): Promise<boolean> {
    if (!online) {
      setBanner('Потрібна мережа');
      return false;
    }
    setBanner(null);
    try {
      await tablesApi.markFeedbackSeen(low.id);
      setNote(`Стіл ${low.table_name}: оцінку позначено як опрацьовану`);
      return true;
    } catch (err) {
      setBanner(serverMessage(err, 'Не вдалося позначити'));
      return false;
    } finally {
      void refreshRequests();
    }
  }

  /**
   * «Бачу» on an order that went to the kitchen by itself. When that order
   * opened the bill the table becomes this waiter's, so the room is read again
   * to turn its tile «мій».
   */
  async function seeSent(order: SentGuestOrder): Promise<boolean> {
    if (!online) {
      setBanner('Потрібна мережа');
      return false;
    }
    setBanner(null);
    try {
      await tablesApi.markGuestOrderSeen(order.id);
      setNote(
        order.bill_opened_by_guest
          ? `Стіл ${order.table_name} тепер ваш — замовлення вже на кухні`
          : `Стіл ${order.table_name}: замовлення вже на кухні`
      );
      if (order.bill_opened_by_guest) void refresh();
      return true;
    } catch (err) {
      setBanner(serverMessage(err, 'Не вдалося позначити'));
      return false;
    } finally {
      void refreshRequests();
    }
  }

  async function rejectRequest(order: GuestOrder, reason: string | null): Promise<boolean> {
    if (busy) return false;
    if (!online) {
      setBanner('Потрібна мережа, щоб відхилити запит');
      return false;
    }
    setBusy(true);
    setBanner(null);
    setNote(null);
    try {
      await tablesApi.rejectGuestOrder(order.id, reason ?? undefined);
      void refreshRequests();
      setNote(`Стіл ${order.table_name}: запит відхилено`);
      return true;
    } catch (err) {
      setBanner(serverMessage(err, 'Не вдалося відхилити запит'));
      void refreshRequests();
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Offline with nothing remembered — the honest empty state. With a mirror
  // the map draws below instead, marked as a memory.
  if (!online && !stale && !loading) {
    return (
      <div className="p-4" data-testid="tables-offline">
        <div className="sq-card p-6 text-center">
          <p className="text-lg font-semibold">Потрібна мережа</p>
          <p className="mt-1 text-sm text-sq-muted">
            Рахунок столу живе на сервері — без звʼязку його не відкрити.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-sq-bg" data-testid="hall-map">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 md:px-7 py-4 md:min-h-[72px] shrink-0">
        <h1 className="text-2xl font-bold text-sq-heading">Столи</h1>
        {rooms.length > 1 && (
          <div className="flex gap-1 p-[3px] rounded-xl bg-sq-empty overflow-x-auto max-w-full">
            {rooms.map((hall) => {
              const on = current?.id === hall.id;
              // A request at a table in ANOTHER hall must not be missed by a
              // waiter standing in this one.
              const asking = hall.tables.reduce((sum, t) => sum + alertCount(alerts.get(t.id)), 0);
              return (
                <button
                  key={hall.id}
                  type="button"
                  aria-pressed={on}
                  data-testid={`hall-tab-${hall.id}`}
                  onClick={() => setHallId(hall.id)}
                  className={`whitespace-nowrap min-h-[34px] px-4 rounded-[9px] text-[15px] transition-colors ${
                    on
                      ? 'bg-white shadow-[0_1px_3px_rgba(0,0,0,.12)] font-semibold text-sq-text'
                      : 'font-medium text-sq-secondary'
                  }`}
                >
                  {hall.name}
                  {asking > 0 && (
                    <span
                      data-testid={`hall-tab-guest-${hall.id}`}
                      className="ml-1.5 inline-flex items-center gap-0.5 text-sq-blue font-semibold"
                    >
                      <Bell size={14} aria-hidden />
                      {asking}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex-1" />
        {current && (
          <ToneLegend
            guest={requests.length > 0}
            callWaiter={calls.some((c) => c.kind === 'waiter')}
            callBill={calls.some((c) => c.kind === 'bill')}
            sent={sent.length > 0}
            low={feedback.length > 0}
            phone={phones.length > 0}
          />
        )}
        <button
          type="button"
          aria-pressed={chime}
          data-testid="tables-chime"
          className="min-h-[34px] rounded-[9px] px-3 text-[13px] font-semibold text-sq-secondary ring-1 ring-sq-divider bg-white"
          title="Звук і вібрація, коли гість кличе чи замовляє"
          onClick={() => setChime(!chime)}
        >
          {chime ? 'Звук увімкнено' : 'Звук вимкнено'}
        </button>
      </header>

      {stale && (
        <p
          className="mx-4 md:mx-7 mb-3 rounded-sq bg-amber-50 text-amber-900 px-3 py-2 text-sm"
          data-testid="tables-stale"
        >
          Немає звʼязку — зала з памʼяті каси
          {savedAt == null ? '' : `, станом на ${savedAtLabel(savedAt)}`}
        </p>
      )}

      {banner && (
        <p className="mx-4 md:mx-7 mb-3 rounded-sq bg-red-50 text-red-700 px-3 py-2 text-sm" data-testid="tables-banner">
          {banner}
        </p>
      )}

      {note && (
        <p
          className={`mx-4 md:mx-7 mb-3 rounded-sq px-3 py-2 text-sm ${
            note.warn ? 'bg-amber-50 text-amber-900' : 'bg-sq-success/10 text-sq-success-ink'
          }`}
          data-testid="tables-note"
          data-tone={note.warn ? 'warn' : 'ok'}
        >
          {note.text}
        </p>
      )}

      {anyAlert && (
        <section className="mx-4 md:mx-7 mb-3 max-h-[45vh] overflow-auto space-y-2.5" data-testid="tables-requests">
          <p className="text-[13px] font-semibold text-sq-secondary">
            З телефонів гостей ·{' '}
            {feedHeadline({
              requests: requests.length,
              sent: sent.length,
              calls: calls.length,
              feedback: feedback.length,
              phones: phones.length,
            })}
          </p>
          <GuestAlertsPanel
            calls={calls}
            sent={sent}
            feedback={feedback}
            showTable
            busy={busy}
            onAnswer={answerCall}
            onSeen={seeSent}
            onSeenFeedback={seeFeedback}
            onOpenBill={(billId) => navigate(`/tables/${billId}`)}
          />
          <GuestOrdersPanel
            orders={requests}
            showTable
            busy={busy}
            onAccept={acceptRequest}
            onReject={rejectRequest}
          />
          {phones.map((phone) => (
            <GuestPhoneNotice key={phone.id} phone={phone} busy={busy} onOpen={openPhone} />
          ))}
        </section>
      )}

      {loading && rooms.length === 0 && (
        <p className="p-6 text-center text-sm text-sq-muted">Завантаження зали…</p>
      )}

      {!loading && error && (
        <div className="px-4 md:px-7">
          <div className="sq-card p-6 text-center">
            <p className="text-sm">{error}</p>
            <button type="button" className="sq-btn-primary mt-3 px-4 py-2.5" onClick={() => void refresh()}>
              Повторити
            </button>
          </div>
        </div>
      )}

      {!loading && !error && rooms.length === 0 && (
        <div className="px-4 md:px-7">
          <div className="sq-card p-6 text-center" data-testid="tables-empty">
            <p className="text-lg font-semibold">Зали ще не створені</p>
            <p className="mt-1 text-sm text-sq-muted">
              Власник додає зали й столи в адмінці, і вони зʼявляться тут.
            </p>
          </div>
        </div>
      )}

      {current && (
        <div
          className="grid flex-1 content-start gap-3 lg:gap-5 overflow-auto px-4 md:px-7 pt-1 pb-6"
          style={{
            // Cells, not tables: a table spans the owner's width × height of
            // them, so a two-by-two table lands near the board's 200 × 132.
            gridTemplateColumns: `repeat(${extent.cols}, minmax(2.5rem, 1fr))`,
            gridAutoRows: 'minmax(3.75rem, auto)',
          }}
        >
          {seats.map((seat) => (
            <TableTile
              key={seat.table.id}
              seat={seat}
              now={now}
              meId={meId}
              disabled={busy}
              guestWaiting={alerts.get(seat.table.id)?.requests ?? 0}
              calling={alerts.get(seat.table.id)}
              sentUnseen={alerts.get(seat.table.id)?.sent ?? 0}
              lowScore={alerts.get(seat.table.id)?.low ?? null}
              phoneLeft={alerts.get(seat.table.id)?.phone === true}
              onOpen={open}
            />
          ))}
        </div>
      )}

      {seating && (
        <GuestsSheet
          title={`Стіл ${seating.seat.table.name}`}
          busy={busy}
          onPick={(n) => void seatWith(n)}
          onLater={() => later(seating.seat)}
          onClose={() => setSeating(null)}
        />
      )}
    </div>
  );
}
