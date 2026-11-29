// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmSheet } from '../../components/cashier/ConfirmSheet';

export interface ConfirmQuestion {
  title: string;
  message?: string;
  confirmLabel: string;
  /** `danger` — the answer throws something away. */
  tone?: 'danger' | 'primary';
}

/**
 * One way to ask «are you sure?» in the super admin, where there were three:
 * `window.confirm` (which a desktop webview answers «no» without drawing
 * anything), a second tap on the same button, and nothing at all.
 *
 *   const [confirm, confirmSheet] = useConfirm();
 *   if (!(await confirm({ title, confirmLabel }))) return;
 *   …
 *   return <>{…}{confirmSheet}</>;
 *
 * The sheet is the app's own `ConfirmSheet`, portalled to `body` so it sits
 * above a dialog or a drawer and is never clipped by a transformed parent.
 * Kept for what cannot be taken back or touches many stores at once — a
 * reversible action gets a toast with «Скасувати» instead.
 */
export function useConfirm(): [(question: ConfirmQuestion) => Promise<boolean>, ReactNode] {
  const [question, setQuestion] = useState<ConfirmQuestion | null>(null);
  const answer = useRef<((yes: boolean) => void) | null>(null);

  const ask = useCallback((next: ConfirmQuestion) => {
    // A question asked over an unanswered one answers the first «no».
    answer.current?.(false);
    setQuestion(next);
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
    });
  }, []);

  const settle = useCallback((yes: boolean) => {
    answer.current?.(yes);
    answer.current = null;
    setQuestion(null);
  }, []);

  const sheet = question
    ? createPortal(
        <ConfirmSheet
          title={question.title}
          message={question.message}
          confirmLabel={question.confirmLabel}
          tone={question.tone}
          onConfirm={() => settle(true)}
          onCancel={() => settle(false)}
        />,
        document.body
      )
    : null;

  return [ask, sheet];
}
