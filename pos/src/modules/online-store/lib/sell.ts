// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The order's sale, read the way the till reads its own (`lib/checkoutError.ts`
// in the host): a sale through ПРРО ends in one of four ways, and only two of
// them mean the money is the shop's.
//
//   refused  — nothing was written (503 from the pre-flight, any 4xx). The
//              order is as it was; say the server's words, try again later.
//   voided   — the receipt was written, the provider refused it, the sale was
//              voided (502, `sale_voided`). Nothing stands; the order is
//              unsold again.
//   kept     — the receipt stands and the provider has not confirmed it yet
//              (502, `sale_kept`): a SUCCESS with a warning — the buyer paid.
//   no_answer — the request got no answer. The same `client_uuid` is sent
//              again, so the server answers with the sale it already made
//              rather than making a second one.

import { serverMessage, statusOf, refusalBody } from './hostPlatform';

export type SellFailure =
  | { kind: 'refused'; message: string }
  | { kind: 'voided'; message: string }
  | { kind: 'kept'; message: string; saleId: number }
  | { kind: 'no_answer'; message: string };

const NO_ANSWER = 'Немає відповіді від сервера. Перевірте звʼязок і натисніть «Спробувати ще раз» — другого чека не буде.';

export function classifySellError(error: unknown): SellFailure {
  const status = statusOf(error);
  if (status == null) return { kind: 'no_answer', message: NO_ANSWER };
  const body = refusalBody(error) ?? {};
  if (status === 502 && body.error === 'fiscal_failed') {
    const message = serverMessage(error, 'ПРРО не зареєстрував чек.');
    if (body.sale_voided === true) {
      return { kind: 'voided', message: `${message} Продаж скасовано — замовлення лишилося непроданим.` };
    }
    const saleId = Number(body.sale_id);
    if (Number.isInteger(saleId) && saleId > 0) {
      return {
        kind: 'kept',
        message: `Продаж записано, але ПРРО ще не підтвердив чек: ${message} Чек дореєструється сам.`,
        saleId,
      };
    }
  }
  return { kind: 'refused', message: serverMessage(error, 'Не вдалося продати замовлення.') };
}
