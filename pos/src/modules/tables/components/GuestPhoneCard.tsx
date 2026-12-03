// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A phone a guest left in the QR menu for the waiter (Q11,
// TechDocs/POS_QR_MENU.md): «Гість з QR-меню залишив номер … Привʼязати / Не
// зараз», on the table's bill screen.
//
// The card is an offer and touches nothing by itself. «Привʼязати» puts the
// matched card on the bill through the same path as the header's «Клієнт»
// (variant А, POS_TABLES.md §3.2), so its discount shows in the bill, the pay
// sheet and the pre-bill at once. With no matching card it offers to start
// one with the guest's number. The name is said out loud on purpose: a guest
// can type anybody's number, and the waiter is the one who can ask.

import { useState } from 'react';
import type { GuestPhone } from '../lib/types';
import { formatGuestPhone } from '../lib/customer';

export interface GuestPhoneCardProps {
  phone: GuestPhone;
  /** A write is in flight somewhere: nothing here may start another. */
  busy: boolean;
  /** Put the matched card on the bill. */
  onLink: (phone: GuestPhone) => Promise<boolean>;
  /** No card fits: start one with this number. */
  onCreate: (phone: GuestPhone) => void;
  onDismiss: (phone: GuestPhone) => Promise<boolean>;
}

export function GuestPhoneCard({ phone, busy, onLink, onCreate, onDismiss }: GuestPhoneCardProps): JSX.Element {
  const [pending, setPending] = useState(false);
  const number = formatGuestPhone(phone.phone);
  const match = phone.customer;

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
            Це <b className="text-sq-heading">{match.name}</b>
            {match.discount_percent > 0 ? `, знижка ${match.discount_percent}%` : ', без знижки'}.
          </>
        ) : (
          'Такого клієнта ще немає.'
        )}
      </p>
      {match && <p className="pt-0.5 text-[13px] text-sq-muted">Уточніть ім’я в гостя перед тим, як привʼязати.</p>}
      <div className="flex flex-wrap gap-2.5 pt-2.5">
        {match ? (
          <button
            type="button"
            className="pos-btn-primary min-h-[44px] rounded-xl px-5 text-[15px]"
            data-testid={`guest-phone-link-${phone.id}`}
            disabled={off}
            onClick={() => void tap(() => onLink(phone))}
          >
            Привʼязати
          </button>
        ) : (
          <button
            type="button"
            className="pos-btn-primary min-h-[44px] rounded-xl px-5 text-[15px]"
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
