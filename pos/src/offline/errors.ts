// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

export class OfflineAuthError extends Error {
  constructor(
    message: string,
    /** `other_store`: the till holds another store's goods and queue (СК8). */
    readonly code: 'no_cache' | 'mismatch' | 'other_store'
  ) {
    super(message);
    this.name = 'OfflineAuthError';
  }
}

/**
 * A write on a shell that reads offline but never queues (the tablet PWA,
 * `enableOfflineReads`) while there is no connection. Nothing was written:
 * no outbox row, no stock movement, no local receipt — the tablet is not a
 * till, and a queued round would wake no kitchen (TechDocs/POS_PWA.md).
 */
export class OfflineWriteError extends Error {
  constructor(message = 'Потрібна мережа — без звʼязку це не зберегти') {
    super(message);
    this.name = 'OfflineWriteError';
  }
}

/**
 * A refund is a document that has to reference a real server-side sale (and,
 * once ПРРО lands, its fiscal number), so it cannot be queued offline. Only a
 * sale still waiting in the outbox can be cancelled without a connection.
 */
export class OfflineRefundError extends Error {
  constructor() {
    super('Повернення потребує інтернету — цей чек уже на сервері');
    this.name = 'OfflineRefundError';
  }
}

/**
 * An exchange is two documents against a receipt the server holds — the
 * return receipt and the new sale — committed in one server transaction, so
 * there is nothing a till could queue and replay later without a second
 * copy of that transaction. Nothing is written: the cart stays as it is and
 * the cashier tries again when the connection is back.
 */
export class OfflineExchangeError extends Error {
  constructor() {
    super('Обмін потребує інтернету — спробуйте, коли зʼявиться звʼязок');
    this.name = 'OfflineExchangeError';
  }
}

/**
 * This till may not print a fiscal receipt without a connection.
 *
 * Before фаза 3 that was every fiscalising store, because a ПРРО receipt is
 * registered at the moment of sale. Now a store in offline mode stamps from
 * its own reserve instead, and this is what is left: the reasons that reserve
 * cannot be used — no codes, no shift, past the tax office's limits, another
 * till holds the register, or the requisites the receipt header needs have
 * never been fetched. Nothing is written in any of them: no outbox row, no
 * stock movement, no synthetic receipt.
 */
export class OfflineFiscalError extends Error {
  constructor(
    readonly reason: string = 'offline_off',
    message = 'Продаж із фіскалізацією потребує інтернету — чек не проведено'
  ) {
    super(message);
    this.name = 'OfflineFiscalError';
  }
}

/**
 * The request went out and no answer came back: in a fiscalising store on the
 * desktop, and for ANY sale on a shell without a queue — the phone, the
 * tablet, the browser (TechDocs/grocery/G5A_PHONE_WRITES.md, А1).
 *
 * The sale may not exist, may exist un-fiscalised, or may exist fully
 * fiscalised — a timeout cannot tell us. Queueing it (what a non-fiscal store
 * does on the desktop) would decrement stock, mint a synthetic `OFF-` receipt
 * and show a success screen for a sale we cannot vouch for; and on a phone a
 * plain «помилка» made the cashier ring it again under a new key. So the uuid
 * is handed back instead: re-sending it is idempotent, and the server's answer
 * resolves every branch at once — 200 with the sale, 409 if it was voided, or
 * a fresh sale. The name is kept for every shell: the screen matches it.
 */
export class FiscalSaleUnknownError extends Error {
  constructor(readonly clientUuid: string) {
    super('Сервер не відповів — стан чека невідомий. Не пробивайте чек повторно.');
    this.name = 'FiscalSaleUnknownError';
  }
}

/**
 * A refund or a new customer sent from a shell without a queue got no answer.
 * The key is remembered (`offline/unansweredWrites.ts`), so pressing the same
 * button again replays it — the server never refunds twice or makes a second
 * card for one key. The message is what the dialog shows.
 */
export class WriteUnansweredError extends Error {
  constructor(
    readonly clientUuid: string,
    message = 'Сервер не відповів. Натисніть ще раз — повторне натискання двічі не запише.'
  ) {
    super(message);
    this.name = 'WriteUnansweredError';
  }
}
