// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A sheet for the printer (ЕФ4): kept in `document.body` under the host's
// `.act-print-area`, which is hidden on screen and is the only thing a print
// shows (`pos/src/styles/tokens.css`). Inline styles only — the module's own
// classes are drawn for the screen, and paper wants black on white.

import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function PrintSheet({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="act-print-area" data-testid="print-sheet">
      {children}
    </div>,
    document.body
  );
}
