// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect } from 'react';
import { X } from '../../platform/glyphs';
import { TOAST_ERROR_MS, TOAST_MS, useToasts, type ToastItem } from './toast';

/**
 * Where the toasts are drawn: once, in the super admin's frame. A polite live
 * region and deliberately NOT `role="status"` — the pages keep their own
 * status blocks (the repoint report, the new store's handover), and two of
 * them on one screen would make «the status» ambiguous for a reader and for
 * the tests alike.
 */
export function ToastHost() {
  const items = useToasts((s) => s.items);
  return (
    <div
      aria-live="polite"
      data-testid="super-toasts"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4"
    >
      {items.map((item) => (
        <ToastRow key={item.id} item={item} />
      ))}
    </div>
  );
}

function ToastRow({ item }: { item: ToastItem }) {
  const dismiss = useToasts((s) => s.dismiss);
  useEffect(() => {
    const t = window.setTimeout(() => dismiss(item.id), item.tone === 'error' ? TOAST_ERROR_MS : TOAST_MS);
    return () => window.clearTimeout(t);
  }, [item.id, item.tone, dismiss]);

  return (
    <div
      data-testid="super-toast"
      data-tone={item.tone}
      className="pointer-events-auto flex w-full max-w-[460px] items-center gap-3 rounded-2xl bg-sq-heading px-4 py-3 text-white shadow-[0_8px_30px_rgba(0,20,60,.28)] animate-fade-up"
    >
      <i aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${item.tone === 'error' ? 'bg-sq-danger' : 'bg-sq-success'}`} />
      <span className="min-w-0 flex-1 text-[15px] font-semibold leading-snug">{item.text}</span>
      {item.action && (
        <button
          type="button"
          className="shrink-0 rounded-lg px-2 py-1 text-[15px] font-bold text-white underline decoration-white/50 underline-offset-2 hover:decoration-white"
          onClick={() => {
            item.action?.run();
            dismiss(item.id);
          }}
        >
          {item.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="Закрити сповіщення"
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"
        onClick={() => dismiss(item.id)}
      >
        <X size={20} />
      </button>
    </div>
  );
}
