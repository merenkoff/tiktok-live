// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Розбір ефіру» (ЕФ4, TechDocs/POS_LIVE_DESK.md §6.3, Ф14): after «Стоп» the
// host turns from the camera to her buyers. First what still waits for her —
// a claim with no size, one not from the catalogue — each with its action; then
// every buyer with what they took, the sum, until when it is held and the
// message she sends them; then who queues for what.
//
// ЕФ5 (path (в)): where the storefront is on, the message carries the buyer's
// own link to their cart — delivery and payment there — and every buyer says
// where they stand: link not sent, sent, opened, ordered, paid. «Посилання всім»
// lays the buyers out as one short list to send down. The links are made as the
// review opens (no stamp), so a tap copies at once — a browser lets a page
// write to the clipboard or open the share sheet only straight from the tap.

import { useEffect, useMemo, useRef, useState } from 'react';
import { ClaimRow } from './ClaimsPanel';
import { BuyerMarkPills, BuyerMarks } from './BuyerMarks';
import { deskApi, deskError } from '../lib/deskApi';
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
  holdingClaims,
  isOpenGroup,
  itemText,
  linkState,
  waitlistGroups,
  whenText,
  type BuyerGroup,
  type LinkTone,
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
  const [allLinks, setAllLinks] = useState(false);
  const linksOn = review.desk?.links === true;
  const { giveLinks, links } = review;

  // Make the links of everyone who holds goods before anyone taps: the tap
  // then copies at once (no stamp here — «надіслано» is the tap's).
  const wanted = useMemo(
    () =>
      linksOn
        ? open
            .filter((g) => g.buyerId != null && holdingClaims(g).length > 0 && !links.has(g.buyerId))
            .map((g) => g.buyerId!)
            .join(',')
        : '',
    [linksOn, open, links]
  );
  const askedRef = useRef('');
  useEffect(() => {
    if (!wanted || wanted === askedRef.current) return;
    askedRef.current = wanted;
    void giveLinks(wanted.split(',').map(Number), false);
  }, [wanted, giveLinks]);
  const sendable = open.filter((g) => holdingClaims(g).length > 0);
  const sent = sendable.filter((g) => {
    const tone = linkState(g, review.desk?.buyers?.find((b) => b.id === g.buyerId), review.desk?.orders).tone;
    return tone !== 'none';
  }).length;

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
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1">
            <h3 className="sq-section-label">Покупці · {open.length}</h3>
            {linksOn && sendable.length > 0 && (
              <>
                <span className="text-sm text-sq-secondary" data-testid="review-links-count">
                  посилання надіслано {sent} з {sendable.length}
                </span>
                <button
                  type="button"
                  onClick={() => setAllLinks((v) => !v)}
                  aria-pressed={allLinks}
                  className={`ml-auto min-h-10 rounded-sq px-3 text-sm font-semibold ${
                    allLinks ? 'bg-sq-blue text-white' : 'bg-sq-blue/10 text-sq-blue hover:bg-sq-blue/15'
                  }`}
                  data-testid="review-links-all"
                >
                  {allLinks ? 'Усі картки' : 'Посилання всім'}
                </button>
              </>
            )}
          </div>
          {review.desk?.links === false && (
            <p className="px-1 text-sm text-sq-secondary" data-testid="review-links-off">
              Особисті посилання на кошик з’являться, коли в магазині увімкнено інтернет-магазин. Поки що повідомлення
              просить надіслати дані доставки.
            </p>
          )}
          {allLinks && linksOn ? (
            <div className="rounded-card bg-white px-4 py-1 shadow-card md:px-5" data-testid="review-links-list">
              {sendable.map((g) => (
                <LinkRow key={g.key} group={g} review={review} large={large} />
              ))}
              <p className="py-3 text-sm text-sq-secondary">
                Кожне посилання — особисте: людина бачить лише свої речі й оформлює доставку та оплату на сайті.
              </p>
            </div>
          ) : (
            open.map((g) => (
              <BuyerCard
                key={g.key}
                group={g}
                busy={review.busy}
                onCancelMany={review.cancelMany}
                review={review}
                large={large}
              />
            ))
          )}
        </section>
      )}

      {waits.length > 0 && (
        <section className="rounded-card bg-white p-4 shadow-card md:p-5" data-testid="review-waitlist">
          <h3 className="sq-section-label">Лист очікування</h3>
          <div className="mt-2 space-y-3">
            {waits.map((w) => (
              <div key={w.key}>
                <p className="text-[15px] font-semibold text-sq-heading">{w.title}</p>
                {w.variantId !== null && w.freeNow > 0 && (
                  <PromoteQueue free={w.freeNow} onPromote={() => review.promote(w.variantId!)} />
                )}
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
            Коли бронь знімають або вона згоряє, річ сама переходить першому в черзі. Якщо річ
            повернулась на полицю (прихід, повернення), натисніть «Віддати черзі».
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

/**
 * ЕФ9, Е8: the goods are back on the shelf and a queue waits for them — the
 * desk hands them on by one tap, never the server by itself.
 */
function PromoteQueue({ free, onPromote }: { free: number; onPromote: () => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="review-promote">
      <span className="text-sm text-sq-success-ink">На полиці знову є: {free} шт.</span>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void onPromote().then((failed) => {
            setBusy(false);
            setError(failed);
          });
        }}
        className="min-h-8 rounded-sq bg-sq-blue px-3 text-sm font-semibold text-white disabled:opacity-50"
      >
        Віддати черзі
      </button>
      {error && <span className="text-sm text-sq-danger">{error}</span>}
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

const TONE_CLASS: Record<LinkTone, string> = {
  none: 'text-sq-secondary',
  sent: 'text-sq-secondary',
  opened: 'text-sq-blue',
  ordered: 'font-semibold text-sq-blue',
  paid: 'font-semibold text-sq-success-ink',
};

/** Can this browser open the phone's share sheet (Viber, Telegram…)? */
function canShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/**
 * One buyer's message and how it leaves: copied, or the phone's share sheet.
 * The link is the one the review made in advance; if it is not there yet, the
 * tap asks for it first (and a browser may then refuse the clipboard — the
 * text is shown to copy by hand).
 *
 * «Надіслано» is stamped only once the text really left (§15): a copy or a
 * share that went through, or the host copying the shown text by hand — never
 * a link merely made, a share sheet closed, or a clipboard that refused.
 */
function useSend(group: BuyerGroup, review: Review) {
  const desk = review.desk;
  const linksOn = desk?.links === true && group.buyerId != null;
  const buyer = desk?.buyers?.find((b) => b.id === group.buyerId);
  const url = group.buyerId != null ? (review.links.get(group.buyerId)?.url ?? null) : null;
  const holding = holdingClaims(group).length > 0;
  const state =
    (linksOn && holding) || group.held.some((c) => c.online_order_id != null)
      ? linkState(group, buyer, desk?.orders)
      : null;
  const reminder = linksOn && holding && !!buyer?.link.given_at;
  const card = desk?.card_payment ?? null;
  const message = buyerMessage(group, Date.now(), { link: linksOn ? url : null, reminder, card });
  const [done, setDone] = useState<'copied' | 'shared' | null>(null);
  /** The text shown to copy by hand, and the link in it — not stamped yet. */
  const [manual, setManual] = useState<{ text: string; link: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** «Надіслано» for the link that left in the text. */
  function stamp(link: string | null) {
    if (!linksOn || !holding || !link) return;
    void review.giveLinks([group.buyerId!], true).then((a) => {
      if ('error' in a) setError(a.error);
    });
  }

  async function deliver(how: 'copy' | 'share') {
    setError(null);
    setManual(null);
    let link = linksOn ? url : null;
    if (linksOn && holding && !link) {
      // Not made yet (the review's own request has not answered): make it now,
      // without the stamp — the text has not left.
      const answer = await review.giveLinks([group.buyerId!], false);
      if ('error' in answer) setError(answer.error);
      else link = answer.links[0]?.url ?? null;
    }
    const text = buyerMessage(group, Date.now(), { link, reminder, card });
    if (!text) return;
    if (how === 'share') {
      try {
        await navigator.share({ text });
        setDone('shared');
        stamp(link);
      } catch (e) {
        // Closed by the host: nothing left. Refused by the browser: by hand.
        if ((e as { name?: string })?.name !== 'AbortError') setManual({ text, link });
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setDone('copied');
      stamp(link);
      setTimeout(() => setDone((d) => (d === 'copied' ? null : d)), 2000);
    } catch {
      // A webview without clipboard access: the text, selected, to copy by
      // hand — stamped when the host copies it (`copiedByHand`).
      setManual({ text, link });
    }
  }

  /** The host copied the shown text by hand: that is the sending, once. */
  function copiedByHand() {
    if (!manual?.link) return;
    stamp(manual.link);
    setManual({ ...manual, link: null });
  }

  return { message, state, reminder, done, manual: manual?.text ?? null, error, deliver, copiedByHand };
}

function SendButtons({ send, large }: { send: ReturnType<typeof useSend>; large: boolean }) {
  if (!send.message) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => void send.deliver('copy')}
        className="min-h-10 rounded-sq bg-sq-blue/10 px-3 text-sm font-semibold text-sq-blue hover:bg-sq-blue/15"
        data-testid="review-copy"
      >
        {send.done === 'copied' ? 'Скопійовано' : send.reminder ? 'Скопіювати нагадування' : 'Скопіювати повідомлення'}
      </button>
      {large && canShare() && (
        <button
          type="button"
          onClick={() => void send.deliver('share')}
          className="min-h-10 rounded-sq bg-sq-blue px-3 text-sm font-semibold text-white"
          data-testid="review-share"
        >
          {send.done === 'shared' ? 'Надіслано' : 'Надіслати…'}
        </button>
      )}
    </>
  );
}

function ManualText({ text, onCopy }: { text: string; onCopy?: () => void }) {
  return (
    <textarea
      readOnly
      value={text}
      onCopy={onCopy}
      rows={Math.min(10, text.split('\n').length + 1)}
      onFocus={(e) => e.currentTarget.select()}
      autoFocus
      className="mt-3 w-full rounded-sq bg-sq-sidebar p-3 text-[15px] text-sq-text outline-none"
      data-testid="review-message"
    />
  );
}

/** One line of «Посилання всім»: who, how much, where they stand, and the button. */
function LinkRow({ group, review, large }: { group: BuyerGroup; review: Review; large: boolean }) {
  const send = useSend(group, review);
  const holding = holdingClaims(group);
  const cents = holding.reduce((sum, c) => sum + claimCents(c), 0);
  return (
    <div className="border-b border-sq-divider py-3 last:border-b-0" data-testid="review-link-row">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 text-[15px] font-semibold text-sq-heading">{group.name}</span>
        {cents > 0 && <span className="text-[15px] tabular-nums text-sq-text">{money(cents)}</span>}
        {send.state && (
          <span className={`text-sm ${TONE_CLASS[send.state.tone]}`} data-testid="review-link-state">
            {send.state.text}
          </span>
        )}
        <span className="ml-auto flex flex-wrap gap-2">
          <SendButtons send={send} large={large} />
        </span>
      </div>
      {send.error && <p className="mt-1 text-sm text-sq-danger">{send.error}</p>}
      {send.manual && <ManualText text={send.manual} onCopy={send.copiedByHand} />}
    </div>
  );
}

function BuyerCard({
  group,
  busy,
  onCancelMany,
  review,
  large,
}: {
  group: BuyerGroup;
  busy: ReadonlySet<number>;
  onCancelMany: (ids: readonly number[]) => Promise<string | null>;
  review: Review;
  large: boolean;
}) {
  const send = useSend(group, review);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const releasable = [...group.held.filter((c) => c.status === 'held'), ...group.queue].map((c) => c.id);
  const working = releasable.some((id) => busy.has(id));
  const holds = group.held.some((c) => c.status === 'held');
  const buyer = [...group.held, ...group.queue, ...group.action, ...group.closed].find((c) => c.buyer)?.buyer ?? null;
  // ЕФ8: marks move holds — the review is read again.
  const mark = async (buyerId: number, marks: { first_paid?: boolean; blocked?: boolean }) => {
    try {
      await deskApi.marks(buyerId, marks);
      review.reload();
      return null;
    } catch (e) {
      return deskError(e);
    }
  };

  return (
    <article className="rounded-card bg-white p-4 shadow-card md:p-5" data-testid="review-buyer">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h4 className="text-[17px] font-semibold text-sq-heading">{group.name}</h4>
        <BuyerMarkPills buyer={buyer} />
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
      {send.state && (
        <p className={`mt-1 text-sm ${TONE_CLASS[send.state.tone]}`} data-testid="review-link-state">
          {send.state.text}
        </p>
      )}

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
        <SendButtons send={send} large={large} />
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
      {(error || send.error) && <p className="mt-2 text-sm text-sq-danger">{error ?? send.error}</p>}
      {send.manual && <ManualText text={send.manual} onCopy={send.copiedByHand} />}
      {buyer && (
        <div className="mt-2">
          <BuyerMarks buyer={buyer} onMark={mark} large={large} />
        </div>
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
