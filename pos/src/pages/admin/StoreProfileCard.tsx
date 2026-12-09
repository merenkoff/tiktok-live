// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// pos/src/pages/admin/StoreProfileCard.tsx
//
// The owner's «Про заклад» for the guest's QR menu: a logo, an address, a phone
// and the opening hours — the lines under the store's name on the page a guest
// opens from the QR. TechDocs/POS_QR_MENU.md, phase Q3a.
//
// Its own card with its own endpoint and its own «Зберегти», for the reason
// `PublicMenuCard` gives (and, unlike the main settings form, with room for a
// seven-day editor and a logo). It lives in the HOST and reaches the server
// through `api.posRequest`, so the `@pos/platform` surface — and the version
// every frozen desktop till checks a module against — does not move for it.
//
// Every field is optional and a card that is never opened changes nothing: an
// empty address and phone are saved as «none», and a week with no working day
// as «no hours» — which the guest's page shows as nothing at all, never as
// «зачинено». A seller gets 403 and sees nothing; a store whose vertical has no
// kitchen (no menu to put it on) sees nothing either.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, assetUrl, formatUahCompact, uahInputToCents } from '@pos/platform';
import { ImagePlus, Trash2 } from '../../platform/glyphs';
import { SectionHead } from '../../components/ui/Page';

type DayKey = '1' | '2' | '3' | '4' | '5' | '6' | '7';
type WeekHours = Partial<Record<DayKey, { open: string; close: string }>>;

/** The fields this card shares with the online store's «Контакти й логотип» — sent only when changed here. */
type ContactKey = 'address' | 'phone' | 'email' | 'instagram' | 'facebook' | 'tiktok' | 'telegram' | 'viber';

interface StoreProfile {
  /** This kind of store can publish a menu at all. */
  available: boolean;
  logo_url: string | null;
  address: string | null;
  phone: string | null;
  hours: WeekHours | null;
  /** Phase F1: the mailbox, three HANDLES (the server reads a pasted address down to one) and the place's Google card. */
  email: string | null;
  instagram: string | null;
  facebook: string | null;
  tiktok: string | null;
  /** Addresses the server built (`https://t.me/…`, `https://invite.viber.com/…`); absent from a server older than 147. */
  telegram?: string | null;
  viber?: string | null;
  google_url: string | null;
  /** Phase F2: the own-alcohol terms the menu shows under the name, or null for none. */
  corkage: Corkage | null;
  /**
   * Migration 105: whether the terms are shown, the terms kept while they are
   * off, and the product the waiter rings (its price IS the fee). Absent from
   * an older server, which reads as «on while `corkage` is set».
   */
  corkage_on?: boolean;
  corkage_terms?: Corkage | null;
  corkage_product?: CorkageProduct | null;
}

interface CorkageProduct {
  id: number;
  name: string;
  price_cents: number | null;
  active: boolean;
}

interface Corkage {
  fee_cents: number;
  min_food_cents: number | null;
  note: string | null;
}

interface DayDraft {
  on: boolean;
  from: string;
  to: string;
}

type LoadState = 'loading' | 'ready' | 'hidden' | 'error';

const DAYS: Array<[DayKey, string]> = [
  ['1', 'Понеділок'],
  ['2', 'Вівторок'],
  ['3', 'Середа'],
  ['4', 'Четвер'],
  ['5', 'П’ятниця'],
  ['6', 'Субота'],
  ['7', 'Неділя'],
];

const DEFAULT_FROM = '09:00';
const DEFAULT_TO = '18:00';
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The server's own limit; checked here too so a phone photo is turned back before it is sent, not after. */
const LOGO_MAX_BYTES = 5 * 1024 * 1024;
const LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const CHECKBOX = 'w-5 h-5 shrink-0 accent-[rgb(var(--sq-blue-rgb))]';

/** A sum in hryvnias as typed: digits, at most two decimals, a comma or a dot. */
const UAH_RE = /^\d{1,7}([.,]\d{1,2})?$/;

/** Kopecks as the input shows them: «100», «99.5». */
function uahText(cents: number | null): string {
  if (cents == null) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/** The line the guest will read, built here only to show the owner what the figures come to. */
function corkagePreview(fee: string, min: string): string {
  const feeCents = UAH_RE.test(fee.trim()) ? uahInputToCents(fee) : null;
  const minCents = min.trim() === '' ? null : UAH_RE.test(min.trim()) ? uahInputToCents(min) : null;
  const feeText = feeCents == null ? '…' : feeCents > 0 ? `+${formatUahCompact(feeCents)} за пляшку` : 'без збору';
  const minText = minCents ? ` · страви від ${formatUahCompact(minCents)} на гостя` : '';
  return `Свій алкоголь: ${feeText}${minText}`;
}

type Week = Record<DayKey, DayDraft>;

function toDraft(hours: WeekHours | null): Week {
  const week = {} as Week;
  for (const [key] of DAYS) {
    const day = hours?.[key];
    week[key] = day ? { on: true, from: day.open, to: day.close } : { on: false, from: DEFAULT_FROM, to: DEFAULT_TO };
  }
  return week;
}

/** The week the server takes: only the working days; none at all is `null` — «no hours», not «closed all week». */
function toHours(week: Week): WeekHours | null {
  const hours: WeekHours = {};
  for (const [key] of DAYS) {
    const day = week[key];
    if (day.on) hours[key] = { open: day.from, close: day.to };
  }
  return Object.keys(hours).length > 0 ? hours : null;
}

/** What is wrong with a draft week, in the owner's words — or null. The server checks the same, this only saves the round trip. */
function weekProblem(week: Week): string | null {
  for (const [key, name] of DAYS) {
    const day = week[key];
    if (!day.on) continue;
    if (!TIME_RE.test(day.from) || !TIME_RE.test(day.to)) return `${name}: вкажіть, з котрої і до котрої години.`;
    if (day.from === day.to) return `${name}: «з» і «до» однакові. Для цілодобової роботи вкажіть 00:00–23:59.`;
  }
  return null;
}

function errorText(error: unknown): string {
  const res = (error as { response?: { status?: number; data?: { error?: string } } }).response;
  if (res?.status === 403) return 'Лише власник магазину може змінювати це.';
  return res?.data?.error || 'Не вдалося зберегти. Спробуйте ще раз.';
}

/**
 * The product the waiter rings for the fee (migration 105): its price is the
 * fee, so this line names it and opens its card, where the price may be
 * changed too. Before the first save there is none — saving makes it.
 */
function CorkageProductLine({ product }: { product: CorkageProduct | null }) {
  if (!product) {
    return (
      <p className="text-xs text-sq-muted" data-testid="corkage-product">
        Після збереження з’явиться товар «Корковий збір»: офіціант додає його в рахунок, гість його в меню не бачить.
      </p>
    );
  }
  if (!product.active) {
    return (
      <p className="text-xs text-sq-muted" data-testid="corkage-product">
        Товар «{product.name}» зараз прибрано з каси (збір 0 ₴ або вимкнено). Збережіть суму більше нуля — він
        повернеться.
      </p>
    );
  }
  return (
    <p className="text-[13px] text-sq-secondary" data-testid="corkage-product">
      У чек додається товар{' '}
      <Link to={`/admin/products/${product.id}`} className="font-semibold text-sq-blue underline">
        «{product.name}»
      </Link>
      {product.price_cents != null && <> · {formatUahCompact(product.price_cents)}</>}. Ціна товару і є збором: змінили
      її тут чи в картці — гість бачить ту саму суму.
    </p>
  );
}

export function StoreProfileCard() {
  const [state, setState] = useState<LoadState>('loading');
  const [saved, setSaved] = useState<StoreProfile | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [instagram, setInstagram] = useState('');
  const [facebook, setFacebook] = useState('');
  const [tiktok, setTiktok] = useState('');
  const [telegram, setTelegram] = useState('');
  const [viber, setViber] = useState('');
  const [googleUrl, setGoogleUrl] = useState('');
  const [corkageOn, setCorkageOn] = useState(false);
  const [corkageFee, setCorkageFee] = useState('');
  const [corkageMin, setCorkageMin] = useState('');
  const [corkageNote, setCorkageNote] = useState('');
  const [week, setWeek] = useState<Week>(() => toDraft(null));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const hydrate = useCallback((view: StoreProfile) => {
    setSaved(view);
    setLogo(view.logo_url);
    setAddress(view.address ?? '');
    setPhone(view.phone ?? '');
    setEmail(view.email ?? '');
    setInstagram(view.instagram ?? '');
    setFacebook(view.facebook ?? '');
    setTiktok(view.tiktok ?? '');
    setTelegram(view.telegram ?? '');
    setViber(view.viber ?? '');
    setGoogleUrl(view.google_url ?? '');
    // Switched off, the terms are still there (105): ticking the box again
    // brings back what the place had, not an empty form.
    const terms = view.corkage ?? view.corkage_terms ?? null;
    setCorkageOn(view.corkage_on ?? view.corkage != null);
    setCorkageFee(terms ? uahText(terms.fee_cents) : '');
    setCorkageMin(terms ? uahText(terms.min_food_cents) : '');
    setCorkageNote(terms?.note ?? '');
    setWeek(toDraft(view.hours));
  }, []);

  const load = useCallback(async () => {
    setState('loading');
    try {
      const view = await api.posRequest<StoreProfile>('get', '/store/profile');
      hydrate(view);
      setState(view.available ? 'ready' : 'hidden');
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response?.status;
      // Owner-only, and a backend older than this card has no such route: a
      // seller or an old server simply does not see the card.
      setState(status === 403 || status === 404 ? 'hidden' : 'error');
    }
  }, [hydrate]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setMessage(null);
    if (!LOGO_TYPES.includes(file.type)) {
      setMessage('Логотип: JPEG, PNG, WebP або GIF.');
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setMessage('Логотип більший за 5 МБ. Стисніть картинку й спробуйте ще раз.');
      return;
    }
    setUploading(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const { url } = await api.posRequest<{ url: string; filename: string }>('post', '/store/logo', body, {
        timeout: 60000,
      });
      // Only stored so far: it becomes the logo when the owner saves the card.
      setLogo(url);
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  function setDay(key: DayKey, change: Partial<DayDraft>) {
    setWeek((current) => ({ ...current, [key]: { ...current[key], ...change } }));
  }

  /** «Так само в усі дні» — the first working day's hours, everywhere. */
  function copyToAll() {
    const source = DAYS.map(([key]) => week[key]).find((day) => day.on) ?? week['1'];
    setWeek((current) => {
      const next = { ...current };
      for (const [key] of DAYS) next[key] = { on: true, from: source.from, to: source.to };
      return next;
    });
  }

  async function save() {
    const problem = weekProblem(week);
    if (problem) {
      setMessage(problem);
      return;
    }
    let corkage: Corkage | null = null;
    if (corkageOn) {
      // Checked here only to save the round trip; the server checks the same in kopecks.
      if (!UAH_RE.test(corkageFee.trim())) {
        setMessage('Корковий збір: вкажіть суму за пляшку в гривнях (0 — якщо свій алкоголь без збору).');
        return;
      }
      if (corkageMin.trim() !== '' && !UAH_RE.test(corkageMin.trim())) {
        setMessage('Мінімальне замовлення страв: вкажіть суму в гривнях або залиште порожнім.');
        return;
      }
      corkage = {
        fee_cents: uahInputToCents(corkageFee),
        min_food_cents: corkageMin.trim() === '' ? null : uahInputToCents(corkageMin),
        note: corkageNote.trim() || null,
      };
    }
    setSaving(true);
    setMessage(null);
    try {
      const patch: Record<string, unknown> = {
        hours: toHours(week),
        google_url: googleUrl.trim() || null,
        corkage,
      };
      // The contacts go along only when they changed here: the online store's
      // «Контакти й логотип» edits the same fields, and a card opened before
      // that save would otherwise send its stale copy back and wipe them.
      const contacts: Array<[ContactKey, string]> = [
        ['address', address],
        ['phone', phone],
        ['email', email],
        ['instagram', instagram],
        ['facebook', facebook],
        ['tiktok', tiktok],
        ['telegram', telegram],
        ['viber', viber],
      ];
      for (const [key, value] of contacts) {
        const next = value.trim();
        if (next !== (saved?.[key] ?? '')) patch[key] = next || null;
      }
      // The logo goes along only when it changed, so saving a phone number can
      // never re-send (or re-validate) a picture the owner did not touch.
      if (logo !== (saved?.logo_url ?? null)) patch.logo_url = logo;
      const view = await api.posRequest<StoreProfile>('patch', '/store/profile', patch);
      hydrate(view);
      setMessage('Збережено. Гість бачить зміни одразу.');
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setSaving(false);
    }
  }

  if (state === 'hidden' || state === 'loading') return null;

  if (state === 'error') {
    return (
      <section>
        <SectionHead title="Про заклад у меню" />
        <div className="pt-3 space-y-3">
          <p className="text-[15px] text-sq-secondary">Не вдалося завантажити дані закладу.</p>
          <button type="button" className="sq-btn-quiet" onClick={() => void load()}>
            Спробувати ще раз
          </button>
        </div>
      </section>
    );
  }

  const busy = saving || uploading;

  return (
    <section>
      <SectionHead title="Про заклад у меню" />
      <div className="pt-3 space-y-5">
        <p className="text-[15px] leading-relaxed text-sq-secondary">
          Логотип, адреса, телефон, години роботи, пошта й соцмережі стоять під назвою на сторінці, яку гість
          відкриває за QR. Усе необов’язкове: що не заповнено, того на сторінці немає.
        </p>

        <div className="space-y-2">
          <p className="text-[13px] font-semibold text-sq-secondary">Логотип</p>
          <div className="flex flex-wrap items-start gap-3">
            <div className="w-16 h-16 rounded-[14px] bg-sq-sidebar ring-1 ring-inset ring-sq-divider overflow-hidden grid place-items-center shrink-0">
              {logo ? (
                <img src={assetUrl(logo) ?? undefined} alt="Логотип" className="w-full h-full object-contain" />
              ) : (
                <ImagePlus size={28} className="text-sq-muted" />
              )}
            </div>
            <div className="flex flex-col gap-2 min-w-0">
              <input
                ref={fileInput}
                data-testid="logo-file"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
              <button
                type="button"
                className="sq-btn-quiet w-fit"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                {uploading ? 'Завантаження…' : logo ? 'Змінити логотип' : 'Додати логотип'}
              </button>
              {logo && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setLogo(null)}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-600 w-fit"
                >
                  <Trash2 size={16} />
                  Прибрати
                </button>
              )}
              <p className="text-xs text-sq-muted">JPEG, PNG, WebP або GIF · до 5 МБ · краще квадратний</p>
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-sq-secondary">Адреса</span>
            <input
              className="sq-input"
              value={address}
              maxLength={200}
              placeholder="м. Київ, вул. Прикладна, 1"
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-sq-secondary">Телефон</span>
            <input
              className="sq-input"
              type="tel"
              value={phone}
              maxLength={32}
              placeholder="+380 44 123 45 67"
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-[13px] font-semibold text-sq-secondary">Години роботи</legend>
          <div className="space-y-1">
            {DAYS.map(([key, name]) => {
              const day = week[key];
              return (
                <div key={key} className="min-h-11 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label className="w-40 flex items-center gap-3 text-[15px] text-sq-text">
                    <input
                      type="checkbox"
                      className={CHECKBOX}
                      checked={day.on}
                      onChange={(e) => setDay(key, { on: e.target.checked })}
                    />
                    <span>{name}</span>
                  </label>
                  {day.on ? (
                    <span className="flex items-center gap-2 text-[15px] text-sq-secondary">
                      <input
                        className="sq-input w-36"
                        type="time"
                        aria-label={`${name}: з`}
                        value={day.from}
                        onChange={(e) => setDay(key, { from: e.target.value })}
                      />
                      –
                      <input
                        className="sq-input w-36"
                        type="time"
                        aria-label={`${name}: до`}
                        value={day.to}
                        onChange={(e) => setDay(key, { to: e.target.value })}
                      />
                    </span>
                  ) : (
                    <span className="text-[15px] text-sq-muted">зачинено</span>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="sq-btn-quiet" onClick={copyToAll}>
              Так само в усі дні
            </button>
            <p className="text-xs text-sq-muted">
              Закриваєтесь після півночі — вкажіть, наприклад, 18:00–02:00. Жодного дня не відмічено — годин на
              сторінці не буде.
            </p>
          </div>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-[13px] font-semibold text-sq-secondary">Пошта, соцмережі й карта</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold text-sq-secondary">Email</span>
              <input
                className="sq-input"
                type="email"
                value={email}
                maxLength={120}
                placeholder="privit@zaklad.ua"
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold text-sq-secondary">Instagram</span>
              <input
                className="sq-input"
                value={instagram}
                maxLength={120}
                placeholder="нік без @, або вставте адресу профілю"
                onChange={(e) => setInstagram(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold text-sq-secondary">Facebook</span>
              <input
                className="sq-input"
                value={facebook}
                maxLength={160}
                placeholder="назва сторінки, або вставте адресу"
                onChange={(e) => setFacebook(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold text-sq-secondary">TikTok</span>
              <input
                className="sq-input"
                value={tiktok}
                maxLength={120}
                placeholder="нік без @, або вставте адресу профілю"
                onChange={(e) => setTiktok(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold text-sq-secondary">Telegram</span>
              <input
                className="sq-input"
                value={telegram}
                maxLength={200}
                placeholder="@назва каналу або https://t.me/+…"
                onChange={(e) => setTelegram(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-semibold text-sq-secondary">Viber</span>
              <input
                className="sq-input"
                value={viber}
                maxLength={400}
                placeholder="https://invite.viber.com/?g2=…"
                onChange={(e) => setViber(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-[13px] font-semibold text-sq-secondary">Посилання на картку закладу в Google</span>
              <input
                className="sq-input"
                type="url"
                value={googleUrl}
                maxLength={300}
                placeholder="https://maps.app.goo.gl/…"
                onChange={(e) => setGoogleUrl(e.target.value)}
              />
            </label>
          </div>
          <p className="text-xs text-sq-muted">
            Пошта й соцмережі стають кнопками під годинами роботи. Посилання на Google скопіюйте в Google Maps:
            картка закладу → «Поділитися» → «Копіювати посилання» — тоді кнопка «На карті» відкриває саме вашу
            картку з фото й відгуками, а не пошук за адресою.
          </p>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-[13px] font-semibold text-sq-secondary">Свій алкоголь (корковий збір)</legend>
          <label className="min-h-11 flex items-center gap-3 text-[15px] text-sq-text">
            <input
              type="checkbox"
              className={CHECKBOX}
              checked={corkageOn}
              onChange={(e) => setCorkageOn(e.target.checked)}
            />
            <span>Показувати умови свого алкоголю в меню</span>
          </label>
          {corkageOn && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-semibold text-sq-secondary">Збір за пляшку, ₴</span>
                  <input
                    className="sq-input"
                    inputMode="decimal"
                    value={corkageFee}
                    maxLength={10}
                    placeholder="100"
                    onChange={(e) => setCorkageFee(e.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-semibold text-sq-secondary">
                    Мінімальне замовлення страв на гостя, ₴
                  </span>
                  <input
                    className="sq-input"
                    inputMode="decimal"
                    value={corkageMin}
                    maxLength={10}
                    placeholder="необов’язково"
                    onChange={(e) => setCorkageMin(e.target.value)}
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1.5">
                <span className="text-[13px] font-semibold text-sq-secondary">Умови своїми словами</span>
                <textarea
                  className="sq-input min-h-24"
                  value={corkageNote}
                  maxLength={600}
                  placeholder="Сюди входять келихи й робота офіціанта…"
                  onChange={(e) => setCorkageNote(e.target.value)}
                />
              </label>
              <p className="text-xs text-sq-muted">
                Гість побачить «{corkagePreview(corkageFee, corkageMin)}» одразу під назвою закладу — з QR столу і з
                QR закладу, — а умови за дотиком «Умови». Та сама позначка буде в рахунку столу й на нових
                роздрукованих QR-картках. 0 — якщо свій алкоголь без збору.
              </p>
              <CorkageProductLine product={saved?.corkage_product ?? null} />
            </>
          )}
          {!corkageOn && saved?.corkage_product && (
            <p className="text-xs text-sq-muted" data-testid="corkage-product">
              Товар «{saved.corkage_product.name}» прибрано з каси, умови збережено. Увімкніть — повернеться той
              самий товар.
            </p>
          )}
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="sq-btn-primary" disabled={busy} onClick={() => void save()}>
            {saving ? 'Збереження…' : 'Зберегти'}
          </button>
          <p role="status" className="min-h-5 text-[15px] text-sq-secondary">
            {message}
          </p>
        </div>
      </div>
    </section>
  );
}
