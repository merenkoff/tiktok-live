// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { type FormEvent, useEffect, useState } from 'react';
import { verticalTitle } from '../lib/vertical';
import { Dialog } from '../modules/products/components/Dialog';
import { templateFor } from './lib/leadFunnel';
import { superApi, superErrorText, type SuperStoreGroup, type SuperStoreRow } from './superApi';
import { STORE_CODE_RE, suggestStoreCode } from './storeCode';
import { Button } from './ui/Button';
import { INPUT } from './ui/classes';
import { Field } from './ui/Field';

const MIN_PASSWORD = 10;

/**
 * «Новий магазин» (TechDocs/POS_ONBOARDING.md, O1): a real store for a new
 * client, its owner and — from a template — the configuration of a store that
 * already works (vertical, modules, module remotes). The password is typed
 * here by the super admin, sent once and never shown back.
 *
 * Opened from a lead's card (`lead`, СА7) it is the same form with what the
 * lead already said filled in — the owner's name, and a template of the type of
 * business they asked about — and the store it makes is linked to that lead as
 * it is made, so «лід → магазин» is one form and not two screens.
 *
 * A store may also open straight into a group of stores of one owner (СК1,
 * `storeGroup` or the «Мережа» list): its owner is then the group's person,
 * who signs in with the group's password — no login or password is typed.
 */
export function NewStoreDialog({
  stores,
  lead,
  storeGroup,
  onClose,
  onCreated,
}: {
  stores: SuperStoreRow[];
  lead?: { id: number; name: string | null; interest: string | null };
  /** Opened from a group's page: the store goes into that group. */
  storeGroup?: SuperStoreGroup;
  onClose: () => void;
  /** `leadLinked` — only for a store opened for a lead: false when the server made the store but not the link. */
  onCreated: (store: SuperStoreRow, ownerLogin: string, leadLinked?: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [templateId, setTemplateId] = useState(() => {
    if (storeGroup?.stores[0]) return String(storeGroup.stores[0].id);
    const guess = lead ? templateFor(lead.interest, stores) : null;
    return guess === null ? '' : String(guess);
  });
  // The groups a store may open into. An older server has none (404) — the list just does not show.
  const [groups, setGroups] = useState<SuperStoreGroup[]>(storeGroup ? [storeGroup] : []);
  const [groupId, setGroupId] = useState(storeGroup ? String(storeGroup.id) : '');
  useEffect(() => {
    if (storeGroup) return;
    let live = true;
    superApi.storeGroups().then(
      (list) => live && setGroups(list.filter((g) => g.person !== null)),
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [storeGroup]);
  const group = groups.find((g) => String(g.id) === groupId) ?? null;
  const [ownerName, setOwnerName] = useState(lead?.name ?? '');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveCode = codeTouched ? code : suggestStoreCode(name);
  const codeOk = STORE_CODE_RE.test(effectiveCode);
  const ready = name.trim() !== '' && codeOk && (group !== null || (login.trim().length >= 3 && password.length >= MIN_PASSWORD));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { lead_linked: leadLinked, ...created } = await superApi.createStore({
        name: name.trim(),
        slug: effectiveCode,
        template_store_id: templateId ? Number(templateId) : null,
        ...(group
          ? { store_group_id: group.id }
          : { owner_login: login.trim(), owner_password: password }),
        owner_name: ownerName.trim() || undefined,
        ...(lead ? { lead_id: lead.id } : {}),
      });
      onCreated(created, group?.person?.login ?? login.trim(), leadLinked);
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={lead ? 'Магазин для ліда' : 'Новий магазин'}
      description={
        lead
          ? `Магазин і його власник для ліда «${lead.name ?? 'без імені'}»: лід стане клієнтом, а магазин запам’ятає, з якої заявки прийшов. З шаблону береться лише налаштування — каталог, персонал, ПРРО й QR-меню в нього будуть свої.`
          : 'Для нового клієнта: магазин і його власник. З шаблону береться лише налаштування — тип, модулі та їхні джерела, вигляд меню; каталог, персонал, ПРРО й QR-меню в нього будуть свої.'
      }
      testId="new-store-dialog"
      onClose={() => !busy && onClose()}
      onSubmit={(e) => void submit(e)}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={!ready || busy}>
            {busy ? 'Створюю…' : 'Створити магазин'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 pb-2">
        <Field label="Назва">
          <input aria-label="Назва" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={INPUT} />
        </Field>
        <Field
          label="Код магазину"
          hint={
            effectiveCode && !codeOk
              ? 'Латинські малі літери, цифри й дефіс, від 3 символів, на початку літера чи цифра.'
              : 'Його вводять на касі разом із PIN. Підказка з назви — можна змінити.'
          }
          invalid={Boolean(effectiveCode) && !codeOk}
        >
          <input
            aria-label="Код магазину"
            value={effectiveCode}
            onChange={(e) => {
              setCodeTouched(true);
              setCode(e.target.value.toLowerCase());
            }}
            maxLength={41}
            spellCheck={false}
            className={`${INPUT} font-mono`}
          />
        </Field>
        <Field label="Шаблон" hint="Магазин, чиє налаштування скопіювати. Його товари й люди не копіюються.">
          <select aria-label="Шаблон" value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={INPUT}>
            <option value="">Без шаблону (одяг, модулі за замовчуванням)</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.slug} · {verticalTitle(s.vertical)}
                {'tables' in s.module_remotes ? ' · столи' : ''}
              </option>
            ))}
          </select>
        </Field>

        {groups.length > 0 && (
          <Field label="Мережа" hint="Магазин одного власника з іншими: увійде паролем мережі, окремого пароля не буде.">
            <select
              aria-label="Мережа"
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              disabled={storeGroup !== undefined}
              className={INPUT}
            >
              <option value="">Окремий магазин, свій власник</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} · {g.stores.length} маг.
                </option>
              ))}
            </select>
          </Field>
        )}

        {group ? (
          <p className="rounded-sq bg-sq-empty/70 px-3 py-2 text-[15px] text-sq-secondary" data-testid="group-owner">
            Власник — <span className="font-mono text-sq-text">{group.person?.login}</span> мережі «{group.name}»: входить у
            новий магазин тим самим паролем мережі й кодом цього магазину.
          </p>
        ) : (
          <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Ім’я власника" hint="Необов’язково, за замовчуванням «Власник».">
            <input aria-label="Ім’я власника" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} maxLength={80} className={INPUT} />
          </Field>
          <Field label="Логін власника" hint="Email або слово без пробілів.">
            <input
              aria-label="Логін власника"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              maxLength={120}
              autoComplete="off"
              spellCheck={false}
              className={INPUT}
            />
          </Field>
        </div>
        <Field
          label="Пароль власника"
          hint={`Щонайменше ${MIN_PASSWORD} символів. Передайте його власнику самі — тут він більше ніде не з’явиться.`}
          invalid={password.length > 0 && password.length < MIN_PASSWORD}
        >
          <span className="flex gap-2">
            <input
              aria-label="Пароль власника"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              className={`${INPUT} flex-1`}
            />
            <Button onClick={() => setShowPassword((v) => !v)}>{showPassword ? 'Сховати' : 'Показати'}</Button>
          </span>
        </Field>
          </>
        )}

        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
