// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Доставка» (track ДС, phase ДС2): the store's Nova Poshta account — one key
// and one sender for the broadcast and the website alike (ДС1 keeps them on
// the store, encrypted). Shown only where `tiktok-live` or `online-store` is
// connected; the server answers 404 elsewhere.
//
// Rules the page keeps:
// - The key is write-only. The server says only `secrets_set`; a blank field
//   is «keep what is stored», «Стерти ключ» an explicit act asked twice.
// - The sender is Nova Poshta's own references, picked from what the account
//   lists (senders and their contact persons) and from its address book (city,
//   then the warehouse the parcels are handed in at) — never typed. Saved
//   whole, as the server replaces it whole.
// - The page says in words what a waybill still lacks: the same five things
//   the server checks before it asks Nova Poshta for one.
// - The address book is read with the STORED key, so a key typed but not yet
//   saved can be tried («Перевірити») but not used to pick a city.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@pos/platform';
import { PageHeader, SectionHead } from '../../components/ui/Page';
import { Truck } from '../../platform/glyphs';
import {
  phoneDigits,
  senderGaps,
  WAREHOUSE_KIND_WORDS,
  type AccountSender,
  type CityOption,
  type DeliverySettings,
  type NovaPoshtaSender,
  type WarehouseOption,
} from './deliveryWords';

type Request = <T>(method: 'get' | 'post' | 'put', path: string, body?: unknown) => Promise<T>;
const request: Request = (method, path, body) =>
  (api as unknown as { posRequest: Request }).posRequest(method, path, body);

function errorText(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { error?: unknown } } })?.response?.data;
  return typeof data?.error === 'string' && data.error ? data.error : fallback;
}

function statusOf(error: unknown): number | null {
  const status = (error as { response?: { status?: unknown } })?.response?.status;
  return typeof status === 'number' ? status : null;
}

const SEARCH_DELAY_MS = 300;

export function DeliveryPage() {
  const [settings, setSettings] = useState<DeliverySettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [absent, setAbsent] = useState(false);

  const load = useCallback(async () => {
    try {
      setSettings(await request<DeliverySettings>('get', '/delivery/settings'));
      setLoadError(null);
    } catch (e) {
      if (statusOf(e) === 404) setAbsent(true);
      else setLoadError(errorText(e, 'Не вдалося прочитати налаштування доставки.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Доставка"
        glyph={Truck}
        subtitle="Нова Пошта магазину: один ключ і один відправник для прямого ефіру й інтернет-магазину."
      />
      {absent ? (
        <p className="text-[15px] text-sq-secondary">
          Доставка потрібна, коли підключено «Прямий ефір» або «Інтернет-магазин».
        </p>
      ) : loadError ? (
        <p role="alert" className="text-[15px] text-sq-danger">
          {loadError}{' '}
          <button type="button" className="font-semibold text-sq-blue" onClick={() => void load()}>
            Спробувати ще раз
          </button>
        </p>
      ) : !settings ? (
        <p className="text-[15px] text-sq-muted">Завантаження…</p>
      ) : (
        <NovaPoshtaSection settings={settings} onSaved={setSettings} />
      )}
    </div>
  );
}

function NovaPoshtaSection({
  settings,
  onSaved,
}: {
  settings: DeliverySettings;
  onSaved: (next: DeliverySettings) => void;
}) {
  const stored = settings.novaposhta.secrets_set;
  const [senders, setSenders] = useState<AccountSender[] | null>(null);
  const [sendersError, setSendersError] = useState<string | null>(null);
  const [sendersBusy, setSendersBusy] = useState(false);

  // The account's senders, read with the stored key (or the one typed, to try it).
  const loadSenders = useCallback(async (typedKey?: string): Promise<AccountSender[] | null> => {
    setSendersBusy(true);
    setSendersError(null);
    try {
      const found = await request<{ senders: AccountSender[] }>(
        'post',
        '/delivery/novaposhta/check',
        typedKey ? { api_key: typedKey } : {}
      );
      setSenders(found.senders);
      return found.senders;
    } catch (e) {
      setSendersError(errorText(e, 'Нова Пошта не відповіла. Спробуйте ще раз.'));
      return null;
    } finally {
      setSendersBusy(false);
    }
  }, []);

  useEffect(() => {
    if (stored) void loadSenders();
    else setSenders(null);
  }, [stored, loadSenders]);

  return (
    <div className="space-y-10">
      <KeySection stored={stored} onSaved={onSaved} onTried={loadSenders} trying={sendersBusy} />
      {stored ? (
        <SenderSection
          saved={settings.novaposhta.sender}
          senders={senders}
          sendersError={sendersError}
          sendersBusy={sendersBusy}
          reloadSenders={() => void loadSenders()}
          onSaved={onSaved}
        />
      ) : (
        <p className="text-[15px] text-sq-secondary">
          Збережіть ключ — після цього тут можна буде обрати відправника, місто й відділення, з якого ви надсилаєте
          посилки.
        </p>
      )}
      <p className="text-[14px] text-sq-muted">
        Ключ і відправник спільні для{' '}
        <Link to="/admin/live" className="font-semibold text-sq-blue">
          прямого ефіру
        </Link>{' '}
        та інтернет-магазину: ТТН створюється з картки замовлення.
      </p>
    </div>
  );
}

function KeySection({
  stored,
  onSaved,
  onTried,
  trying,
}: {
  stored: boolean;
  onSaved: (next: DeliverySettings) => void;
  onTried: (typedKey: string) => Promise<AccountSender[] | null>;
  trying: boolean;
}) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(apiKey: string | null) {
    setBusy(true);
    setMessage(null);
    try {
      const next = await request<DeliverySettings>('put', '/delivery/novaposhta', { api_key: apiKey });
      onSaved(next);
      setKey('');
      setConfirmClear(false);
      setMessage({ ok: true, text: apiKey ? 'Ключ збережено.' : 'Ключ стерто.' });
    } catch (e) {
      setMessage({ ok: false, text: errorText(e, 'Не вдалося зберегти ключ.') });
    } finally {
      setBusy(false);
    }
  }

  async function tryKey() {
    setMessage(null);
    const found = await onTried(key.trim());
    if (found) {
      setMessage({
        ok: true,
        text: found.length
          ? `Ключ працює: відправників у кабінеті — ${found.length}.${key.trim() ? ' Збережіть його.' : ''}`
          : 'Ключ працює, але відправників у кабінеті Нової Пошти немає.',
      });
    }
  }

  return (
    <section>
      <SectionHead title="Ключ API Нової Пошти" />
      <p className="pt-2 text-[15px]">
        {stored ? 'Ключ збережено. Щоб замінити — впишіть новий.' : 'Ключа ще немає.'}
      </p>
      <p className="text-[13px] text-sq-muted">
        Ключ створюють в особистому кабінеті Нової Пошти: «Налаштування → Безпека → Створити ключ».
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex-1 min-w-[240px]">
          <span className="block text-[13px] text-sq-muted mb-1">{stored ? 'Новий ключ' : 'Ключ'}</span>
          <input
            className="sq-input w-full font-mono"
            value={key}
            autoComplete="off"
            spellCheck={false}
            placeholder={stored ? '••••••••' : 'Ваш ключ API'}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="sq-btn-quiet min-h-[44px]"
          disabled={trying || busy || (!stored && !key.trim())}
          onClick={() => void tryKey()}
        >
          {trying ? 'Перевіряємо…' : 'Перевірити'}
        </button>
        <button
          type="button"
          className="pos-btn-primary min-h-[44px] rounded-xl px-4"
          disabled={busy || !key.trim()}
          onClick={() => void save(key.trim())}
        >
          Зберегти ключ
        </button>
      </div>
      {stored && (
        <div className="mt-3">
          {confirmClear ? (
            <div className="flex flex-wrap items-center gap-2 text-[14px]">
              <span>Стерти ключ? Ефір і сайт перестануть створювати ТТН.</span>
              <button type="button" className="sq-btn-quiet min-h-[40px] text-sq-danger" disabled={busy} onClick={() => void save(null)}>
                Так, стерти
              </button>
              <button type="button" className="sq-btn-quiet min-h-[40px]" disabled={busy} onClick={() => setConfirmClear(false)}>
                Ні
              </button>
            </div>
          ) : (
            <button type="button" className="text-[14px] font-semibold text-sq-danger" onClick={() => setConfirmClear(true)}>
              Стерти ключ
            </button>
          )}
        </div>
      )}
      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={`mt-3 text-[14px] ${message.ok ? 'text-sq-success-ink' : 'text-sq-danger'}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}

function SenderSection({
  saved,
  senders,
  sendersError,
  sendersBusy,
  reloadSenders,
  onSaved,
}: {
  saved: NovaPoshtaSender;
  senders: AccountSender[] | null;
  sendersError: string | null;
  sendersBusy: boolean;
  reloadSenders: () => void;
  onSaved: (next: DeliverySettings) => void;
}) {
  const [draft, setDraft] = useState<NovaPoshtaSender>(saved);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Follow the stored sender only when it CHANGES: saving the key hands back
  // a new settings object with the same sender, and taking it as a reset
  // would throw away what the owner was typing here.
  const savedKey = JSON.stringify(clean(saved));
  useEffect(() => {
    setDraft(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const patch = (next: Partial<NovaPoshtaSender>) => {
    setDraft((d) => ({ ...d, ...next }));
    setMessage(null);
  };

  const chosen = senders?.find((s) => s.ref === draft.counterparty_ref) ?? null;
  const gaps = senderGaps(draft);
  const dirty = JSON.stringify(clean(draft)) !== JSON.stringify(clean(saved));

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const sender = clean({ ...draft, phone: draft.phone ? phoneDigits(draft.phone) : undefined });
      onSaved(await request<DeliverySettings>('put', '/delivery/novaposhta', { sender }));
      setMessage({ ok: true, text: 'Відправника збережено.' });
    } catch (e) {
      setMessage({ ok: false, text: errorText(e, 'Не вдалося зберегти відправника.') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section data-testid="delivery-sender">
      <SectionHead title="Відправник" />
      <p className="pt-2 text-[13px] text-sq-muted">
        Від кого й звідки йдуть посилки. Усе обирається зі списків вашого кабінету й довідника Нової Пошти.
      </p>

      <h4 className="mt-4 text-[14px] font-semibold text-sq-heading">Хто відправляє</h4>
      {sendersError ? (
        <p role="alert" className="text-[14px] text-sq-danger">
          {sendersError}{' '}
          <button type="button" className="font-semibold text-sq-blue" onClick={reloadSenders}>
            Спробувати ще раз
          </button>
        </p>
      ) : !senders ? (
        <p className="text-[14px] text-sq-muted">{sendersBusy ? 'Читаємо кабінет Нової Пошти…' : '—'}</p>
      ) : senders.length === 0 ? (
        <p className="text-[14px] text-sq-secondary">У кабінеті Нової Пошти немає жодного відправника.</p>
      ) : (
        <div className="mt-1 flex flex-wrap gap-2">
          {senders.map((s) => (
            <button
              key={s.ref}
              type="button"
              aria-pressed={draft.counterparty_ref === s.ref}
              className={`${draft.counterparty_ref === s.ref ? 'pos-btn-primary rounded-xl px-4' : 'sq-btn-quiet'} min-h-[40px]`}
              onClick={() => {
                const only = s.contacts.length === 1 ? s.contacts[0] : null;
                patch({
                  counterparty_ref: s.ref,
                  name: s.name,
                  contact_ref: only?.ref,
                  phone: only?.phone || draft.phone,
                });
              }}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      {chosen && (
        <>
          <h4 className="mt-4 text-[14px] font-semibold text-sq-heading">Контактна особа</h4>
          {chosen.contacts.length === 0 ? (
            <p className="text-[14px] text-sq-secondary">У цього відправника немає контактних осіб у кабінеті Нової Пошти.</p>
          ) : (
            <div className="mt-1 flex flex-wrap gap-2">
              {chosen.contacts.map((c) => (
                <button
                  key={c.ref}
                  type="button"
                  aria-pressed={draft.contact_ref === c.ref}
                  className={`${draft.contact_ref === c.ref ? 'pos-btn-primary rounded-xl px-4' : 'sq-btn-quiet'} min-h-[40px]`}
                  onClick={() => patch({ contact_ref: c.ref, phone: c.phone || draft.phone })}
                >
                  {c.name}
                  {c.phone && <span className="opacity-70"> · {c.phone}</span>}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {!chosen && draft.counterparty_ref && senders && (
        <p className="mt-2 text-[14px] text-sq-secondary">
          Збережений відправник «{draft.name ?? '—'}» більше не значиться в кабінеті — оберіть зі списку.
        </p>
      )}

      <label className="mt-4 block max-w-xs">
        <span className="block text-[13px] text-sq-muted mb-1">Телефон відправника</span>
        <input
          className="sq-input w-full"
          inputMode="tel"
          value={draft.phone ?? ''}
          placeholder="380501234567"
          onChange={(e) => patch({ phone: e.target.value })}
        />
      </label>

      <PlacePicker draft={draft} patch={patch} />

      <label className="mt-4 flex items-start gap-2 text-[14px]">
        <input
          type="checkbox"
          className="mt-1"
          checked={draft.payment_control === true}
          onChange={(e) => patch({ payment_control: e.target.checked || undefined })}
        />
        <span>
          <span className="font-semibold text-sq-heading">Є договір з Новою Поштою</span>
          <span className="block text-[13px] text-sq-muted">
            Тоді в ТТН можна обрати «Контроль оплати» — гроші за накладений платіж ідуть на рахунок. Без договору —
            лише «Грошовий переказ».
          </span>
        </span>
      </label>

      <p className={`mt-5 text-[14px] ${gaps.length ? 'text-sq-secondary' : 'text-sq-success-ink'}`} data-testid="delivery-readiness">
        {gaps.length
          ? `Для ТТН ще потрібно: ${gaps.join(', ')}.`
          : 'Готово: ТТН створюється з картки замовлення.'}
      </p>
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          className="pos-btn-primary min-h-[44px] rounded-xl px-5"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          Зберегти відправника
        </button>
        {message && (
          <span role={message.ok ? 'status' : 'alert'} className={`text-[14px] ${message.ok ? 'text-sq-success-ink' : 'text-sq-danger'}`}>
            {message.text}
          </span>
        )}
      </div>
    </section>
  );
}

/** Drop empty fields: the server's sender has no blanks, so neither does the comparison or the save. */
function clean(sender: NovaPoshtaSender): NovaPoshtaSender {
  const out: Record<string, string | boolean> = {};
  for (const [key, value] of Object.entries(sender)) {
    if (typeof value === 'string' && value.trim()) out[key] = value.trim();
    if (value === true) out[key] = true;
  }
  return out as NovaPoshtaSender;
}

/** The city, then the warehouse parcels are handed in at — both from Nova Poshta's address book. */
function PlacePicker({
  draft,
  patch,
}: {
  draft: NovaPoshtaSender;
  patch: (next: Partial<NovaPoshtaSender>) => void;
}) {
  const [cityQuery, setCityQuery] = useState('');
  const [cities, setCities] = useState<CityOption[]>([]);
  const [warehouseQuery, setWarehouseQuery] = useState('');
  const [warehouses, setWarehouses] = useState<WarehouseOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changingCity, setChangingCity] = useState(!draft.city_ref);
  const [changingWarehouse, setChangingWarehouse] = useState(!draft.warehouse_ref);
  const citySeq = useRef(0);
  const warehouseSeq = useRef(0);

  // Cities as the owner types; an answer to an older query is dropped.
  useEffect(() => {
    if (!changingCity) return;
    const q = cityQuery.trim();
    if (q.length < 2) {
      setCities([]);
      return;
    }
    const seq = ++citySeq.current;
    const timer = window.setTimeout(() => {
      request<{ cities: CityOption[] }>('get', `/delivery/novaposhta/cities?q=${encodeURIComponent(q)}`)
        .then((found) => {
          if (seq !== citySeq.current) return;
          setCities(found.cities);
          setError(null);
        })
        .catch((e) => {
          if (seq === citySeq.current) setError(errorText(e, 'Не вдалося знайти місто.'));
        });
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [cityQuery, changingCity]);

  // The chosen city's warehouses, narrowed by what is typed.
  useEffect(() => {
    if (!changingWarehouse || !draft.city_ref) {
      setWarehouses(null);
      return;
    }
    const seq = ++warehouseSeq.current;
    const params = new URLSearchParams({ city: draft.city_ref });
    if (warehouseQuery.trim()) params.set('q', warehouseQuery.trim());
    const timer = window.setTimeout(() => {
      request<{ warehouses: WarehouseOption[] }>('get', `/delivery/novaposhta/warehouses?${params}`)
        .then((found) => {
          if (seq !== warehouseSeq.current) return;
          setWarehouses(found.warehouses);
          setError(null);
        })
        .catch((e) => {
          if (seq === warehouseSeq.current) setError(errorText(e, 'Не вдалося прочитати відділення.'));
        });
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft.city_ref, warehouseQuery, changingWarehouse]);

  return (
    <div className="mt-4 space-y-4">
      <div>
        <h4 className="text-[14px] font-semibold text-sq-heading">Місто відправлення</h4>
        {draft.city_ref && !changingCity ? (
          <p className="text-[15px]">
            {draft.city_name}{' '}
            <button type="button" className="ml-2 text-[14px] font-semibold text-sq-blue" onClick={() => setChangingCity(true)}>
              Змінити
            </button>
          </p>
        ) : (
          <>
            <input
              className="sq-input w-full max-w-md mt-1"
              value={cityQuery}
              placeholder="Почніть вводити назву міста"
              aria-label="Пошук міста"
              onChange={(e) => setCityQuery(e.target.value)}
            />
            {cities.length > 0 && (
              <ul className="mt-2 space-y-1" data-testid="delivery-cities">
                {cities.map((c) => (
                  <li key={c.ref}>
                    <button
                      type="button"
                      className="text-left text-[15px] text-sq-blue"
                      onClick={() => {
                        patch({ city_ref: c.ref, city_name: c.name, warehouse_ref: undefined, warehouse_name: undefined });
                        setChangingCity(false);
                        setChangingWarehouse(true);
                        setWarehouseQuery('');
                        setCities([]);
                        setCityQuery('');
                      }}
                    >
                      {c.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      {draft.city_ref && (
        <div>
          <h4 className="text-[14px] font-semibold text-sq-heading">Відділення, де здаєте посилки</h4>
          {draft.warehouse_ref && !changingWarehouse ? (
            <p className="text-[15px]">
              {draft.warehouse_name}{' '}
              <button type="button" className="ml-2 text-[14px] font-semibold text-sq-blue" onClick={() => setChangingWarehouse(true)}>
                Змінити
              </button>
            </p>
          ) : (
            <>
              <input
                className="sq-input w-full max-w-md mt-1"
                value={warehouseQuery}
                placeholder="Номер або вулиця"
                aria-label="Пошук відділення"
                onChange={(e) => setWarehouseQuery(e.target.value)}
              />
              {warehouses && warehouses.length === 0 && <p className="mt-2 text-[14px] text-sq-muted">Нічого не знайдено.</p>}
              {warehouses && warehouses.length > 0 && (
                <ul className="mt-2 space-y-1 max-h-72 overflow-y-auto" data-testid="delivery-warehouses">
                  {warehouses.map((w) => (
                    <li key={w.ref}>
                      <button
                        type="button"
                        className="text-left text-[15px] text-sq-blue"
                        onClick={() => {
                          patch({ warehouse_ref: w.ref, warehouse_name: w.name });
                          setChangingWarehouse(false);
                        }}
                      >
                        {w.name}
                        {w.kind !== 'branch' && <span className="text-sq-muted"> · {WAREHOUSE_KIND_WORDS[w.kind]}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-[14px] text-sq-danger">
          {error}
        </p>
      )}
    </div>
  );
}
