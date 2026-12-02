// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The journal's codes as an operator reads them (TechDocs/POS_SUPER_ADMIN_V2.md, СА5).

import { describe, expect, it } from 'vitest';
import type { SuperAuditChange, SuperAuditRow } from '../superApi';
import { releaseUrl } from '../testing/storeRow';
import {
  actionText,
  actionTone,
  changeWords,
  failedLoginsText,
  moreChanges,
  supportFieldsText,
  supportVisitText,
  supportWriteText,
  type AuditNames,
} from './auditWords';

const names: AuditNames = {
  store: (id) => ({ 3: 'Шабля', 4: 'Sun City' })[id] ?? null,
  module: (id) => ({ tables: 'Столи', stock: 'Склад' })[id] ?? null,
};
const words = (field: string, from: SuperAuditChange['from'], to: SuperAuditChange['to'], action = 'store.update') => {
  const w = changeWords({ field, from, to }, names, action);
  return `${w.label}: ${w.text}`;
};
const row = (action: string, details: SuperAuditRow['details'] = null): SuperAuditRow => ({
  id: 1,
  created_at: '2026-11-30T09:00:00.000Z',
  action,
  store_ids: [],
  module_id: null,
  changes: [],
  details,
  reason: null,
  ip: null,
  session: null,
});

describe('actionText', () => {
  it('says what the act was, with what only its details know', () => {
    expect(actionText(row('store.update'))).toBe('Змінено магазин');
    expect(actionText(row('module.card_created', { version: '0.3.0', by: 'release' }))).toBe('Модуль потрапив у каталог сам: картку приніс реліз 0.3.0');
    expect(actionText(row('module.rollout', { body: { scope: 'all' } }))).toBe('Розкочено реліз: на всіх');
    expect(actionText(row('module.rollout', { body: { scope: 'stores' } }))).toBe('Розкочено реліз: на пробу');
    expect(actionText(row('store.owner_password', { login: 'owner@shablya.test' }))).toBe('Новий пароль власника: owner@shablya.test');
    expect(actionText(row('store.import', { created: 12 }))).toBe('Імпорт меню з ChoiceQR: створено карток — 12');
    expect(actionText(row('lead.update', { params: { id: '7' } }))).toBe('Змінено лід №7');
    // The number is the lead's: put after «магазином» it read as the store's.
    expect(actionText(row('lead.link', { params: { id: '7', storeId: '31' } }))).toBe('Лід №7 став магазином');
    expect(actionText(row('lead.unlink', { params: { id: '7', storeId: '31' } }))).toBe('Лід №7 відв’язано від магазину');
    expect(actionText(row('lead.export', { rows: 214, truncated: false }))).toBe('Вивантажено ліди в CSV: рядків — 214');
    expect(actionText(row('lead.notify_test'))).toBe('Тест сповіщень у Telegram');
    expect(actionText(row('printer.approve', { driver: 'XP-58IIH', title: 'Xprinter XP-58IIH' }))).toBe('Затверджено профіль принтера: Xprinter XP-58IIH');
    expect(actionText(row('printer.update', { body: { title: 'Xprinter 58' } }))).toBe('Змінено профіль принтера: Xprinter 58');
    expect(actionText(row('printer.delete', { params: { id: '4' } }))).toBe('Видалено профіль принтера');
    expect(actionText(row('login.locked', { locked_until: '2026-11-30T09:05:00.000Z' }))).toMatch(/^Невірний пароль — вхід із цієї адреси закрито до \d\d:\d\d$/);
    // An act this build does not know is shown by its code, never hidden.
    expect(actionText(row('zz.future_act'))).toBe('zz.future_act');
  });

  it('reads a support visit: whose cabinet was entered, what was written where, and which visit it was', () => {
    expect(actionText(row('support.start', { login: 'owner@shablya.test', support_id: 12 }))).toBe('Вхід у кабінет як власник: owner@shablya.test');
    expect(actionText(row('support.write', { support_id: 12, route: 'POST /staff' }))).toBe('Запис у сесії підтримки: співробітники · POST /staff');
    expect(actionText(row('support.end', { support_id: 12, route: 'POST /auth/logout' }))).toBe('Сесію підтримки завершено');
    expect(actionText(row('support.pin_login', { support_id: 12, staff_id: 41 }))).toBe(
      'Вхід на касу за PIN, виданим у сесії підтримки: співробітник №41'
    );
    expect(supportVisitText(row('support.pin_login', { support_id: 12, staff_id: 41 }))).toBe('сесія підтримки №12');
    expect(supportWriteText('PATCH /store/public-menu')).toBe('QR-меню · PATCH /store/public-menu');
    expect(supportWriteText('PATCH /store')).toBe('налаштування магазину · PATCH /store');
    expect(supportWriteText('PATCH /fiscal/settings')).toBe('ПРРО · PATCH /fiscal/settings');
    expect(supportWriteText('PATCH /tables/positions')).toBe('зали і столи · PATCH /tables/positions');
    // A route this build does not place is shown as it is.
    expect(supportWriteText('POST /something/new')).toBe('POST /something/new');
    expect(supportWriteText(undefined)).toBe('');

    expect(supportVisitText(row('support.write', { support_id: 12 }))).toBe('сесія підтримки №12');
    expect(supportVisitText(row('store.update', { support_id: 12 }))).toBeNull();
    // The names of the fields a write sent — never their values.
    expect(supportFieldsText(row('support.write', { body: { display_name: 'Нова касирка', pin: '•••' } }))).toBe('display_name, pin');
    expect(supportFieldsText(row('support.write', { body: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`f${i}`, i])) }))).toBe(
      'f0, f1, f2, f3, f4, f5, f6, f7 і ще 2'
    );
    expect(supportFieldsText(row('support.write', { route: 'POST /uploads' }))).toBeNull();
    expect(supportFieldsText(row('support.start', { body: { reason: 'x' } }))).toBeNull();
  });

  it('marks what deserves a second look', () => {
    expect(actionTone('support.start')).toBe('warn');
    expect(actionTone('support.pin_login')).toBe('warn');
    expect(actionTone('support.write')).toBe('neutral');
    expect(actionTone('login.failed')).toBe('danger');
    expect(actionTone('login.locked')).toBe('danger');
    expect(actionTone('store.owner_password')).toBe('warn');
    expect(actionTone('module.revert')).toBe('warn');
    expect(actionTone('store.update')).toBe('neutral');
    expect(actionTone('login.ok')).toBe('neutral');
  });
});

describe('changeWords', () => {
  it('reads a module of a store: connected, moved to another version, disconnected', () => {
    expect(words('remote:tables', null, releaseUrl('tables', '2.9.3'))).toBe('Модуль «Столи»: підключено · 2.9.3');
    expect(words('remote:tables', releaseUrl('tables', '2.9.1'), releaseUrl('tables', '2.9.3'))).toBe('Модуль «Столи»: 2.9.1 → 2.9.3');
    expect(words('remote:tables', releaseUrl('tables', '2.9.3'), null)).toBe('Модуль «Столи»: відключено (був 2.9.3)');
    expect(words('remote:booking', null, 'http://localhost:5099/remote-entry.js')).toBe('Модуль «booking»: підключено · своя адреса');
  });

  it('reads a bundled module, a pin and a release of the registry', () => {
    expect(words('enabled:stock', null, true)).toBe('Вбудований модуль «Склад»: увімкнено');
    expect(words('enabled:stock', true, null)).toBe('Вбудований модуль «Склад»: вимкнено');
    expect(words('pin:tables', null, 'каса на 2.6')).toBe('Версія «Столи»: закріплено: каса на 2.6');
    expect(words('pin:tables', null, 'закріплено')).toBe('Версія «Столи»: закріплено');
    expect(words('pin:tables', 'каса на 2.6', null)).toBe('Версія «Столи»: закріплення знято');
    expect(words('release:2.10.0', null, releaseUrl('tables', '2.10.0'))).toBe('Реліз 2.10.0: зареєстровано');
    expect(words('release:2.10.0', 'a', 'b')).toBe('Реліз 2.10.0: адресу змінено');
  });

  it('names the stores a rollout moved — a removed one by its number', () => {
    expect(words('store:3', releaseUrl('tables', '2.9.3'), releaseUrl('tables', '2.10.0'))).toBe('Шабля: 2.9.3 → 2.10.0');
    expect(words('store:99', releaseUrl('tables', '2.9.3'), releaseUrl('tables', '2.10.0'))).toBe('магазин #99: 2.9.3 → 2.10.0');
    expect(words('store:4/remote:tables', null, releaseUrl('tables', '2.10.0'))).toBe('Sun City · Модуль «Столи»: підключено · 2.10.0');
  });

  it('reads the plain fields in the words of the screens that write them', () => {
    expect(words('status', 'onboarding', 'live')).toBe('Статус: Підключається → Працює');
    // The same field is a lead's or a kitchen link's in their own acts.
    expect(words('status', 'new', 'demo', 'lead.update')).toBe('Статус: Нові → Демо');
    expect(words('status', 'active', 'paused', 'kitchen.link_update')).toBe('Статус: Працює → На паузі');
    expect(words('status', null, 'active', 'kitchen.link')).toBe('Статус: Працює');
    expect(words('status', 'active', 'archived', 'kitchen.link_update')).toBe('Статус: Працює → archived');
    expect(words('vertical', 'clothing', 'cafe')).toMatch(/^Тип бізнесу: .+ → .+$/);
    expect(words('note', null, 'Ремонт до грудня')).toBe('Нотатка: Ремонт до грудня');
    expect(words('note', 'Ремонт до грудня', null)).toBe('Нотатка: Ремонт до грудня → —');
    expect(words('attribution', false, true)).toBe('Атрибуція The Live Shop: ні → так');
    expect(words('current', '2.9.3', '2.10.0')).toBe('Поточний реліз: 2.9.3 → 2.10.0');
    // A release made current brings its card: where the card is from, and what the module works on.
    expect(words('card_from', 'вручну', '2.10.0', 'module.rollout')).toBe('Картку взято з релізу: вручну → 2.10.0');
    expect(words('requires', '', 'tables', 'module.current')).toBe('Працює поверх модулів: — → tables');
    expect(words('kitchen_store_id', null, 3)).toBe('Кухня: Шабля');
    expect(words('transit_minutes', 10, 15)).toBe('Дорога, хв: 10 → 15');
    expect(words('nav', '[1]', '[2]')).toBe('Пункт меню каси: змінено');
    // A field this build does not know keeps its code and its values.
    expect(words('zz_future_field', 'a', 'b')).toBe('zz_future_field: a → b');
  });

  it('reads the ledger: a tariff by its name, a day as people write it, an extra and a notice (СА8)', () => {
    expect(words('billing_plan', 'launch', 'external-prro', 'billing.account')).toBe('Тариф: Період запуску → Каса + Checkbox');
    expect(words('billing_plan', null, 'gold', 'billing.account')).toBe('Тариф: gold');
    expect(words('billing_price', '0.00 ₴', '200.00 ₴', 'billing.account')).toBe('Ціна на місяць: 0.00 ₴ → 200.00 ₴');
    expect(words('billing_paid_until', '2026-11-30', '2026-12-30', 'billing.payment')).toBe('Оплачено до: 30.11.2026 → 30.12.2026');
    expect(words('billing_paid_until', '2026-11-30', null, 'billing.account')).toBe('Оплачено до: 30.11.2026 → —');
    expect(words('payments', 1, 2, 'billing.payment')).toBe('Платежів записано: 1 → 2');
    expect(words('addon:tables', null, '150.00 ₴ на місяць', 'billing.addon')).toBe('Доп «Столи»: додано до тарифу · 150.00 ₴ на місяць');
    expect(words('addon:tables', '150.00 ₴ на місяць', null, 'billing.addon_remove')).toBe('Доп «Столи»: прибрано (було 150.00 ₴ на місяць)');
    expect(words('price:pass', null, '99.50 ₴ на місяць', 'billing.price')).toBe('Прайс: «pass»: 99.50 ₴ на місяць');
    expect(words('notice', null, 'Оплату прострочено.', 'billing.notice')).toBe('Натяк магазину: Оплату прострочено.');
    expect(words('notice_audience', 'owner', 'staff', 'billing.notice')).toBe('Хто бачить натяк: лише власник → усі співробітники');
    expect(actionText(row('billing.payment'))).toBe('Записано платіж');
    expect(actionTone('billing.notice')).toBe('warn');
    expect(actionTone('billing.payment')).toBe('neutral');
  });

  it('counts the wrong passwords of a day in plain words', () => {
    expect(failedLoginsText(1, 1)).toBe('За добу невірний пароль вводили 1 раз з 1 адреси.');
    expect(failedLoginsText(3, 2)).toBe('За добу невірний пароль вводили 3 рази з 2 адрес.');
    expect(failedLoginsText(12, 5)).toBe('За добу невірний пароль вводили 12 разів з 5 адрес.');
    expect(failedLoginsText(21, 21)).toBe('За добу невірний пароль вводили 21 раз з 21 адреси.');
  });

  it('counts the changes a row folds away', () => {
    expect([1, 2, 5, 11, 21, 22].map(moreChanges)).toEqual(['ще 1 зміна', 'ще 2 зміни', 'ще 5 змін', 'ще 11 змін', 'ще 21 зміна', 'ще 22 зміни']);
  });
});

describe('store groups in the journal (СК1)', () => {
  it('says what was done to a group, and that a tied owner’s new password is the group’s', () => {
    expect(actionText(row('store_group.create'))).toBe('Створено мережу магазинів');
    expect(actionText(row('store_group.store_remove'))).toBe('Магазин прибрано з мережі');
    expect(actionText(row('store_group.owner_password', { login: 'olena@p.test' }))).toBe('Новий пароль мережі: olena@p.test');
    // «Підключити на всіх» (СК3): the module, and the stores a write refused after the check.
    expect(actionText({ ...row('store_group.connect', { store_group_id: 5 }), module_id: 'store-group' })).toBe(
      'Модуль підключено в магазинах мережі: store-group'
    );
    expect(actionText({ ...row('store_group.connect', { store_group_id: 5, failed: 1 }), module_id: 'store-group' })).toBe(
      'Модуль підключено в магазинах мережі: store-group (не вдалося: 1)'
    );
    expect(actionText(row('store.owner_password', { login: 'olena@p.test', store_group_id: 5, stores: 2 }))).toBe(
      'Новий пароль мережі: olena@p.test (магазинів: 2)'
    );
    expect(actionText(row('store.owner_password', { login: 'olena@p.test' }))).toBe('Новий пароль власника: olena@p.test');
    expect(actionTone('store_group.owner_password')).toBe('warn');
    expect(actionTone('store_group.update')).toBe('neutral');
  });

  it('reads a store coming into a group and leaving it, the tariff mark, the login and a store’s group', () => {
    expect(words('store:3', null, 'member', 'store_group.store_add')).toBe('Шабля: у мережі');
    expect(words('store:9', 'member', null, 'store_group.store_remove')).toBe('магазин #9: вийшов із мережі');
    expect(words('plan', null, 'pilot', 'store_group.update')).toBe('Тариф: Пілот');
    expect(words('plan', 'pilot', 'network', 'store_group.update')).toBe('Тариф: Пілот → Тариф мережі');
    expect(words('login', null, 'olena@p.test', 'store_group.create')).toBe('Логін: olena@p.test');
    expect(words('store_group', null, 'Пульчинелла', 'store.create')).toBe('Мережа: Пульчинелла');
  });
});
