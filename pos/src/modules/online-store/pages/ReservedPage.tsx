// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Зарезервовано на сайті» (Д16): which goods the website's orders hold right
// now and until when — the answer to «why does the till say 0 when the dress
// is on the rail». Each order links to its card, where the reserve is lifted.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@pos/platform/ui';
import { Frame, type OrdersFrame } from '../components/Frame';
import { framedBase } from '../lib/paths';
import { listReserved } from '../lib/ordersApi';
import { serverMessage } from '../lib/hostPlatform';
import { timeLeft } from '../lib/words';
import type { ReservedVariant } from '../lib/types';

export function ReservedPage({ frame }: { frame: OrdersFrame }) {
  const [rows, setRows] = useState<ReservedVariant[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listReserved()
      .then((r) => setRows(r.variants))
      .catch((e) => setError(serverMessage(e, 'Не вдалося прочитати резерв.')));
  }, []);

  const base = framedBase(frame);
  return (
    <Frame frame={frame}>
      <PageHeader
        title="Зарезервовано на сайті"
        subtitle="Ці речі тримають замовлення з сайту — на касі їх менше на стільки ж."
        back={{ to: base, label: 'Замовлення' }}
      />
      {error && <p role="alert" className="text-sq-danger">{error}</p>}
      {rows && rows.length === 0 && (
        <div className="sq-card p-6 text-center text-[15px] text-sq-secondary">Зараз нічого не зарезервовано.</div>
      )}
      {rows && rows.length > 0 && (
        <ul className="space-y-2" data-testid="online-reserved">
          {rows.map((row) => (
            <li key={row.variant_id} className="sq-card p-4">
              <div className="flex justify-between gap-3">
                <span className="font-semibold text-sq-heading">
                  {row.product_name}
                  {row.variant_label && <span className="font-normal text-sq-muted"> · {row.variant_label}</span>}
                </span>
                <span className="shrink-0">{row.quantity} шт</span>
              </div>
              <ul className="mt-2 space-y-1 text-[14px]">
                {row.orders.map((o) => (
                  <li key={o.id}>
                    <Link className="text-sq-blue" to={`${base}/${o.id}`}>
                      {o.number_text}
                    </Link>
                    <span className="text-sq-muted">
                      {' '}
                      · {o.quantity} шт · {o.until ? timeLeft(o.until) : 'до відправлення'}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}
