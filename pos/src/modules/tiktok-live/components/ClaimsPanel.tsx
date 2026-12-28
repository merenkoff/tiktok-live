// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// «Заявки» (ЕФ3, TechDocs/POS_LIVE_DESK.md §6.1): what the chat asked for,
// newest first — one colour and one action per row. A row the desk must act on
// (no size, not from the catalogue) carries its sizes as buttons; a hold or a
// queue place can be cancelled, which hands the goods to the next in the queue.

import { useEffect, useState, type ReactNode } from 'react';
import { SizeChips } from './SizeChips';
import { BuyerMarkPills, BuyerMarks, type MarkBuyer } from './BuyerMarks';
import {
  buyerName,
  choicesFor,
  claimStatusText,
  claimSubject,
  claimTone,
  noteText,
  filterClaims,
  type ClaimFilter,
  type ClaimTone,
} from '../lib/deskWords';
import type { LiveClaim, LiveFrame } from '../types';

/** Complete class strings — Tailwind reads them from the source as written. */
const DOT: Record<ClaimTone, string> = {
  held: 'bg-sq-success',
  // ЕФ9, Е13: a «лише після оплати» claim holds nothing — never the hold's green.
  soft: 'bg-sq-warning',
  queue: 'bg-sq-muted',
  action: 'bg-sq-danger',
  closed: 'bg-sq-empty ring-1 ring-sq-divider',
};
const STATUS: Record<ClaimTone, string> = {
  held: 'text-sq-success-ink',
  soft: 'text-sq-warning',
  queue: 'text-sq-secondary',
  action: 'text-sq-danger',
  closed: 'text-sq-muted',
};

const FILTERS: Array<{ id: ClaimFilter; label: string }> = [
  { id: 'all', label: 'Усі' },
  { id: 'action', label: 'Дія' },
  { id: 'held', label: 'Взято' },
  { id: 'queue', label: 'Черга' },
];

/** The sizes a claim may take: the frame of its own product (and code), read on demand. */
export type ChoicesOf = (claim: LiveClaim) => LiveFrame | null | undefined;

interface ClaimsPanelProps {
  claims: LiveClaim[];
  /** The product in the frame — where «+ до товару» sends a claim without one. */
  frame: LiveFrame | null;
  choicesOf: ChoicesOf;
  busy: ReadonlySet<number>;
  onChoose: (claimId: number, variantId: number) => Promise<string | null>;
  onCancel: (claimId: number) => Promise<string | null>;
  /** ЕФ8: «лише після оплати» / «заблокувати»; without it the row offers neither. */
  onMark?: MarkBuyer;
  emptyText: string;
  /** Held by the caller when it opens the list on a tab (the phone's «Ще N чекають на дію»). */
  filter?: ClaimFilter;
  onFilterChange?: (filter: ClaimFilter) => void;
}

export function ClaimsPanel({
  claims,
  frame,
  choicesOf,
  busy,
  onChoose,
  onCancel,
  onMark,
  emptyText,
  filter: heldFilter,
  onFilterChange,
}: ClaimsPanelProps) {
  const [ownFilter, setOwnFilter] = useState<ClaimFilter>('all');
  const filter = heldFilter ?? ownFilter;
  const setFilter = onFilterChange ?? setOwnFilter;
  const shown = filterClaims(claims, filter);
  const count = (f: ClaimFilter) => filterClaims(claims, f).length;

  return (
    <section className="flex min-h-0 flex-col rounded-card bg-white p-4 shadow-card md:p-5" data-testid="desk-claims">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sq-section-label">Заявки</h2>
        <div className="inline-flex rounded-sq bg-sq-sidebar p-0.5" role="tablist">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`h-8 rounded-[8px] px-3 text-sm font-medium ${
                filter === f.id ? 'bg-white text-sq-heading shadow-card' : 'text-sq-secondary'
              }`}
            >
              {f.label}
              <span className={`ml-1 tabular-nums ${f.id === 'action' && count('action') > 0 ? 'text-sq-danger' : 'text-sq-muted'}`}>
                {count(f.id)}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-auto" data-testid="claim-list">
        {shown.length === 0 ? (
          <p className="py-6 text-center text-[15px] text-sq-secondary">
            {claims.length === 0 ? emptyText : 'Тут порожньо.'}
          </p>
        ) : (
          shown.map((claim) => (
            <ClaimRow
              key={claim.id}
              claim={claim}
              frame={frame}
              choices={choicesOf(claim)}
              busy={busy.has(claim.id)}
              onChoose={onChoose}
              onCancel={onCancel}
              onMark={onMark}
            />
          ))
        )}
      </div>
    </section>
  );
}

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
}

/** One claim with its one action — in the list, and drawn large on the phone (ЕФ3-Б). */
export function ClaimRow({
  claim,
  frame,
  choices,
  busy,
  onChoose,
  onCancel,
  large = false,
  bind,
  onMark,
}: {
  claim: LiveClaim;
  frame: LiveFrame | null;
  choices: LiveFrame | null | undefined;
  busy: boolean;
  onChoose: ClaimsPanelProps['onChoose'];
  onCancel: ClaimsPanelProps['onCancel'];
  large?: boolean;
  /** The review's «Прив'язати до товару» (ЕФ4), in place of «+ до» the frame. */
  bind?: ReactNode;
  onMark?: MarkBuyer;
}) {
  const tone = claimTone(claim);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [assigning, setAssigning] = useState(false);

  // A row that changed (a frame, an answer) forgets the question it was asking.
  useEffect(() => {
    setConfirming(false);
    setAssigning(false);
    setError(null);
  }, [claim.status, claim.variant?.id]);

  async function run(work: () => Promise<string | null>) {
    setError(null);
    const failed = await work();
    if (failed) setError(failed);
  }

  const sizes = claim.status === 'needs_size' ? choicesFor(choices ?? null, claim) : [];
  const canCancel = claim.status === 'held' || claim.status === 'waitlist' || claim.status === 'needs_size' || claim.status === 'unmatched';
  const frameName = frame ? (frame.code ?? frame.product.name) : null;

  return (
    <div
      className={`${large ? 'py-4' : 'py-3'} shadow-[0_1px_0_rgb(var(--sq-divider-rgb))] last:shadow-none`}
      data-testid="claim-row"
      data-status={claim.status}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={`shrink-0 rounded-full ${large ? 'mt-2 h-3 w-3' : 'mt-1.5 h-2.5 w-2.5'} ${DOT[tone]}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={`font-semibold text-sq-heading ${large ? 'text-[19px]' : ''}`}>{buyerName(claim)}</span>
            <BuyerMarkPills buyer={claim.buyer} />
            <span className={`text-sq-text ${large ? 'text-[17px] font-medium' : 'text-[15px]'}`}>{claimSubject(claim)}</span>
            <span className={`font-medium ${large ? 'text-[15px]' : 'text-sm'} ${STATUS[tone]}`} data-testid="claim-status">
              {claimStatusText(claim)}
            </span>
            <span className="ml-auto text-xs tabular-nums text-sq-muted">{time(claim.created_at)}</span>
          </div>
          {claim.comment && (
            <p className={`mt-0.5 truncate text-sq-secondary ${large ? 'text-[15px]' : 'text-sm'}`} title={claim.comment}>
              «{claim.comment}»{claim.source === 'manual' && ' · вручну'}
              {claim.source === 'frame' && ' · на товар у кадрі'}
            </p>
          )}
          {noteText(claim) && <p className="mt-0.5 text-sm text-sq-warning">{noteText(claim)}</p>}

          {claim.status === 'needs_size' && (
            <div className={large ? 'mt-3' : 'mt-2'}>
              {choices === undefined ? (
                <p className="text-sm text-sq-muted">Читаю розміри…</p>
              ) : (
                <SizeChips
                  variants={sizes}
                  large={large}
                  disabled={busy}
                  onPick={(id) => void run(() => onChoose(claim.id, id))}
                />
              )}
            </div>
          )}

          {claim.status === 'unmatched' && (
            <div className="mt-2">
              {bind ? (
                bind
              ) : !frame ? (
                <p className="text-sm text-sq-muted">Покажіть товар у кадрі, щоб приписати заявку до нього.</p>
              ) : assigning ? (
                <SizeChips
                  variants={frame.variants}
                  large={large}
                  disabled={busy}
                  onPick={(id) => void run(() => onChoose(claim.id, id))}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAssigning(true)}
                  className={`inline-flex items-center rounded-sq bg-sq-blue/10 font-semibold text-sq-blue hover:bg-sq-blue/15 ${
                    large ? 'min-h-12 px-4 text-[17px]' : 'min-h-9 px-3 text-sm'
                  }`}
                >
                  + до {frameName}
                </button>
              )}
            </div>
          )}

          {canCancel && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {confirming ? (
                <>
                  <span className="text-sm text-sq-secondary">
                    {claim.status === 'held' ? 'Зняти бронь? Річ отримає наступний у черзі.' : 'Скасувати заявку?'}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void run(() => onCancel(claim.id))}
                    className={`rounded-sq bg-sq-danger font-semibold text-white disabled:opacity-50 ${
                      large ? 'min-h-11 px-4 text-[15px]' : 'min-h-8 px-3 text-sm'
                    }`}
                  >
                    Так, скасувати
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirming(false)}
                    className={`rounded-sq font-medium text-sq-secondary hover:bg-sq-sidebar ${
                      large ? 'min-h-11 px-4 text-[15px]' : 'min-h-8 px-3 text-sm'
                    }`}
                  >
                    Ні
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  className={`font-medium text-sq-secondary hover:text-sq-danger ${large ? 'min-h-11 text-[15px]' : 'text-sm'}`}
                >
                  Скасувати
                </button>
              )}
            </div>
          )}
          {/* A blocked buyer's rows are all closed — «Розблокувати» stays on them. */}
          {onMark && claim.buyer && (tone !== 'closed' || claim.buyer.blocked === true) && (
            <div className="mt-1">
              <BuyerMarks buyer={claim.buyer} onMark={onMark} large={large} />
            </div>
          )}
          {error && <p className="mt-1.5 text-sm text-sq-danger">{error}</p>}
        </div>
      </div>
    </div>
  );
}
