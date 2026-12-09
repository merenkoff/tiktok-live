// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ЕФ8: «Покупець…» on a claim row. A closed row offers nothing — except to a
// blocked buyer, whose claims ALL close on blocking: without it the desk could
// never take the block off.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';
import type { LiveClaim } from '../types';
import { ClaimsPanel } from './ClaimsPanel';

function claim(id: number, overrides: Partial<LiveClaim> = {}): LiveClaim {
  return {
    id,
    broadcast_id: 1,
    status: 'held',
    reason: null,
    note: null,
    source: 'comment',
    comment: 'A12 98',
    code: 'A12',
    quantity: 1,
    requested: 1,
    size_text: '98',
    expires_at: null,
    created_at: new Date(Date.now() - (100 - id) * 1000).toISOString(),
    held_at: null,
    closed_at: null,
    online_order_id: null,
    waitlist_position: null,
    buyer: { id: id + 100, tiktok_user_id: `70${id}`, handle: `buyer_${id}`, nickname: null },
    product: { id: 5, name: 'Сукня «Ромашка»' },
    variant: { id: 51, label: 'біла · 98', price_cents: 69000 },
    ...overrides,
  };
}

function panel(claims: LiveClaim[], onMark = vi.fn(async () => null)) {
  renderWithProviders(
    <ClaimsPanel
      claims={claims}
      frame={null}
      choicesOf={() => undefined}
      busy={new Set()}
      onChoose={async () => null}
      onCancel={async () => null}
      onMark={onMark}
      emptyText="Порожньо"
    />,
  );
  return onMark;
}

describe('ClaimsPanel — buyer marks (ЕФ8)', () => {
  it('offers nothing on a closed row of an ordinary buyer', () => {
    panel([claim(1, { status: 'cancelled', reason: 'desk', closed_at: new Date().toISOString() })]);
    expect(screen.queryByTestId('buyer-marks-open')).not.toBeInTheDocument();
  });

  it('lets the desk unblock a buyer from the claim the block closed', async () => {
    const user = userEvent.setup();
    const onMark = panel([
      claim(2, {
        status: 'cancelled',
        reason: 'blocked',
        closed_at: new Date().toISOString(),
        buyer: { id: 202, tiktok_user_id: '702', handle: 'mama_ira', nickname: null, blocked: true },
      }),
    ]);
    const row = screen.getByTestId('claim-list');
    await user.click(within(row).getByTestId('buyer-marks-open'));
    await user.click(screen.getByRole('button', { name: 'Розблокувати' }));
    await waitFor(() => expect(onMark).toHaveBeenCalledWith(202, { blocked: false }));
  });

  it('offers the marks on an open row', () => {
    panel([claim(3)]);
    expect(screen.getByTestId('buyer-marks-open')).toBeInTheDocument();
  });
});
