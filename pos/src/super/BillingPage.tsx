// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/ui/Page';
import { Dialog } from '../modules/products/components/Dialog';
import { RefreshCw, Wallet } from '../platform/glyphs';
import {
  BILLING_VIEWS,
  PERIOD_WORD,
  STATE_TONE,
  STATE_WORD,
  addonPriceText,
  billingLines,
  extraDevicesText,
  isBillingView,
  launchEndsSoon,
  noticeIsStale,
  paidUntilText,
  parseUah,
  recurringOf,
  uah,
  uahInput,
  viewCounts,
} from './lib/billing';
import { SUPER_STORES } from './shell/nav';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { superApi, superErrorText, type SuperAddonPeriod, type SuperAddonPrice, type SuperBillingOverview } from './superApi';
import { Button } from './ui/Button';
import { CELL, FIELD, INPUT, ROW, chipClass } from './ui/classes';
import { Field } from './ui/Field';
import { Pill } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';
import { toast } from './ui/toast';
import { useConfirm } from './ui/useConfirm';

/**
 * «Білінг» (TechDocs/POS_SUPER_ADMIN_V2.md, СА8): the operator's ledger across
 * the stores — who is on which tariff, till when it is paid, who uses more
 * than they pay for, and who has been told so.
 *
 * It is a ledger kept by hand and nothing more: the page charges nobody and
 * blocks nobody. What the server counts by itself — a paid day that passed,
 * more tills at work than the tariff includes, a paid module off the account —
 * is shown here so that the operator may decide to write a payment down, fix
 * the account or send the store a line of text. A store's own account lives on
 * its page («Білінг» tab); this page is the list and the price list of extras.
 */
export function BillingPage() {
  const [search, setSearch] = useSearchParams();
  const rawView = search.get('view');
  const view = isBillingView(rawView) ? rawView : 'clients';
  const query = search.get('q') ?? '';
  const [data, setData] = useState<SuperBillingOverview | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const next = await superApi.billing();
      if (mine === request.current) setData(next);
    } catch (err) {
      if (mine !== request.current) return;
      if (axios.isAxiosError(err) && err.response?.status === 404) setMissing(true);
      else setError(superErrorText(err));
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const lines = useMemo(() => (data ? billingLines(data.stores, view, query) : []), [data, view, query]);
  const counts = useMemo(() => (data ? viewCounts(data.stores) : null), [data]);

  function patch(next: Record<string, string | null>) {
    const params = new URLSearchParams(search);
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    setSearch(params, { replace: true });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Білінг"
        glyph={Wallet}
        subtitle="Облік оплат уручну: тариф і допи кожного магазину, до коли оплачено, хто використовує більше, ніж оплатив. Нічого тут не блокує магазин."
        actions={
          <Button onClick={() => void load()} disabled={loading}>
            <RefreshCw size={20} />
            Оновити
          </Button>
        }
      />

      {missing ? (
        <p className="text-[15px] text-sq-muted">Сервер ще не веде обліку оплат — оновіть API.</p>
      ) : (
        <>
          {error && (
            <p role="alert" className="text-[15px] text-sq-danger">
              {error}
            </p>
          )}
          {!data && !error && <p className="text-[15px] text-sq-muted">Завантаження…</p>}

          {data && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-6" data-testid="billing-summary">
                <Tile label="На місяць (MRR)" value={uah(data.summary.mrr_cents)} note={`платять: ${data.summary.paying} з ${data.summary.tracked}`} />
                <Tile
                  label="Безкоштовний запуск"
                  value={String(data.summary.launch ?? 0)}
                  onClick={() => patch({ view: 'launch' })}
                  note={
                    data.summary.launch_recurring_cents
                      ? `після — ще ${uah(data.summary.launch_recurring_cents)} на місяць`
                      : undefined
                  }
                />
                <Tile label="Прострочено" value={String(data.summary.overdue)} alarm={data.summary.overdue > 0} onClick={() => patch({ view: 'overdue' })} />
                <Tile label="Спливає за тиждень" value={String(data.summary.due_soon)} onClick={() => patch({ view: 'due_soon' })} />
                <Tile label="Понад тариф" value={String(data.summary.over)} alarm={data.summary.over > 0} onClick={() => patch({ view: 'attention' })} note="пристрої або модулі" />
                <Tile
                  label="З натяком"
                  value={String(data.summary.notices)}
                  onClick={() => patch({ view: 'notices' })}
                  note={data.summary.stale_notices > 0 ? `без перевищень: ${data.summary.stale_notices}` : undefined}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Які магазини показати">
                {BILLING_VIEWS.map((v) => (
                  <button
                    key={v.value}
                    type="button"
                    aria-pressed={view === v.value}
                    className={chipClass(view === v.value)}
                    onClick={() => patch({ view: v.value === 'clients' ? null : v.value })}
                  >
                    {v.label}
                    {counts && <span className="tabular-nums opacity-70">{counts[v.value]}</span>}
                  </button>
                ))}
                <input
                  type="search"
                  aria-label="Магазин"
                  placeholder="Магазин або код"
                  value={query}
                  onChange={(e) => patch({ q: e.target.value || null })}
                  className={`${FIELD} w-56 max-w-full`}
                />
              </div>

              <TableFrame minWidth={920}>
                <thead>
                  <tr>
                    <Th>Магазин</Th>
                    <Th>Тариф</Th>
                    <Th right>На місяць</Th>
                    <Th>Оплачено</Th>
                    <Th>Понад оплачене</Th>
                    <Th>Натяк</Th>
                  </tr>
                </thead>
                <tbody>
                  {lines.length === 0 ? (
                    <NoteRow colSpan={6}>У цьому вигляді магазинів немає.</NoteRow>
                  ) : (
                    lines.map((row) => (
                      <tr key={row.store_id} className={ROW} data-testid={`billing-${row.store_id}`}>
                        <td className={CELL}>
                          <Link to={`${SUPER_STORES}/${row.store_id}?tab=billing`} className="font-semibold text-sq-text hover:text-sq-blue">
                            {row.name}
                          </Link>
                          <div className="font-mono text-[13px] text-sq-muted">{row.slug}</div>
                        </td>
                        <td className={CELL}>
                          {row.account ? (
                            <>
                              <div className="text-sq-text">{row.account.plan_title}</div>
                              {row.addons.length > 0 && (
                                <div className="text-[13px] text-sq-muted">+ {row.addons.map((a) => a.title).join(', ')}</div>
                              )}
                            </>
                          ) : (
                            <span className="text-sq-muted">облік не ведеться</span>
                          )}
                        </td>
                        <td className={`${CELL} text-right tabular-nums`}>
                          {!row.account ? (
                            '—'
                          ) : row.state === 'launch' ? (
                            <>
                              <div>{uah(0)}</div>
                              <div className="text-[13px] text-sq-muted">далі {uah(recurringOf(row))}</div>
                            </>
                          ) : (
                            uah(row.monthly_cents)
                          )}
                        </td>
                        <td className={CELL}>
                          <Pill tone={launchEndsSoon(row) ? 'warn' : STATE_TONE[row.state]}>{STATE_WORD[row.state]}</Pill>
                          {(row.account?.paid_until || row.state === 'launch') && (
                            <div className="mt-1 text-[13px] text-sq-muted">{paidUntilText(row)}</div>
                          )}
                          {(row.launch_once ?? []).length > 0 && (
                            <div className="mt-1 text-[13px] text-sq-text">
                              на рішення: {(row.launch_once ?? []).map((o) => `«${o.title}» ${uah(o.price_cents)}`).join(', ')}
                            </div>
                          )}
                        </td>
                        <td className={CELL}>
                          {row.issues.length === 0 ? (
                            <span className="text-sq-muted">—</span>
                          ) : (
                            <ul className="space-y-0.5 text-[14px] text-sq-danger">
                              {row.issues.map((issue) => (
                                <li key={`${issue.kind}:${issue.module_id ?? ''}`}>{issue.text}</li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td className={CELL}>
                          {row.notice ? (
                            <Pill tone={noticeIsStale(row) ? 'warn' : 'info'} title={row.notice.text}>
                              {noticeIsStale(row) ? 'висить без причини' : row.notice.audience === 'staff' ? 'бачать усі' : 'бачить власник'}
                            </Pill>
                          ) : (
                            <span className="text-sq-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </TableFrame>

              <p className="text-[13px] text-sq-muted">
                У сумах — магазини, що працюють або підключаються; демо, призупинені й ті, що пішли, не рахуються. Пристрої — комп’ютерні каси, планшети й
                телефони, що виходили на зв’язок за останні {data.defaults.active_days} днів. «Понад оплачене» рахується лише для магазинів, чий облік ведеться.
              </p>

              <PriceList prices={data.prices} onChanged={() => void load()} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function Tile({ label, value, note, alarm, onClick }: { label: string; value: string; note?: string; alarm?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <span className="block text-[13px] font-semibold text-sq-muted">{label}</span>
      <span className={`mt-0.5 block text-[24px] font-semibold leading-tight tabular-nums ${alarm ? 'text-sq-danger' : 'text-sq-heading'}`}>{value}</span>
      {note && <span className="mt-0.5 block text-[13px] text-sq-secondary">{note}</span>}
    </>
  );
  const box = 'rounded-card bg-white px-4 py-3 text-left shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]';
  return onClick ? (
    <button type="button" className={`${box} hover:bg-sq-sidebar/60`} onClick={onClick} aria-label={`${label}: ${value}`}>
      {body}
    </button>
  ) : (
    <div className={box}>{body}</div>
  );
}

/**
 * «Прайс допів»: which modules are paid extras and what one costs today. A
 * store that connects one without having it on its account is «понад тариф»;
 * a store that already holds it keeps the price it was agreed at.
 */
function PriceList({ prices, onChanged }: { prices: SuperAddonPrice[]; onChanged: () => void }) {
  const { catalog, load } = useModuleCatalog();
  // `null` — closed; a price — editing it; 'new' — adding one.
  const [editing, setEditing] = useState<SuperAddonPrice | 'new' | null>(null);
  const [confirm, confirmSheet] = useConfirm();

  useEffect(() => {
    void load();
  }, [load]);

  const free = (catalog?.modules ?? []).filter((m) => !prices.some((p) => p.module_id === m.id));

  async function remove(price: SuperAddonPrice) {
    const yes = await confirm({
      title: `«${price.title}» більше не платний доп?`,
      message: 'Магазини, що підключили його без запису в тарифі, перестануть вважатися «понад тариф». У кого він уже в тарифі — лишиться з тією самою ціною.',
      confirmLabel: 'Прибрати з прайсу',
      tone: 'danger',
    });
    if (!yes) return;
    try {
      await superApi.deleteAddonPrice(price.module_id);
      toast(`«${price.title}» прибрано з прайсу.`);
      onChanged();
    } catch (err) {
      toast(superErrorText(err), { tone: 'error' });
    }
  }

  return (
    <section aria-label="Прайс допів" className="space-y-3 rounded-card bg-white p-5 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-bold text-sq-blue">Прайс допів</h3>
        {free.length > 0 && (
          <Button variant="link" size="sm" onClick={() => setEditing('new')}>
            Додати платний модуль
          </Button>
        )}
      </div>
      {prices.length === 0 ? (
        <p className="text-[15px] text-sq-muted">Платних модулів немає: жоден підключений модуль не вважається допом.</p>
      ) : (
        <ul className="divide-y divide-sq-divider/70" data-testid="addon-prices">
          {prices.map((price) => (
            <li key={price.module_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0">
              <span className="min-w-0 flex-1">
                <span className="font-semibold text-sq-text">{price.title}</span>
                <span className="block font-mono text-[13px] text-sq-muted">{price.module_id}</span>
              </span>
              <span className="text-right tabular-nums text-sq-text">
                {addonPriceText(price)}
                {extraDevicesText(price) && <span className="block text-[13px] text-sq-muted">{extraDevicesText(price)}</span>}
              </span>
              <Button variant="link" size="sm" onClick={() => setEditing(price)}>
                Змінити
              </Button>
              <Button variant="dangerLink" size="sm" onClick={() => void remove(price)}>
                Прибрати
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[13px] text-sq-muted">
        Магазин, який підключив платний модуль без запису у своєму тарифі, потрапляє в «Понад оплачене». Зміна ціни тут не рухає ціну, вже зафіксовану за
        магазином.
      </p>
      {editing && (
        <PriceDialog
          price={editing === 'new' ? null : editing}
          choices={free.map((m) => ({ id: m.id, title: m.title }))}
          onDone={() => {
            setEditing(null);
            onChanged();
          }}
          onClose={() => setEditing(null)}
        />
      )}
      {confirmSheet}
    </section>
  );
}

function PriceDialog({
  price,
  choices,
  onDone,
  onClose,
}: {
  /** null — a new paid module, picked from `choices`. */
  price: SuperAddonPrice | null;
  choices: Array<{ id: string; title: string }>;
  onDone: () => void;
  onClose: () => void;
}) {
  const [moduleId, setModuleId] = useState(price?.module_id ?? choices[0]?.id ?? '');
  const [amount, setAmount] = useState(price ? uahInput(price.price_cents) : '');
  const [period, setPeriod] = useState<SuperAddonPeriod>(price?.period ?? 'month');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    const cents = parseUah(amount);
    if (cents === null) {
      setError('Ціна — сума в гривнях, наприклад 150.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await superApi.setAddonPrice(moduleId, { price_cents: cents, period });
      toast('Прайс збережено.');
      onDone();
    } catch (err) {
      setError(superErrorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={price ? `Ціна «${price.title}»` : 'Платний модуль'}
      description="Скільки коштує модуль як доп до тарифу. Магазинам, у яких він уже в тарифі, ціна не зміниться."
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      size="sm"
      testId="price-dialog"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !moduleId}>
            {busy ? 'Зберігаю…' : 'Зберегти'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!price && (
          <Field label="Модуль">
            <select aria-label="Модуль" value={moduleId} onChange={(e) => setModuleId(e.target.value)} className={INPUT}>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Ціна, ₴">
            <input aria-label="Ціна допу" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={INPUT} />
          </Field>
          <Field label="Як платять">
            <select aria-label="Період" value={period} onChange={(e) => setPeriod(e.target.value as SuperAddonPeriod)} className={INPUT}>
              {(['month', 'once'] as const).map((p) => (
                <option key={p} value={p}>
                  {PERIOD_WORD[p]}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[15px] text-sq-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
