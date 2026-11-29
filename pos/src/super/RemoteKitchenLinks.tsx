// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Віддалена кухня» on a store's page (TechDocs/POS_REMOTE_KITCHEN.md §11,
// РК4): who this cafe asks, or which cafes ask this kitchen, and the one
// button that links two stores — the link the super-admin alone writes. Only a
// café cooks, so the block shows on a café's page only; the server refuses any
// other pair by name.
//
// The link is half of what makes it work: both stores also need the
// `remote-kitchen` module connected. That used to be a sentence in the help
// text; here every link says whether each end has it, read off the stores the
// page already holds (TechDocs/POS_SUPER_ADMIN_V2.md, СА1 — the network page
// and the wizard that connects the module itself are СА3).

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { SectionHead, Segmented } from '../components/ui/Page';
import { superApi, superErrorText, type SuperKitchenLink, type SuperStoreRow } from './superApi';
import { Button } from './ui/Button';
import { FIELD, INPUT } from './ui/classes';
import { Field } from './ui/Field';
import { Pill, type PillTone } from './ui/Pill';
import { useConfirm } from './ui/useConfirm';

type Role = 'cafe' | 'kitchen';

const MODULE_ID = 'remote-kitchen';

const STATUS: Record<SuperKitchenLink['status'], { text: string; tone: PillTone }> = {
  active: { text: 'працює', tone: 'ok' },
  paused: { text: 'призупинено', tone: 'warn' },
  revoked: { text: 'відкликано', tone: 'neutral' },
};

interface Props {
  store: SuperStoreRow;
  /** Every store, when the page already holds them — the block then asks the server for nothing but the links. */
  stores?: SuperStoreRow[];
  /** How to draw another store's name as a way to its page; plain text by default. */
  storeLink?: (id: number, name: string) => ReactNode;
}

export function RemoteKitchenLinks(props: Props) {
  // A store that does not cook asks nothing of the server.
  return props.store.vertical === 'cafe' ? <LinksBlock {...props} /> : null;
}

function LinksBlock({ store, stores, storeLink }: Props) {
  const [links, setLinks] = useState<SuperKitchenLink[] | null>(null);
  const [fetched, setFetched] = useState<SuperStoreRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmSheet] = useConfirm();

  const [role, setRole] = useState<Role>('cafe');
  const [otherId, setOtherId] = useState('');
  const [title, setTitle] = useState('');
  const [phone, setPhone] = useState('');
  const [transit, setTransit] = useState('10');

  const reload = useCallback(async () => {
    try {
      setLinks(await superApi.remoteKitchenLinks(store.id));
    } catch (err) {
      setError(superErrorText(err));
    }
  }, [store.id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (stores) return undefined;
    let live = true;
    superApi
      .listStores()
      .then((rows) => {
        if (live) setFetched(rows);
      })
      .catch(() => {
        if (live) setFetched([]);
      });
    return () => {
      live = false;
    };
  }, [stores]);

  const all = stores ?? fetched;
  const others = (all ?? []).filter((s) => s.id !== store.id && s.vertical === 'cafe');
  const hasModule = (id: number): boolean | null => {
    if (id === store.id) return MODULE_ID in store.module_remotes;
    const other = all?.find((s) => s.id === id);
    return other ? MODULE_ID in other.module_remotes : null;
  };
  const nameLink = (id: number, name: string) => (storeLink ? storeLink(id, name) : name);

  // The cashier sees the kitchen by this name; the kitchen store's own name is
  // the obvious start, and the field may stay empty for it.
  const kitchenStore = role === 'cafe' ? others.find((s) => String(s.id) === otherId) : store;
  const defaultTitle = kitchenStore ? `Кухня ${kitchenStore.name}` : '';

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await reload();
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  function create() {
    const other = Number(otherId);
    const minutes = Number(transit);
    if (!other) {
      setError(role === 'cafe' ? 'Оберіть кухню' : 'Оберіть кафе');
      return;
    }
    const kitchenTitle = title.trim() || defaultTitle;
    if (!kitchenTitle) {
      setError('Вкажіть назву кухні, як її бачитиме касир');
      return;
    }
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 240) {
      setError('Дорога: від 0 до 240 хвилин');
      return;
    }
    void run(async () => {
      await superApi.createRemoteKitchenLink({
        cafe_store_id: role === 'cafe' ? store.id : other,
        kitchen_store_id: role === 'cafe' ? other : store.id,
        kitchen_title: kitchenTitle,
        kitchen_phone: phone.trim() || null,
        transit_minutes: minutes,
      });
      setOtherId('');
      setTitle('');
    });
  }

  async function revoke(link: SuperKitchenLink) {
    const yes = await confirm({
      title: 'Відкликати зв’язку?',
      message: `«${link.cafe_name}» більше не зможе питати кухню «${link.kitchen_name}». Замовлення, що вже в роботі, точка доведе до кінця.`,
      confirmLabel: 'Так, відкликати',
      tone: 'danger',
    });
    if (yes) void run(() => superApi.setRemoteKitchenLinkStatus(link.id, 'revoked'));
  }

  const selfHasModule = hasModule(store.id);

  return (
    <section className="space-y-6" aria-label="Віддалена кухня">
      <div className="space-y-2">
        <p className="max-w-3xl text-[15px] leading-relaxed text-sq-secondary">
          Точка питає кухню іншого магазину, коли буде страва, і продає її своїм чеком; кухня готує й бачить замовлення на
          своїй дошці. Зв’язку створює лише супер-адмін. Щоб вона запрацювала, в обох магазинах має бути підключено модуль
          «Віддалена кухня».
        </p>
        {selfHasModule === false && (
          <p className="max-w-3xl rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="rk-module-missing">
            У цьому магазині модуль «Віддалена кухня» ще не підключено — додайте його на вкладці «Модулі» → «Онлайн-модулі».
          </p>
        )}
      </div>

      <div className="space-y-3">
        <SectionHead title="Зв’язки" count={links?.length} />
        {links === null && !error && <p className="text-[15px] text-sq-muted">Завантажую…</p>}
        {links?.length === 0 && <p className="text-[15px] text-sq-muted">Зв’язок немає.</p>}
        {links && links.length > 0 && (
          <ul className="space-y-2" data-testid="rk-links">
            {links.map((link) => {
              const asCafe = link.cafe_store_id === store.id;
              const otherStoreId = asCafe ? link.kitchen_store_id : link.cafe_store_id;
              const otherName = asCafe ? link.kitchen_name : link.cafe_name;
              const otherHas = hasModule(otherStoreId);
              const status = STATUS[link.status];
              return (
                <li
                  key={link.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card bg-white px-4 py-3 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold text-sq-text">
                      {asCafe ? 'Кухня: ' : 'Кафе: '}
                      {nameLink(otherStoreId, otherName)}
                    </p>
                    <p className="text-[14px] text-sq-secondary">
                      касир бачить «{link.kitchen_title}» · дорога {link.transit_minutes} хв
                      {link.kitchen_phone ? ` · ${link.kitchen_phone}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Pill tone={status.tone}>{status.text}</Pill>
                    {otherHas === false && link.status !== 'revoked' && (
                      <Pill tone="warn" title="Без модуля цей магазин не побачить запитів">
                        у «{otherName}» модуль не підключено
                      </Pill>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {link.status === 'active' && (
                      <Button size="sm" disabled={busy} onClick={() => void run(() => superApi.setRemoteKitchenLinkStatus(link.id, 'paused'))}>
                        Призупинити
                      </Button>
                    )}
                    {link.status === 'paused' && (
                      <Button size="sm" disabled={busy} onClick={() => void run(() => superApi.setRemoteKitchenLinkStatus(link.id, 'active'))}>
                        Відновити
                      </Button>
                    )}
                    {link.status !== 'revoked' && (
                      <Button size="sm" variant="dangerLink" disabled={busy} onClick={() => void revoke(link)}>
                        Відкликати
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-3">
        <SectionHead title="Нова зв’язка" />
        <Segmented
          ariaLabel="Роль цього магазину"
          value={role}
          onChange={(next) => {
            setRole(next);
            setOtherId('');
          }}
          options={[
            { value: 'cafe', label: 'Цей магазин — точка, питає кухню' },
            { value: 'kitchen', label: 'Цей магазин — кухня для точки' },
          ]}
        />
        <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
          <Field
            label={role === 'cafe' ? 'Кухня' : 'Точка (кафе)'}
            hint={
              all && others.length === 0
                ? 'Інших закладів із кухнею в цій інсталяції немає.'
                : 'Лише заклади з кухнею (кафе, ресторан). У точки може бути одна кухня.'
            }
          >
            <select aria-label={role === 'cafe' ? 'Кухня' : 'Кафе'} value={otherId} onChange={(e) => setOtherId(e.target.value)} className={INPUT}>
              <option value="">{role === 'cafe' ? 'Оберіть кухню…' : 'Оберіть кафе…'}</option>
              {others.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.slug})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Назва кухні для касира" hint="Її бачить касир точки на кнопці «З кухні».">
            <input
              aria-label="Назва кухні для касира"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={defaultTitle || 'Кухня …'}
              className={INPUT}
            />
          </Field>
          <Field label="Телефон кухні" hint="Точка дзвонить, якщо кухня мовчить. Необов’язково.">
            <input aria-label="Телефон кухні" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" className={INPUT} />
          </Field>
          <Field label="Дорога, хв" hint="Скільки їде страва від кухні до точки: 0–240.">
            <input aria-label="Дорога, хв" value={transit} onChange={(e) => setTransit(e.target.value)} inputMode="numeric" className={`${FIELD} w-28`} />
          </Field>
        </div>
        <Button variant="primary" disabled={busy} onClick={create}>
          {busy ? 'Зв’язую…' : 'Зв’язати'}
        </Button>
        {error && (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        )}
      </div>
      {confirmSheet}
    </section>
  );
}
