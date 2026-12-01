// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// This module's `till.Banner` (platform 25): «Нові замовлення з сайту: 2»
// over every till screen while there are new orders, with a short chime when
// the number grows — never for the first read, so opening the till does not
// ring for what was already waiting. Draws nothing on any failure (an older
// server, a section the owner closed for this seller, no network): a strip
// must never be the reason a till screen breaks.

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useOfflineStatus } from '@pos/platform';
import { ShoppingBag } from '@pos/platform/ui';
import { listOrders } from '../lib/ordersApi';
import { statusOf } from '../lib/hostPlatform';

const POLL_MS = 30_000;

/** A short two-note chime through Web Audio; silent where the browser refuses. */
function chime(): void {
  try {
    const Ctx = (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.value = 0.08;
      osc.connect(gain).connect(ctx.destination);
      const at = ctx.currentTime + i * 0.18;
      osc.start(at);
      osc.stop(at + 0.15);
    });
    window.setTimeout(() => void ctx.close().catch(() => undefined), 800);
  } catch {
    // No sound is never a reason to fail.
  }
}

export default function NewOrdersBanner() {
  const online = useOfflineStatus((s) => s.online);
  const [count, setCount] = useState(0);
  const seen = useRef<number | null>(null);

  useEffect(() => {
    if (!online) return undefined;
    let alive = true;
    const read = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const page = await listOrders({ status: 'new', limit: 1 });
        if (!alive) return;
        if (seen.current != null && page.total > seen.current) chime();
        seen.current = page.total;
        setCount(page.total);
      } catch (error) {
        if (!alive) return;
        setCount(0);
        // The section closed for this seller (403) or the store not running
        // the module (404) will not change by asking again every 30 s: stop
        // until the till is reopened. Anything else (no network, a 5xx) is
        // worth another try.
        const status = statusOf(error);
        if (status === 403 || status === 404) window.clearInterval(timer);
      }
    };
    const timer = window.setInterval(() => void read(), POLL_MS);
    void read();
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [online]);

  if (!online || count === 0) return null;
  return (
    <Link
      to="/online-orders?status=new"
      className="flex items-center gap-2 bg-sq-blue text-white px-4 py-2 text-[15px] font-semibold"
      data-testid="online-orders-banner"
    >
      <ShoppingBag size={20} />
      Нові замовлення з сайту: {count}
    </Link>
  );
}
