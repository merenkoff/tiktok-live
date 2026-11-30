// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useState, type ReactNode } from 'react';
import { useKitchenNetwork } from '../shell/useKitchenNetwork';
import { useModuleCatalog } from '../shell/useModuleCatalog';
import { useSuperStores } from '../shell/useSuperStores';
import { superApi, superErrorText, type SuperNetworkLink, type SuperNetworkStore } from '../superApi';
import { toast } from '../ui/toast';
import { useConfirm } from '../ui/useConfirm';
import { LinkSettingsDrawer } from './LinkSettingsDrawer';

/**
 * What the operator does to a link or to an end of one — the same on «Кухні»
 * and on a store's own tab, so it lives once: connect the module an end lacks,
 * pause, resume, revoke (asked first), open the settings. After each the
 * network is read again, and the stores too where their modules changed.
 */
export function useLinkActions(stores: readonly SuperNetworkStore[]) {
  const loadNetwork = useKitchenNetwork((s) => s.load);
  const upsertStore = useSuperStores((s) => s.upsert);
  const loadCatalog = useModuleCatalog((s) => s.load);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<SuperNetworkLink | null>(null);
  const [confirm, confirmSheet] = useConfirm();

  const nameOf = useCallback((id: number) => stores.find((s) => s.id === id)?.name ?? `#${id}`, [stores]);

  const run = useCallback(
    async (work: () => Promise<void>) => {
      setBusy(true);
      setError(null);
      try {
        await work();
        await loadNetwork(true);
      } catch (err) {
        setError(superErrorText(err));
      } finally {
        setBusy(false);
      }
    },
    [loadNetwork]
  );

  /** One tap: the modules an end lacks, from the catalog — the same request a tick on «Модулі» makes. */
  const connect = useCallback(
    (storeId: number, modules: string[]) =>
      void run(async () => {
        const row = await superApi.patchStore(storeId, { connect: modules });
        upsertStore(row);
        void loadCatalog(true);
        toast(`${row.name}: модулі підключено. Каси побачать їх після наступного входу.`);
      }),
    [run, upsertStore, loadCatalog]
  );

  const setStatus = useCallback(
    (link: SuperNetworkLink, status: 'active' | 'paused') => void run(() => superApi.setRemoteKitchenLinkStatus(link.id, status)),
    [run]
  );

  const revoke = useCallback(
    async (link: SuperNetworkLink) => {
      const yes = await confirm({
        title: 'Відкликати зв’язку?',
        message: `«${nameOf(link.cafe_store_id)}» більше не зможе питати кухню «${nameOf(link.kitchen_store_id)}». Замовлення, що вже в роботі, точка доведе до кінця. Модуль «Віддалена кухня» в обох лишається підключеним.`,
        confirmLabel: 'Так, відкликати',
        tone: 'danger',
      });
      if (yes) void run(() => superApi.setRemoteKitchenLinkStatus(link.id, 'revoked'));
    },
    [confirm, nameOf, run]
  );

  const overlays: ReactNode = (
    <>
      {editing && (
        <LinkSettingsDrawer
          link={editing}
          cafeName={nameOf(editing.cafe_store_id)}
          kitchenName={nameOf(editing.kitchen_store_id)}
          onSaved={() => void loadNetwork(true)}
          onClose={() => setEditing(null)}
        />
      )}
      {confirmSheet}
    </>
  );

  return { busy, error, connect, setStatus, revoke, openSettings: setEditing, overlays };
}
