// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState, type FormEvent } from 'react';
import { transitOf } from '../lib/kitchenLink';
import { superApi, superErrorText, type SuperLinkSettings, type SuperNetworkLink } from '../superApi';
import { Button } from '../ui/Button';
import { FIELD, INPUT } from '../ui/classes';
import { Drawer } from '../ui/Drawer';
import { Field } from '../ui/Field';
import { toast } from '../ui/toast';

/**
 * A link's own settings (СА4): the name the cafe's cashier sees, the phone to
 * call when the kitchen is silent, the road, how long the till waits for an
 * answer and up to what time it confirms by itself. The cafe's owner has the
 * same fields in their cabinet; here the operator sets them while connecting a
 * client, without logging in as anybody.
 */
export function LinkSettingsDrawer({
  link,
  cafeName,
  kitchenName,
  onSaved,
  onClose,
}: {
  link: SuperNetworkLink;
  cafeName: string;
  kitchenName: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(link.kitchen_title);
  const [phone, setPhone] = useState(link.kitchen_phone ?? '');
  const [transit, setTransit] = useState(String(link.transit_minutes));
  const [answer, setAnswer] = useState(String(link.answer_seconds));
  const [auto, setAuto] = useState(link.auto_confirm_max_min !== null);
  const [autoMax, setAutoMax] = useState(String(link.auto_confirm_max_min ?? 40));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const road = transitOf(transit);
    const wait = Number(answer);
    const max = Number(autoMax);
    if (!title.trim()) return setError('Вкажіть назву кухні, як її бачить касир.');
    if (road === null) return setError('Дорога: від 0 до 240 хвилин.');
    if (!Number.isInteger(wait) || wait < 15 || wait > 600) return setError('Чекати відповіді: від 15 до 600 секунд.');
    if (auto && (!Number.isInteger(max) || max < 5 || max > 240)) return setError('Автопідтвердження: від 5 до 240 хвилин.');
    const body: SuperLinkSettings = {
      kitchen_title: title.trim(),
      kitchen_phone: phone.trim() || null,
      transit_minutes: road,
      answer_seconds: wait,
      auto_confirm_max_min: auto ? max : null,
    };
    setBusy(true);
    setError(null);
    try {
      await superApi.patchRemoteKitchenLink(link.id, body);
      toast(`Збережено: ${cafeName} → ${kitchenName}.`);
      onSaved();
      onClose();
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer label="Налаштування зв’язки" title="Налаштування зв’язки" subtitle={`${cafeName} → ${kitchenName}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
        <Field label="Назва кухні для касира" hint="Її бачить касир точки на кнопці «З кухні».">
          <input aria-label="Назва кухні для касира" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={INPUT} />
        </Field>
        <Field label="Телефон кухні" hint="Точка дзвонить, якщо кухня мовчить. Необов’язково.">
          <input aria-label="Телефон кухні" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={32} className={INPUT} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Дорога, хв" hint="Від кухні до точки.">
            <input aria-label="Дорога, хв" value={transit} onChange={(e) => setTransit(e.target.value)} inputMode="numeric" className={`${FIELD} w-full`} />
          </Field>
          <Field label="Чекати відповіді, с" hint="Потім каса пропонує подзвонити.">
            <input aria-label="Чекати відповіді, с" value={answer} onChange={(e) => setAnswer(e.target.value)} inputMode="numeric" className={`${FIELD} w-full`} />
          </Field>
        </div>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => setAuto(e.target.checked)}
            className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]"
          />
          <span className="text-[15px] text-sq-text">
            Каса підтверджує час сама
            <span className="block text-[14px] text-sq-muted">Коли розрахований час не довший за вказаний — без відповіді кухаря.</span>
          </span>
        </label>
        {auto && (
          <Field label="Автопідтвердження до, хв">
            <input aria-label="Автопідтвердження до, хв" value={autoMax} onChange={(e) => setAutoMax(e.target.value)} inputMode="numeric" className={`${FIELD} w-28`} />
          </Field>
        )}
        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
        <div className="flex gap-2 pt-1">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Зберігаю…' : 'Зберегти'}
          </Button>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
