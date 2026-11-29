// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { VERTICAL_OPTIONS } from '../../lib/vertical';
import { kindOfId, type CardDraft } from '../lib/moduleCard';
import { chipClass, INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

/**
 * The fields of a catalog card (СА3-А) — the same ones for a new module and
 * for one being edited. They are what a store's `module_remotes` entry is
 * composed from: the name, the page and the menu row the desktop till draws
 * while the bundle downloads. Once the module has loaded it draws itself.
 */
export function ModuleCardFields({
  draft,
  onChange,
  isNew,
}: {
  draft: CardDraft;
  onChange: (patch: Partial<CardDraft>) => void;
  isNew: boolean;
}) {
  const kind = kindOfId(draft.id.trim());
  const toggleVertical = (id: string) =>
    onChange({ verticals: draft.verticals.includes(id) ? draft.verticals.filter((v) => v !== id) : [...draft.verticals, id] });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Ідентифікатор" hint={isNew ? 'Як у релізі: малі латинські літери, цифри, дефіс.' : 'Не змінюється: за ним модуль знають каси.'}>
          <input
            aria-label="Ідентифікатор"
            value={draft.id}
            onChange={(e) => onChange({ id: e.target.value })}
            disabled={!isNew}
            spellCheck={false}
            placeholder="booking"
            className={`${INPUT} font-mono`}
          />
        </Field>
        <Field label="Назва">
          <input aria-label="Назва" value={draft.title} onChange={(e) => onChange({ title: e.target.value })} maxLength={80} className={INPUT} />
        </Field>
      </div>
      <Field label="Опис" hint="Один рядок для оператора: що модуль дає магазину.">
        <input aria-label="Опис" value={draft.description} onChange={(e) => onChange({ description: e.target.value })} maxLength={500} className={INPUT} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Сторінка" hint="З «/»: /tables">
          <input
            aria-label="Сторінка"
            value={draft.routePath}
            onChange={(e) => onChange({ routePath: e.target.value })}
            spellCheck={false}
            placeholder="/tables"
            className={`${INPUT} font-mono`}
          />
        </Field>
        <Field label="Підпис у меню каси" hint="Порожньо — як назва.">
          <input aria-label="Підпис у меню каси" value={draft.label} onChange={(e) => onChange({ label: e.target.value })} maxLength={40} className={INPUT} />
        </Field>
        <Field label="Порядок у меню" hint="Менше — вище.">
          <input aria-label="Порядок у меню" value={draft.order} onChange={(e) => onChange({ order: e.target.value })} inputMode="numeric" className={INPUT} />
        </Field>
        <Field label="Іконка" hint="Напр. Table.">
          <input aria-label="Іконка" value={draft.icon} onChange={(e) => onChange({ icon: e.target.value })} spellCheck={false} className={INPUT} />
        </Field>
      </div>

      <Field
        label="Для якого бізнесу"
        hint={
          kind === 'vertical'
            ? 'Модуль екрана продажу — для свого типу бізнесу, це видно з ідентифікатора.'
            : 'Нічого не позначено — для будь-якого. Магазинам іншого типу модуль не пропонується.'
        }
      >
        <span className="flex flex-wrap gap-2">
          {VERTICAL_OPTIONS.map((v) => {
            const on = kind === 'vertical' ? draft.id.trim() === `vertical-${v.id}` : draft.verticals.includes(v.id);
            return (
              <button
                key={v.id}
                type="button"
                aria-pressed={on}
                disabled={kind === 'vertical'}
                onClick={() => toggleVertical(v.id)}
                className={chipClass(on)}
              >
                {v.title}
              </button>
            );
          })}
        </span>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Порядок у каталозі" hint="Менше — вище у списку модулів.">
          <input aria-label="Порядок у каталозі" value={draft.sortOrder} onChange={(e) => onChange({ sortOrder: e.target.value })} inputMode="numeric" className={INPUT} />
        </Field>
        <label className="flex cursor-pointer items-start gap-3 self-end pb-2">
          <input
            type="checkbox"
            checked={draft.active}
            onChange={(e) => onChange({ active: e.target.checked })}
            className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]"
          />
          <span className="text-[15px] text-sq-text">
            Пропонувати магазинам
            <span className="block text-[14px] text-sq-muted">Вимкнений модуль не можна підключити; де він уже є — працює далі.</span>
          </span>
        </label>
      </div>
    </div>
  );
}
