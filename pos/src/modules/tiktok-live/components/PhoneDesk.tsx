// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The broadcast desk on a phone (ЕФ3-Б, TechDocs/POS_LIVE_DESK.md §6.1, П4):
// one column for one hand — what is in the frame with its sizes, then the
// three newest claims drawn large, each with its one action. The whole list
// and the chat are a tap away, not on screen: a phone has room for what the
// host answers in the next ten seconds, and nothing else. «Зупинити ефір» is
// at the very bottom and asks first — a thumb that ends the broadcast by
// mistake starts the clock on every hold.

import { useState, type ReactNode } from 'react';
import { ClaimRow, ClaimsPanel, type ChoicesOf } from './ClaimsPanel';
import type { MarkBuyer } from './BuyerMarks';
import { ChatPanel } from './ChatPanel';
import { latestClaims, type ClaimFilter } from '../lib/deskWords';
import type { LiveBuyerRef, LiveClaim, LiveFrame, SessionLog } from '../types';

type Open = 'claims' | 'chat' | null;

interface PhoneDeskProps {
  /** «● В ефірі 00:42», the totals and the sound switch — one line kept on top. */
  bar: ReactNode;
  /** The account, the connection and what went wrong. */
  status: ReactNode;
  /** «Пульт · Підготовка · Розбір» (ЕФ4). */
  tabs?: ReactNode;
  frame: ReactNode;
  isActive: boolean;
  start: ReactNode;
  isStopping: boolean;
  onStop: () => void;
  /** «броні триматимуться ще 2 год» — said before the broadcast ends. */
  holdText: string;
  claims: LiveClaim[];
  frameData: LiveFrame | null;
  choicesOf: ChoicesOf;
  busy: ReadonlySet<number>;
  onChoose: (claimId: number, variantId: number) => Promise<string | null>;
  onCancel: (claimId: number) => Promise<string | null>;
  onMark?: MarkBuyer;
  onAdd: (buyer: LiveBuyerRef, variantId: number, comment?: string) => Promise<string | null>;
  logs: SessionLog[];
  emptyText: string;
}

export function PhoneDesk(props: PhoneDeskProps) {
  const [open, setOpen] = useState<Open>(null);
  const [filter, setFilter] = useState<ClaimFilter>('all');
  const { shown, moreAction } = latestClaims(props.claims);
  const comments = props.logs.filter((l) => l.log_type === 'tiktok_comment' && l.message.startsWith('🎬')).length;

  function toggle(next: Exclude<Open, null>, withFilter?: ClaimFilter) {
    if (withFilter) {
      setFilter(withFilter);
      setOpen('claims');
      return;
    }
    setOpen(open === next ? null : next);
  }

  return (
    <div className="flex-1 min-h-0 overflow-auto bg-sq-bg text-sq-text" data-testid="live-desk" data-layout="phone">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-1.5 bg-sq-bg px-4 py-2.5 shadow-[0_1px_0_rgb(var(--sq-divider-rgb))]">
        {props.bar}
      </div>

      <div className="animate-fade-up space-y-4 px-4 pb-8 pt-3">
        {props.tabs}
        {!props.isActive && props.start}
        {props.status}
        {props.frame}

        <section className="rounded-card bg-white px-4 pb-1 pt-4 shadow-card" data-testid="desk-recent">
          <h2 className="sq-section-label">Останні заявки</h2>
          {shown.length === 0 ? (
            <p className="py-5 text-center text-[15px] text-sq-secondary">{props.emptyText}</p>
          ) : (
            <div className="mt-1">
              {shown.map((claim) => (
                <ClaimRow
                  key={claim.id}
                  claim={claim}
                  frame={props.frameData}
                  choices={props.choicesOf(claim)}
                  busy={props.busy.has(claim.id)}
                  onChoose={props.onChoose}
                  onCancel={props.onCancel}
                  onMark={props.onMark}
                  large
                />
              ))}
            </div>
          )}
          {moreAction > 0 && (
            <button
              type="button"
              onClick={() => toggle('claims', 'action')}
              className="mb-3 mt-1 flex min-h-12 w-full items-center justify-center rounded-sq bg-sq-danger/10 px-4 text-[15px] font-semibold text-sq-danger"
              data-testid="desk-more-action"
            >
              Ще {moreAction} {moreAction === 1 ? 'чекає' : 'чекають'} на дію
            </button>
          )}
        </section>

        <div className="grid grid-cols-2 gap-2">
          <ToggleButton active={open === 'claims'} onClick={() => toggle('claims')} testId="desk-open-claims">
            Усі заявки <span className="tabular-nums text-sq-muted">{props.claims.length}</span>
          </ToggleButton>
          <ToggleButton active={open === 'chat'} onClick={() => toggle('chat')} testId="desk-open-chat">
            Весь чат <span className="tabular-nums text-sq-muted">{comments}</span>
          </ToggleButton>
        </div>

        {open === 'claims' && (
          <ClaimsPanel
            claims={props.claims}
            frame={props.frameData}
            choicesOf={props.choicesOf}
            busy={props.busy}
            onChoose={props.onChoose}
            onCancel={props.onCancel}
            onMark={props.onMark}
            emptyText={props.emptyText}
            filter={filter}
            onFilterChange={setFilter}
          />
        )}
        {open === 'chat' && <ChatPanel logs={props.logs} frame={props.frameData} onAdd={props.onAdd} />}

        {props.isActive && <StopButton isStopping={props.isStopping} onStop={props.onStop} holdText={props.holdText} />}
      </div>
    </div>
  );
}

function ToggleButton({
  active,
  onClick,
  testId,
  children,
}: {
  active: boolean;
  onClick: () => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={active}
      data-testid={testId}
      className={`flex min-h-12 items-center justify-center gap-1.5 rounded-sq px-3 text-[15px] font-semibold ring-1 ring-inset ${
        active ? 'bg-sq-blue text-white ring-sq-blue' : 'bg-white text-sq-heading ring-sq-divider'
      }`}
    >
      {children}
    </button>
  );
}

/** «Зупинити ефір» that asks first: on a phone a stray thumb must not end the broadcast. */
function StopButton({ isStopping, onStop, holdText }: { isStopping: boolean; onStop: () => void; holdText: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        data-testid="session-stop-ask"
        className="flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-xl bg-white text-[17px] font-semibold text-red-600 ring-1 ring-sq-divider"
      >
        <span aria-hidden className="h-3 w-3 rounded-[3px] bg-current" />
        Зупинити ефір
      </button>
    );
  }
  return (
    <div className="rounded-card bg-white p-4 shadow-card">
      <p className="text-[15px] text-sq-text">
        Зупинити ефір? Нові заявки з чату не прийматимуться, а взяті речі триматимуться ще {holdText}.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setAsking(false)}
          className="min-h-12 rounded-sq bg-sq-sidebar text-[15px] font-semibold text-sq-heading"
        >
          Ні, ще ведемо
        </button>
        <button
          type="button"
          disabled={isStopping}
          onClick={onStop}
          data-testid="session-stop"
          className="min-h-12 rounded-sq bg-sq-danger text-[15px] font-semibold text-white disabled:opacity-50"
        >
          {isStopping ? 'Зупиняємо…' : 'Так, зупинити'}
        </button>
      </div>
    </div>
  );
}
