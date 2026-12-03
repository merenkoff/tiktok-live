// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// One table on the hall map (phase К4e).
//
// Read from three metres away while walking: the number is the biggest thing
// on it, the ring says whose table it is and whether it asked for the bill,
// and everything else is a line of small text under it. A free table shows its
// seats and nothing more — there is nothing else true about it.

import { Bell, ChefHat, Pencil, Percent, Receipt, Star, User } from '@pos/platform/ui';
import type { TableSeat, TableTone } from '../lib/hallMap';
import { guestsLabel, isEmptySummary, kitchenState, seatedFor, seatsLabel, tableTone, tileSum } from '../lib/hallMap';

/** Ring, fill and dot per state — the board's legend: вільний / мій / зайнятий / просять рахунок. */
const TONE: Record<TableTone, { tile: string; dot: string | null }> = {
  free: { tile: 'bg-white ring-1 ring-[#E6E8EC]', dot: null },
  mine: { tile: 'bg-sq-blue/[0.06] ring-2 ring-sq-blue', dot: 'bg-sq-blue' },
  busy: { tile: 'bg-white ring-2 ring-[#F8C00F]', dot: 'bg-[#F8C00F]' },
  bill: { tile: 'bg-white ring-2 ring-sq-danger', dot: 'bg-sq-danger' },
};

const TONE_LABEL: Record<TableTone, string> = {
  free: 'Вільний',
  mine: 'Мій стіл',
  busy: 'Зайнятий',
  bill: 'Просять рахунок',
};

export interface TableTileProps {
  seat: TableSeat;
  /** The server's clock, so «seated for» does not depend on the tablet's. */
  now: string;
  /** The staff member holding the till — whose tables are «мій стіл». */
  meId: number | null;
  onOpen: (seat: TableSeat) => void;
  disabled?: boolean;
  /**
   * How many requests from the guests' phones wait for a waiter at this table
   * (Q7). A count and not a flag: two people at one table each sending their
   * own is ordinary, and the number is what tells a waiter it is worth the walk.
   * Drawn as a bell and, from two up, the number — no words: on a phone the
   * tiles are narrow, and a word beside the kitchen's pill would sit on top of
   * the table number. The legend says what the bell is.
   */
  guestWaiting?: number;
  /**
   * A guest at this table pressed «Покликати офіціанта» / «Попросити рахунок»
   * and nobody has answered «Іду» yet (Q8). Marks only, like the bell.
   */
  calling?: { waiter?: boolean; bill?: boolean };
  /** Orders that went to the kitchen by themselves and nobody has said «Бачу» to (Q9). */
  sentUnseen?: number;
  /** The lowest score a guest gave from this table lately, nobody having walked over (F6). */
  lowScore?: number | null;
  /** A guest left their phone for the customer card and nobody has answered yet (Q11). */
  phoneLeft?: boolean;
}

export function TableTile({
  seat,
  now,
  meId,
  onOpen,
  disabled,
  guestWaiting = 0,
  calling,
  sentUnseen = 0,
  lowScore = null,
  phoneLeft = false,
}: TableTileProps): JSX.Element {
  const callsWaiter = calling?.waiter === true;
  const callsBill = calling?.bill === true;
  const { table, bill } = seat;
  const tone = tableTone(bill, meId);
  const kitchen = kitchenState(bill);
  const round = table.shape === 'round';
  return (
    <button
      type="button"
      data-testid={`table-tile-${table.id}`}
      data-tone={tone}
      data-kitchen={kitchen ?? undefined}
      data-guest={guestWaiting > 0 ? guestWaiting : undefined}
      data-call={callsWaiter || callsBill ? [callsWaiter ? 'waiter' : '', callsBill ? 'bill' : ''].filter(Boolean).join(' ') : undefined}
      data-sent={sentUnseen > 0 ? sentUnseen : undefined}
      data-low-score={lowScore ?? undefined}
      disabled={disabled}
      onClick={() => onOpen(seat)}
      style={{
        gridColumn: `${table.pos_x + 1} / span ${table.width}`,
        gridRow: `${table.pos_y + 1} / span ${table.height}`,
      }}
      className={`relative flex min-h-24 flex-col items-center justify-center gap-0.5 p-3 text-center shadow-card transition active:scale-[0.99] disabled:opacity-60 ${
        round ? 'rounded-full' : 'rounded-card'
      } ${TONE[tone].tile}`}
    >
      {TONE[tone].dot && (
        <span
          aria-hidden
          className={`absolute top-3 w-2.5 h-2.5 rounded-full ${round ? 'right-[18%]' : 'right-3.5'} ${TONE[tone].dot}`}
        />
      )}
      {(kitchen || guestWaiting > 0 || callsWaiter || callsBill || sentUnseen > 0 || lowScore != null || phoneLeft || (bill && bill.draft_count > 0)) && (
        // Wraps rather than running over the tone dot on the right: a busy
        // table at dinner can carry four marks at once.
        <span
          className={`absolute top-2.5 flex flex-wrap items-center gap-1 ${
            round ? 'left-[16%] right-[24%]' : 'left-3 right-8'
          }`}
        >
          {callsWaiter && (
            <span
              data-testid={`table-call-waiter-${table.id}`}
              title="Гість кличе офіціанта"
              className="h-5 px-1 rounded-md bg-[#8A6CEF]/15 inline-flex items-center animate-pulse"
            >
              <User size={14} aria-hidden />
              <span className="sr-only">Гість кличе офіціанта</span>
            </span>
          )}
          {callsBill && (
            <span
              data-testid={`table-call-bill-${table.id}`}
              title="Гість просить рахунок"
              className="h-5 px-1 rounded-md bg-[#1B9DF0]/15 inline-flex items-center animate-pulse"
            >
              <Receipt size={14} aria-hidden />
              <span className="sr-only">Гість просить рахунок</span>
            </span>
          )}
          {lowScore != null && (
            <span
              data-testid={`table-low-${table.id}`}
              title="Гість поставив низьку оцінку з телефону"
              className="h-5 px-1 rounded-md bg-sq-danger/15 text-sq-danger text-[11px] font-semibold inline-flex items-center gap-0.5 animate-pulse"
            >
              <Star size={14} aria-hidden />
              {lowScore}
              <span className="sr-only">Низька оцінка з телефону</span>
            </span>
          )}
          {phoneLeft && (
            <span
              data-testid={`table-phone-${table.id}`}
              title="Гість залишив номер для знижки"
              className="h-5 px-1 rounded-md bg-[#F4C77E]/40 inline-flex items-center"
            >
              <Percent size={14} aria-hidden />
              <span className="sr-only">Гість залишив номер для знижки</span>
            </span>
          )}
          {sentUnseen > 0 && (
            <span
              data-testid={`table-sent-${table.id}`}
              title="Гість замовив сам — уже на кухні"
              className="h-5 px-1 rounded-md bg-[#F4891F]/15 text-[#B35F0C] text-[11px] font-semibold inline-flex items-center gap-0.5 animate-pulse"
            >
              <ChefHat size={14} aria-hidden />
              {sentUnseen > 1 ? sentUnseen : null}
              <span className="sr-only">Замовлення гостя вже на кухні</span>
            </span>
          )}
          {guestWaiting > 0 && (
            <span
              data-testid={`table-guest-${table.id}`}
              title="Гість надіслав запит із телефону"
              className="h-5 px-1.5 rounded-md bg-sq-blue text-white text-[11px] font-semibold inline-flex items-center gap-1 animate-pulse"
            >
              <Bell size={13} aria-hidden />
              {guestWaiting > 1 ? guestWaiting : null}
              <span className="sr-only">{guestWaiting > 1 ? `Запитів гостей: ${guestWaiting}` : 'Запит гостя'}</span>
            </span>
          )}
          {kitchen && (
            <span
              className={`h-5 px-1.5 rounded-md text-[11px] font-semibold inline-flex items-center ${
                kitchen === 'ready' ? 'bg-sq-success text-white' : 'bg-sq-warning/15 text-[#B35F0C]'
              }`}
            >
              {kitchen === 'ready' ? 'готово' : 'готується'}
            </span>
          )}
          {bill && bill.draft_count > 0 && (
            <span data-testid={`table-draft-${table.id}`} title="Не відправлено на кухню" className="text-sq-blue">
              <Pencil size={16} aria-label="Не відправлено на кухню" />
            </span>
          )}
        </span>
      )}
      <span className="text-[30px] font-bold leading-none text-sq-heading tabular-nums">{table.name}</span>
      {bill ? (
        <>
          {tone === 'bill' ? (
            <span className="text-[13px] font-semibold text-sq-danger" data-testid={`table-precheck-${table.id}`}>
              Просять рахунок
            </span>
          ) : isEmptySummary(bill) ? (
            // Seated, nothing ordered (or every round taken back): a zero sum
            // and a clock would read as dinner. The bill screen offers «Закрити стіл».
            <span className="text-[13px] font-semibold text-sq-muted" data-testid={`table-empty-${table.id}`}>
              Без замовлення
            </span>
          ) : (
            <span className="text-[13px] font-semibold text-sq-text tabular-nums">
              {tileSum(bill.fired_total_cents)} · {seatedFor(bill.opened_at, now)}
            </span>
          )}
          <span className="text-xs text-sq-muted truncate max-w-full">
            {guestsLabel(bill.guests)}
            {bill.opened_by_name ? ` · ${bill.opened_by_name}` : ''}
          </span>
          {bill.customer_name && (
            // The customer the waiter put on the bill: the next waiter, and
            // the till, know whose table it is without opening it.
            <span
              className="text-xs font-semibold text-sq-text truncate max-w-full"
              data-testid={`table-customer-${table.id}`}
            >
              {bill.customer_name}
            </span>
          )}
          <span className="sr-only">{TONE_LABEL[tone]}</span>
        </>
      ) : (
        <span className="text-[13px] text-sq-muted">{seatsLabel(table.seats)}</span>
      )}
    </button>
  );
}

/**
 * The four states in words, for the header — the same colours as the tiles.
 * `guest` adds the fifth mark, shown only while some guest is waiting: a
 * legend that explains a badge nobody can see is noise. The same rule for the
 * call and auto-order marks (Q8/Q9).
 */
export function ToneLegend({
  guest = false,
  callWaiter = false,
  callBill = false,
  sent = false,
  low = false,
  phone = false,
}: {
  guest?: boolean;
  callWaiter?: boolean;
  callBill?: boolean;
  sent?: boolean;
  low?: boolean;
  phone?: boolean;
}): JSX.Element {
  const dots: Record<TableTone, string> = {
    free: 'bg-sq-divider',
    mine: 'bg-sq-blue',
    busy: 'bg-[#F8C00F]',
    bill: 'bg-sq-danger',
  };
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-sq-secondary" data-testid="tables-legend">
      {(Object.keys(dots) as TableTone[]).map((tone) => (
        <span key={tone} className="flex items-center gap-1.5">
          <span aria-hidden className={`w-2.5 h-2.5 rounded-full ${dots[tone]}`} />
          {TONE_LABEL[tone]}
        </span>
      ))}
      {guest && (
        <span className="flex items-center gap-1.5">
          <Bell size={14} className="text-sq-blue" aria-hidden />
          Запит гостя
        </span>
      )}
      {callWaiter && (
        <span className="flex items-center gap-1.5">
          <User size={14} aria-hidden />
          Кличе офіціанта
        </span>
      )}
      {callBill && (
        // Not «Просить рахунок»: that is the red ring of a printed pre-bill,
        // one entry up, and two lines a letter apart would read as one.
        <span className="flex items-center gap-1.5">
          <Receipt size={14} aria-hidden />
          Рахунок з телефону
        </span>
      )}
      {sent && (
        <span className="flex items-center gap-1.5">
          <ChefHat size={14} aria-hidden />
          Замовив сам — на кухні
        </span>
      )}
      {low && (
        <span className="flex items-center gap-1.5">
          <Star size={14} className="text-sq-danger" aria-hidden />
          Низька оцінка з телефону
        </span>
      )}
      {phone && (
        <span className="flex items-center gap-1.5">
          <Percent size={14} aria-hidden />
          Номер для знижки
        </span>
      )}
    </div>
  );
}
