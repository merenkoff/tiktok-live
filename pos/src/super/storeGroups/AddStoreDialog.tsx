// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useMemo, useState } from 'react';
import { verticalTitle } from '../../lib/vertical';
import { Dialog } from '../../modules/products/components/Dialog';
import { freeStores } from '../lib/storeGroups';
import { useSuperStores } from '../shell/useSuperStores';
import { superApi, superErrorText, type SuperStoreGroup } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';
import { ownersKnown, useOwners } from './useOwners';

/**
 * «Додати магазин» to a group (СК1): its owner row is tied to the group's
 * person, so the store's old password stops working and the group's opens it
 * (Д8) — said before the save.
 */
export function AddStoreDialog({
  group,
  onClose,
  onDone,
}: {
  group: SuperStoreGroup;
  onClose: () => void;
  onDone: (group: SuperStoreGroup) => void;
}) {
  const stores = useSuperStores((s) => s.stores);
  const free = useMemo(
    () => freeStores(stores ?? []).filter((s) => !group.currency || s.currency === group.currency),
    [stores, group.currency]
  );
  const [storeId, setStoreId] = useState<number | null>(null);
  const [staffId, setStaffId] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owners = useOwners(storeId === null ? [] : [storeId]);
  const storeOwners = storeId === null ? [] : (owners[storeId] ?? []);
  const store = free.find((s) => s.id === storeId) ?? null;
  // Until the store's owners are read a two-owner store looks like a one-owner one.
  const reading = storeId !== null && !ownersKnown(owners, [storeId]);
  const ready = storeId !== null && !reading && reason.trim().length >= 3 && (storeOwners.length <= 1 || staffId !== null);

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await superApi.addStoreToGroup(group.id, {
        store_id: storeId!,
        ...(staffId !== null ? { staff_id: staffId } : {}),
        reason: reason.trim(),
      });
      onDone(next);
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Додати магазин у «${group.name}»`}
      size="sm"
      testId="add-store-dialog"
      onClose={() => !busy && onClose()}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={!ready || busy}>
            {busy ? 'Додаю…' : 'Додати'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 pb-2">
        <Field label="Магазин" hint={group.currency ? `Лише магазини поза мережами, з валютою ${group.currency}.` : 'Лише магазини поза мережами.'}>
          <select
            aria-label="Магазин"
            value={storeId ?? ''}
            onChange={(e) => {
              setStoreId(e.target.value ? Number(e.target.value) : null);
              setStaffId(null);
            }}
            className={INPUT}
          >
            <option value="">Оберіть…</option>
            {free.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.slug} · {verticalTitle(s.vertical)}
              </option>
            ))}
          </select>
        </Field>
        {reading && <p className="text-[14px] text-sq-muted">Читаю власників магазину…</p>}
        {storeOwners.length > 1 && (
          <Field label="Власник" hint="У магазині кілька власників — оберіть того, хто володіє мережею.">
            <select
              aria-label="Власник"
              value={staffId ?? ''}
              onChange={(e) => setStaffId(e.target.value ? Number(e.target.value) : null)}
              className={INPUT}
            >
              <option value="">Оберіть…</option>
              {storeOwners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                  {o.login ? ` · ${o.login}` : ''}
                </option>
              ))}
            </select>
          </Field>
        )}
        {store && (
          <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900">
            Власник «{store.name}» входитиме логіном {group.person?.login ?? '—'} і паролем мережі. Старі логін і пароль
            цього магазину перестануть діяти.
          </p>
        )}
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
