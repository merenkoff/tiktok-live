// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Dialog } from '../../modules/products/components/Dialog';
import {
  cafeChoices,
  connectPlan,
  defaultKitchenTitle,
  groupWarning,
  kitchenChoices,
  transitOf,
  type ConnectStep,
  type StoreChoice,
} from '../lib/kitchenLink';
import { useKitchenNetwork } from '../shell/useKitchenNetwork';
import { useModuleCatalog } from '../shell/useModuleCatalog';
import { useSuperStores } from '../shell/useSuperStores';
import { superApi, superErrorText, type SuperKitchenNetwork, type SuperNetworkStore } from '../superApi';
import { Button } from '../ui/Button';
import { FIELD, INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

type Step = 1 | 2 | 3 | 'done';

const STEPS: Array<{ step: Step; label: string }> = [
  { step: 1, label: 'Хто з ким' },
  { step: 2, label: 'Як це бачить касир' },
  { step: 3, label: 'Готовність' },
];

interface Done {
  cafe: SuperNetworkStore;
  kitchen: SuperNetworkStore;
  connected: Array<{ store_id: number; modules: string[] }>;
}

/**
 * «Зв’язати кухню й точку» in three steps (TechDocs/POS_SUPER_ADMIN_V2.md, СА4).
 *
 * The form this replaced wrote the link and left the rest to the operator's
 * memory: both stores also need the «Віддалена кухня» module, and a store
 * without its café screen needs that too. Here the last step says what each
 * end has and what will be connected — from the catalog, each module's current
 * release — and one button does all of it. A module that cannot be connected
 * stops the link before anything is written, with the reason beside it.
 */
export function LinkWizard({
  network,
  preset,
  onLinked,
  onClose,
}: {
  network: SuperKitchenNetwork;
  /** A side the caller already knows — a store's own tab opens the wizard with it. */
  preset?: { kitchenId?: number; cafeId?: number };
  /** The link is written: what the page holds is stale. */
  onLinked: () => void;
  onClose: () => void;
}) {
  const { catalog, missing: catalogMissing, error: catalogError, loading: catalogLoading, load: loadCatalog } = useModuleCatalog();
  const [step, setStep] = useState<Step>(1);
  const [kitchenId, setKitchenId] = useState<number | null>(preset?.kitchenId ?? null);
  const [cafeId, setCafeId] = useState<number | null>(preset?.cafeId ?? null);
  // `null` — not typed yet: the field then shows the default. An empty string
  // is the operator's own, or the field could never be cleared to retype it.
  const [title, setTitle] = useState<string | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [transit, setTransit] = useState('10');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const kitchens = useMemo(() => kitchenChoices(network, cafeId), [network, cafeId]);
  const cafes = useMemo(() => cafeChoices(network, kitchenId), [network, kitchenId]);
  const kitchen = network.stores.find((s) => s.id === kitchenId) ?? null;
  const cafe = network.stores.find((s) => s.id === cafeId) ?? null;
  const cafeReason = cafes.find((c) => c.store.id === cafeId)?.reason ?? null;

  // What the cashier sees starts as the kitchen's own name, the phone as the
  // one the kitchen publishes; both stay the operator's once typed.
  const shownTitle = title ?? defaultKitchenTitle(kitchen);
  const shownPhone = phone ?? kitchen?.public_phone ?? '';

  const plans: Array<{ store: SuperNetworkStore; role: string; steps: ConnectStep[] }> =
    kitchen && cafe
      ? [
          { store: kitchen, role: 'Кухня', steps: connectPlan(kitchen, catalog?.modules ?? null) },
          { store: cafe, role: 'Точка', steps: connectPlan(cafe, catalog?.modules ?? null) },
        ]
      : [];
  const blocked = plans.flatMap((p) => p.steps.filter((s) => s.blocked).map((s) => ({ ...s, store: p.store })));
  // A module to connect and no catalog read yet: which release, and whether
  // there is one, is not known — wait for it rather than guess either way.
  const awaitingCatalog = !catalog && plans.some((p) => p.steps.length > 0);

  function next(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (step === 1) {
      if (!kitchen) return setError('Оберіть кухню.');
      if (!cafe) return setError('Оберіть точку.');
      if (cafeReason) return setError(`«${cafe.name}»: ${cafeReason}.`);
      return setStep(2);
    }
    if (step === 2) {
      if (!shownTitle.trim()) return setError('Вкажіть назву кухні, як її бачитиме касир.');
      if (transitOf(transit) === null) return setError('Дорога: від 0 до 240 хвилин.');
      return setStep(3);
    }
    if (step === 3) void link();
    return undefined;
  }

  async function link() {
    if (!kitchen || !cafe) return;
    setBusy(true);
    try {
      const res = await superApi.createRemoteKitchenLink({
        cafe_store_id: cafe.id,
        kitchen_store_id: kitchen.id,
        kitchen_title: shownTitle.trim(),
        kitchen_phone: shownPhone.trim() || null,
        transit_minutes: transitOf(transit) ?? 10,
        connect_modules: true,
      });
      setDone({ cafe, kitchen, connected: res.connected });
      setStep('done');
      onLinked();
    } catch (err) {
      setError(superErrorText(err));
      // The server connects one end's modules before the other's and links last,
      // so a refusal may come after some of it is done: read both lists again,
      // and step 3 shows what each end has now.
      void useKitchenNetwork.getState().load(true);
      void useSuperStores.getState().load(true);
    } finally {
      setBusy(false);
    }
  }

  const select = (label: string, value: number | null, choices: StoreChoice[], onChange: (id: number | null) => void, placeholder: string) => (
    <select
      aria-label={label}
      value={value ?? ''}
      onChange={(e) => {
        onChange(e.target.value ? Number(e.target.value) : null);
        setError(null);
      }}
      className={INPUT}
    >
      <option value="">{placeholder}</option>
      {choices.map(({ store, reason }) => (
        <option key={store.id} value={store.id} disabled={Boolean(reason)}>
          {store.name} ({store.slug}){reason ? ` — ${reason}` : ''}
        </option>
      ))}
    </select>
  );

  return (
    <Dialog
      title="Зв’язати кухню й точку"
      description={
        step === 'done'
          ? undefined
          : 'Точка питає кухню, коли буде страва, і продає її своїм чеком; кухня готує й бачить замовлення на своїй дошці.'
      }
      testId="link-wizard"
      size="lg"
      onClose={onClose}
      onSubmit={step === 'done' ? undefined : next}
      footer={
        step === 'done' ? (
          <Button variant="primary" onClick={onClose}>
            Готово
          </Button>
        ) : (
          <>
            <Button onClick={step === 1 ? onClose : () => setStep((step - 1) as Step)} disabled={busy}>
              {step === 1 ? 'Скасувати' : 'Назад'}
            </Button>
            <Button type="submit" variant="primary" disabled={busy || (step === 3 && (blocked.length > 0 || awaitingCatalog))}>
              {step === 3 ? (busy ? 'Зв’язую…' : 'Зв’язати') : 'Далі'}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-5 pb-2">
        {step !== 'done' && (
          <ol className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]" aria-label="Кроки">
            {STEPS.map((s, i) => (
              <li
                key={s.label}
                aria-current={s.step === step ? 'step' : undefined}
                className={s.step === step ? 'font-semibold text-sq-blue' : 'text-sq-muted'}
              >
                {i + 1}. {s.label}
              </li>
            ))}
          </ol>
        )}

        {step === 1 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Кухня" hint="Заклад, що готує. Одна кухня може готувати для кількох точок.">
              {select('Кухня', kitchenId, kitchens, setKitchenId, 'Оберіть кухню…')}
            </Field>
            <Field label="Точка" hint="Заклад, що продає страви кухні своїм чеком. У точки може бути одна кухня.">
              {select('Точка', cafeId, cafes, setCafeId, 'Оберіть точку…')}
            </Field>
            {network.stores.length < 2 && (
              <p className="text-[14px] text-sq-muted sm:col-span-2">
                Зв’язати можна лише два заклади з кухнею (кафе, ресторан), а в цій інсталяції такий один.
              </p>
            )}
          </div>
        )}

        {step === 2 && kitchen && cafe && (
          <div className="grid gap-4 sm:grid-cols-2">
            <p className="text-[15px] text-sq-secondary sm:col-span-2">
              <span className="font-semibold text-sq-text">{cafe.name}</span> питатиме кухню{' '}
              <span className="font-semibold text-sq-text">{kitchen.name}</span>.
            </p>
            <Field label="Назва кухні для касира" hint="Її бачить касир точки на кнопці «З кухні».">
              <input aria-label="Назва кухні для касира" value={shownTitle} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={INPUT} />
            </Field>
            <Field label="Телефон кухні" hint="Точка дзвонить, якщо кухня мовчить. Необов’язково.">
              <input aria-label="Телефон кухні" value={shownPhone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={32} className={INPUT} />
            </Field>
            <Field label="Дорога, хв" hint="Скільки їде страва від кухні до точки: 0–240.">
              <input aria-label="Дорога, хв" value={transit} onChange={(e) => setTransit(e.target.value)} inputMode="numeric" className={`${FIELD} w-28`} />
            </Field>
          </div>
        )}

        {step === 3 && kitchen && cafe && (
          <div className="space-y-4">
            <p className="text-[15px] text-sq-secondary">
              Касир «{cafe.name}» бачитиме «{shownTitle.trim()}», дорога {transitOf(transit)} хв
              {shownPhone.trim() ? `, телефон ${shownPhone.trim()}` : ''}.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {plans.map(({ store, role, steps }) => (
                <div
                  key={store.id}
                  data-testid={`wizard-end-${store.id}`}
                  className="space-y-1.5 rounded-card px-4 py-3 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]"
                >
                  <p className="text-[15px] font-semibold text-sq-text">
                    <span className="font-normal text-sq-muted">{role}</span> {store.name}
                  </p>
                  {steps.length === 0 ? (
                    <p className="text-[14px] text-sq-success-ink">Усі модулі вже підключено.</p>
                  ) : (
                    <ul className="space-y-1 text-[14px]">
                      {steps.map((s) => (
                        <li key={s.id} className={s.blocked ? 'text-sq-danger' : 'text-sq-text'}>
                          {s.blocked ? (
                            <>
                              «{s.title}» не підключити: {s.blocked}.{' '}
                              <Link to={`/super/modules/${s.id}`} className="font-semibold underline" onClick={onClose}>
                                До модуля
                              </Link>
                            </>
                          ) : (
                            <>
                              Буде підключено «{s.title}»{s.version ? ` · версія ${s.version}` : ''}
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
            {awaitingCatalog && (
              <p role={catalogError ? 'alert' : undefined} className="flex flex-wrap items-center gap-3 text-[14px] text-sq-secondary">
                {catalogError
                  ? `Каталог модулів не прочитано: ${catalogError}`
                  : catalogMissing
                    ? 'На сервері немає каталогу модулів — підключіть модулі на сторінці магазину.'
                    : 'Читаю каталог модулів…'}
                {catalogError && (
                  <Button onClick={() => void loadCatalog(true)} disabled={catalogLoading}>
                    Спробувати ще раз
                  </Button>
                )}
              </p>
            )}
            {groupWarning(cafe, kitchen) && (
              <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="group-warning">
                {groupWarning(cafe, kitchen)}
              </p>
            )}
            {blocked.length > 0 && (
              <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900">
                Зв’язка не запрацює без цих модулів, тож її не буде створено. Зареєструйте реліз на сторінці модуля й поверніться.
              </p>
            )}
          </div>
        )}

        {step === 'done' && done && (
          <div className="space-y-4" data-testid="wizard-done">
            <p className="text-[17px] font-semibold text-sq-text">
              «{done.cafe.name}» тепер питає кухню «{done.kitchen.name}».
            </p>
            {done.connected.length > 0 && (
              <ul className="space-y-1 text-[15px] text-sq-secondary">
                {done.connected.map((c) => {
                  const store = c.store_id === done.kitchen.id ? done.kitchen : done.cafe;
                  return (
                    <li key={c.store_id}>
                      {store.name}: підключено {c.modules.map((id) => catalog?.modules.find((m) => m.id === id)?.title ?? id).join(', ')}.
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="space-y-1.5 rounded-card bg-sq-empty/70 px-4 py-3">
              <p className="text-[14px] font-semibold text-sq-text">Що лишилося власникам</p>
              <ul className="list-disc space-y-1 pl-5 text-[14px] text-sq-secondary">
                <li>
                  {done.cafe.name}: у кабінеті «Віддалена кухня» → «Імпорт меню кухні» — обрати страви й поставити свої ціни. Доти
                  касі нічого питати.
                </li>
                <li>Обидва: на «Співробітники» → «Доступ» перевірити, кому з продавців відкрито розділ «Віддалена кухня».</li>
                <li>
                  {done.kitchen.name}: на комп’ютері кухні в «Обладнанні» вибрати «Принтер кухні» — там друкуються тікети «П-…»
                  оплачених замовлень точки.
                </li>
                <li>
                  {done.cafe.name}: за бажанням на комп’ютері точки в «Обладнанні» вибрати принтер для «Талон гостю (віддалена
                  кухня)» — гість отримає талон із часом, коли буде страва.
                </li>
                <li>Каси побачать модуль після наступного входу.</li>
              </ul>
            </div>
          </div>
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
