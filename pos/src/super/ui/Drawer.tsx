// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from '../../platform/glyphs';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The card that slides in from the right over a list — a lead, a licence.
 *
 * The two hand-made copies it replaces closed on Escape and on the backdrop
 * and did nothing else: the focus stayed on the row behind the card, Tab
 * walked out of it into the table, and closing left the keyboard nowhere.
 * Here the card takes the focus when it opens, keeps Tab inside itself and
 * hands the focus back to whatever opened it. Only the sheet on top answers
 * Escape, so a confirm shown over the card closes alone.
 */
export function Drawer({
  label,
  title,
  subtitle,
  onClose,
  children,
}: {
  /** The accessible name — what tests and screen readers find the card by. */
  label: string;
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => {
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const node = panel.current;
      if (!node) return;
      if (e.key === 'Escape') {
        const open = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
        if (open.length > 0 && open[open.length - 1] !== node) return;
        close.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const stops = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (stops.length === 0) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = document.activeElement;
      if (!node.contains(at)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (at === first || at === node)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Into `body`, as the dialogs are: drawn inside the page, a `space-y-*`
  // parent gave the fixed overlay a top margin (a strip of undimmed page above
  // the card), and a transformed one would have re-anchored it altogether.
  return createPortal(
    <div
      className="fixed inset-0 z-40 flex justify-end bg-[rgba(28,32,38,.32)]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="flex h-full w-full max-w-xl flex-col bg-white shadow-[0_24px_60px_rgba(0,20,60,.28)] outline-none animate-fade-up"
      >
        <div className="flex shrink-0 items-start gap-3 px-5 pt-5 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[19px] font-bold leading-tight text-sq-heading">{title}</h2>
            {subtitle && <div className="mt-1 text-[15px] text-sq-secondary">{subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-sq-secondary hover:bg-sq-empty"
          >
            <X size={20} />
          </button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-6">{children}</div>
      </aside>
    </div>,
    document.body
  );
}
