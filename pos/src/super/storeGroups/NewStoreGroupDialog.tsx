// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { verticalTitle } from '../../lib/vertical';
import { Dialog } from '../../modules/products/components/Dialog';
import { generatePassword, MIN_OWNER_PASSWORD } from '../lib/password';
import { currencyClash, freeStores, passwordConsequence } from '../lib/storeGroups';
import { useSuperStores } from '../shell/useSuperStores';
import { superApi, superErrorText, type SuperStoreCard, type SuperStoreGroup } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';
import { ownersKnown, useOwners } from './useOwners';

type Owner = SuperStoreCard['staff'][number];

/**
 * «Нова мережа» (TechDocs/POS_STORE_GROUPS.md, СК1): stores of one owner become
 * one group whose person holds the password. Where that password comes from is
 * the operator's choice (Д7): the login and password a store's owner already
 * uses — nobody has to be told anything — or a new login and password, shown
 * here once. What happens to the other stores' passwords (Д8) is said before
 * the save, not after.
 */
export function NewStoreGroupDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (group: SuperStoreGroup) => void;
}) {
  const stores = useSuperStores((s) => s.stores);
  const free = useMemo(() => freeStores(stores ?? []), [stores]);
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<number[]>([]);
  const [staffOf, setStaffOf] = useState<Record<number, number>>({});
  const [mode, setMode] = useState<'store' | 'new'>('store');
  const [sourceId, setSourceId] = useState<number | null>(null);
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ group: SuperStoreGroup; login: string } | null>(null);
  const owners = useOwners(chosen);

  const picked = free.filter((s) => chosen.includes(s.id));
  const source = mode === 'store' ? (sourceId !== null && chosen.includes(sourceId) ? sourceId : (chosen[0] ?? null)) : null;
  const clash = currencyClash(picked);
  const unnamed = picked.filter((s) => (owners[s.id]?.length ?? 0) > 1 && !staffOf[s.id]);
  const shown = free.filter((s) => {
    const q = query.trim().toLowerCase();
    return !q || s.name.toLowerCase().includes(q) || s.slug.includes(q) || String(s.id) === q.replace('#', '');
  });
  const sourceOwner: Owner | undefined =
    source === null ? undefined : (owners[source] ?? []).find((o) => o.id === (staffOf[source] ?? owners[source]?.[0]?.id));
  // Until every chosen store's owners are read, a two-owner store looks like a one-owner one.
  const reading = !ownersKnown(owners, chosen);
  // «Як у власника магазину X» needs an owner there who signs in with a login —
  // said here, not by the server's refusal after the click.
  const sourceOwners = source === null ? undefined : owners[source];
  const sourceName = picked.find((s) => s.id === source)?.name ?? '…';
  const sourceProblem =
    mode === 'store' && Array.isArray(sourceOwners)
      ? sourceOwners.length === 0
        ? `У магазині «${sourceName}» немає активного власника — оберіть інший магазин або «Новий логін і пароль».`
        : // With two owners, only once the one to tie is chosen.
          sourceOwner && (sourceOwners.length === 1 || Boolean(staffOf[source!])) && !sourceOwner.login
          ? `Власник магазину «${sourceName}» входить без логіна — оберіть інший магазин або «Новий логін і пароль».`
          : null
      : null;
  const ready =
    name.trim() !== '' &&
    chosen.length > 0 &&
    !reading &&
    !sourceProblem &&
    !clash &&
    unnamed.length === 0 &&
    reason.trim().length >= 3 &&
    (mode === 'store' ? source !== null : login.trim().length >= 3 && !/\s/.test(login.trim()) && password.length >= MIN_OWNER_PASSWORD);

  useEffect(() => {
    void useSuperStores.getState().load();
  }, []);

  function toggle(id: number) {
    setChosen((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  }

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const group = await superApi.createStoreGroup({
        name: name.trim(),
        members: chosen.map((id) => (staffOf[id] ? { store_id: id, staff_id: staffOf[id] } : { store_id: id })),
        ...(mode === 'store' ? { source_store_id: source! } : { login: login.trim(), new_password: password }),
        reason: reason.trim(),
      });
      if (mode === 'new') setDone({ group, login: login.trim() });
      else onCreated(group);
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Dialog
        title="Мережу створено"
        size="sm"
        testId="new-store-group-dialog"
        onClose={() => onCreated(done.group)}
        footer={
          <Button variant="primary" onClick={() => onCreated(done.group)}>
            Відкрити мережу
          </Button>
        }
      >
        <div className="space-y-3 text-[15px]" role="status" aria-label="Вхід у мережу">
          <p className="text-sq-text">Передайте власникові — більше цей пароль ніде не показується.</p>
          <dl className="space-y-1 rounded-sq bg-sq-empty/70 px-3 py-2">
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-sq-secondary">Логін</dt>
              <dd className="break-all font-mono text-sq-text">{done.login}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-16 shrink-0 text-sq-secondary">Пароль</dt>
              <dd className="break-all font-mono text-sq-text" data-testid="new-group-password">
                {password}
              </dd>
            </div>
          </dl>
          <p className="text-[14px] text-sq-secondary">
            Він відкриває кожен магазин мережі з кодом того магазину. Відкриті кабінети закрито. Дію записано в журнал.
          </p>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      title="Нова мережа магазинів"
      description="Магазини одного власника: він входитиме в усі одним логіном і паролем. Каталоги, люди, каси й ПРРО в кожного магазину лишаються свої."
      testId="new-store-group-dialog"
      size="lg"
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
            {busy ? 'Створюю…' : 'Створити мережу'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 pb-2">
        <Field label="Назва мережі" hint="Як її бачите ви й, пізніше, власник у кабінеті.">
          <input aria-label="Назва мережі" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={INPUT} />
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-[14px] font-semibold text-sq-text">Магазини</legend>
          <input
            aria-label="Знайти магазин"
            placeholder="Назва, код або #id"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={INPUT}
          />
          <ul className="max-h-56 space-y-1 overflow-y-auto rounded-sq border border-sq-divider/70 p-2">
            {shown.length === 0 && <li className="px-1 text-[14px] text-sq-muted">Немає магазинів поза мережами.</li>}
            {shown.map((store) => (
              <li key={store.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded-sq px-1 py-1 text-[15px] hover:bg-sq-sidebar/60">
                  <input type="checkbox" checked={chosen.includes(store.id)} onChange={() => toggle(store.id)} aria-label={store.name} />
                  <span className="min-w-0 flex-1 truncate">{store.name}</span>
                  <span className="shrink-0 font-mono text-[12px] text-sq-muted">
                    {store.slug} · {verticalTitle(store.vertical)} · {store.currency}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {clash && (
            <p role="alert" className="text-[14px] text-sq-danger">
              {clash}
            </p>
          )}
        </fieldset>

        {picked.map((store) =>
          (owners[store.id]?.length ?? 0) > 1 ? (
            <Field key={store.id} label={`Власник у «${store.name}»`} hint="У магазині кілька власників — оберіть того, хто володіє й іншими магазинами. Решта лишаться зі своїми паролями.">
              <select
                aria-label={`Власник у «${store.name}»`}
                value={staffOf[store.id] ?? ''}
                onChange={(e) => setStaffOf((m) => ({ ...m, [store.id]: Number(e.target.value) }))}
                className={INPUT}
              >
                <option value="">Оберіть…</option>
                {owners[store.id]!.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                    {o.login ? ` · ${o.login}` : ''}
                  </option>
                ))}
              </select>
            </Field>
          ) : null
        )}

        <fieldset className="space-y-2">
          <legend className="text-[14px] font-semibold text-sq-text">Логін і пароль мережі</legend>
          <label className="flex items-start gap-2 text-[15px]">
            <input type="radio" name="source" checked={mode === 'store'} onChange={() => setMode('store')} className="mt-1" />
            <span>
              Як у власника магазину{' '}
              <select
                aria-label="Магазин, чий пароль лишається"
                value={source ?? ''}
                onChange={(e) => setSourceId(Number(e.target.value))}
                disabled={mode !== 'store' || picked.length === 0}
                className="rounded-sq border border-sq-divider bg-sq-paper px-2 py-1 text-[15px]"
              >
                {picked.length === 0 && <option value="">— оберіть магазини —</option>}
                {picked.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {sourceOwner?.login && <span className="ml-2 font-mono text-[13px] text-sq-secondary">{sourceOwner.login}</span>}
              <span className="block text-[13px] text-sq-muted">Нікому не треба казати нового пароля.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-[15px]">
            <input type="radio" name="source" checked={mode === 'new'} onChange={() => setMode('new')} className="mt-1" />
            <span>Новий логін і пароль</span>
          </label>
          {mode === 'new' && (
            <div className="grid gap-3 pl-6 sm:grid-cols-2">
              <Field label="Логін мережі" hint="Email або слово без пробілів.">
                <input
                  aria-label="Логін мережі"
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={120}
                  className={INPUT}
                />
              </Field>
              <Field label="Пароль мережі" hint={`Щонайменше ${MIN_OWNER_PASSWORD} символів.`}>
                <span className="flex gap-2">
                  <input
                    aria-label="Пароль мережі"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    className={`${INPUT} min-w-0 flex-1 font-mono`}
                  />
                  <Button onClick={() => setPassword(generatePassword())}>Згенерувати</Button>
                </span>
              </Field>
            </div>
          )}
        </fieldset>

        {reading && chosen.length > 0 && <p className="text-[14px] text-sq-muted">Читаю власників обраних магазинів…</p>}
        {sourceProblem ? (
          <p role="alert" className="text-[14px] text-sq-danger" data-testid="source-problem">
            {sourceProblem}
          </p>
        ) : (
          picked.length > 0 && (
            <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="password-consequence">
              {passwordConsequence(picked, source, sourceOwner?.login ?? login.trim())}
            </p>
          )
        )}

        <Field label="Причина" hint="Хто попросив об’єднати магазини. Потрапить у журнал.">
          <input
            aria-label="Причина"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Власник просить один вхід для точки й кухні"
            className={INPUT}
          />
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
