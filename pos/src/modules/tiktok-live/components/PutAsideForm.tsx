// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// One buyer's cart put aside (ЕФ10, TechDocs/POS_LIVE_DESK.md §21.3): who it is
// for, the tap, and what to send them. The same form serves the till's
// «Відкласти для покупця» and the desk's «Новий кошик» — one cart of the buyer
// either way (Е17).
//
// Who: a phone OR a nick (Е18), a name if the shop wants one; the till's chosen
// customer fills the phone. A cart the shop already keeps for that phone or nick
// is named at once, and the goods are ADDED to it. No phone — a yellow line: the
// shop can hardly write to the buyer again, and the cart page will ask them to
// subscribe to the shop's channels.
//
// The key of the write (`client_uuid`) is made when the form opens. No answer
// keeps it — for this form and for one opened again on the same cart and buyer
// (`asideKeys`) — so the next tap replays instead of holding twice; a definite
// refusal frees it.
//
// After the tap: what was held and until when, what was short with «У чергу»
// (Е23 — the queue only on the shop's word), and the buyer's link in the
// message, sent by Viber, Telegram, the share sheet or a copy — or the link
// alone, copied. Viber takes 200 characters, so its text is its own
// (`viberMessage`), the link always whole in it. «Надіслано» is stamped when
// the LINK leaves: a copy or a share that went through, or a tap that opens the
// messenger with the link in it.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { deskApi, deskError, deskStatus } from '../lib/deskApi';
import { usePosShell } from '../lib/hostPlatform';
import { money } from '../lib/deskWords';
import { buyerMessage, groupByBuyer, viberMessage } from '../lib/reviewWords';
import { asideScope, rememberUnanswered, settle, unansweredKey } from '../lib/asideKeys';
import {
  buyerFormError,
  cartPieces,
  foldHandle,
  knownCart,
  noPhoneWarning,
  normalizePhone,
  queueLine,
  shortText,
  telegramHref,
  thingsWord,
  untilText,
  viberHref,
  type BuyerForm,
} from '../lib/tillCart';
import type { LiveCardOffer, TillBuyerSpec, TillCartLine, TillCartResult, TillCartSummary } from '../types';

const NO_ANSWER =
  'Немає відповіді від сервера — товар міг відкластися. «Перевірити ще раз» не відкладе його вдруге.';

const STRAY_WRITE =
  'Попередній запит без відповіді міг відкласти товар за попередніми даними покупця — перевірте у «Кошиках» на пульті. Цей запит відкладе окремо.';

interface Props {
  lines: TillCartLine[];
  /** What the lines come to as the till shows them. */
  totalCents: number;
  /** The till's chosen customer: their phone and name, and their id. */
  customer?: { id: number; name: string; phone: string | null } | null;
  /** Shown above the form: what is put aside. */
  summary?: ReactNode;
  /** The goods were put aside — the till empties its cart when the pane closes. */
  onHeld?: (result: TillCartResult) => void;
  /** A write is on its way: the sheet must not close under it. */
  onBusy?: (busy: boolean) => void;
  /** Where the success pane's «Готово» leads. */
  onClose: () => void;
}

function specOf(form: BuyerForm, customerId: number | null): TillBuyerSpec {
  const spec: TillBuyerSpec = {};
  const phone = form.phone.trim() ? normalizePhone(form.phone) : null;
  const handle = foldHandle(form.handle);
  if (phone) spec.phone = phone;
  if (handle) spec.handle = handle;
  if (form.name.trim()) spec.name = form.name.trim();
  if (customerId != null && phone) spec.customer_id = customerId;
  return spec;
}

/** Did the request get no answer at all (a timeout, no network) — so it may have landed? */
function unanswered(error: unknown): boolean {
  const status = deskStatus(error);
  return status === null || status >= 500;
}

export function PutAsideForm({ lines, totalCents, customer, summary, onHeld, onBusy, onClose }: Props) {
  const [form, setForm] = useState<BuyerForm>({ phone: customer?.phone ?? '', handle: '', name: customer?.name ?? '' });
  const [carts, setCarts] = useState<TillCartSummary[] | null>(null);
  const [key, setKey] = useState<string>(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string; unknown: boolean; scope: string } | null>(null);
  const [result, setResult] = useState<TillCartResult | null>(null);
  // What the form's own key last went out for. A key that got no answer may
  // have held THAT buyer and THOSE lines; once the cashier corrects either, the
  // same key would only replay the first write, so the corrected one takes a
  // key of its own (the old one stays remembered for its own scope).
  const keyScopeRef = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    deskApi
      .carts()
      .then((list) => alive && setCarts(list))
      .catch(() => alive && setCarts([]));
    return () => {
      alive = false;
    };
  }, []);

  const spec = specOf(form, customer?.id ?? null);
  const scope = asideScope(spec, lines);
  const formError = buyerFormError(form);
  const warning = noPhoneWarning(form);
  const known = carts ? knownCart(carts, form) : null;
  // The write that got no answer was for another buyer or other lines: the
  // next tap is a new write, and the old one may have held goods meanwhile.
  const retry = failure?.unknown === true && failure.scope === scope;
  const strayWrite = failure?.unknown === true && failure.scope !== scope;

  async function send() {
    if (formError || busy) return;
    // A write of this very cart that got no answer goes again under its key.
    let useKey = unansweredKey(scope);
    if (!useKey) {
      useKey = keyScopeRef.current != null && keyScopeRef.current !== scope ? crypto.randomUUID() : key;
      if (useKey !== key) setKey(useKey);
    }
    keyScopeRef.current = scope;
    setBusy(true);
    onBusy?.(true);
    setFailure(null);
    try {
      const done = await deskApi.putAside({ client_uuid: useKey, buyer: spec, lines });
      settle(scope);
      setResult(done);
      onHeld?.(done);
    } catch (e) {
      if (unanswered(e)) {
        rememberUnanswered(scope, useKey);
        setFailure({ text: NO_ANSWER, unknown: true, scope });
      } else {
        settle(scope);
        keyScopeRef.current = null;
        setKey(crypto.randomUUID());
        setFailure({ text: deskError(e, 'Не вдалося відкласти.'), unknown: false, scope });
      }
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }

  if (result) return <AsideDone result={result} onClose={onClose} />;

  const field =
    'mt-1 h-11 w-full rounded-sq bg-sq-sidebar px-3 text-[15px] outline-none ring-1 ring-inset ring-transparent focus:bg-white focus:ring-sq-blue';
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      data-testid="aside-form"
    >
      {summary}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-[13px] font-semibold text-sq-secondary">Телефон</span>
          <input
            className={field}
            inputMode="tel"
            autoComplete="off"
            placeholder="067 123 45 67"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            data-testid="aside-phone"
          />
        </label>
        <label className="block">
          <span className="text-[13px] font-semibold text-sq-secondary">Нік у TikTok</span>
          <input
            className={field}
            autoComplete="off"
            autoCapitalize="none"
            placeholder="@mama_sofii"
            value={form.handle}
            onChange={(e) => setForm({ ...form, handle: e.target.value })}
            data-testid="aside-handle"
          />
        </label>
      </div>
      <label className="block">
        <span className="text-[13px] font-semibold text-sq-secondary">Ім’я (необов’язково)</span>
        <input
          className={field}
          autoComplete="off"
          value={form.name}
          maxLength={100}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          data-testid="aside-name"
        />
      </label>
      {known && (
        <p className="rounded-sq bg-sq-blue/10 px-3 py-2 text-sm text-sq-heading" data-testid="aside-known">
          <b>{known.buyer.name}</b> · у кошику вже {cartPieces(known)} {thingsWord(cartPieces(known))} на{' '}
          {money(known.total_cents)} — товар додасться до нього.
        </p>
      )}
      {warning && (
        <p className="rounded-sq bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="aside-no-phone">
          {warning}
        </p>
      )}
      {failure && (
        <p role="alert" className="rounded-sq bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="aside-error">
          {strayWrite ? STRAY_WRITE : failure.text}
        </p>
      )}
      <button
        type="submit"
        disabled={busy || formError != null}
        className="pos-btn-primary min-h-[52px] w-full rounded-xl text-[17px] tabular-nums disabled:opacity-50"
        data-testid="aside-submit"
      >
        {busy ? 'Відкладаю…' : retry ? 'Перевірити ще раз' : `Відкласти на ${money(totalCents)}`}
      </button>
      {formError && (form.phone.trim() || form.handle.trim()) && (
        <p className="text-sm text-sq-secondary" data-testid="aside-form-error">
          {formError}
        </p>
      )}
    </form>
  );
}

/** What happened, and the buyer's message. */
function AsideDone({ result: first, onClose }: { result: TillCartResult; onClose: () => void }) {
  const [result, setResult] = useState(first);
  const [cart, setCart] = useState<TillCartSummary | null>(null);
  const [queued, setQueued] = useState<string | null>(null);
  const [queueBusy, setQueueBusy] = useState(false);
  const queueKey = useRef(crypto.randomUUID());

  useEffect(() => {
    let alive = true;
    // The whole cart, not just this tap: the message lists everything held.
    deskApi
      .carts()
      .then((list) => alive && setCart(list.find((c) => c.buyer.id === result.buyer.id) ?? null))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [result]);

  const claims = cart?.claims ?? result.claims;
  const held = result.claims.filter((c) => c.status === 'held');
  const pieces = held.reduce((n, c) => n + c.quantity, 0);
  const cents = held.reduce((n, c) => n + (c.price_cents ?? c.variant?.price_cents ?? 0) * c.quantity, 0);
  const until = held.map((c) => c.expires_at).filter((t): t is string => !!t).sort()[0] ?? null;
  const toQueue = result.short.map(queueLine).filter((l): l is TillCartLine => l != null);

  async function queueRest() {
    setQueueBusy(true);
    setQueued(null);
    try {
      const done = await deskApi.putAside({
        client_uuid: queueKey.current,
        buyer: { buyer_id: result.buyer.id },
        lines: toQueue,
      });
      queueKey.current = crypto.randomUUID();
      const inQueue = done.claims.filter((c) => c.status === 'waitlist').reduce((n, c) => n + c.quantity, 0);
      setQueued(inQueue > 0 ? `У черзі ${inQueue} шт — напишемо покупцю, щойно звільниться.` : 'Черга повна — нікого не додано.');
      setResult({ ...result, short: done.short.length > 0 ? done.short : [] });
    } catch (e) {
      if (!unanswered(e)) queueKey.current = crypto.randomUUID();
      setQueued(deskError(e, 'Не вдалося поставити в чергу.'));
    } finally {
      setQueueBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="aside-done">
      <p className="text-[15px]">
        <b>{result.buyer.name}</b>: відкладено {pieces} {thingsWord(pieces)} на <b className="tabular-nums">{money(cents)}</b>
        {until ? ` ${untilText(until)}` : ''}.
      </p>
      {result.replay && (
        <p className="rounded-sq bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="aside-replay">
          Це вже було відкладено — удруге не відкладено.
        </p>
      )}
      {result.short.length > 0 && (
        <div className="rounded-sq bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="aside-short">
          <p className="font-semibold">Не все є на полиці:</p>
          <ul className="mt-1 list-disc pl-5">
            {result.short.map((s) => (
              <li key={s.variant_id}>{shortText(s)}</li>
            ))}
          </ul>
          {toQueue.length > 0 && (
            <button
              type="button"
              disabled={queueBusy}
              onClick={() => void queueRest()}
              className="mt-2 min-h-10 rounded-sq bg-white px-3 font-semibold text-amber-900 ring-1 ring-amber-300 disabled:opacity-50"
              data-testid="aside-queue"
            >
              {queueBusy ? 'Ставлю…' : 'У чергу'}
            </button>
          )}
        </div>
      )}
      {queued && (
        <p className="text-sm text-sq-secondary" data-testid="aside-queued">
          {queued}
        </p>
      )}
      <SendToBuyer
        buyerId={result.buyer.id}
        claims={claims}
        link={result.link?.url ?? null}
        linkError={result.link_error}
        card={result.card_payment ?? null}
      />
      <button type="button" className="pos-btn-primary min-h-[52px] w-full rounded-xl text-[17px]" onClick={onClose}>
        Готово
      </button>
    </div>
  );
}

/** Can this browser open the phone's share sheet? */
function canShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/** The buyer's message with their link, and the ways it leaves. Also used by «Кошики». */
export function SendToBuyer({
  buyerId,
  claims,
  link,
  linkError,
  reminder = false,
  card = null,
}: {
  buyerId: number;
  claims: TillCartResult['claims'];
  link: string | null;
  linkError?: string | null;
  reminder?: boolean;
  /** ЕФ10-Г: the cart offers card payment — the message says so. */
  card?: LiveCardOffer | null;
}) {
  const group = useMemo(() => groupByBuyer(claims).find((g) => g.buyerId === buyerId) ?? null, [claims, buyerId]);
  const words = { link, reminder, till: true, card };
  const text = group ? buyerMessage(group, Date.now(), words) : null;
  const viberText = group ? viberMessage(group, Date.now(), words) : null;
  const telegramText = group ? buyerMessage(group, Date.now(), { ...words, linkApart: true }) : null;
  // The desktop till's webview opens neither `viber://` nor a new window, and
  // the host's opener is allowed only its own sites: a chip there would open
  // nothing and still stamp the link «надіслано». The copy is what works there.
  const desktop = usePosShell() === 'cashier';
  const [done, setDone] = useState<string | null>(null);
  /** What the clipboard refused, shown to copy by hand: the message or the link. */
  const [manual, setManual] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** «Надіслано» — only when what left has the link in it (a queue alone has none). */
  function stamp(left: string) {
    if (!link || !left.includes(link)) return;
    deskApi.links([buyerId], true).catch((e) => setError(deskError(e, 'Не вдалося позначити надісланим.')));
  }

  const copied = (what: string) => (what === link ? 'Посилання скопійовано' : 'Повідомлення скопійовано');

  async function copy(what: string) {
    setManual(null);
    setDone(null);
    try {
      await navigator.clipboard.writeText(what);
      setDone(copied(what));
      stamp(what);
    } catch {
      setManual(what);
    }
  }

  async function share() {
    if (!text) return;
    setManual(null);
    setDone(null);
    try {
      await navigator.share({ text });
      setDone('Надіслано');
      stamp(text);
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') setManual(text);
    }
  }

  if (!text) {
    return linkError ? (
      <p className="text-sm text-sq-secondary" data-testid="aside-link-error">
        {linkError}
      </p>
    ) : null;
  }
  const chip = 'inline-flex min-h-10 items-center rounded-sq px-3 text-sm font-semibold';
  return (
    <div className="space-y-2" data-testid="aside-send">
      {linkError && (
        <p className="text-sm text-sq-secondary" data-testid="aside-link-error">
          {linkError}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {viberText && !desktop && (
          <a
            href={viberHref(viberText)}
            onClick={() => {
              setDone('Відкрито Viber');
              stamp(viberText);
            }}
            className={`${chip} bg-[#7360f2] text-white`}
            data-testid="aside-viber"
          >
            Надіслати у Viber
          </a>
        )}
        {link && !desktop && (
          <a
            href={telegramHref(link, telegramText ?? '')}
            target="_blank"
            rel="noreferrer"
            onClick={() => {
              setDone('Відкрито Telegram');
              stamp(link);
            }}
            className={`${chip} bg-sq-blue/10 text-sq-blue`}
            data-testid="aside-telegram"
          >
            Telegram
          </a>
        )}
        {canShare() && (
          <button type="button" onClick={() => void share()} className={`${chip} bg-sq-blue/10 text-sq-blue`}>
            Надіслати…
          </button>
        )}
        <button type="button" onClick={() => void copy(text)} className={`${chip} bg-sq-blue/10 text-sq-blue`} data-testid="aside-copy">
          Скопіювати повідомлення
        </button>
        {link && (
          <button
            type="button"
            onClick={() => void copy(link)}
            className={`${chip} bg-sq-blue/10 text-sq-blue`}
            data-testid="aside-copy-link"
          >
            Скопіювати посилання
          </button>
        )}
      </div>
      {desktop && (
        <p className="text-sm text-sq-secondary" data-testid="aside-desktop-hint">
          {link
            ? 'Скопіюйте повідомлення або лише посилання й вставте у Viber чи Telegram покупця.'
            : 'Скопіюйте повідомлення й вставте його у Viber чи Telegram покупця.'}
        </p>
      )}
      {done && <p className="text-sm text-sq-success-ink">{done}</p>}
      {error && <p className="text-sm text-sq-danger">{error}</p>}
      {manual && (
        <textarea
          key={manual}
          readOnly
          value={manual}
          onCopy={() => {
            setManual(null);
            setDone(copied(manual));
            stamp(manual);
          }}
          rows={Math.min(10, manual.split('\n').length + 1)}
          onFocus={(e) => e.currentTarget.select()}
          autoFocus
          className="w-full rounded-sq bg-sq-sidebar p-3 text-[15px] text-sq-text outline-none"
          data-testid="aside-message"
        />
      )}
    </div>
  );
}
