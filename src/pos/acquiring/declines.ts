// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/declines.ts — why the buyer's bank refused a payment, in
// the few kinds a buyer can act on (track ОП, TechDocs/POS_ONLINE_PAYMENT.md
// §13.1). The storefront turns a kind into words (`shop/src/words.ts`, ОП5);
// nobody shows a buyer a code.
//
//   card_restricted    — this card may not pay here: a restriction set on the
//                        card, a type or country refused, a transaction «not
//                        allowed». The likely kind for a child-support card
//                        whose rules the shop's MCC does not meet — no acquirer has
//                        a code of its own for that (§4.2), so the words say
//                        it as a POSSIBLE reason.
//   insufficient_funds — not enough money.
//   card_limit         — a limit on the card: daily, per operation, internet.
//   card_expired       — the card's term is over.
//   card_invalid       — a wrong number or wrong card details.
//   secure_check       — the card could not pass 3-D Secure.
//   timed_out          — a confirmation step or the payment itself ran out of time.
//   bank_declined      — the bank or its anti-fraud said no, reason unsaid.
//   other              — anything else, a code this table does not know included.

export type DeclineKind =
  | 'card_restricted'
  | 'insufficient_funds'
  | 'card_limit'
  | 'card_expired'
  | 'card_invalid'
  | 'secure_check'
  | 'timed_out'
  | 'bank_declined'
  | 'other';

/**
 * LiqPay's `err_code`s that say why a CARD payment failed, from its list of
 * errors (https://www.liqpay.ua/uk/doc/api/errors, read 2026-12-12; the
 * description of each code there in the comment). Codes about our request —
 * signature, keys, duplicate order, missing parameters — are not declines and
 * are not here; they fall to `other` if they ever come with a failed payment.
 */
export const LIQPAY_DECLINES: Readonly<Record<string, DeclineKind>> = {
  // Anti-Fraud
  limit: 'card_limit', // Перевищено ліміт на суму або кількість платежів клієнта
  frod: 'bank_declined', // нетипова / ризикова згідно Anti-Fraud правилами Банку
  decline: 'bank_declined', // нетипова / ризикова згідно Anti-Fraud системи Банку
  // Non-financial, about the card or the buyer's steps
  err_card: 'card_invalid', // Невірно вказано номер картки
  err_card_type: 'card_restricted', // Невірний тип картки
  err_card_country: 'card_restricted', // Вкажіть іншу картку
  err_card_liqpay_def: 'card_restricted', // Вкажіть іншу картку
  payment_err_sender_card: 'card_restricted', // Вкажіть іншу картку відправника
  err_payment_currency: 'card_restricted', // Валюта картки чи переводу заборонені
  err_mpi: 'secure_check', // Не вдалося перевірити картку
  err_cache: 'timed_out', // Минув час зберігання даних для даної операції
  expired_phone: 'timed_out',
  expired_3ds: 'timed_out',
  expired_otp: 'timed_out',
  expired_cvv: 'timed_out',
  expired_p24: 'timed_out',
  expired_sender: 'timed_out',
  expired_pin: 'timed_out',
  expired_ivr: 'timed_out',
  expired_captcha: 'timed_out',
  expired_password: 'timed_out',
  expired_senderapp: 'timed_out',
  expired_prepared: 'timed_out', // Закінчився термін завершення створеного платежу
  expired_mp: 'timed_out',
  expired_qr: 'timed_out',
  // Financial
  '5': 'secure_check', // Картка не підтримує 3DSecure
  '105': 'card_restricted', // Картка не підтримується
  '107': 'secure_check', // Еквайєр не підтримує 3ds
  '110': 'timed_out', // Сесія закінчилася
  '111': 'card_restricted', // Бранч картки заблокований
  '112': 'card_limit', // Досягнуто денний ліміт картки по бранчу
  '2903': 'card_limit', // Досягнуто денний ліміт використання картки
  '3914': 'card_restricted', // Платежі для даної країни заборонені
  '9851': 'card_expired', // Термін дії картки закінчився
  '9852': 'card_invalid', // Невірний номер картки
  '9854': 'bank_declined', // Платіж відхилено. Спробуйте пізніше
  '9855': 'card_restricted', // Картка не підтримує даний вид транзакції
  '9857': 'card_restricted', // Картка не підтримує даний вид транзакції
  '9859': 'insufficient_funds', // Недостатньо коштів
  '9860': 'card_limit', // Перевищено ліміт операцій по картці
  '9861': 'card_limit', // Перевищено ліміт на оплату в інтернеті
  '9863': 'card_restricted', // На картці встановлено обмеження. Зверніться в підтримку банку
  '9868': 'bank_declined', // Платіж відхилено. Банк не підтвердив операцію. Зверніться в банк
  '9872': 'bank_declined', // Банк не підтвердив операцію. Зверніться в банк
  '9882': 'card_restricted', // Невірно передані параметри або транзакція з такою умовою не дозволена
  '9961': 'bank_declined', // Платіж відхилено. Зверніться в підтримку банку
  '9989': 'card_invalid', // Платіж відхилено. Перевірте правильність введених реквізитів картки
};

/** The kind of a LiqPay decline code; `other` for none or one not in the table. */
export function liqpayDecline(code: unknown): DeclineKind {
  if (code == null) return 'other';
  const key = String(code).trim();
  return Object.prototype.hasOwnProperty.call(LIQPAY_DECLINES, key) ? LIQPAY_DECLINES[key] : 'other';
}

/**
 * monobank acquiring's `errCode`s of a failed payment, from «Помилки в процесі
 * оплати» (https://monobank.ua/api-docs/acquiring/dev/errors/payment, read
 * 2026-12-29). Only the codes about the card, its bank or the buyer's own steps:
 * the shop's settings, routing and mono's own faults (67, 73, 74, 98, 1000 …)
 * are nothing a buyer can act on and fall to `other`. mono names no code for a
 * shop whose MCC a child payment card does not allow; 57, 82 and 1411 are the
 * likely ones, which is a guess until a real card is tried.
 */
export const MONO_DECLINES: Readonly<Record<string, DeclineKind>> = {
  '40': 'card_restricted', // Карта втрачена. Витрати обмежені
  '41': 'card_restricted',
  '50': 'card_restricted', // Витрати по карті обмежені
  '56': 'card_restricted', // Тип карти не підтримує подібні оплати
  '57': 'card_restricted', // Транзакція не підтримується
  '58': 'card_restricted', // Витрати по карті обмежені на покупку
  '82': 'card_restricted', // Транзакція не дозволена з такими умовами проведення
  '1405': 'card_restricted', // Платіжна система обмежила перекази
  '1411': 'card_restricted', // Цей вид операцій з гривневих карток тимчасово обмежений
  '1439': 'card_restricted', // Недопустима операція для використання за програмою єВідновлення
  '59': 'insufficient_funds', // На картці недостатньо коштів
  '60': 'card_limit', // Перевищено ліміт кількості видаткових операцій
  '61': 'card_limit', // Перевищено інтернет-ліміт
  '62': 'card_limit', // Ліміт неправильних вводів PIN-коду
  '63': 'card_limit',
  '83': 'card_limit', // Перевищені ліміти спроб оплати з карт
  '51': 'card_expired', // Закінчився строк дії
  '52': 'card_invalid', // Номер картки вказано невірно
  '80': 'card_invalid', // Неправильний CVV код
  '81': 'card_invalid', // Неправильний CVV2 код
  '1014': 'card_invalid', // Потрібно вказати повні реквізити карти
  '1080': 'card_invalid', // Термін дії карти вказаний невірно
  '1200': 'card_invalid', // Обов'язкова наявність CVV коду
  '1419': 'card_invalid', // Термін дії карти вказаний невірно
  '84': 'secure_check', // Неправильне значення перевірочного числа 3D Secure
  '1034': 'secure_check', // 3-D Secure перевірку не пройдено
  '1035': 'secure_check',
  '1045': 'secure_check',
  '1054': 'secure_check',
  '1421': 'secure_check',
  '1422': 'secure_check', // Виникла помилка на етапі 3-D Secure
  '1425': 'secure_check',
  '1429': 'secure_check',
  '1458': 'secure_check', // Операция відхилена на кроці 3DS
  '8004': 'secure_check', // Проблеми з проведенням 3-D Secure
  '8001': 'timed_out', // Минув термін дії посилання на оплату
  '6': 'bank_declined', // Операцію заблоковано банком-емітентом
  '55': 'bank_declined', // Операцію відхилено банком-емітентом
  '68': 'bank_declined', // Відмова з боку МПС
  '71': 'bank_declined',
  '72': 'bank_declined',
  '75': 'bank_declined',
  '1165': 'bank_declined',
  '1193': 'bank_declined',
  '1406': 'bank_declined', // Карта заблокована ризик-менеджментом
  '1407': 'bank_declined', // Операцію заблоковано ризик-менеджментом
  '1408': 'bank_declined',
  '1413': 'bank_declined',
  '1428': 'bank_declined',
};

/** The kind of a mono decline code; `other` for none or one not in the table. */
export function monoDecline(code: unknown): DeclineKind {
  if (code == null) return 'other';
  const key = String(code).trim();
  return Object.prototype.hasOwnProperty.call(MONO_DECLINES, key) ? MONO_DECLINES[key] : 'other';
}
