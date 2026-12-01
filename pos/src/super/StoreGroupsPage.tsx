// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '../components/ui/Page';
import { Layers, Plus, RefreshCw } from '../platform/glyphs';
import { STORE_GROUP_PLAN } from './lib/auditWords';
import { groupLogin, storeGroupPath, storesText } from './lib/storeGroups';
import { SUPER_STORES } from './shell/nav';
import { useSuperStores } from './shell/useSuperStores';
import { NewStoreGroupDialog } from './storeGroups/NewStoreGroupDialog';
import { superApi, superErrorText, type SuperStoreGroup } from './superApi';
import { Button } from './ui/Button';
import { CELL, ROW } from './ui/classes';
import { Pill } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

/**
 * «Мережі магазинів» (TechDocs/POS_STORE_GROUPS.md, СК1): stores the operator
 * joined because one owner runs them — one login and password for all of them.
 * The list, and the form that makes a group; a group's own page edits it.
 */
export function StoreGroupsPage() {
  const navigate = useNavigate();
  const loadStores = useSuperStores((s) => s.load);
  const [groups, setGroups] = useState<SuperStoreGroup[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setGroups(await superApi.storeGroups());
      setMissing(false);
    } catch (err) {
      if (statusOf(err) === 404) setMissing(true);
      else setError(superErrorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadStores();
  }, [load, loadStores]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Мережі магазинів"
        glyph={Layers}
        subtitle="Магазини одного власника: один логін і пароль на всі, а далі — перемикач у кабінеті й зведений день."
        actions={
          <span className="flex flex-wrap gap-2">
            <Button onClick={() => void load()} disabled={loading}>
              <RefreshCw size={20} />
              Оновити
            </Button>
            {!missing && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus size={20} />
                Нова мережа
              </Button>
            )}
          </span>
        }
      />

      {missing && <p className="text-[15px] text-sq-muted">Сервер ще не вміє мережі магазинів — оновіть API.</p>}
      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}

      {groups && (
        <TableFrame minWidth={720}>
          <thead>
            <tr>
              <Th>Мережа</Th>
              <Th>Магазини</Th>
              <Th>Вхід власника</Th>
              <Th>Тариф</Th>
            </tr>
          </thead>
          <tbody>
            {groups.length === 0 && (
              <NoteRow colSpan={4}>
                Мереж ще немає. Об’єднайте магазини одного власника — він входитиме в усі одним паролем.
              </NoteRow>
            )}
            {groups.map((group) => (
              <tr key={group.id} className={ROW} data-testid={`store-group-${group.id}`}>
                <td className={CELL}>
                  <Link to={storeGroupPath(group.id)} className="font-semibold text-sq-text hover:text-sq-blue hover:underline">
                    {group.name}
                  </Link>
                  <span className="block text-[13px] text-sq-muted">{storesText(group.stores.length)}</span>
                </td>
                <td className={`${CELL} text-[14px]`}>
                  {group.stores.length === 0 ? (
                    <span className="text-sq-muted">—</span>
                  ) : (
                    <span className="flex flex-wrap gap-x-3 gap-y-1">
                      {group.stores.map((store) => (
                        <Link key={store.id} to={`${SUPER_STORES}/${store.id}`} className="text-sq-secondary hover:text-sq-blue hover:underline">
                          {store.name}
                        </Link>
                      ))}
                    </span>
                  )}
                </td>
                <td className={`${CELL} font-mono text-[13px] text-sq-secondary`}>{groupLogin(group)}</td>
                <td className={CELL}>{group.plan ? <Pill tone="info">{STORE_GROUP_PLAN[group.plan] ?? group.plan}</Pill> : <span className="text-sq-muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      )}

      {creating && (
        <NewStoreGroupDialog
          onClose={() => setCreating(false)}
          onCreated={(group) => {
            void loadStores(true);
            navigate(storeGroupPath(group.id), { state: { created: true } });
          }}
        />
      )}
    </div>
  );
}
