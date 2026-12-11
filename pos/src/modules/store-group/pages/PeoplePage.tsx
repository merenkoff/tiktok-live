// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Працівники всіх закладів / магазинів» — `/admin/stores/people`
// (TechDocs/POS_STORE_GROUPS.md, СК5). One person works in several stores of
// the group with ONE PIN; the role and the till's closed sections stay each
// store's own («Співробітники» of that store). Here the owner of the group:
//   - adds a person to one more store («Додати в магазин» — same role, the
//     till open, the PIN typed: theirs, or a new one for every store);
//   - says that employees of two stores are one person («Це та сама людина»);
//   - renames a person and switches them off or on in every store at once;
//   - switches one store's row off or on, or unties it («Відʼєднати»).
// Every write answers the whole list, which replaces the page's; a refusal is
// shown in the server's words and the list is read again.

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { isNetworkError } from '@pos/platform';
import { PageHeader, SectionHead, Users } from '@pos/platform/ui';
import {
  addToStore,
  fetchPeople,
  mergePeople,
  patchPerson,
  setPersonPin,
  setRowActive,
  untieRow,
  type PeopleView,
  type PersonView,
} from '../lib/peopleApi';
import {
  addChoices,
  canAdd,
  mergeIds,
  mergeRefusal,
  peopleTitle,
  personKey,
  pinComplete,
  pinHint,
  pinInput,
  pinRoleOf,
  rowText,
  storeName,
  storesText,
} from '../lib/peopleWords';

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

function errorText(err: unknown, reading: boolean): string {
  if (isNetworkError(err)) return 'Немає зв’язку з сервером — спробуйте ще раз.';
  if (reading && statusOf(err) === 404) {
    return 'Працівників усіх магазинів веде лише власник кількох магазинів — і лише там, де це підключено.';
  }
  const text = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
  if (typeof text === 'string' && text.trim()) return text;
  return 'Не вдалося. Спробуйте ще раз.';
}

type Editing =
  | { kind: 'add'; key: string }
  | { kind: 'pin'; key: string }
  | { kind: 'rename'; key: string }
  | { kind: 'off'; key: string }
  | { kind: 'untie'; key: string; storeId: number };

const LINK = 'text-[14px] font-semibold text-sq-blue hover:underline disabled:opacity-50';
const DANGER = 'text-[14px] font-semibold text-sq-danger hover:underline disabled:opacity-50';
const FIELD = 'h-10 rounded-[10px] bg-sq-empty px-3 text-[15px] border-0';
const PRIMARY = 'pos-btn-primary h-10 px-4 rounded-[10px] text-[15px] disabled:opacity-50';

/** A write and the sentence its answer makes; true — it went through. */
type Act = <T extends PeopleView>(run: () => Promise<T>, done: (answer: T) => string | null) => Promise<boolean>;

export function PeoplePage() {
  const [view, setView] = useState<PeopleView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [merging, setMerging] = useState(false);

  useEffect(() => {
    fetchPeople()
      .then(setView)
      .catch((err) => setError(errorText(err, true)));
  }, []);

  const people = useMemo(() => view?.people ?? [], [view]);
  const chosenPeople = useMemo(() => people.filter((p) => chosen.has(personKey(p))), [people, chosen]);

  /** One write: its answer is the list; a refusal is said and the list read again. */
  const act: Act = async (run, done) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const answer = await run();
      setView(answer);
      setEditing(null);
      setNotice(done(answer));
      return true;
    } catch (err) {
      setError(errorText(err, false));
      if (!isNetworkError(err)) {
        await fetchPeople()
          .then(setView)
          .catch(() => undefined);
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  function toggleChosen(person: PersonView) {
    const key = personKey(person);
    setChosen((was) => {
      const next = new Set(was);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const stores = view?.stores ?? [];
  const title = peopleTitle(stores);

  return (
    <div className="space-y-7 max-w-4xl text-sq-text" data-testid="people-page">
      <PageHeader
        title={title}
        glyph={Users}
        subtitle="Одна людина — один PIN у всіх магазинах, де вона працює. Роль і доступ до каси — у «Співробітниках» кожного магазину свої."
      />

      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl bg-sq-blue/10 px-4 py-3 text-[15px]" data-testid="people-notice">
          {notice}
        </p>
      )}

      {!view && !error && <p className="text-sm text-sq-secondary">Завантаження…</p>}

      {view && (
        <section aria-label="Люди" className="space-y-3">
          <SectionHead title={view.group.name} count={people.length} />
          {people.length === 0 ? (
            <p className="text-[15px] text-sq-secondary" data-testid="people-empty">
              Поки нікого, крім власника. Додайте продавців у «Співробітниках» кожного магазину.
            </p>
          ) : (
            <ul>
              {people.map((person) => (
                <PersonCard
                  key={personKey(person)}
                  view={view}
                  person={person}
                  busy={busy}
                  editing={editing?.key === personKey(person) ? editing : null}
                  chosen={chosen.has(personKey(person))}
                  onChoose={() => toggleChosen(person)}
                  onEdit={setEditing}
                  act={act}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {view && chosenPeople.length > 0 && (
        <MergeBar
          view={view}
          chosen={chosenPeople}
          open={merging}
          busy={busy}
          onOpen={() => setMerging(true)}
          onCancel={() => {
            setMerging(false);
            setChosen(new Set());
          }}
          onMerge={async (pin, name) => {
            const ok = await act(
              () => mergePeople({ staff_ids: mergeIds(chosenPeople), pin, display_name: name }),
              (answer) => `${name} — тепер одна людина з одним PIN: ${storesText(answer.pin_stores)}.`
            );
            if (ok) {
              setMerging(false);
              setChosen(new Set());
            }
          }}
        />
      )}
    </div>
  );
}

function PersonCard({
  view,
  person,
  busy,
  editing,
  chosen,
  onChoose,
  onEdit,
  act,
}: {
  view: PeopleView;
  person: PersonView;
  busy: boolean;
  editing: Editing | null;
  chosen: boolean;
  onChoose: () => void;
  onEdit: (editing: Editing | null) => void;
  act: Act;
}) {
  const key = personKey(person);
  const id = person.person_id;
  const several = person.rows.length > 1;
  return (
    <li className="py-3 shadow-[0_1px_0_#E6E8EC]" data-testid={`person-${key}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <input
          type="checkbox"
          checked={chosen}
          onChange={onChoose}
          aria-label={`Обрати: ${person.display_name}`}
          data-testid={`person-pick-${key}`}
        />
        <span className={`min-w-0 flex-1 text-base font-semibold truncate ${person.is_active ? '' : 'text-sq-muted'}`}>
          {person.display_name}
        </span>
        {id != null && !person.is_active && (
          <span className="h-[22px] px-2 rounded-md bg-sq-danger/10 text-sq-danger text-xs font-semibold inline-flex items-center">
            вимкнено всюди
          </span>
        )}
        {id != null && several && (
          <span className="h-[22px] px-2 rounded-md bg-sq-blue/10 text-sq-blue text-xs font-semibold inline-flex items-center">
            спільний PIN
          </span>
        )}
      </div>

      <ul className="mt-1 pl-7 space-y-1">
        {person.rows.map((row) => (
          <li key={row.staff_id} className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid={`person-row-${row.staff_id}`}>
            <span className={`text-[15px] ${row.is_active ? '' : 'text-sq-muted'}`}>«{storeName(view, row.store_id)}»</span>
            <span className="text-[13px] text-sq-secondary">{rowText(row)}</span>
            {id != null && (
              <span className="ml-auto flex gap-4">
                <button
                  type="button"
                  className={row.is_active ? DANGER : LINK}
                  disabled={busy || (!row.is_active && !person.is_active)}
                  title={!row.is_active && !person.is_active ? 'Спершу увімкніть у всіх магазинах' : undefined}
                  onClick={() =>
                    void act(
                      () => setRowActive(id, row.store_id, !row.is_active),
                      () =>
                        row.is_active
                          ? `${person.display_name} більше не працює в «${storeName(view, row.store_id)}».`
                          : `${person.display_name} знову працює в «${storeName(view, row.store_id)}».`
                    )
                  }
                >
                  {row.is_active ? 'Вимкнути тут' : 'Увімкнути тут'}
                </button>
                <button
                  type="button"
                  className={LINK}
                  disabled={busy}
                  onClick={() => onEdit({ kind: 'untie', key, storeId: row.store_id })}
                >
                  Відʼєднати
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-2 pl-7 flex flex-wrap gap-4">
        {canAdd(view, person) && (
          <button type="button" className={LINK} disabled={busy} onClick={() => onEdit({ kind: 'add', key })}>
            Додати в магазин
          </button>
        )}
        {id != null && (
          <>
            <button type="button" className={LINK} disabled={busy} onClick={() => onEdit({ kind: 'pin', key })}>
              PIN
            </button>
            <button type="button" className={LINK} disabled={busy} onClick={() => onEdit({ kind: 'rename', key })}>
              Перейменувати
            </button>
            {person.is_active ? (
              <button type="button" className={DANGER} disabled={busy} onClick={() => onEdit({ kind: 'off', key })}>
                Вимкнути всюди
              </button>
            ) : (
              <button
                type="button"
                className={LINK}
                disabled={busy}
                onClick={() =>
                  void act(
                    () => patchPerson(id, { is_active: true }),
                    () => `${person.display_name} знову працює — там, де не вимкнено окремо.`
                  )
                }
              >
                Увімкнути всюди
              </button>
            )}
          </>
        )}
      </div>

      {editing?.kind === 'add' && (
        <AddForm view={view} person={person} busy={busy} onCancel={() => onEdit(null)} act={act} />
      )}
      {editing?.kind === 'pin' && id != null && (
        <PinForm person={person} busy={busy} onCancel={() => onEdit(null)} act={act} personId={id} />
      )}
      {editing?.kind === 'rename' && id != null && (
        <RenameForm person={person} busy={busy} onCancel={() => onEdit(null)} act={act} personId={id} />
      )}
      {editing?.kind === 'off' && id != null && (
        <Confirm
          text={`Вимкнути ${person.display_name} в усіх магазинах? Людина вийде з усіх кас одразу; увімкнути можна тут же.`}
          yes="Вимкнути всюди"
          busy={busy}
          onCancel={() => onEdit(null)}
          onYes={() =>
            void act(
              () => patchPerson(id, { is_active: false }),
              () => `${person.display_name} більше не входить у жодну касу.`
            )
          }
        />
      )}
      {editing?.kind === 'untie' && id != null && (
        <Confirm
          text={`Відʼєднати «${storeName(view, editing.storeId)}»? Там лишиться окремий працівник із тим самим іменем, роллю й PIN — далі його PIN не зміниться разом з іншими магазинами.`}
          yes="Відʼєднати"
          busy={busy}
          onCancel={() => onEdit(null)}
          onYes={() =>
            void act(
              () => untieRow(id, editing.storeId),
              () => `«${storeName(view, editing.storeId)}» відʼєднано.`
            )
          }
        />
      )}
    </li>
  );
}


function PinField({
  value,
  onChange,
  role,
  label = 'PIN',
}: {
  value: string;
  onChange: (value: string) => void;
  role: 'seller' | 'marketer';
  label?: string;
}) {
  return (
    <input
      className={`${FIELD} w-36 tabular-nums`}
      inputMode="numeric"
      autoComplete="off"
      aria-label={label}
      placeholder={pinHint(role)}
      value={value}
      onChange={(e) => onChange(pinInput(e.target.value))}
    />
  );
}

function AddForm({
  view,
  person,
  busy,
  onCancel,
  act,
}: {
  view: PeopleView;
  person: PersonView;
  busy: boolean;
  onCancel: () => void;
  act: Act;
}) {
  const choices = addChoices(view, person);
  const first = choices.find((c) => c.refused === null);
  const [storeId, setStoreId] = useState<number | null>(first?.store.id ?? null);
  const [pin, setPin] = useState('');
  const role = pinRoleOf([person]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (storeId == null || !pinComplete(pin, role)) return;
    const target = storeName(view, storeId);
    void act(
      () => addToStore({ staff_id: person.rows[0].staff_id, store_id: storeId, pin }),
      (answer) =>
        answer.pin_changed
          ? `${person.display_name} тепер працює в «${target}». Новий PIN діє в: ${storesText(answer.pin_stores)}.`
          : `${person.display_name} тепер працює в «${target}» — з тим самим PIN.`
    );
  }

  return (
    <form onSubmit={submit} className="mt-3 ml-7 rounded-xl bg-sq-empty/60 p-3 space-y-2" data-testid={`add-form-${personKey(person)}`}>
      <p className="text-[14px] text-sq-secondary">
        Та сама роль, уся каса відкрита. Введіть PIN, який людина вже має, — або новий: тоді він стане її PIN у всіх
        магазинах.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <select
          className={FIELD}
          aria-label="Магазин"
          value={storeId ?? ''}
          onChange={(e) => setStoreId(Number(e.target.value) || null)}
        >
          {choices.map((c) => (
            <option key={c.store.id} value={c.store.id} disabled={c.refused !== null}>
              {c.store.name}
              {c.refused ? ` — ${c.refused}` : ''}
            </option>
          ))}
        </select>
        <PinField value={pin} onChange={setPin} role={role} />
        <button type="submit" className={PRIMARY} disabled={busy || storeId == null || !pinComplete(pin, role)}>
          Додати
        </button>
        <button type="button" className={LINK} onClick={onCancel}>
          Скасувати
        </button>
      </div>
    </form>
  );
}

function PinForm({
  person,
  personId,
  busy,
  onCancel,
  act,
}: {
  person: PersonView;
  personId: number;
  busy: boolean;
  onCancel: () => void;
  act: Act;
}) {
  const [pin, setPin] = useState('');
  const role = pinRoleOf([person]);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!pinComplete(pin, role)) return;
    void act(
      () => setPersonPin(personId, pin),
      (answer) => `${person.display_name}: новий PIN діє в ${storesText(answer.pin_stores)}.`
    );
  }
  return (
    <form onSubmit={submit} className="mt-3 ml-7 flex flex-wrap items-center gap-3" data-testid={`pin-form-${personKey(person)}`}>
      <span className="text-[14px] text-sq-secondary">Новий PIN для всіх магазинів:</span>
      <PinField value={pin} onChange={setPin} role={role} label="Новий PIN" />
      <button type="submit" className={PRIMARY} disabled={busy || !pinComplete(pin, role)}>
        Зберегти
      </button>
      <button type="button" className={LINK} onClick={onCancel}>
        Скасувати
      </button>
    </form>
  );
}

function RenameForm({
  person,
  personId,
  busy,
  onCancel,
  act,
}: {
  person: PersonView;
  personId: number;
  busy: boolean;
  onCancel: () => void;
  act: Act;
}) {
  const [name, setName] = useState(person.display_name);
  function submit(e: FormEvent) {
    e.preventDefault();
    const next = name.trim();
    if (!next || next === person.display_name) return;
    void act(
      () => patchPerson(personId, { display_name: next }),
      () => `Тепер ${next} — в усіх магазинах.`
    );
  }
  return (
    <form onSubmit={submit} className="mt-3 ml-7 flex flex-wrap items-center gap-3" data-testid={`rename-form-${personKey(person)}`}>
      <input className={`${FIELD} min-w-[14rem]`} aria-label="Імʼя" value={name} onChange={(e) => setName(e.target.value)} />
      <button type="submit" className={PRIMARY} disabled={busy || !name.trim() || name.trim() === person.display_name}>
        Зберегти
      </button>
      <button type="button" className={LINK} onClick={onCancel}>
        Скасувати
      </button>
    </form>
  );
}

function Confirm({
  text,
  yes,
  busy,
  onYes,
  onCancel,
}: {
  text: string;
  yes: string;
  busy: boolean;
  onYes: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-3 ml-7 rounded-xl bg-sq-empty/60 p-3 space-y-2" role="group" aria-label={yes}>
      <p className="text-[14px]">{text}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={PRIMARY} disabled={busy} onClick={onYes}>
          {yes}
        </button>
        <button type="button" className={LINK} onClick={onCancel}>
          Скасувати
        </button>
      </div>
    </div>
  );
}

function MergeBar({
  view,
  chosen,
  open,
  busy,
  onOpen,
  onCancel,
  onMerge,
}: {
  view: PeopleView;
  chosen: PersonView[];
  open: boolean;
  busy: boolean;
  onOpen: () => void;
  onCancel: () => void;
  onMerge: (pin: string, name: string) => void;
}) {
  const refusal = mergeRefusal(view, chosen);
  const names = [...new Set(chosen.map((p) => p.display_name))];
  const already = chosen.find((p) => p.person_id != null);
  // The name the owner picked by hand; until then — the name of the one who
  // is a person already (theirs is in several stores), else the first chosen.
  // Worked out from the selection as it is NOW: the bar is mounted by the first
  // tick, and a person ticked second must not be renamed to the first row's name.
  const [picked, setName] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const role = pinRoleOf(chosen);
  const nameOk = picked != null && names.includes(picked) ? picked : (already?.display_name ?? names[0] ?? '');

  function submit(e: FormEvent) {
    e.preventDefault();
    if (refusal || !pinComplete(pin, role)) return;
    onMerge(pin, nameOk);
  }

  return (
    <div className="sticky bottom-4 z-20 rounded-card bg-sq-surface shadow-card" data-testid="merge-bar">
      <form onSubmit={submit} className="px-4 py-3 space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[15px] font-semibold">Обрано: {chosen.map((p) => p.display_name).join(', ')}</span>
          {!open && (
            <button type="button" className={PRIMARY} disabled={busy || refusal !== null} onClick={onOpen}>
              Це та сама людина
            </button>
          )}
          <button type="button" className={LINK} onClick={onCancel}>
            Скасувати
          </button>
        </div>
        {refusal && chosen.length > 1 && <p className="text-[14px] text-sq-danger">{refusal}</p>}
        {open && !refusal && (
          <div className="flex flex-wrap items-center gap-3">
            {names.length > 1 && (
              <select className={FIELD} aria-label="Імʼя" value={nameOk} onChange={(e) => setName(e.target.value)}>
                {names.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            )}
            <PinField value={pin} onChange={setPin} role={role} label="PIN для всіх магазинів" />
            <button type="submit" className={PRIMARY} disabled={busy || !pinComplete(pin, role)}>
              Обʼєднати
            </button>
            <span className="text-[13px] text-sq-muted">
              PIN стане спільним у всіх їхніх магазинах; ролі й доступ до каси лишаться, як були.
            </span>
          </div>
        )}
      </form>
    </div>
  );
}
