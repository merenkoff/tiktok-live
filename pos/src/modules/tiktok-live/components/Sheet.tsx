// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The module's modal (ЕФ10): a bottom sheet on a phone, a card in the middle
// on anything wider, portalled to `body` — «Відкласти для покупця» lives inside
// the host's cart, a scrolling column whose stacking context would clip a
// `fixed` box. `role="dialog"` also tells the host's scanner to swallow a scan
// rather than ring an item behind the sheet.

import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
}

export function Sheet({ title, onClose, children, testId }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <button type="button" className="absolute inset-0 bg-[rgba(28,32,38,.32)]" onClick={onClose} aria-label="Закрити" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        className="relative max-h-[92vh] w-full max-w-md overflow-auto rounded-t-card bg-white px-5 pb-6 pt-5 text-sq-text shadow-[0_24px_60px_rgba(0,20,60,.28)] sm:rounded-card"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="text-[20px] font-bold leading-tight text-sq-heading">{title}</h2>
          <button
            type="button"
            className="-mr-1 -mt-1 grid h-10 w-10 place-items-center rounded-full text-[22px] leading-none text-sq-secondary hover:bg-sq-bg"
            onClick={onClose}
            aria-label="Закрити"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}
