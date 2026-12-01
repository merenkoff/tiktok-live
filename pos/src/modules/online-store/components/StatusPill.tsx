// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// An order's status as a small coloured word: new ones stand out, finished
// and cancelled ones step back.

import { STATUS_WORDS } from '../lib/words';
import type { OrderStatus } from '../lib/types';

const TONE: Record<OrderStatus, string> = {
  new: 'bg-sq-blue text-white',
  confirmed: 'bg-sq-selected text-sq-heading',
  packed: 'bg-sq-selected text-sq-heading',
  shipped: 'bg-sq-sidebar text-sq-secondary',
  done: 'bg-sq-sidebar text-sq-success-ink',
  cancelled: 'bg-sq-sidebar text-sq-muted',
  expired: 'bg-sq-sidebar text-sq-muted',
};

export function StatusPill({ status }: { status: OrderStatus }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${TONE[status]}`}>
      {STATUS_WORDS[status]}
    </span>
  );
}
