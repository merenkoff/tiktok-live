// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Розбір ефіру» (ЕФ4, TechDocs/POS_LIVE_DESK.md §6.3, Ф14): after «Стоп» the
// host turns from the camera to her buyers. First what still waits for her —
// a claim with no size, one not from the catalogue — each with its action; then
// every buyer with what they took, the sum, until when it is held and the
// message she sends them; then who queues for what. The buyer's own link and
// payment come with ЕФ5, so the message asks for the delivery details in words.

import { useState } from 'react';
import { ClaimRow } from './ClaimsPanel';
import { BindProduct } from './BindProduct';
import { PrintSheet } from './PrintSheet';
import { useClaimChoices } from '../hooks/useClaimChoices';
import type { useReview } from '../hooks/useReview';
import { printSheet } from '../lib/hostPlatform';
import { buyerName, claimStatusText, deskTotals, money } from '../lib/deskWords';
import {
  actionClaims,
  broadcastTitle,
  buyerMessage,
  buyersWord,
  claimCents,
  groupByBuyer,
  isOpenGroup,
  itemText,
  waitlistGroups,
  whenText,
  type BuyerGroup,
} from '../lib/reviewWords';

type Review = ReturnType<typeof useReview>;

export function ReviewView({ review, large = false }: { review: Review; large?: boolean }) {
  const claims = review.desk?.claims ?? [];
  const broadcast = review.desk?.broadcast ?? null;
  const choicesOf = useClaimChoices(claims, 0);
  const groups = groupByBuyer(claims);
  const open = groups.filter(isOpenGroup);
  const closedOnly = groups.length - open.length;
  const actions = actionClaims(claims);
  const waits = waitlistGroups(claims);
  const totals = deskTotals(claims);
  const [showClosed, setShowClosed] = useState(false);

  return (
    <div className="space-y-4" data-testid="live-review">
      <section className="rounded-card bg-white p-4 shadow-card md:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="sq-section-label">Розбір ефіру</h2>
          {review.broadcasts && review.broadcasts.length > 0 && (
            <label className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
              <span className="sr-only">Ефір</span>
              <select
                value={review.chosen ?? ''}
                onChange={(e) => review.choose(Number(e.target.value))}
                className="h-11 w-full max-w-md rounded-sq bg-sq-sidebar px-3 text-[15px] outline-none ring-1 ring-inset ring-transparent focus:bg-white focus:ring-sq-blue"
                data-testid="review-broadcast"
              >
                {review.broadcasts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {broadcastTitle(b)} · {buyersWord(b.buyers)}
                    {b.held_cents > 0 ? ` · ${money(b.held_cents)}` : ''}
                    {b.action > 0 ? ` · дія ${b.action}` : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {open.length > 0 && (
            <button
              type="button"
              onClick={printSheet}
              className="ml-auto min-h-11 rounded-sq px-4 text-[15px] font-medium text-sq-heading ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar"
              data-testid="review-print"
            >
              Друк списку
            </button>
          )}
        </div>

        {broadcast && (
          <p className="mt-3 text-[15px] text-sq-secondary" data-testid="review-summary">
            {broadcastTitle(broadcast)} · {buyersWord(open.length)} · взято{' '}
            <b className="tabular-nums text-sq-heading">{totals.held}</b>
            {totals.heldCents > 0 && (
              <>
                {' '}на <b className="tabular-nums text-sq-heading">{money(totals.heldCents)}</b>
              </>
            )}
            {totals.queue > 0 && <> · черга {totals.queue}</>}
            {totals.action > 0 && (
              <>
                {' · '}
                <b className="text-sq-danger">потребують дії {totals.action}</b>
              </>
            )}
          </p>
        )}
        {review.error && <p className="mt-3 text-sm text-sq-danger">{review.error}</p>}
        {!broadcast && !review.loading && !review.error && (
          <p className="mt-3 text-[15px] text-sq-secondary">
            Ще не було жодного ефіру з кодами продажу. Після першого тут буде видно, хто що взяв.
          </p>
        )}
        {review.loading && !broadcast && <p className="mt-3 text-[15px] text-sq-secondary">Читаю ефір…</p>}
      </section>

      {actions.length > 0 && (
        <section className="rounded-card bg-white px-4 pb-1 pt-4 shadow-card md:px-5" data-testid="review-actions">
          <h3 className="sq-section-label text-sq-danger">Потребують дії · {actions.length}</h3>
          <div className="mt-1">
            {actions.map((claim) => (
              <ClaimRow
                key={claim.id}
                claim={claim}
                frame={null}
                choices={choicesOf(claim)}
                busy={review.busy.has(claim.id)}
                onChoose={review.chooseVariant}
                onCancel={review.cancel}
                large={large}
                bind={<BindProduct claim={claim} busy={review.busy.has(claim.id)} onChoose={review.chooseVariant} />}
              />
            ))}
          </div>
        </section>
      )}

      {open.length > 0 && (
        <section className="space-y-3" data-testid="review-buyers">
          <h3 className="sq-section-label px-1">Покупці · {open.length}</h3>
          {open.map((g) => (
            <BuyerCard key={g.key} group={g} busy={review.busy} onCancelMany={review.cancelMany} />
          ))}
        </section>
      )}

      {waits.length > 0 && (
        <section className="rounded-card bg-white p-4 shadow-card md:p-5" data-testid="review-waitlist">
          <h3 className="sq-section-label">Лист очікування</h3>
          <div className="mt-2 space-y-3">
            {waits.map((w) => (
              <div key={w.key}>
                <p className="text-[15px] font-semibold text-sq-heading">{w.title}</p>
                <ol className="mt-1 space-y-1">
                  {w.entries.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-x-2 text-[15px]">
                      <span className="tabular-nums text-sq-muted">#{c.waitlist_position ?? '—'}</span>
                      <span className="text-sq-text">{buyerName(c)}</span>
                      {c.quantity > 1 && <span className="text-sq-secondary">×{c.quantity}</span>}
                      <CancelLink busy={review.busy.has(c.id)} onCancel={() => review.cancel(c.id)} />
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
          <p className="mt-3 text-sm text-sq-secondary">
            Коли бронь знімають або вона згоряє, річ сама переходить першому в черзі.
          </p>
        </section>
      )}

      {closedOnly > 0 && (
        <button
          type="button"
          onClick={() => setShowClosed((v) => !v)}
          className="text-sm font-medium text-sq-secondary hover:text-sq-heading"
        >
          {showClosed ? 'Сховати' : 'Показати'} скасовані й згорілі ({closedOnly})
        </button>
      )}
      {showClosed && (
        <section className="rounded-card bg-white p-4 shadow-card md:p-5">
          {groups
            .filter((g) => !isOpenGroup(g))
            .map((g) => (
              <p key={g.key} className="py-1 text-[15px] text-sq-secondary">
                <b className="text-sq-heading">{g.name}</b> — {g.closed.map((c) => `${itemText(c)} (${claimStatusText(c)})`).join('; ')}
              </p>
            ))}
        </section>
      )}

      {open.length > 0 && broadcast && (
        <PrintSheet>
          <ReviewPrint title={broadcastTitle(broadcast)} groups={open} />
        </PrintSheet>
      )}
    </div>
  );
}

function CancelLink({ busy, onCancel }: { busy: boolean; onCancel: () => Promise<string | null> }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className="text-sm font-medium text-sq-secondary hover:text-sq-danger">
        Скасувати
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void onCancel().then((failed) => {
            setError(failed);
            if (!failed) setAsking(false);
          })
        }
        className="min-h-8 rounded-sq bg-sq-danger px-3 text-sm font-semibold text-white disabled:opacity-50"
      >
        Так, скасувати
      </button>
      <button type="button" onClick={() => setAsking(false)} className="text-sm font-medium text-sq-secondary">
        Ні
      </button>
      {error && <span className="text-sm text-sq-danger">{error}</span>}
    </span>
  );
}

function BuyerCard({
  group,
  busy,
  onCancelMany,
}: {
  group: BuyerGroup;
  busy: ReadonlySet<number>;
  onCancelMany: (ids: readonly number[]) => Promise<string | null>;
}) {
  const message = buyerMessage(group);
  const [copied, setCopied] = useState<'ok' | 'manual' | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const releasable = [...group.held.filter((c) => c.status === 'held'), ...group.queue].map((c) => c.id);
  const working = releasable.some((id) => busy.has(id));
  const holds = group.held.some((c) => c.status === 'held');

  async function copy() {
    if (!message) return;
    try {
      await navigator.clipboard.writeText(message);
      setCopied('ok');
      setTimeout(() => setCopied((c) => (c === 'ok' ? null : c)), 2000);
    } catch {
      // A webview without clipboard access: the text, selected, to copy by hand.
      setCopied('manual');
    }
  }

  return (
    <article className="rounded-card bg-white p-4 shadow-card md:p-5" data-testid="review-buyer">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h4 className="text-[17px] font-semibold text-sq-heading">{group.name}</h4>
        {group.heldCents > 0 && (
          <span className="text-[17px] font-semibold tabular-nums text-sq-heading" data-testid="review-buyer-sum">
            {money(group.heldCents)}
          </span>
        )}
        {group.holdUntil && (
          <span className="text-sm text-sq-secondary">тримаємо до {whenText(group.holdUntil)}</span>
        )}
        {group.action.length > 0 && <span className="text-sm font-medium text-sq-danger">дія {group.action.length}</span>}
      </div>

      <ul className="mt-2 space-y-1">
        {group.held.map((c) => (
          <li key={c.id} className="flex flex-wrap gap-x-2 text-[15px]">
            <span className="text-sq-text">{itemText(c)}</span>
            {claimCents(c) > 0 && <span className="tabular-nums text-sq-secondary">{money(claimCents(c))}</span>}
            <span className="text-sm font-medium text-sq-success-ink">{claimStatusText(c)}</span>
          </li>
        ))}
        {group.queue.map((c) => (
          <li key={c.id} className="flex flex-wrap gap-x-2 text-[15px]">
            <span className="text-sq-text">{itemText(c)}</span>
            <span className="text-sm text-sq-secondary">{claimStatusText(c)}</span>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {message && (
          <button
            type="button"
            onClick={() => void copy()}
            className="min-h-10 rounded-sq bg-sq-blue/10 px-3 text-sm font-semibold text-sq-blue hover:bg-sq-blue/15"
            data-testid="review-copy"
          >
            {copied === 'ok' ? 'Скопійовано' : 'Скопіювати повідомлення'}
          </button>
        )}
        {releasable.length > 0 &&
          (asking ? (
            <>
              <span className="text-sm text-sq-secondary">
                {holds ? `Зняти все з ${group.name}? Речі отримають наступні в черзі.` : `Прибрати ${group.name} з черги?`}
              </span>
              <button
                type="button"
                disabled={working}
                onClick={() =>
                  void onCancelMany(releasable).then((failed) => {
                    setError(failed);
                    setAsking(false);
                  })
                }
                className="min-h-10 rounded-sq bg-sq-danger px-3 text-sm font-semibold text-white disabled:opacity-50"
                data-testid="review-release"
              >
                Так, зняти
              </button>
              <button type="button" onClick={() => setAsking(false)} className="min-h-10 px-2 text-sm font-medium text-sq-secondary">
                Ні
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setAsking(true)}
              className="min-h-10 rounded-sq px-3 text-sm font-medium text-sq-secondary ring-1 ring-inset ring-sq-divider hover:text-sq-danger"
              data-testid="review-release-ask"
            >
              {holds ? 'Зняти бронь' : 'Прибрати з черги'}
            </button>
          ))}
      </div>
      {error && <p className="mt-2 text-sm text-sq-danger">{error}</p>}
      {copied === 'manual' && message && (
        <textarea
          readOnly
          value={message}
          rows={Math.min(10, message.split('\n').length + 1)}
          onFocus={(e) => e.currentTarget.select()}
          autoFocus
          className="mt-3 w-full rounded-sq bg-sq-sidebar p-3 text-[15px] text-sq-text outline-none"
          data-testid="review-message"
        />
      )}
    </article>
  );
}

/** The list on paper: what to set aside for whom — the goods leave the rail by it. */
function ReviewPrint({ title, groups }: { title: string; groups: BuyerGroup[] }) {
  const cell = { borderBottom: '1px solid #999', padding: '4pt 6pt', verticalAlign: 'top' as const, textAlign: 'left' as const };
  return (
    <div>
      <div style={{ fontSize: '14pt', fontWeight: 700 }}>Ефір {title}</div>
      <div style={{ marginBottom: '8pt' }}>{buyersWord(groups.length)}</div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th style={cell}>Покупець</th>
            <th style={cell}>Речі</th>
            <th style={{ ...cell, textAlign: 'right' }}>Сума</th>
            <th style={cell}>Тримаємо до</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.key}>
              <td style={cell}>{g.name}</td>
              <td style={cell}>
                {g.held.map((c) => (
                  <div key={c.id}>☐ {itemText(c)}</div>
                ))}
                {g.queue.map((c) => (
                  <div key={c.id} style={{ color: '#555' }}>
                    у черзі: {itemText(c)}
                  </div>
                ))}
              </td>
              <td style={{ ...cell, textAlign: 'right', whiteSpace: 'nowrap' }}>{g.heldCents > 0 ? money(g.heldCents) : ''}</td>
              <td style={cell}>{g.holdUntil ? whenText(g.holdUntil) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
