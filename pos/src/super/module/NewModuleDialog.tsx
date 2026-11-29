// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState, type FormEvent } from 'react';
import { Dialog } from '../../modules/products/components/Dialog';
import { cardInputOf, emptyCardDraft, type CardDraft } from '../lib/moduleCard';
import { superApi, superErrorText, type SuperCatalogModule } from '../superApi';
import { Button } from '../ui/Button';
import { ModuleCardFields } from './ModuleCardFields';

/**
 * «Новий модуль»: a card for a module the catalog does not list yet. Its
 * releases may already be here — an upload registers one before its card
 * exists — and the card then starts on the newest of them.
 */
export function NewModuleDialog({
  presetId,
  onCreated,
  onClose,
}: {
  /** A module whose releases are registered but which has no card. */
  presetId?: string;
  onCreated: (module: SuperCatalogModule) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<CardDraft>(() => emptyCardDraft(presetId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const res = cardInputOf(draft);
    if (!res.ok) return setError(res.error);
    setBusy(true);
    setError(null);
    try {
      onCreated(await superApi.createModule(res.input));
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Новий модуль"
      description="Картка каталогу: з неї сервер збирає запис магазину, коли модуль підключають галочкою. Реліз реєструється на сторінці модуля."
      testId="new-module-dialog"
      onClose={onClose}
      onSubmit={(e) => void submit(e)}
      footer={
        <>
          <Button onClick={onClose}>Скасувати</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Створюю…' : 'Створити'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 pb-2">
        <ModuleCardFields draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} isNew />
        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
