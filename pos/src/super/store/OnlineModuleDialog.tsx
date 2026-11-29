// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState, type FormEvent } from 'react';
import { validateRemoteEntryInput } from '../../lib/moduleRemoteForm';
import { Dialog } from '../../modules/products/components/Dialog';
import type { ModuleRemoteEntry } from '../../types';
import { ProbeNote } from '../ProbeNote';
import { useProbe } from '../probe';
import { applyEntryEdit, fieldsOf, type RemoteEntryFields } from '../lib/remoteEntryEdit';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

const EMPTY: RemoteEntryFields = { title: '', url: '', routePath: '', order: '90', icon: '' };

/**
 * «Підключити модуль» / «Змінити модуль»: an online module's entry in a
 * store's `module_remotes`, as a form with a name over every field.
 *
 * It replaced six bare inputs whose only labels were their placeholders
 * («id (напр. stocktake)», «URL remote-entry.js») and which could not be
 * edited afterwards. «Перевірити джерело» reads the signed manifest and, for a
 * new module, fills in the identifier it names — the one field the operator
 * used to copy out of a release address by eye.
 */
export function OnlineModuleDialog({
  editing,
  takenIds,
  onDone,
  onClose,
}: {
  /** The entry being changed; absent — a new module. */
  editing?: { id: string; entry: ModuleRemoteEntry };
  takenIds: ReadonlySet<string>;
  onDone: (id: string, entry: ModuleRemoteEntry) => void;
  onClose: () => void;
}) {
  const [id, setId] = useState(editing?.id ?? '');
  const [fields, setFields] = useState<RemoteEntryFields>(() => (editing ? fieldsOf(editing.entry) : EMPTY));
  const [error, setError] = useState<string | null>(null);
  const [probe, runProbe] = useProbe();

  const set = (patch: Partial<RemoteEntryFields>) => setFields((f) => ({ ...f, ...patch }));

  async function check() {
    const res = await runProbe(fields.url, editing ? editing.id : id.trim() || null);
    // A new module takes its identifier from the manifest the source signed.
    if (!editing && res.state === 'ok' && !id.trim()) setId(res.info.moduleId);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (editing) {
      const res = applyEntryEdit(editing.id, editing.entry, fields);
      if (!res.ok) return setError(res.error);
      return onDone(editing.id, res.entry);
    }
    const res = validateRemoteEntryInput({ id, ...fields, takenIds });
    if (!res.ok) return setError(res.error);
    return onDone(res.id, res.entry);
  }

  return (
    <Dialog
      title={editing ? `Змінити «${editing.entry.title}»` : 'Підключити модуль'}
      description={
        editing
          ? 'Зміни потраплять до магазину після «Зберегти» внизу сторінки.'
          : 'Модуль, якого немає в застосунку: каса завантажить його з джерела. Запис додасться до чернетки — у магазин він потрапить після «Зберегти».'
      }
      testId="online-module-dialog"
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose}>Скасувати</Button>
          <Button type="submit" variant="primary">
            {editing ? 'Готово' : 'Додати'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 pb-2">
        <Field
          label="Джерело"
          hint="Адреса файлу remote-entry.js з релізу модуля: https://…, шлях від кореня /… або http://localhost."
        >
          <span className="flex gap-2">
            <input
              aria-label="Джерело"
              value={fields.url}
              onChange={(e) => set({ url: e.target.value })}
              spellCheck={false}
              placeholder="https://cdn.jsdelivr.net/gh/…/remote-entry.js"
              className={`${INPUT} flex-1`}
            />
            <Button disabled={!fields.url.trim()} onClick={() => void check()}>
              Перевірити
            </Button>
          </span>
        </Field>
        <ProbeNote probe={probe} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Ідентифікатор" hint={editing ? 'Не змінюється: за ним модуль знають каси.' : 'Як у релізі: малі латинські літери, цифри, дефіс.'}>
            <input
              aria-label="Ідентифікатор"
              value={id}
              onChange={(e) => setId(e.target.value)}
              disabled={Boolean(editing)}
              spellCheck={false}
              placeholder="stocktake"
              className={`${INPUT} font-mono`}
            />
          </Field>
          <Field label="Назва в меню">
            <input aria-label="Назва в меню" value={fields.title} onChange={(e) => set({ title: e.target.value })} maxLength={80} className={INPUT} />
          </Field>
          <Field label="Адреса сторінки" hint="З «/»: /stocktake">
            <input
              aria-label="Адреса сторінки"
              value={fields.routePath}
              onChange={(e) => set({ routePath: e.target.value })}
              spellCheck={false}
              placeholder="/stocktake"
              className={`${INPUT} font-mono`}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Порядок у меню" hint="Менше — вище.">
              <input aria-label="Порядок у меню" value={fields.order} onChange={(e) => set({ order: e.target.value })} inputMode="numeric" className={INPUT} />
            </Field>
            <Field label="Іконка" hint="Напр. Video.">
              <input aria-label="Іконка" value={fields.icon} onChange={(e) => set({ icon: e.target.value })} spellCheck={false} className={INPUT} />
            </Field>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
