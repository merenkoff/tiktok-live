// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { type FormEvent, useState } from 'react';
import { verticalTitle } from '../lib/vertical';
import { Dialog } from '../modules/products/components/Dialog';
import { templateFor } from './lib/leadFunnel';
import { superApi, superErrorText, type SuperStoreRow } from './superApi';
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
 */
export function NewStoreDialog({
  stores,
  lead,
  onClose,
  onCreated,
}: {
  stores: SuperStoreRow[];
  lead?: { id: number; name: string | null; interest: string | null };
  onClose: () => void;
  /** `leadLinked` — only for a store opened for a lead: false when the server made the store but not the link. */
  onCreated: (store: SuperStoreRow, ownerLogin: string, leadLinked?: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [templateId, setTemplateId] = useState(() => {
    const guess = lead ? templateFor(lead.interest, stores) : null;
    return guess === null ? '' : String(guess);
  });
  const [ownerName, setOwnerName] = useState(lead?.name ?? '');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveCode = codeTouched ? code : suggestStoreCode(name);
  const codeOk = STORE_CODE_RE.test(effectiveCode);
  const ready = name.trim() !== '' && codeOk && login.trim().length >= 3 && password.length >= MIN_PASSWORD;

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
        owner_login: login.trim(),
        owner_password: password,
        owner_name: ownerName.trim() || undefined,
        ...(lead ? { lead_id: lead.id } : {}),
      });
      onCreated(created, login.trim(), leadLinked);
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

        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
