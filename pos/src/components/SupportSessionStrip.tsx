// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuthStore } from '@pos/platform';
import { countdown, secondsLeft, SUPPORT_LIMITS, visitDeadline } from '../lib/supportVisit';
import { useTopStrip } from '../lib/useTopStrip';

/**
 * The strip of a support visit (TechDocs/POS_SUPER_ADMIN_V2.md, СА9): the super
 * admin is in a store's cabinet as its owner, for thirty minutes. It says whose
 * cabinet this is and how long is left, and it cannot be closed — nobody should
 * be able to forget which tab is somebody else's shop.
 *
 * It takes the licence strip's place and mechanism (`useTopStrip`): a row of
 * its own that covers nothing. When the time is out the visit is over on this
 * side too — the server has already stopped answering — and «Завершити» ends it
 * early on both.
 */
export function SupportSessionStrip() {
  const support = useAuthStore((s) => (s.isAuthenticated ? s.auth?.support ?? null : null));
  const storeName = useAuthStore((s) => s.auth?.store.name ?? '');
  const logout = useAuthStore((s) => s.logout);
  const ref = useRef<HTMLDivElement>(null);
  // On this device's clock, from the seconds the server said were left when it
  // answered — a fresh answer (`/me`) is a fresh deadline.
  const deadline = useMemo(() => (support ? visitDeadline(support) : null), [support]);
  const [left, setLeft] = useState(() => (deadline === null ? 0 : secondsLeft(deadline)));
  const [ending, setEnding] = useState(false);

  useTopStrip(ref, support?.expires_at ?? null);

  useEffect(() => {
    if (deadline === null) return;
    const tick = () => {
      const next = secondsLeft(deadline);
      setLeft(next);
      // Out of time: the server has stopped answering, so this side lets go too.
      if (next <= 0) void logout().catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [deadline, logout]);

  if (!support) return null;
  return (
    <div
      ref={ref}
      role="status"
      aria-label="Сесія підтримки"
      data-testid="support-strip"
      className="fixed inset-x-0 top-0 z-30 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-sq-blue px-3 py-1.5 text-center text-[13px] font-medium leading-snug text-white"
    >
      <span>
        Сесія підтримки: ви в кабінеті «{storeName}» замість власника. <span className="opacity-80">{SUPPORT_LIMITS}</span>
      </span>
      <span className="tabular-nums" data-testid="support-left" aria-label={`Лишилось ${countdown(left)}`}>
        Лишилось {countdown(left)}
      </span>
      <button
        type="button"
        disabled={ending}
        onClick={() => {
          setEnding(true);
          void logout().catch(() => undefined);
        }}
        className="rounded-full bg-white px-3 py-0.5 text-[13px] font-semibold text-sq-blue disabled:opacity-60"
      >
        Завершити
      </button>
    </div>
  );
}

/**
 * What a support tab shows once its visit is over — never the login form: the
 * tab was the operator's way into one shop, and that way is closed.
 */
export function SupportEnded() {
  return (
    <div className="grid min-h-screen place-items-center bg-sq-bg px-6 text-center" data-testid="support-ended">
      <div className="max-w-sm space-y-3">
        <h1 className="text-[22px] font-bold text-sq-text">Сесію підтримки завершено</h1>
        <p className="text-[15px] text-sq-secondary">
          Ця вкладка більше не має доступу до кабінету магазину. Закрийте її; щоб зайти знову, почніть нову сесію в
          супер-адміні — з новою причиною.
        </p>
        <button
          type="button"
          onClick={() => window.close()}
          className="rounded-sq bg-sq-blue px-4 py-2 text-[15px] font-semibold text-white"
        >
          Закрити вкладку
        </button>
      </div>
    </div>
  );
}
