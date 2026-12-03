// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A phone a guest left in the QR menu for the waiter (Q11,
// TechDocs/POS_QR_MENU.md): «Гість з QR-меню залишив номер … Привʼязати / Не
// зараз», on the table's bill screen — and a one-line notice on the hall map,
// which is where a waiter learns that some table left one.
//
// The card is an offer and touches nothing by itself. «Привʼязати» asks the
// server to put the matched card on the bill and close the offer in one step
// (variant А, POS_TABLES.md §3.2), so its discount shows in the bill, the pay
// sheet and the pre-bill at once. With no matching card it offers to start
// one with the guest's number; with several, to pick. The name is said out
// loud on purpose: a guest can type anybody's number, and the waiter is the
// one who can ask. A bill that already has ANOTHER customer says so before
// the tap — the card would replace them.

import { useState } from 'react';
import type { GuestPhone } from '../lib/types';
import { formatGuestPhone } from '../lib/customer';

export interface GuestPhoneCardProps {
  phone: GuestPhone;
  /** A write is in flight somewhere: nothing here may start another. */
  busy: boolean;
  /** The customer the bill has now, when it is not the matched one: linking replaces them. */
  current?: { name: string; discount_percent: number } | null;
  /** Put the matched card on the bill. */
  onLink: (phone: GuestPhone) => Promise<boolean>;
  /** No card fits: start one with this number. */
  onCreate: (phone: GuestPhone) => void;
  /** Several cards fit: let the waiter pick among them. */
  onPick: (phone: GuestPhone) => void;
  onDismiss: (phone: GuestPhone) => Promise<boolean>;
}

function percentWords(percent: number): string {
  return percent > 0 ? `знижка ${percent}%` : 'без знижки';
}

export function GuestPhoneCard({ phone, busy, current = null, onLink, onCreate, onPick, onDismiss }: GuestPhoneCardProps): JSX.Element {
  const [pending, setPending] = useState(false);
  const number = formatGuestPhone(phone.phone);
  const match = phone.customer;
  const several = match == null && (phone.matches ?? 0) > 1;

  async function tap(act: () => Promise<boolean>): Promise<void> {
    if (pending) return;
    setPending(true);
    try {
      await act();
    } finally {
      setPending(false);
    }
  }

  const off = busy || pending;
  const primary = 'pos-btn-primary min-h-[44px] rounded-xl px-5 text-[15px]';
  return (
    <section
      className="rounded-2xl bg-[#FFF4E5] ring-1 ring-[#F4C77E] px-4 py-3"
      data-testid={`guest-phone-${phone.id}`}
      data-table={phone.table_id}
    >
      <p className="text-[15px] leading-snug text-sq-text">
        Гість з QR-меню залишив номер <b className="text-sq-heading tabular-nums whitespace-nowrap">{number}</b>.{' '}
        {match ? (
          <>
            Це <b className="text-sq-heading">{match.name}</b>, {percentWords(match.discount_percent)}.
          </>
        ) : several ? (
          `Номер підходить ${phone.matches} клієнтам — оберіть потрібного.`
        ) : (
          'Такого клієнта ще немає.'
        )}
      </p>
      {match && <p className="pt-0.5 text-[13px] text-sq-muted">Уточніть імʼя в гостя перед тим, як привʼязати.</p>}
      {current && (
        <p className="pt-0.5 text-[13px] font-semibold text-[#8A5A00]" data-testid={`guest-phone-current-${phone.id}`}>
          Зараз на рахунку {current.name}, {percentWords(current.discount_percent)}. Привʼязка замінить клієнта рахунку.
        </p>
      )}
      <div className="flex flex-wrap gap-2.5 pt-2.5">
        {match ? (
          <button
            type="button"
            className={primary}
            data-testid={`guest-phone-link-${phone.id}`}
            disabled={off}
            onClick={() => void tap(() => onLink(phone))}
          >
            {current ? 'Замінити клієнта' : 'Привʼязати'}
          </button>
        ) : several ? (
          <button
            type="button"
            className={primary}
            data-testid={`guest-phone-pick-${phone.id}`}
            disabled={off}
            onClick={() => onPick(phone)}
          >
            Обрати клієнта
          </button>
        ) : (
          <button
            type="button"
            className={primary}
            data-testid={`guest-phone-create-${phone.id}`}
            disabled={off}
            onClick={() => onCreate(phone)}
          >
            Створити клієнта
          </button>
        )}
        <button
          type="button"
          className="min-h-[44px] rounded-xl bg-white ring-1 ring-sq-divider px-4 text-[15px] font-semibold text-sq-secondary disabled:opacity-40"
          data-testid={`guest-phone-dismiss-${phone.id}`}
          disabled={off}
          onClick={() => void tap(() => onDismiss(phone))}
        >
          Не зараз
        </button>
      </div>
    </section>
  );
}

/**
 * The same offer on the hall map: one line and the way to it. The card itself
 * lives on the table's bill screen — linking writes that bill, and «Створити
 * клієнта» needs its customer list — so the map only says which table and
 * takes the waiter there (a free table opens without seating it).
 */
export function GuestPhoneNotice({
  phone,
  busy,
  onOpen,
}: {
  phone: GuestPhone;
  busy: boolean;
  onOpen: (phone: GuestPhone) => void;
}): JSX.Element {
  return (
    <section
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-[#FFF4E5] ring-1 ring-[#F4C77E] px-4 py-2.5"
      data-testid={`guest-phone-notice-${phone.id}`}
      data-table={phone.table_id}
    >
      <p className="min-w-0 flex-1 text-[15px] leading-snug text-sq-text">
        <b className="text-sq-heading">
          Стіл {phone.table_name}
          {phone.hall_name ? ` · ${phone.hall_name}` : ''}
        </b>{' '}
        — гість залишив номер для знижки
        {phone.customer ? `: ${phone.customer.name}, ${percentWords(phone.customer.discount_percent)}` : ''}.
      </p>
      <button
        type="button"
        className="min-h-[40px] shrink-0 rounded-xl bg-white ring-1 ring-sq-divider px-4 text-[15px] font-semibold text-sq-blue disabled:opacity-40"
        data-testid={`guest-phone-open-${phone.id}`}
        disabled={busy}
        onClick={() => onOpen(phone)}
      >
        Відкрити стіл
      </button>
    </section>
  );
}
