// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PageHeader, SectionHead } from '../components/ui/Page';
import { verticalTitle } from '../lib/vertical';
import { Layers, Plus } from '../platform/glyphs';
import { NewStoreDialog } from './NewStoreDialog';
import { AuditList } from './audit/AuditList';
import { useAuditNames } from './audit/useAuditNames';
import { STORE_GROUP_PLAN } from './lib/auditWords';
import { STATUS_LABEL } from './lib/storeList';
import { GROUP_DAY_MODULE, STORE_GROUPS, connectResultText, groupDayState, storesText } from './lib/storeGroups';
import { SUPER_STORES } from './shell/nav';
import { useKitchenNetwork } from './shell/useKitchenNetwork';
import { useSuperStores } from './shell/useSuperStores';
import { OwnerPasswordDialog } from './store/OwnerPasswordDialog';
import { AddStoreDialog } from './storeGroups/AddStoreDialog';
import { ReasonDialog } from './storeGroups/ReasonDialog';
import {
  superApi,
  superErrorText,
  type SuperAuditPage,
  type SuperStoreGroup,
  type SuperStoreGroupMember,
  type SuperStoreGroupPlan,
  type SuperStoreStatus,
} from './superApi';
import { Button } from './ui/Button';
import { CELL, INPUT, ROW } from './ui/classes';
import { Field } from './ui/Field';
import { Pill } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';
import { toast } from './ui/toast';

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

/**
 * One group of stores of one owner, `/super/store-groups/:id` (СК1): its
 * stores and who signs in to them, adding and taking a store out, a new
 * password for all of them, and what was done to it.
 */
export function StoreGroupPage() {
  const { id } = useParams();
  const groupId = Number(id);
  const loadStores = useSuperStores((s) => s.load);
  const allStores = useSuperStores((s) => s.stores);
  const [group, setGroup] = useState<SuperStoreGroup | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const [newStore, setNewStore] = useState(false);
  const [password, setPassword] = useState(false);
  const [removing, setRemoving] = useState<SuperStoreGroupMember | null>(null);
  const [connecting, setConnecting] = useState(false);
  // A store just taken out: the group's password still opens it until its card gives it another.
  const [removed, setRemoved] = useState<{ id: number; name: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setGroup(await superApi.storeGroup(groupId));
      setError(null);
    } catch (err) {
      if (statusOf(err) === 404) setGroup(null);
      else setError(superErrorText(err));
    }
  }, [groupId]);

  useEffect(() => {
    void load();
    void loadStores();
  }, [load, loadStores]);

  // An act changed the group: the page, the stores' list (their badge) and the kitchens (Д22) follow it.
  const changed = useCallback(
    (next: SuperStoreGroup) => {
      setGroup(next);
      setHistoryVersion((v) => v + 1);
      void loadStores(true);
      useKitchenNetwork.getState().stale();
    },
    [loadStores]
  );

  if (group === null) {
    return (
      <div className="space-y-4">
        <PageHeader title="Мережу не знайдено" glyph={Layers} back={{ to: STORE_GROUPS, label: 'Мережі магазинів' }} />
        <p className="text-[15px] text-sq-muted">Її немає — або сервер ще не вміє мережі магазинів.</p>
      </div>
    );
  }
  if (group === undefined) {
    return (
      <div className="space-y-4">
        <PageHeader title="Мережа" glyph={Layers} back={{ to: STORE_GROUPS, label: 'Мережі магазинів' }} />
        {error ? (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        ) : (
          <p className="text-[15px] text-sq-muted">Завантаження…</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title={group.name}
        glyph={Layers}
        back={{ to: STORE_GROUPS, label: 'Мережі магазинів' }}
        subtitle={`${storesText(group.stores.length)} · вхід власника ${group.person?.login ?? '—'}${group.currency ? ` · ${group.currency}` : ''}`}
        actions={
          <span className="flex flex-wrap gap-2">
            <Button onClick={() => setPassword(true)} disabled={!group.person}>
              Новий пароль мережі
            </Button>
          </span>
        }
      />

      {removed && (
        <div className="rounded-sq bg-amber-50 px-4 py-3 text-[15px] text-amber-900" role="status" data-testid="removed-store-note">
          <p>
            «{removed.name}» прибрано з мережі. Пароль мережі його й далі відкриває — власник входить ним із кодом магазину.
            Якщо магазин продали чи передали іншому власникові, одразу дайте йому новий пароль власника:{' '}
            <Link to={`${SUPER_STORES}/${removed.id}`} className="font-semibold underline">
              картка магазину → «Люди» → «Новий пароль»
            </Link>
            .
          </p>
          <Button variant="link" size="sm" onClick={() => setRemoved(null)}>
            Зрозуміло
          </Button>
        </div>
      )}

      <GroupForm group={group} onSaved={changed} />

      <section className="space-y-3" aria-label="Магазини мережі">
        <SectionHead
          title="Магазини"
          count={group.stores.length}
          action={
            <span className="flex flex-wrap gap-4">
              <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => setAdding(true)}>
                <Plus size={20} />
                Додати магазин
              </button>
              <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => setNewStore(true)}>
                <Plus size={20} />
                Новий магазин у мережі
              </button>
            </span>
          }
        />
        <TableFrame minWidth={720}>
          <thead>
            <tr>
              <Th>Магазин</Th>
              <Th>Тип</Th>
              <Th>Власник</Th>
              <Th right>Дія</Th>
            </tr>
          </thead>
          <tbody>
            {group.stores.length === 0 && <NoteRow colSpan={4}>У мережі не лишилося магазинів.</NoteRow>}
            {group.stores.map((store) => (
              <tr key={store.id} className={ROW} data-testid={`group-store-${store.id}`}>
                <td className={CELL}>
                  <Link to={`${SUPER_STORES}/${store.id}`} className="font-semibold text-sq-text hover:text-sq-blue hover:underline">
                    {store.name}
                  </Link>
                  <span className="block font-mono text-[13px] text-sq-muted">
                    {store.slug} · {STATUS_LABEL[store.status as SuperStoreStatus] ?? store.status}
                  </span>
                </td>
                <td className={`${CELL} text-[14px] text-sq-secondary`}>{verticalTitle(store.vertical)}</td>
                <td className={`${CELL} text-[14px]`}>
                  {store.owner ? (
                    <>
                      {store.owner.display_name}
                      {store.other_owners > 0 && (
                        <span className="block text-[13px] text-sq-muted">
                          ще власників зі своїм паролем: {store.other_owners}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-sq-danger">власника не прив’язано</span>
                  )}
                </td>
                <td className={`${CELL} text-right`}>
                  <Button variant="dangerLink" size="sm" onClick={() => setRemoving(store)}>
                    Прибрати
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
        <p className="text-[14px] text-sq-secondary">
          Власник входить у кожен магазин одним логіном {group.person?.login ?? '—'} і паролем мережі, з кодом того магазину.
        </p>
      </section>

      <GroupDaySection group={group} onConnect={() => setConnecting(true)} />

      <GroupHistory groupId={group.id} version={historyVersion} />

      {adding && (
        <AddStoreDialog
          group={group}
          onClose={() => setAdding(false)}
          onDone={(next) => {
            setAdding(false);
            changed(next);
            toast('Магазин додано в мережу');
          }}
        />
      )}
      {newStore && (
        <NewStoreDialog
          stores={allStores ?? []}
          storeGroup={group}
          onClose={() => setNewStore(false)}
          onCreated={() => {
            setNewStore(false);
            void load();
            setHistoryVersion((v) => v + 1);
            void loadStores(true);
            useKitchenNetwork.getState().stale();
            toast('Магазин відкрито в мережі');
          }}
        />
      )}
      {password && group.person && (
        <OwnerPasswordDialog
          storeId={0}
          storeName={group.name}
          person={{ id: group.person.id, name: group.person.display_name, login: group.person.login }}
          groupNote={`Це пароль усієї мережі: він зміниться в усіх її магазинах (${group.stores.length}).`}
          send={async (body) =>
            (await superApi.resetStoreGroupPassword(group.id, { new_password: body.password, reason: body.reason })).sessions_ended
          }
          onDone={() => setHistoryVersion((v) => v + 1)}
          onClose={() => setPassword(false)}
        />
      )}
      {connecting && (
        <ReasonDialog
          title="Підключити «Усі магазини» в усіх магазинах мережі?"
          message="Власник побачить виторг усіх магазинів разом — на «Сьогодні» і на сторінці «Усі магазини» — у кожному магазині мережі. Модуль підключиться з поточного релізу каталогу в магазини, де його ще немає; ті, де він уже є, лишаться як були."
          confirmLabel="Підключити"
          onClose={() => setConnecting(false)}
          onConfirm={async (reason) => {
            try {
              const result = await superApi.connectStoreGroupModule(group.id, { module_id: GROUP_DAY_MODULE, reason });
              setConnecting(false);
              changed(result.group);
              toast(connectResultText(result));
              return null;
            } catch (err) {
              return superErrorText(err);
            }
          }}
        />
      )}
      {removing && (
        <ReasonDialog
          title={`Прибрати «${removing.name}» з мережі?`}
          message={`Власник далі входитиме в «${removing.name}» тим самим логіном і паролем, що зараз, із кодом магазину: пароль мережі цей магазин відкриває й після виходу, а нові паролі мережі його вже не зачеплять. Якщо магазин продали чи передали іншому власникові — одразу після цього дайте йому новий пароль власника на картці магазину.`}
          confirmLabel="Прибрати"
          onClose={() => setRemoving(null)}
          onConfirm={async (reason) => {
            try {
              const next = await superApi.removeStoreFromGroup(group.id, removing.id, reason);
              setRemoving(null);
              setRemoved({ id: removing.id, name: removing.name });
              changed(next);
              toast(`«${removing.name}» прибрано з мережі`);
              return null;
            } catch (err) {
              return superErrorText(err);
            }
          }}
        />
      )}
    </div>
  );
}

/**
 * The owner's day across the group (СК3): the `store-group` module, in every
 * store at once. Drawn only where the server says which stores have it.
 */
function GroupDaySection({ group, onConnect }: { group: SuperStoreGroup; onConnect: () => void }) {
  const state = groupDayState(group);
  if (!state || state.total === 0) return null;
  const all = state.missing.length === 0;
  return (
    <section className="space-y-3" aria-label="Зведений день" data-testid="group-day">
      <SectionHead
        title="Зведений день"
        action={
          !all && (
            <button type="button" className="hover:underline" onClick={onConnect} data-testid="group-day-connect">
              Підключити на всіх
            </button>
          )
        }
      />
      <p className="text-[15px] text-sq-secondary">
        Модуль «Усі магазини»: власник бачить виторг усіх магазинів мережі разом — на «Сьогодні» і на окремій сторінці.{' '}
        {all ? (
          <span className="font-semibold text-sq-text">Підключено в усіх магазинах ({state.total}).</span>
        ) : (
          <span>
            Підключено в {state.connected} з {state.total}; немає в {state.missing.map((name) => `«${name}»`).join(', ')}.
          </span>
        )}
      </p>
    </section>
  );
}

/** Name, tariff mark and note — one draft, one save, with the reason the journal keeps. */
function GroupForm({ group, onSaved }: { group: SuperStoreGroup; onSaved: (group: SuperStoreGroup) => void }) {
  const [name, setName] = useState(group.name);
  const [plan, setPlan] = useState<SuperStoreGroupPlan | ''>(group.plan ?? '');
  const [note, setNote] = useState(group.note ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Follow the stored fields when THEY change (this form's save, another tab).
  // Another act on the page — a store added or taken out — replaces the group
  // object but not these, and must not throw away what is being typed.
  useEffect(() => {
    setName(group.name);
    setPlan(group.plan ?? '');
    setNote(group.note ?? '');
    setReason('');
  }, [group.name, group.plan, group.note]);

  const dirty = name.trim() !== group.name || (plan || null) !== group.plan || (note.trim() || null) !== group.note;
  const ready = dirty && name.trim() !== '' && reason.trim().length >= 3;

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await superApi.patchStoreGroup(group.id, {
          name: name.trim(),
          plan: plan || null,
          note: note.trim() || null,
          reason: reason.trim(),
        })
      );
      toast('Збережено');
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="grid max-w-3xl gap-4 sm:grid-cols-2"
      aria-label="Мережа"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label="Назва">
        <input aria-label="Назва" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={INPUT} />
      </Field>
      <Field label="Тариф" hint="Лише позначка для обліку — нічого не вмикає й не вимикає.">
        <select aria-label="Тариф" value={plan} onChange={(e) => setPlan(e.target.value as SuperStoreGroupPlan | '')} className={INPUT}>
          <option value="">—</option>
          {(Object.keys(STORE_GROUP_PLAN) as SuperStoreGroupPlan[]).map((p) => (
            <option key={p} value={p}>
              {STORE_GROUP_PLAN[p]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Примітка" className="sm:col-span-2">
        <textarea aria-label="Примітка" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={4000} className={INPUT} />
      </Field>
      {dirty && (
        <Field label="Причина" hint="Хто попросив змінити мережу. Потрапить у журнал." className="sm:col-span-2">
          <input aria-label="Причина" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={INPUT} />
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" variant="primary" disabled={!ready || busy}>
          {busy ? 'Зберігаю…' : 'Зберегти'}
        </Button>
        {group.plan && <Pill tone="info">{STORE_GROUP_PLAN[group.plan]}</Pill>}
        {error && (
          <span role="alert" className="text-[15px] text-sq-danger">
            {error}
          </span>
        )}
      </div>
    </form>
  );
}

/** The group's acts — every one keeps its id in its details. Nothing on an older server. */
function GroupHistory({ groupId, version }: { groupId: number; version: number }) {
  const names = useAuditNames();
  const [page, setPage] = useState<SuperAuditPage | null>(null);

  useEffect(() => {
    let alive = true;
    superApi.audit({ store_group_id: groupId, limit: 10 }).then(
      (next) => alive && setPage(next),
      () => alive && setPage(null)
    );
    return () => {
      alive = false;
    };
  }, [groupId, version]);

  if (!page) return null;
  return (
    <section aria-label="Історія дій" className="space-y-3" data-testid="group-history">
      <h3 className="text-[15px] font-bold text-sq-blue">Історія дій</h3>
      {page.items.length === 0 ? (
        <p className="text-[14px] text-sq-muted">З цією мережею ще нічого не робили.</p>
      ) : (
        <AuditList rows={page.items} names={names} />
      )}
    </section>
  );
}
