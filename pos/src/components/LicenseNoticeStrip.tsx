// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useRef } from 'react';
import { useAuthStore } from '@pos/platform';
import { useTopStrip } from '../lib/useTopStrip';

/**
 * What a copy WITHOUT a valid licence key tells every user of the POS once it
 * has served more client launches than its threshold (TechDocs/POS_LICENSING.md,
 * phase 2G). The text comes with the session (`store.license_notice`), so the
 * till shows the same strip when it starts without a network.
 *
 * It is a notice and nothing more. It cannot be closed — and it is not allowed
 * to cost anything: the strip takes its own row at the top (the frames subtract
 * `--lic-h`, `CashierLayout` / `AdminLayout`), covers no button, and sits UNDER
 * every sheet and dialog, so nothing a cashier needs is ever behind it. A copy
 * with a valid key gets no `license_notice` and draws nothing here.
 *
 * The same field carries the operator's notice to ONE store (the server's
 * `store-notice.ts`): a line the operator of the deployment chose to show a
 * store that uses more than it pays for — to its owner alone, or to everybody
 * who signs in. The server decides which of the two a session gets; this
 * component draws either the same way and, as before, takes nothing away.
 */
export function LicenseNoticeStrip() {
  const text = useAuthStore((s) => (s.isAuthenticated ? s.auth?.store.license_notice?.text ?? null : null));
  const ref = useRef<HTMLDivElement>(null);

  useTopStrip(ref, text);

  if (!text) return null;
  return (
    <div
      ref={ref}
      role="status"
      data-testid="license-notice"
      className="fixed inset-x-0 top-0 z-30 border-b border-amber-300 bg-amber-100 px-3 py-1 text-center text-xs font-medium leading-snug text-amber-900"
    >
      {text}
    </div>
  );
}
