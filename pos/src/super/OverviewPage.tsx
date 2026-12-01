// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, SectionHead } from '../components/ui/Page';
import { Home, RefreshCw } from '../platform/glyphs';
import { summaryLine } from './lib/billing';
import { SUPER_STORES } from './shell/nav';
import { superApi, superErrorText, type SuperOverview } from './superApi';
import { Button } from './ui/Button';
import { Pill } from './ui/Pill';

const KIND_LABEL: Record<SuperOverview['attention'][number]['kind'], string> = {
  health: 'продажі',
  fiscal: 'ПРРО',
  pin: 'вхід',
  devices: 'каси',
  billing: 'оплата',
  tiktok: 'TikTok',
};

/**
 * «Огляд» — where the super admin opens (TechDocs/POS_SUPER_ADMIN_V2.md, СА2).
 *
 * Not a dashboard of charts: with a few dozen clients a curve says nothing a
 * list does not say better. Four numbers to know the day by, then the stores
 * that need a look today — each with the sentence that says why, so nothing
 * here has to be taken on trust — then the clients still being connected, and
 * the other queues that have something waiting. An empty list is the good
 * news and says so.
 */
export function OverviewPage() {
  const [data, setData] = useState<SuperOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await superApi.overview());
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const c = data?.counts;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Огляд"
        glyph={Home}
        subtitle="Що потребує вас сьогодні. Демо, магазини на паузі й ті, що пішли, тут не рахуються."
        actions={
          <Button onClick={() => void load()} disabled={loading}>
            <RefreshCw size={20} />
            Оновити
          </Button>
        }
      />

      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}
      {!data && !error && <p className="text-[15px] text-sq-muted">Завантаження…</p>}

      {c && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="overview-tiles">
          <Tile label="Клієнтів" value={c.measured} note={`усього магазинів ${c.stores}`} to={`${SUPER_STORES}?view=clients`} />
          <Tile label="Продали сьогодні" value={c.sold_today} note={`з ${c.measured}`} />
          <Tile label="Чеків сьогодні" value={c.receipts_today} />
          <Tile
            label="Потребують уваги"
            value={c.attention}
            tone={c.attention > 0 ? 'warn' : 'ok'}
            to={c.attention > 0 ? `${SUPER_STORES}?view=attention` : undefined}
          />
        </div>
      )}

      {data && (
        <section className="space-y-3" aria-label="Потребують уваги">
          <SectionHead title="Потребують уваги" count={data.attention.length} />
          {data.attention.length === 0 ? (
            <p className="rounded-card bg-sq-success/10 px-4 py-3.5 text-[15px] text-sq-text" data-testid="overview-calm">
              Усе спокійно: клієнти продають як зазвичай, у ПРРО нічого не зависло.
            </p>
          ) : (
            <ul className="overflow-hidden rounded-card bg-white shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]">
              {data.attention.map((item) => (
                <li key={`${item.store_id}:${item.kind}`} className="border-t border-sq-divider/70 first:border-t-0">
                  <Link
                    to={`${SUPER_STORES}/${item.store_id}${item.kind === 'billing' ? '?tab=billing' : ''}`}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-sq-sidebar/60"
                    data-testid={`attention-${item.store_id}-${item.kind}`}
                  >
                    <i aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${item.tone === 'danger' ? 'bg-sq-danger' : 'bg-sq-warning'}`} />
                    <span className="font-semibold text-sq-text">{item.name}</span>
                    <span className="min-w-0 flex-1 text-[15px] text-sq-secondary">{item.text}</span>
                    <Pill>{KIND_LABEL[item.kind]}</Pill>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {data?.billing && data.billing.tracked > 0 && (
        <section className="space-y-3" aria-label="Оплати">
          <SectionHead title="Оплати" />
          <Link
            to="/super/billing"
            className="block rounded-card bg-white px-4 py-3 text-[15px] text-sq-text shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))] hover:bg-sq-sidebar/60"
            data-testid="overview-billing"
          >
            {summaryLine(data.billing)}
          </Link>
        </section>
      )}

      {data && data.onboarding.length > 0 && (
        <section className="space-y-3" aria-label="Підключаються">
          <SectionHead title="Підключаються" count={data.onboarding.length} />
          <p className="text-[14px] text-sq-muted">Клієнти, яких ще підключають, — найдовше в очікуванні зверху.</p>
          <ul className="overflow-hidden rounded-card bg-white shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]">
            {data.onboarding.map((item) => (
              <li key={item.store_id} className="border-t border-sq-divider/70 first:border-t-0">
                <Link to={`${SUPER_STORES}/${item.store_id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-sq-sidebar/60">
                  <span className="font-semibold text-sq-text">{item.name}</span>
                  <span className="min-w-0 flex-1 text-[15px] text-sq-secondary">{item.reason}</span>
                  <Pill tone={item.days > 14 ? 'warn' : 'neutral'}>{item.days === 0 ? 'сьогодні' : `${item.days} дн.`}</Pill>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && (data.inbox.leads_new > 0 || data.inbox.printer_reports > 0) && (
        <section className="space-y-3" aria-label="Інші черги">
          <SectionHead title="Інші черги" />
          <div className="flex flex-wrap gap-2">
            {data.inbox.leads_new > 0 && (
              <QueueLink to="/super/leads?status=new">
                Нових лідів: <b>{data.inbox.leads_new}</b>
              </QueueLink>
            )}
            {data.inbox.printer_reports > 0 && (
              <QueueLink to="/super/printers">
                Принтерів без затвердженого кодування: <b>{data.inbox.printer_reports}</b>
              </QueueLink>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function Tile({ label, value, note, tone, to }: { label: string; value: number; note?: string; tone?: 'ok' | 'warn'; to?: string }) {
  const body = (
    <>
      <p className="text-[13px] font-semibold text-sq-secondary">{label}</p>
      <p className="mt-1 text-[32px] font-bold leading-none tabular-nums text-sq-heading">{value.toLocaleString('uk-UA')}</p>
      {note && <p className="mt-1.5 text-[13px] text-sq-muted">{note}</p>}
    </>
  );
  const box = `block rounded-card px-4 py-3.5 ${tone === 'warn' ? 'bg-amber-50' : tone === 'ok' ? 'bg-sq-success/10' : 'bg-sq-empty/70'}`;
  return to ? (
    <Link to={to} className={`${box} transition-shadow hover:shadow-card`}>
      {body}
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}

function QueueLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="rounded-sq bg-sq-empty/70 px-3.5 py-2.5 text-[15px] text-sq-text hover:bg-sq-empty">
      {children}
    </Link>
  );
}
