// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// «Весь чат» (ЕФ3, §3.4, П3): every comment of the broadcast, newest first,
// each with «+» — give that person the product in the frame when the comment
// had no code («беру», «+», a typo). Nothing is guessed: the desk picks the
// size. «Вручну» does the same for a buyer the chat did not show (a message
// in Instagram, a call).

import { useState, type FormEvent } from 'react';
import { SizeChips } from './SizeChips';
import { commentText } from '../lib/deskWords';
import type { LiveBuyerRef, LiveFrame, SessionLog } from '../types';

interface ChatPanelProps {
  logs: SessionLog[];
  frame: LiveFrame | null;
  onAdd: (buyer: LiveBuyerRef, variantId: number, comment?: string) => Promise<string | null>;
}

const SHOWN = 200;

function buyerOf(log: SessionLog): LiveBuyerRef | null {
  const d = log.data ?? {};
  const id = typeof d.tiktok_user_id === 'string' ? d.tiktok_user_id : null;
  const handle = typeof d.handle === 'string' ? d.handle : null;
  const nickname = typeof d.nickname === 'string' ? d.nickname : null;
  if (!id && !handle) return null;
  return { tiktok_user_id: id, handle, nickname };
}

function whoOf(log: SessionLog): string {
  const b = buyerOf(log);
  if (b?.handle) return `@${b.handle}`;
  if (b?.nickname) return b.nickname;
  const m = /^🎬 Comment from ([^:]*):/.exec(log.message);
  return m ? `@${m[1]}` : '';
}

export function ChatPanel({ logs, frame, onAdd }: ChatPanelProps) {
  const comments = logs.filter((l) => l.log_type === 'tiktok_comment' && l.message.startsWith('🎬')).slice(-SHOWN).reverse();
  const [open, setOpen] = useState<number | 'manual' | null>(null);
  const [handle, setHandle] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function add(buyer: LiveBuyerRef, variantId: number, comment?: string) {
    setBusy(true);
    setMessage(null);
    const failed = await onAdd(buyer, variantId, comment);
    setBusy(false);
    if (failed) setMessage({ ok: false, text: failed });
    else {
      setMessage({ ok: true, text: `Додано заявку для ${buyer.handle ? `@${buyer.handle}` : buyer.nickname ?? 'покупця'}.` });
      setOpen(null);
      setHandle('');
    }
  }

  function manual(event: FormEvent) {
    event.preventDefault();
  }

  const manualHandle = handle.trim().replace(/^@/, '');

  return (
    <section className="rounded-card bg-white p-4 shadow-card md:p-5" data-testid="desk-chat">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sq-section-label">Весь чат</h2>
        <button
          type="button"
          onClick={() => setOpen(open === 'manual' ? null : 'manual')}
          className="inline-flex min-h-9 items-center rounded-sq bg-sq-sidebar px-3 text-sm font-semibold text-sq-heading hover:bg-sq-selected"
        >
          + Заявка вручну
        </button>
      </div>

      {message && (
        <p className={`mt-2 text-sm ${message.ok ? 'text-sq-success-ink' : 'text-sq-danger'}`}>{message.text}</p>
      )}

      {open === 'manual' && (
        <form onSubmit={manual} className="mt-3 space-y-2 rounded-sq bg-sq-sidebar p-3">
          <label className="block text-sm font-medium text-sq-secondary">
            Нік у TikTok
            <input
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="@olena_k"
              className="mt-1 h-10 w-full rounded-sq bg-white px-3 text-[15px] text-sq-text outline-none ring-1 ring-inset ring-sq-divider focus:ring-sq-blue"
              data-testid="manual-handle"
            />
          </label>
          {!frame ? (
            <p className="text-sm text-sq-muted">Спершу покажіть товар у кадрі.</p>
          ) : manualHandle === '' ? (
            <p className="text-sm text-sq-muted">Впишіть нік — і оберіть розмір «{frame.code ?? frame.product.name}».</p>
          ) : (
            <SizeChips
              variants={frame.variants}
              disabled={busy}
              onPick={(id) => void add({ handle: manualHandle }, id)}
            />
          )}
        </form>
      )}

      <div className="mt-3 max-h-[420px] overflow-auto" data-testid="chat-list">
        {comments.length === 0 ? (
          <p className="py-4 text-center text-sm text-sq-secondary">Коментарів ще немає.</p>
        ) : (
          comments.map((log) => {
            const buyer = buyerOf(log);
            const text = commentText(log.message, log.data);
            return (
              <div key={log.id} className="py-2 shadow-[0_1px_0_rgb(var(--sq-divider-rgb))] last:shadow-none">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1 text-[15px]">
                    <span className="font-semibold text-sq-heading">{whoOf(log)}</span>{' '}
                    <span className="text-sq-text">{text}</span>
                  </div>
                  {buyer && frame && (
                    <button
                      type="button"
                      aria-label={`Додати заявку для ${whoOf(log)}`}
                      onClick={() => setOpen(open === log.id ? null : log.id)}
                      className="h-8 w-8 shrink-0 rounded-sq bg-sq-blue/10 text-lg font-semibold leading-none text-sq-blue hover:bg-sq-blue/15"
                    >
                      +
                    </button>
                  )}
                </div>
                {open === log.id && buyer && frame && (
                  <div className="mt-2">
                    <SizeChips variants={frame.variants} disabled={busy} onPick={(id) => void add(buyer, id, text)} />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
