// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The super admin's journal, in words (TechDocs/POS_SUPER_ADMIN_V2.md, СА5).
//
// The server keeps codes — `store.update`, `remote:tables`, a release address —
// because the names behind them change and a store may be gone. This file turns
// a row into what an operator reads a month later: «Змінено магазин · Столи:
// 2.9.1 → 2.9.3 · Статус: Працює → На паузі».
//
// A field the page does not know is shown as it is, never dropped: a row of
// the journal must not look emptier than it was.

import { parseVersionFromUrl } from '../../lib/moduleRemoteForm';
import { verticalTitle } from '../../lib/vertical';
import { STATUS_LABEL as LEAD_STATUS_LABEL } from '../leadLabels';
import type { SuperAuditChange, SuperAuditRow, SuperStoreStatus } from '../superApi';
import { STATUS_LABEL } from './storeList';

export interface AuditNames {
  /** A store's name, or null when the page does not know the store (it was removed). */
  store: (id: number) => string | null;
  module: (id: string) => string | null;
}

export const AUDIT_GROUPS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'Усе' },
  { value: 'store', label: 'Магазини' },
  { value: 'store_group', label: 'Мережі' },
  { value: 'module', label: 'Модулі' },
  { value: 'kitchen', label: 'Кухні' },
  { value: 'billing', label: 'Білінг' },
  { value: 'license', label: 'Ліцензії' },
  { value: 'lead', label: 'Ліди' },
  { value: 'printer', label: 'Принтери' },
  { value: 'support', label: 'Підтримка' },
  { value: 'login', label: 'Вхід' },
];

const ACTION: Record<string, string> = {
  'store.create': 'Відкрито магазин',
  'store.update': 'Змінено магазин',
  'store.import': 'Імпорт меню з ChoiceQR',
  'store.owner_password': 'Новий пароль власника',
  'store.pin': 'Закріплено версію модуля',
  'store.unpin': 'Знято закріплення версії модуля',
  'store.domain_add': 'Додано домен вітрини',
  'store.domain_primary': 'Змінено основний домен вітрини',
  'store.domain_remove': 'Прибрано домен вітрини',
  'store.people': 'Гості → база людей транспорту',
  'store_group.create': 'Створено мережу магазинів',
  'store_group.update': 'Змінено мережу магазинів',
  'store_group.store_add': 'Магазин додано в мережу',
  'store_group.store_remove': 'Магазин прибрано з мережі',
  'store_group.owner_password': 'Новий пароль мережі',
  'store_group.connect': 'Модуль підключено в магазинах мережі',
  'module.create': 'Нова картка модуля',
  'module.card_created': 'Модуль потрапив у каталог сам',
  'module.update': 'Змінено картку модуля',
  'module.release': 'Зареєстровано реліз',
  'module.current': 'Змінено поточний реліз',
  'module.rollout': 'Розкочено реліз',
  'module.revert': 'Відкочено реліз',
  'module.repoint': 'Оновлено адресу модуля в магазинах',
  'kitchen.link': 'Зв’язано кухню й точку',
  'kitchen.link_update': 'Змінено зв’язку кухні й точки',
  'billing.account': 'Змінено тариф магазину',
  'billing.stop': 'Облік магазину припинено',
  'billing.addon': 'Доп додано до тарифу',
  'billing.addon_remove': 'Доп прибрано з тарифу',
  'billing.addon_settle': 'Рішення про разовий доп',
  'billing.payment': 'Записано платіж',
  'billing.payment_delete': 'Видалено платіж',
  'billing.notice': 'Магазину показано натяк',
  'billing.notice_clear': 'Натяк магазину знято',
  'billing.price': 'Змінено прайс допів',
  'billing.price_remove': 'Модуль прибрано з прайсу допів',
  'license.delete': 'Прибрано копію зі списку ліцензій',
  'license.notice': 'Змінено попередження для копій без ключа',
  'license.copy_notice': 'Змінено попередження однієї копії',
  'lead.update': 'Змінено лід',
  'lead.link': 'Лід став магазином',
  'lead.unlink': 'Лід відв’язано від магазину',
  'lead.export': 'Вивантажено ліди в CSV',
  'lead.notify_test': 'Тест сповіщень у Telegram',
  'printer.approve': 'Затверджено профіль принтера',
  'printer.report_delete': 'Відхилено звіт про принтер',
  'printer.update': 'Змінено профіль принтера',
  'printer.delete': 'Видалено профіль принтера',
  'support.start': 'Вхід у кабінет як власник',
  'support.write': 'Запис у сесії підтримки',
  'support.end': 'Сесію підтримки завершено',
  'support.pin_login': 'Вхід на касу за PIN, виданим у сесії підтримки',
  'login.ok': 'Вхід до супер-адміна',
  'login.failed': 'Невірний пароль',
  'login.locked': 'Невірний пароль — вхід із цієї адреси закрито',
};

const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const hhmm = (iso: unknown): string => {
  const date = typeof iso === 'string' ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }) : '';
};

/** Which part of a store's cabinet a route of a support visit belongs to — longest prefix first. */
const SUPPORT_AREAS: ReadonlyArray<[prefix: string, area: string]> = [
  ['/store/public-menu', 'QR-меню'],
  ['/store/profile', 'профіль закладу'],
  ['/store/logo', 'профіль закладу'],
  ['/store', 'налаштування магазину'],
  ['/products', 'товари й меню'],
  ['/variants', 'товари й меню'],
  ['/tags', 'товари й меню'],
  ['/modifier', 'модифікатори'],
  ['/markdowns', 'уцінки'],
  ['/uploads', 'фото'],
  ['/gtin', 'товари й меню'],
  ['/stock', 'склад'],
  ['/suppliers', 'склад'],
  ['/halls', 'зали і столи'],
  ['/tables', 'зали і столи'],
  ['/staff', 'співробітники'],
  ['/fiscal', 'ПРРО'],
  ['/live', 'прямий ефір'],
  ['/remote-kitchen', 'віддалена кухня'],
];

/** «співробітники · POST /staff» — the area in words, the route as the server knows it. */
export function supportWriteText(route: unknown): string {
  if (typeof route !== 'string' || !route) return '';
  const path = route.slice(route.indexOf(' ') + 1);
  const area = SUPPORT_AREAS.find(([prefix]) => path.startsWith(prefix))?.[1];
  return area ? `${area} · ${route}` : route;
}

/** «сесія підтримки №12» for a row of a support visit — what ties its rows together. */
export function supportVisitText(row: SuperAuditRow): string | null {
  if (!row.action.startsWith('support.')) return null;
  const id = obj(row.details).support_id;
  return typeof id === 'number' ? `сесія підтримки №${id}` : null;
}

/** The fields a support write sent — their names, never their values. */
export function supportFieldsText(row: SuperAuditRow): string | null {
  if (row.action !== 'support.write') return null;
  const keys = Object.keys(obj(obj(row.details).body));
  if (keys.length === 0) return null;
  return keys.length > 8 ? `${keys.slice(0, 8).join(', ')} і ще ${keys.length - 8}` : keys.join(', ');
}

/** What the act was, in one line — with what only its details say. */
export function actionText(row: SuperAuditRow): string {
  const base = ACTION[row.action] ?? row.action;
  const details = obj(row.details);
  const body = obj(details.body);
  const params = obj(details.params);
  if (row.action === 'module.rollout') return `${base}: ${body.scope === 'all' ? 'на всіх' : 'на пробу'}`;
  if (row.action === 'module.card_created' && typeof details.version === 'string') return `${base}: картку приніс реліз ${details.version}`;
  // A tied owner's password is the group's (СК1): the row says so, with how many stores it opens.
  if (row.action === 'store.owner_password' && typeof details.store_group_id === 'number') {
    const stores = typeof details.stores === 'number' ? ` (магазинів: ${details.stores})` : '';
    return `Новий пароль мережі${typeof details.login === 'string' ? `: ${details.login}` : ''}${stores}`;
  }
  if (row.action === 'store.owner_password' && typeof details.login === 'string') return `${base}: ${details.login}`;
  if (row.action === 'store_group.owner_password' && typeof details.login === 'string') return `${base}: ${details.login}`;
  if (row.action === 'store_group.connect' && row.module_id) {
    const failed = typeof details.failed === 'number' && details.failed > 0 ? ` (не вдалося: ${details.failed})` : '';
    return `${base}: ${row.module_id}${failed}`;
  }
  if (row.action === 'store.import' && typeof details.created === 'number') return `${base}: створено карток — ${details.created}`;
  if (row.action === 'lead.update' && params.id) return `${base} №${String(params.id)}`;
  // The number is the LEAD's; the store is the row's own store chip. Put after
  // «магазином» it read as the store's number — and named another shop.
  if (row.action === 'lead.link' && params.id) return `Лід №${String(params.id)} став магазином`;
  if (row.action === 'lead.unlink' && params.id) return `Лід №${String(params.id)} відв’язано від магазину`;
  if (row.action === 'lead.export' && typeof details.rows === 'number') return `${base}: рядків — ${details.rows}`;
  if (row.action === 'printer.approve' || row.action === 'printer.update') {
    const name = [details.title, body.title, details.driver].find((v) => typeof v === 'string' && v);
    return name ? `${base}: ${String(name)}` : base;
  }
  if (row.action === 'support.start' && typeof details.login === 'string') return `${base}: ${details.login}`;
  if (row.action === 'support.pin_login' && typeof details.staff_id === 'number') return `${base}: співробітник №${details.staff_id}`;
  if (row.action === 'support.write') {
    const what = supportWriteText(details.route);
    return what ? `${base}: ${what}` : base;
  }
  if (row.action === 'login.locked') {
    const until = hhmm(details.locked_until);
    return until ? `${base} до ${until}` : base;
  }
  return base;
}

/** Red for what the operator should look at twice. */
export function actionTone(action: string): 'danger' | 'warn' | 'neutral' {
  if (action === 'login.failed' || action === 'login.locked') return 'danger';
  if (action === 'store.owner_password' || action === 'module.revert' || action === 'license.delete') return 'warn';
  // One password opens several stores, and a group's password changing signs every one out.
  if (action === 'store_group.create' || action === 'store_group.owner_password') return 'warn';
  // Every phone left the server at once.
  if (action === 'lead.export') return 'warn';
  // Somebody else's cabinet was opened — or a PIN a visit gave was used at the
  // till (from the operator's address, it was the operator): rows that stand out.
  if (action === 'support.start' || action === 'support.pin_login') return 'warn';
  // A store's own screens now say something the operator wrote.
  if (action === 'billing.notice') return 'warn';
  return 'neutral';
}

const FIELD: Record<string, string> = {
  name: 'Назва',
  slug: 'Код магазину',
  vertical: 'Тип бізнесу',
  attribution: 'Атрибуція The Live Shop',
  people_share: 'Гості в базу людей транспорту',
  people_city: 'Місто для бази людей',
  status: 'Статус',
  contact: 'Контакт',
  note: 'Нотатка',
  title: 'Назва',
  route_path: 'Сторінка',
  nav: 'Пункт меню каси',
  icon: 'Іконка',
  verticals: 'Для бізнесу',
  requires: 'Працює поверх модулів',
  card_from: 'Картку взято з релізу',
  description: 'Опис',
  sort_order: 'Порядок у каталозі',
  is_active: 'Пропонується магазинам',
  current: 'Поточний реліз',
  kitchen_title: 'Назва кухні для касира',
  kitchen_phone: 'Телефон кухні',
  transit_minutes: 'Дорога, хв',
  answer_seconds: 'Чекати відповіді кухні, с',
  quote_ttl_seconds: 'Час тримається, с',
  auto_confirm_max_min: 'Автопідтвердження до, хв',
  cafe_store_id: 'Точка',
  kitchen_store_id: 'Кухня',
  store_group: 'Мережа',
  plan: 'Тариф',
  login: 'Логін',
  billing_plan: 'Тариф',
  billing_price: 'Ціна на місяць',
  billing_tills: 'Пристроїв у тарифі',
  billing_paid_until: 'Оплачено до',
  billing_launch: 'Безкоштовний запуск до',
  billing_note: 'Нотатка про оплату',
  payments: 'Платежів записано',
  payments_total: 'Сума платежів',
  notice: 'Натяк магазину',
  notice_audience: 'Хто бачить натяк',
};

/** The ledger's own values in words (СА8): a tariff's code, who a notice is for, a calendar day. */
const BILLING_PLAN: Record<string, string> = {
  launch: 'Період запуску',
  'external-prro': 'Каса + Checkbox',
  'cashalot-prro': 'Каса + Cashalot',
  custom: 'Своя домовленість',
};
const NOTICE_AUDIENCE: Record<string, string> = { owner: 'лише власник', staff: 'усі співробітники' };
const BILLING_VALUE: Record<string, (value: string) => string> = {
  billing_plan: (v) => BILLING_PLAN[v] ?? v,
  notice_audience: (v) => NOTICE_AUDIENCE[v] ?? v,
  billing_paid_until: (v) => v.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3.$2.$1'),
  // A day, or «без дати кінця» as the server writes an open launch.
  billing_launch: (v) => v.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3.$2.$1'),
};

/** A one-time extra's decision (Д22). */
const SETTLED: Record<string, string> = { paid: 'власник платить — оплату записано', waived: 'власник не платить' };

/** A store group's tariff mark (СК1). */
export const STORE_GROUP_PLAN: Record<string, string> = { pilot: 'Пілот', network: 'Тариф мережі' };

type Value = SuperAuditChange['from'];

const NONE = '—';
const plain = (value: Value): string => (value === null || value === '' ? NONE : value === true ? 'так' : value === false ? 'ні' : String(value));
const versionOf = (value: Value): string =>
  typeof value === 'string' && value ? (parseVersionFromUrl(value) ?? 'своя адреса') : NONE;

export interface ChangeWords {
  /** What changed: «Модуль «Столи»», «Статус». */
  label: string;
  /** How: «2.9.1 → 2.9.3», «підключено · 2.9.3», «вимкнено». */
  text: string;
}

/** A kitchen link's state, as «Кухні» says it. */
const LINK_STATUS: Record<string, string> = { active: 'Працює', paused: 'На паузі', revoked: 'Розірвано' };

/** `status` is a store's, a lead's or a kitchen link's — the act says whose. */
function statusWord(value: Value, action: string): string {
  if (typeof value !== 'string' || !value) return NONE;
  if (action.startsWith('lead.')) return LEAD_STATUS_LABEL[value as keyof typeof LEAD_STATUS_LABEL] ?? value;
  if (action.startsWith('kitchen.')) return LINK_STATUS[value] ?? value;
  return STATUS_LABEL[value as SuperStoreStatus] ?? value;
}

/**
 * One changed field as the operator reads it. `action` is the row's — the
 * same field name means different things in different acts.
 */
export function changeWords(change: SuperAuditChange, names: AuditNames, action = ''): ChangeWords {
  const { from, to } = change;
  // `store:<id>/…` — a field of one of several stores the act touched.
  const scoped = /^store:(\d+)\/(.+)$/.exec(change.field);
  const prefix = scoped ? `${names.store(Number(scoped[1])) ?? `магазин #${scoped[1]}`} · ` : '';
  const field = scoped ? scoped[2] : change.field;
  const colon = field.indexOf(':');
  const kind = colon > 0 ? field.slice(0, colon) : '';
  const key = colon > 0 ? field.slice(colon + 1) : field;
  const moduleName = (id: string) => `«${names.module(id) ?? id}»`;

  if (kind === 'remote') {
    const label = `${prefix}Модуль ${moduleName(key)}`;
    if (from === null) return { label, text: `підключено · ${versionOf(to)}` };
    if (to === null) return { label, text: `відключено (був ${versionOf(from)})` };
    return { label, text: `${versionOf(from)} → ${versionOf(to)}` };
  }
  if (kind === 'enabled') {
    return { label: `${prefix}Вбудований модуль ${moduleName(key)}`, text: to ? 'увімкнено' : 'вимкнено' };
  }
  if (kind === 'pin') {
    const label = `${prefix}Версія ${moduleName(key)}`;
    if (to === null) return { label, text: 'закріплення знято' };
    return { label, text: to === 'закріплено' ? 'закріплено' : `закріплено: ${String(to)}` };
  }
  // A storefront domain (ІМ6): «основний» / «додатковий», or none.
  if (kind === 'domain') {
    const label = `${prefix}Домен ${key}`;
    if (from === null) return { label, text: `додано · ${String(to)}` };
    if (to === null) return { label, text: 'прибрано' };
    return { label, text: `${String(from)} → ${String(to)}` };
  }
  // A store came into a store group or left it (СК1): its field is «member».
  if (kind === 'store' && action.startsWith('store_group.')) {
    const id = Number(key);
    return { label: names.store(id) ?? `магазин #${key}`, text: to === 'member' ? 'у мережі' : 'вийшов із мережі' };
  }
  if (kind === 'store') {
    const id = Number(key);
    return { label: names.store(id) ?? `магазин #${key}`, text: `${versionOf(from)} → ${versionOf(to)}` };
  }
  if (kind === 'release') {
    const label = `Реліз ${key}`;
    return { label, text: from === null ? 'зареєстровано' : to === null ? 'прибрано з реєстру' : 'адресу змінено' };
  }

  if (kind === 'addon_settled') {
    const word = (v: Value) => (typeof v === 'string' && v ? (SETTLED[v] ?? v) : 'не вирішено');
    return { label: `${prefix}Разовий доп ${moduleName(key)}`, text: from === null ? word(to) : `${word(from)} → ${word(to)}` };
  }

  if (kind === 'addon' || kind === 'price') {
    const label = `${prefix}${kind === 'addon' ? 'Доп' : 'Прайс:'} ${moduleName(key)}`;
    if (from === null) return { label, text: kind === 'addon' ? `додано до тарифу · ${plain(to)}` : plain(to) };
    if (to === null) return { label, text: `прибрано (було ${plain(from)})` };
    return { label, text: `${plain(from)} → ${plain(to)}` };
  }

  const label = `${prefix}${FIELD[field] ?? field}`;
  const worded = BILLING_VALUE[field];
  if (worded) {
    const word = (v: Value) => (typeof v === 'string' && v ? worded(v) : NONE);
    return { label, text: from === null ? word(to) : `${word(from)} → ${word(to)}` };
  }
  if (field === 'vertical') return { label, text: `${from ? verticalTitle(String(from)) : NONE} → ${to ? verticalTitle(String(to)) : NONE}` };
  if (field === 'plan') {
    const word = (v: Value) => (typeof v === 'string' && v ? (STORE_GROUP_PLAN[v] ?? v) : NONE);
    return { label, text: from === null ? word(to) : `${word(from)} → ${word(to)}` };
  }
  if (field === 'status') {
    return { label, text: from === null ? statusWord(to, action) : `${statusWord(from, action)} → ${statusWord(to, action)}` };
  }
  if (field === 'cafe_store_id' || field === 'kitchen_store_id') {
    const word = (v: Value) => (typeof v === 'number' ? (names.store(v) ?? `магазин #${v}`) : NONE);
    return { label, text: from === null ? word(to) : `${word(from)} → ${word(to)}` };
  }
  // Too long to read side by side, and its two versions differ in a comma.
  if (field === 'nav') return { label, text: 'змінено' };
  if (from === null) return { label, text: plain(to) };
  return { label, text: `${plain(from)} → ${plain(to)}` };
}

const plural = (n: number, one: string, few: string, many: string): string => {
  const d = n % 10;
  const h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
};

/** «ще 5 змін» for a row that has more changes than it shows. */
export function moreChanges(n: number): string {
  return `ще ${n} ${plural(n, 'зміна', 'зміни', 'змін')}`;
}

/** «За добу невірний пароль вводили 6 разів з 2 адрес.» */
export function failedLoginsText(count: number, addresses: number): string {
  return `За добу невірний пароль вводили ${count} ${plural(count, 'раз', 'рази', 'разів')} з ${addresses} ${plural(addresses, 'адреси', 'адрес', 'адрес')}.`;
}
