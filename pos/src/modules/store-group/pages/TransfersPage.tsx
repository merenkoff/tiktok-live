// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Переміщення» — `/admin/stores/transfers` (TechDocs/POS_STORE_GROUPS.md, СК6).
// Goods that physically leave this store for another of the owner's stores:
// one step, one transaction (Д14) — here a «ПМ» document takes them off the
// shelf, there one puts them on it, at this store's purchase price (Д16).
//
// Three parts on one page: the new transfer (where to, the goods found by name,
// a quantity each, a note); the preview — the server's apply rolled back, so it
// is exactly what the button will do — where a line the receiver has nothing
// for waits for the owner's word: link it to goods that are there, or make a
// copy of the card (only between stores of one type of business, Д20); and the
// last transfers both ways, each with «Скасувати», which undoes both halves.
//
// A transfer's key (`client_uuid`) is kept for the same request after no
// answer, so pressing «Перемістити» again finds the transfer the first press
// made instead of making a second one; a changed request is a new key.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { isNetworkError } from '@pos/platform';
import { PageHeader, Repeat, SectionHead, Segmented } from '@pos/platform/ui';
import { countUnit, stockText } from '@host/modules/stock/lib/stockUnits';
import {
  applyTransfer,
  fetchReceiverGoods,
  fetchTransfer,
  fetchTransferGoods,
  fetchTransfers,
  previewTransfer,
  reverseTransfer,
  type ReceiverGoodsRow,
  type TransferGoodsRow,
  type TransferLineResult,
  type TransferLinks,
  type TransferPreview,
  type TransferStore,
  type TransferSummary,
  type TransferView,
} from '../lib/transferApi';
import {
  STATUS_WORDS,
  bodyKey,
  canApply,
  costText,
  countsText,
  directionText,
  draftBody,
  draftHint,
  draftLineOf,
  draftQuantity,
  goodsName,
  linesText,
  matchText,
  reverseQuestion,
  reversedText,
  suggestText,
  thereText,
  type DraftLine,
} from '../lib/transferWords';
import { newUuid } from '../lib/uuid';

const PRIMARY = 'pos-btn-primary h-10 px-4 rounded-[10px] text-[15px] disabled:opacity-50';
const LINK = 'text-[14px] font-semibold text-sq-blue hover:underline disabled:opacity-50';
const INPUT = 'h-9 rounded-[10px] bg-sq-empty px-3 text-[15px] border-0';

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;
const dataOf = (err: unknown): Record<string, unknown> | undefined =>
  (err as { response?: { data?: Record<string, unknown> } })?.response?.data;

/** No answer at all — the request may or may not have reached the server. */
function noAnswer(err: unknown): boolean {
  if (isNetworkError(err) || (!!err && typeof err === 'object' && !(err as { response?: unknown }).response)) return true;
  // A 5xx is no judgement of the transfer either (a gateway's 502/504 may
  // come after the server already made it): the key is kept for it too.
  return (statusOf(err) ?? 0) >= 500;
}

const OWNER_ONLY = 'Переміщувати товар може лише власник кількох магазинів — і лише там, де це підключено.';

function errorText(err: unknown): string {
  if (isNetworkError(err)) return 'Немає зв’язку з сервером — спробуйте ще раз.';
  const text = dataOf(err)?.error;
  if (statusOf(err) === 404 && text === 'Not found') return OWNER_ONLY;
  if (typeof text === 'string' && text.trim()) return text;
  return 'Не вдалося. Спробуйте ще раз.';
}

const STATUS_TONE: Record<TransferLineResult['status'], string> = {
  ok: 'bg-sq-success/10 text-sq-success',
  choose: 'bg-sq-blue/10 text-sq-blue',
  refuse: 'bg-sq-danger/10 text-sq-danger',
};

const documentHref = (id: number) => `/admin/stock/documents/${id}`;

export function TransfersPage() {
  const [params, setParams] = useSearchParams();
  const [stores, setStores] = useState<TransferStore[] | null>(null);
  const [items, setItems] = useState<TransferSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [lines, setLines] = useState<DraftLine[]>([]);
  const [links, setLinks] = useState<TransferLinks>({});
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [done, setDone] = useState<(TransferView & { replay: boolean }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<number | null>(null);
  /** The key of the last request that got no answer, and the body it was for. */
  const keyRef = useRef<{ body: string; uuid: string } | null>(null);
  /**
   * Bumped by every change of what would be sent: a preview that was asked
   * for before the change is dropped when it answers, or «Що станеться» would
   * show one transfer while the button sends another.
   */
  const draftSeq = useRef(0);
  /** Set at once, not on the next render: two clicks in one tick are one move. */
  const moving = useRef(false);
  /** Bumped after a move or a reversal: the goods list reads the shelf again. */
  const [shelfEpoch, setShelfEpoch] = useState(0);

  const toId = Number(params.get('to')) || null;
  const to = (stores ?? []).find((s) => s.id === toId) ?? null;

  const reload = useCallback(async () => {
    const answer = await fetchTransfers();
    setStores(answer.stores);
    setItems(answer.items);
    setTotal(answer.total);
  }, []);

  useEffect(() => {
    // A 404 on the list is the gate itself: no module, or not the group's owner (Д15).
    reload().catch((err) => setError(statusOf(err) === 404 ? OWNER_ONLY : errorText(err)));
  }, [reload]);

  // One receiver at a time: the only one there is, or the one in the address.
  useEffect(() => {
    if (!stores) return;
    if (!to && stores.length === 1) setParams({ to: String(stores[0].id) }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stores]);

  // Another receiver: what each line becomes there is another question.
  useEffect(() => {
    draftSeq.current += 1;
    setLinks({});
    setPreview(null);
    setPicking(null);
  }, [to?.id]);

  function changed() {
    draftSeq.current += 1;
    setPreview(null);
    setDone(null);
  }

  function addLine(row: TransferGoodsRow) {
    if (lines.some((l) => l.variant_id === row.variant_id)) return;
    setLines((was) => [...was, draftLineOf(row)]);
    changed();
  }

  function typeLine(variantId: number, typed: string) {
    setLines((was) => was.map((l) => (l.variant_id === variantId ? { ...l, typed } : l)));
    changed();
  }

  function removeLine(variantId: number) {
    setLines((was) => was.filter((l) => l.variant_id !== variantId));
    const next = { ...links };
    delete next[variantId];
    setLinks(next);
    changed();
  }

  const body = to ? draftBody(to.id, lines, links, note) : null;

  async function look(nextLinks: TransferLinks = links) {
    if (!to || busy) return;
    const request = draftBody(to.id, lines, nextLinks, note);
    if (!request) return;
    const mine = ++draftSeq.current;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const answer = await previewTransfer(request);
      if (mine === draftSeq.current) setPreview(answer);
    } catch (err) {
      if (mine === draftSeq.current) {
        setPreview(null);
        setError(errorText(err));
      }
    } finally {
      setBusy(false);
    }
  }

  function link(variantId: number, target: number | 'new' | null) {
    const next = { ...links };
    if (target === null) delete next[variantId];
    else next[variantId] = target;
    setLinks(next);
    setPicking(null);
    void look(next);
  }

  async function move() {
    if (!body || busy || moving.current) return;
    moving.current = true;
    const fingerprint = bodyKey(body);
    if (keyRef.current?.body !== fingerprint) keyRef.current = { body: fingerprint, uuid: newUuid() };
    // What the form held when the button was pressed: an answer about it is
    // not shown over a form the owner has changed since.
    const sent = draftSeq.current;
    setBusy(true);
    setError(null);
    try {
      const answer = await applyTransfer(body, keyRef.current.uuid);
      keyRef.current = null;
      setDone(answer);
      setLines([]);
      setLinks({});
      setNote('');
      setPreview(null);
      draftSeq.current += 1;
      setShelfEpoch((n) => n + 1);
      await reload().catch(() => undefined);
    } catch (err) {
      if (noAnswer(err)) {
        // The key stays: the same press again finds the transfer if it was made.
        // A 5xx may carry the server's own sentence: it is said, with the same advice.
        const said = statusOf(err) ? dataOf(err)?.error : null;
        setError(
          typeof said === 'string' && said.trim()
            ? `${said.trim()} Перш ніж переміщувати знову, перевірте «Останні переміщення» нижче.`
            : 'Відповіді немає — перевірте «Останні переміщення» нижче, перш ніж переміщувати знову.'
        );
        setShelfEpoch((n) => n + 1);
        await reload().catch(() => undefined);
      } else {
        keyRef.current = null;
        const data = dataOf(err);
        if (data?.code === 'transfer_refused' && Array.isArray(data.lines) && preview && sent === draftSeq.current) {
          setPreview({ ...preview, lines: data.lines as TransferLineResult[], counts: data.counts as TransferPreview['counts'] });
        }
        setError(errorText(err));
      }
    } finally {
      moving.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-7 max-w-4xl text-sq-text" data-testid="transfers-page">
      <PageHeader
        title="Переміщення"
        glyph={Repeat}
        subtitle="Товар, що їде з цього магазину в інший ваш: тут списується, там приходить — одним кроком, за закупівельною ціною. Скасувати можна з будь-якого боку, поки товар там є."
      />

      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}

      {stores && stores.length === 0 && (
        <p className="text-[15px] text-sq-secondary" data-testid="transfers-no-store">
          Немає іншого магазину, куди можна перемістити товар.
        </p>
      )}

      {done && <Done transfer={done} />}

      {stores && stores.length > 0 && (
        <section aria-label="Нове переміщення" className="space-y-3">
          <SectionHead title="Нове переміщення" />
          {stores.length > 1 && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[15px] text-sq-secondary">Куди</span>
              <Segmented
                value={to ? String(to.id) : ''}
                ariaLabel="Куди"
                options={stores.map((s) => ({ value: String(s.id), label: s.name }))}
                onChange={(value) => setParams({ to: value })}
              />
            </div>
          )}
          {to ? (
            <>
              <GoodsSearch to={to} chosen={lines} epoch={shelfEpoch} onAdd={addLine} />
              {lines.length > 0 && (
                <ul data-testid="transfer-draft">
                  {lines.map((line) => (
                    <DraftRow key={line.variant_id} line={line} onType={typeLine} onRemove={removeLine} />
                  ))}
                </ul>
              )}
              {lines.length > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    aria-label="Примітка"
                    placeholder="Примітка (необов’язково)"
                    maxLength={500}
                    value={note}
                    onChange={(e) => {
                      setNote(e.target.value);
                      changed();
                    }}
                    className={`${INPUT} min-w-[14rem] flex-1`}
                  />
                  <button
                    type="button"
                    disabled={!body || busy}
                    onClick={() => void look()}
                    className={PRIMARY}
                    data-testid="transfer-preview"
                  >
                    Переглянути
                  </button>
                </div>
              )}
            </>
          ) : (
            stores.length > 1 && <p className="text-[15px] text-sq-secondary">Оберіть, куди переміщуєте.</p>
          )}
        </section>
      )}

      {preview && to && (
        <section aria-label="Що станеться" className="space-y-3" data-testid="transfer-result">
          <SectionHead title="Що станеться" />
          <p className="text-[15px] font-semibold" data-testid="transfer-counts">
            {countsText(preview.counts)}
          </p>
          <p className="text-[14px] text-sq-secondary">{costText(preview.cost_cents, preview.unpriced_lines, preview.lines.length)}</p>
          <ul>
            {preview.lines.map((line) => (
              <PreviewRow
                key={line.variant_id}
                line={line}
                to={to}
                sameVertical={preview.same_vertical}
                chosen={links[line.variant_id]}
                busy={busy}
                picking={picking === line.variant_id}
                onPick={(open) => setPicking(open ? line.variant_id : null)}
                onLink={link}
                onRemove={removeLine}
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy || !canApply(preview.counts)}
              onClick={() => void move()}
              className={PRIMARY}
              data-testid="transfer-apply"
            >
              {busy ? 'Переміщуємо…' : `Перемістити в «${to.name}»`}
            </button>
            {!canApply(preview.counts) && (
              <span className="text-[13px] text-sq-muted">Спершу вирішіть кожен рядок вище — або приберіть його.</span>
            )}
          </div>
        </section>
      )}

      {stores && (
        <History
          items={items}
          total={total}
          onMore={async () => {
            const answer = await fetchTransfers(items.length);
            setItems((was) => [...was, ...answer.items.filter((t) => !was.some((w) => w.id === t.id))]);
            setTotal(answer.total);
          }}
          onReversed={(t) => {
            setItems((was) => was.map((w) => (w.id === t.id ? t : w)));
            // «Переміщено» is no longer true of a transfer that was just undone.
            setDone((was) => (was && was.id === t.id ? null : was));
            // The goods are back on a shelf: what «є» says, and what a preview said, is old.
            draftSeq.current += 1;
            setPreview(null);
            setShelfEpoch((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

/** The sender's goods by name, with what each already is in the receiver. */
function GoodsSearch({
  to,
  chosen,
  epoch,
  onAdd,
}: {
  to: TransferStore;
  chosen: readonly DraftLine[];
  /** Changes when the shelf did (a move, a reversal): the list is read again. */
  epoch: number;
  onAdd: (row: TransferGoodsRow) => void;
}) {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<TransferGoodsRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const seq = useRef(0);

  // Another receiver: the rows say what each is in the OLD one — not shown under the new name.
  useEffect(() => {
    setRows(null);
    setMore(false);
  }, [to.id]);

  useEffect(() => {
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      fetchTransferGoods(to.id, query)
        .then((answer) => {
          if (mine !== seq.current) return;
          setRows(answer.items);
          setMore(answer.more === true);
          setFailed(null);
        })
        .catch((err) => {
          if (mine === seq.current) setFailed(errorText(err));
        });
    }, query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [to.id, query, epoch]);

  const taken = useMemo(() => new Set(chosen.map((l) => l.variant_id)), [chosen]);

  return (
    <div className="space-y-2">
      <input
        type="search"
        aria-label="Пошук товару"
        placeholder="Назва, артикул чи штрихкод"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className={`${INPUT} w-full`}
      />
      {failed && <p className="text-[14px] text-sq-danger">{failed}</p>}
      {rows && (
        <ul className="max-h-72 overflow-y-auto" data-testid="transfer-goods">
          {rows.length === 0 && <li className="py-2 text-[15px] text-sq-muted">Нічого не знайдено.</li>}
          {rows.map((row) => {
            const added = taken.has(row.variant_id);
            const empty = row.on_hand <= 0;
            return (
              <li key={row.variant_id} className="py-2 flex items-center gap-3 shadow-[0_1px_0_#E6E8EC]" data-testid={`goods-${row.variant_id}`}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{goodsName(row)}</span>
                  <span className="block text-[13px] text-sq-secondary">
                    є {stockText(Math.max(row.on_hand, 0), row)} · {thereText(row.target, to.name)}
                  </span>
                </span>
                <button type="button" className={LINK} disabled={added || empty} onClick={() => onAdd(row)}>
                  {added ? 'Додано' : empty ? 'Немає' : 'Додати'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {rows && more && (
        <p className="text-[13px] text-sq-muted" data-testid="transfer-goods-more">
          Показано перші {rows.length} — уточніть пошук, щоб знайти інші.
        </p>
      )}
    </div>
  );
}

function DraftRow({
  line,
  onType,
  onRemove,
}: {
  line: DraftLine;
  onType: (variantId: number, typed: string) => void;
  onRemove: (variantId: number) => void;
}) {
  const { base, problem } = draftQuantity(line);
  const hint = draftHint(line, base);
  return (
    <li className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1 shadow-[0_1px_0_#E6E8EC]" data-testid={`draft-${line.variant_id}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{goodsName(line)}</span>
        <span className="block text-[13px] text-sq-secondary">є {stockText(Math.max(line.on_hand, 0), line)}</span>
      </span>
      <label className="inline-flex items-center gap-2">
        <input
          type="text"
          inputMode="decimal"
          aria-label={`Скільки: ${goodsName(line)}`}
          value={line.typed}
          onChange={(e) => onType(line.variant_id, e.target.value)}
          className={`${INPUT} w-24 text-right`}
        />
        <span className="text-[15px] text-sq-secondary">{countUnit(line)}</span>
      </label>
      <button type="button" className={LINK} onClick={() => onRemove(line.variant_id)}>
        Прибрати
      </button>
      {(problem || hint) && (
        <span className={`w-full text-[13px] ${problem ? 'text-sq-danger' : 'text-sq-muted'}`}>{problem ?? hint}</span>
      )}
    </li>
  );
}

function PreviewRow({
  line,
  to,
  sameVertical,
  chosen,
  busy,
  picking,
  onPick,
  onLink,
  onRemove,
}: {
  line: TransferLineResult;
  to: TransferStore;
  sameVertical: boolean;
  chosen: number | 'new' | undefined;
  busy: boolean;
  picking: boolean;
  onPick: (open: boolean) => void;
  onLink: (variantId: number, target: number | 'new' | null) => void;
  onRemove: (variantId: number) => void;
}) {
  const match = matchText(line, to.name);
  const waits = line.status === 'choose';
  return (
    <li className="py-3 shadow-[0_1px_0_#E6E8EC]" data-testid={`transfer-line-${line.variant_id}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={`h-[22px] px-2 rounded-md text-xs font-semibold inline-flex items-center ${STATUS_TONE[line.status]}`}>
          {STATUS_WORDS[line.status]}
        </span>
        <span className="min-w-0 flex-1 text-base font-semibold truncate">{goodsName(line)}</span>
        <span className="text-[15px] tabular-nums">{stockText(line.quantity, line)}</span>
      </div>
      {match && <p className="mt-0.5 text-[14px] text-sq-secondary">{match}</p>}
      {line.reason && <p className={`mt-0.5 text-[14px] ${waits ? 'text-sq-secondary' : 'text-sq-danger'}`}>{line.reason}</p>}
      {line.notes.length > 0 && (
        <ul className="mt-1 text-[13px] text-sq-muted">
          {line.notes.map((n, index) => (
            <li key={index}>{n}</li>
          ))}
        </ul>
      )}
      {waits && line.suggested && <p className="mt-0.5 text-[14px]">{suggestText(line.suggested)}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        {waits && line.suggested && (
          <button type="button" className={LINK} disabled={busy} onClick={() => onLink(line.variant_id, line.suggested!.variant_id)}>
            Зв’язати з «{goodsName(line.suggested)}»
          </button>
        )}
        {/* A line the map sends somewhere may be sent elsewhere too: the choice becomes the map. */}
        {(waits || line.status === 'ok' || chosen !== undefined) && (
          <button type="button" className={LINK} disabled={busy} onClick={() => onPick(!picking)}>
            {waits ? 'Обрати інший…' : 'Обрати інший товар…'}
          </button>
        )}
        {waits && sameVertical && (
          <button type="button" className={LINK} disabled={busy} onClick={() => onLink(line.variant_id, 'new')}>
            Створити копію
          </button>
        )}
        {chosen !== undefined && (
          <button type="button" className={LINK} disabled={busy} onClick={() => onLink(line.variant_id, null)}>
            Скасувати вибір
          </button>
        )}
        {line.status === 'refuse' && (
          <button type="button" className={LINK} disabled={busy} onClick={() => onRemove(line.variant_id)}>
            Прибрати з переміщення
          </button>
        )}
      </div>
      {waits && !sameVertical && (
        <p className="mt-0.5 text-[13px] text-sq-muted">
          Копію можна створити лише в магазині того самого типу — тут лише зв’язати з наявним товаром.
        </p>
      )}
      {picking && (
        <ReceiverPicker
          to={to}
          line={line}
          onChoose={(id) => onLink(line.variant_id, id)}
          onClose={() => onPick(false)}
        />
      )}
    </li>
  );
}

/** The receiver's goods of the same unit, to link a line to. */
function ReceiverPicker({
  to,
  line,
  onChoose,
  onClose,
}: {
  to: TransferStore;
  line: TransferLineResult;
  onChoose: (variantId: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<ReceiverGoodsRow[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      fetchReceiverGoods(to.id, query, line.unit)
        .then((answer) => {
          if (mine !== seq.current) return;
          setRows(answer.items);
          setFailed(null);
        })
        .catch((err) => {
          if (mine === seq.current) setFailed(errorText(err));
        });
    }, query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [to.id, query, line.unit]);

  return (
    <div className="mt-2 rounded-xl bg-sq-empty/60 p-3 space-y-2" role="group" aria-label={`Товар «${to.name}»`}>
      <div className="flex items-center gap-3">
        <input
          type="search"
          aria-label={`Пошук у «${to.name}»`}
          placeholder={`Товар «${to.name}» в одиницях «${countUnit(line)}»`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={`${INPUT} min-w-0 flex-1 bg-sq-surface`}
        />
        <button type="button" className={LINK} onClick={onClose}>
          Закрити
        </button>
      </div>
      {failed && <p className="text-[14px] text-sq-danger">{failed}</p>}
      {rows && (
        <ul className="max-h-60 overflow-y-auto" data-testid={`receiver-goods-${line.variant_id}`}>
          {rows.length === 0 && <li className="py-2 text-[14px] text-sq-muted">Нічого не знайдено.</li>}
          {rows.map((row) => {
            const other = row.linked_variant_id != null && row.linked_variant_id !== line.variant_id;
            return (
              <li key={row.variant_id} className="py-1.5 flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px]">{goodsName(row)}</span>
                  <span className="block text-[13px] text-sq-secondary">
                    є {stockText(Math.max(row.on_hand, 0), row)}
                    {other ? ' · уже відповідає іншому товару' : ''}
                  </span>
                </span>
                <button type="button" className={LINK} disabled={other} onClick={() => onChoose(row.variant_id)}>
                  Обрати
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** What the last press did: both «ПМ» numbers, this store's one a link. */
function Done({ transfer }: { transfer: TransferView & { replay: boolean } }) {
  return (
    <section aria-label="Готово" className="rounded-xl bg-sq-success/10 p-4 space-y-1" data-testid="transfer-done">
      <p className="text-[15px] font-semibold">
        {transfer.replay ? 'Це переміщення вже було зроблено' : 'Переміщено'} в «{transfer.to.name}»: {linesText(transfer.lines)}
      </p>
      <p className="text-[14px]">
        Тут —{' '}
        {transfer.document.id != null ? (
          <Link to={documentHref(transfer.document.id)} className="font-semibold text-sq-blue hover:underline">
            {transfer.document.doc_number}
          </Link>
        ) : (
          transfer.document.doc_number
        )}
        , у «{transfer.to.name}» — {transfer.other_document.doc_number ?? '—'}.
      </p>
    </section>
  );
}

function History({
  items,
  total,
  onMore,
  onReversed,
}: {
  items: TransferSummary[];
  total: number;
  onMore: () => Promise<void>;
  onReversed: (t: TransferSummary) => void;
}) {
  const [more, setMore] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  return (
    <section aria-label="Останні переміщення" className="space-y-3">
      <SectionHead title="Останні переміщення" count={total} />
      {items.length === 0 ? (
        <p className="text-[15px] text-sq-muted">Переміщень ще не було.</p>
      ) : (
        <ul data-testid="transfer-history">
          {items.map((t) => (
            <HistoryRow key={t.id} transfer={t} onReversed={onReversed} />
          ))}
        </ul>
      )}
      {more && <p className="text-[14px] text-sq-danger">{more}</p>}
      {items.length < total && (
        <button
          type="button"
          className={LINK}
          disabled={loading}
          onClick={() => {
            setLoading(true);
            setMore(null);
            onMore()
              .catch((err) => setMore(errorText(err)))
              .finally(() => setLoading(false));
          }}
        >
          Показати ще
        </button>
      )}
    </section>
  );
}

function HistoryRow({ transfer, onReversed }: { transfer: TransferSummary; onReversed: (t: TransferSummary) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<TransferView | null>(null);
  const reversed = transfer.status === 'reversed';

  async function reverse() {
    setBusy(true);
    setFailed(null);
    try {
      const answer = await reverseTransfer(transfer.id);
      onReversed(answer);
      setView(answer);
      setAsking(false);
    } catch (err) {
      setFailed(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !view) {
      setFailed(null);
      fetchTransfer(transfer.id)
        .then(setView)
        .catch((err) => setFailed(errorText(err)));
    }
  }

  return (
    <li className="py-3 shadow-[0_1px_0_#E6E8EC]" data-testid={`transfer-${transfer.id}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[15px] font-semibold">{directionText(transfer)}</span>
        {transfer.document.id != null ? (
          <Link to={documentHref(transfer.document.id)} className="text-[15px] text-sq-blue hover:underline">
            {transfer.document.doc_number}
          </Link>
        ) : (
          <span className="text-[15px]">{transfer.document.doc_number}</span>
        )}
        {reversed && (
          <span className="h-[22px] px-2 rounded-md text-xs font-semibold inline-flex items-center bg-sq-empty text-sq-secondary">
            скасовано
          </span>
        )}
        <span className="ml-auto text-[13px] text-sq-secondary">{new Date(transfer.created_at).toLocaleString('uk-UA')}</span>
      </div>
      <p className="mt-0.5 text-[14px] text-sq-secondary">
        {[
          linesText(transfer.lines),
          costText(transfer.cost_cents, transfer.unpriced_lines, transfer.lines),
          transfer.person_name || null,
          transfer.other_document.doc_number ? `там — ${transfer.other_document.doc_number}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {transfer.note && <p className="mt-0.5 text-[14px]">{transfer.note}</p>}
      {reversed && <p className="mt-0.5 text-[13px] text-sq-muted">{reversedText(transfer)}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        <button type="button" className={LINK} onClick={toggle}>
          {open ? 'Сховати товари' : 'Що переміщено'}
        </button>
        {!reversed && !asking && (
          <button type="button" className={LINK} onClick={() => setAsking(true)}>
            Скасувати
          </button>
        )}
      </div>
      {open && view && (
        <ul className="mt-2 text-[14px] space-y-0.5" data-testid={`transfer-items-${transfer.id}`}>
          {view.items.map((item) => (
            <li key={item.line_no}>
              {goodsName(item.from)} → «{goodsName(item.to)}» — {stockText(item.quantity, item.from)}
            </li>
          ))}
        </ul>
      )}
      {asking && !reversed && (
        <div className="mt-2 rounded-xl bg-sq-empty/60 p-3 space-y-2" role="group" aria-label="Скасувати переміщення">
          <p className="text-[14px]">{reverseQuestion(transfer)}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => void reverse()}>
              {busy ? 'Скасовуємо…' : 'Скасувати переміщення'}
            </button>
            <button type="button" className={LINK} onClick={() => setAsking(false)}>
              Залишити
            </button>
          </div>
        </div>
      )}
      {failed && (
        <p role="alert" className="mt-1 text-[14px] text-sq-danger">
          {failed}
        </p>
      )}
    </li>
  );
}
