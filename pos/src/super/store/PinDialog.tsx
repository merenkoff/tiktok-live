// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { Dialog } from '../../modules/products/components/Dialog';
import { superApi, superErrorText, type SuperStoreRow } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

const REASON_MAX = 300;

/**
 * «Закріпити версію» (СА3-Б): this store's module stays on the version it
 * runs — a rollout for everyone and the bulk update pass it by until the pin
 * is taken off. The reason is for whoever finds the pin in three months; the
 * store itself never sees it.
 */
export function PinDialog({
  store,
  moduleId,
  moduleTitle,
  version,
  onDone,
  onClose,
}: {
  store: SuperStoreRow;
  moduleId: string;
  moduleTitle: string;
  /** The version the store runs; null — an address of its own. */
  version: string | null;
  onDone: (row: SuperStoreRow) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pin() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await superApi.pinModule(store.id, moduleId, reason.trim()));
      onClose();
    } catch (err) {
      setError(superErrorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Закріпити «${moduleTitle}»${version ? ` на ${version}` : ''}`}
      description={`«${store.name}» лишатиметься на цій версії: розкочування «на всіх» і масове оновлення його оминатимуть, доки ви не знімете закріплення.`}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void pin();
      }}
      size="sm"
      testId="pin-dialog"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Закріплюю…' : 'Закріпити'}
          </Button>
        </>
      }
    >
      <Field label="Чому" hint="Наприклад: «каса клієнта ще на 2.6 — оновлять у грудні». Бачите лише ви.">
        <input
          aria-label="Причина закріплення"
          value={reason}
          maxLength={REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
          className={INPUT}
        />
      </Field>
      {error && (
        <p role="alert" className="mt-2 text-[15px] text-sq-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
