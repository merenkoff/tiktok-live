// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { Dialog } from '../../modules/products/components/Dialog';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

/**
 * A question that asks for a reason before the act — the journal keeps it.
 * `useConfirm` answers only yes or no; this one answers with the words.
 */
export function ReasonDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  /** Resolves to an error sentence to show, or null when it is done. */
  onConfirm: (reason: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = reason.trim().length >= 3;

  async function confirm() {
    if (!ready || busy) return;
    setBusy(true);
    setError(await onConfirm(reason.trim()));
    setBusy(false);
  }

  return (
    <Dialog
      title={title}
      description={message}
      size="sm"
      testId="reason-dialog"
      onClose={() => !busy && onClose()}
      onSubmit={(e) => {
        e.preventDefault();
        void confirm();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Скасувати
          </Button>
          <Button type="submit" variant="danger" disabled={!ready || busy}>
            {busy ? 'Зачекайте…' : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 pb-2">
        <Field label="Причина" hint="Потрапить у журнал.">
          <input aria-label="Причина" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={INPUT} />
        </Field>
        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
