// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/novaposhta.ts — Nova Poshta client, one per seller.
//
// Credentials are per-user (`user_settings.novaposhta_api_key` /
// `novaposhta_merchant_name`), edited in the LIVE admin Settings page. There is
// deliberately no environment fallback and no process-wide singleton: a shared
// key would bill every seller's waybills to one account.

import axios from 'axios';
import { logger } from './logger.js';

const NOVAPOSHTA_API_URL = 'https://api.novaposhta.ua/v2.0/json/';
/** A read — the address book, the account's senders: a carrier that does not answer must not hold a till's request open. */
const NOVAPOSHTA_TIMEOUT_MS = 10_000;
/**
 * A write that makes a paid document (`InternetDocument.save`): a save that
 * Nova Poshta finishes after OUR timeout is still a waybill, and a retry would
 * make a second one — so it gets much longer than a read.
 */
const NOVAPOSHTA_WRITE_TIMEOUT_MS = 60_000;
/** Pages of the city's warehouses read when only one kind is wanted — a big city lists thousands. */
const WAREHOUSE_PAGE = 500;
const WAREHOUSE_MAX_PAGES = 10;

/**
 * A failed request as this module reports it — to a log and to its caller.
 * Never the request itself: axios's own error carries `config.data`, the JSON
 * body with `apiKey`, and a logger that serialises it writes the store's key
 * in clear.
 */
export class NovaPoshtaRequestError extends Error {
  /**
   * Nova Poshta answered and said no (`success: false`) — nothing was made.
   * Every other failure (a timeout, a dropped connection, a 5xx) leaves a
   * write in doubt: the document may exist.
   */
  readonly refused: boolean;
  /** Nova Poshta's own words for a refusal, as it sent them. */
  readonly errors: string[];

  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number,
    details: { refused?: boolean; errors?: string[] } = {}
  ) {
    super(message);
    this.name = 'NovaPoshtaRequestError';
    this.refused = details.refused === true;
    this.errors = details.errors ?? [];
  }
}

function requestFailure(error: unknown): NovaPoshtaRequestError {
  if (error instanceof NovaPoshtaRequestError) return error;
  if (axios.isAxiosError(error)) return new NovaPoshtaRequestError(error.message, error.code, error.response?.status);
  return new NovaPoshtaRequestError(error instanceof Error ? error.message : String(error));
}

/** A settlement Nova Poshta delivers to, as the address search returns it. */
export interface NovaPoshtaCity {
  /** `DeliveryCity` — the city reference `getWarehouses` takes. */
  ref: string;
  /** «м. Малин, Коростенський р-н, Житомирська обл.» — the search's own wording. */
  name: string;
  warehouses: number;
}

/** Where a parcel is picked up: a branch, a parcel locker or a shop counter. */
export interface NovaPoshtaWarehouse {
  ref: string;
  number: string;
  name: string;
  kind: 'branch' | 'postomat' | 'store';
}

/** A sender of the account, with the people who may send in its name. */
export interface NovaPoshtaSender {
  ref: string;
  name: string;
  contacts: Array<{ ref: string; name: string; phone: string }>;
}

function warehouseKind(category: unknown): NovaPoshtaWarehouse['kind'] {
  if (category === 'Postomat') return 'postomat';
  if (category === 'Store') return 'store';
  return 'branch';
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** The slice of `UserSettings` this client needs. */
/** One end of a waybill: Nova Poshta's own references and the phone. */
export interface NovaPoshtaParty {
  counterpartyRef: string;
  contactRef: string;
  cityRef: string;
  warehouseRef: string;
  /** Digits, `380…`. */
  phone: string;
}

/** What `InternetDocument.save` gets for a parcel from a warehouse to a warehouse (or a parcel locker). */
export interface NovaPoshtaWaybillInput {
  sender: NovaPoshtaParty;
  recipient: NovaPoshtaParty;
  /** Who pays the delivery; always in cash at the counter — no contract needed. */
  payer: 'Sender' | 'Recipient';
  weightKg: number;
  volumeM3: number;
  seats: number;
  description: string;
  /** The declared value, whole hryvnias. */
  declaredUah: number;
  /**
   * Money the recipient pays for the goods: `money_transfer` — the classic
   * «грошовий переказ» any account may send; `payment_control` — «Контроль
   * оплати», which needs a contract with Nova Poshta. Hryvnias, as a decimal string.
   */
  cod?: { kind: 'money_transfer' | 'payment_control'; amount: string };
  /** dd.mm.yyyy — the day the parcel is handed in. */
  date: string;
  /** The shop's own number of the order, printed on the waybill («І-12»). */
  clientNumber?: string;
}

export interface NovaPoshtaWaybill {
  ref: string;
  /** The 14-digit number the buyer tracks (`IntDocNumber`). */
  number: string;
  /** The delivery cost Nova Poshta computed, hryvnias, when it said one. */
  costUah: number | null;
  /** «dd.mm.yyyy» as Nova Poshta wrote it, when it said one. */
  estimatedDelivery: string | null;
}

/** The sticker of a waybill, 100×100 mm, as Nova Poshta's cabinet prints it. */
const LABEL_URL = 'https://my.novaposhta.ua/orders/printMarking100x100/orders[]';

function decimal(value: number): string {
  return String(Math.round(value * 10_000) / 10_000);
}

export interface NovaPoshtaCredentials {
  novaposhta_api_key?: string | null;
  novaposhta_merchant_name?: string | null;
}

interface NovaPoshtaRequest {
  apiKey: string;
  modelName: string;
  calledMethod: string;
  methodProperties: Record<string, any>;
  language?: string;
}

interface NovaPoshtaResponse {
  success: boolean;
  data: any[];
  warnings?: string[];
  errors?: string[];
}

export class NovaPoshtaClient {
  private apiKey: string;
  private merchantName: string;

  constructor(credentials: NovaPoshtaCredentials) {
    this.apiKey = credentials.novaposhta_api_key?.trim() || '';
    this.merchantName = credentials.novaposhta_merchant_name?.trim() || '';
  }

  /**
   * Make request to Nova Poshta API
   */
  private async request(
    modelName: string,
    calledMethod: string,
    methodProperties: Record<string, any>,
    opts: { timeoutMs?: number } = {}
  ): Promise<any> {
    const payload: NovaPoshtaRequest = {
      apiKey: this.apiKey,
      modelName,
      calledMethod,
      methodProperties,
      language: 'uk',
    };

    try {
      const response = await axios.post<NovaPoshtaResponse>(
        NOVAPOSHTA_API_URL,
        payload,
        { timeout: opts.timeoutMs ?? NOVAPOSHTA_TIMEOUT_MS }
      );

      if (!response.data.success) {
        logger.error('Nova Poshta API error', {
          errors: response.data.errors,
          warnings: response.data.warnings,
        });
        const errors = (response.data.errors ?? []).map((e) => String(e)).filter(Boolean);
        throw new NovaPoshtaRequestError(`Nova Poshta error: ${errors.join(', ')}`, 'refused', response.status, {
          refused: true,
          errors,
        });
      }

      return response.data.data;
    } catch (error) {
      // What failed, never the request: its body is where the key is.
      const failure = requestFailure(error);
      logger.error('Nova Poshta request failed', {
        modelName,
        calledMethod,
        message: failure.message,
        code: failure.code,
        status: failure.status,
      });
      throw failure;
    }
  }

  /**
   * Get available cities for delivery
   */
  async getCities(): Promise<Array<{ Ref: string; Description: string }>> {
    try {
      const result = await this.request('Address', 'getCities', {
        Page: '1',
        Limit: '500',
      });

      return result.map((city: any) => ({
        Ref: city.Ref,
        Description: city.Description,
      }));
    } catch (error) {
      logger.error('Failed to get cities', { error });
      return [];
    }
  }

  /**
   * Get branches in a city
   */
  async getBranches(cityRef: string): Promise<Array<{ Ref: string; Description: string }>> {
    try {
      const result = await this.request('Address', 'getWarehouses', {
        CityRef: cityRef,
        Page: '1',
        Limit: '500',
      });

      return result.map((branch: any) => ({
        Ref: branch.Ref,
        Description: branch.Description,
      }));
    } catch (error) {
      logger.error('Failed to get branches', { error, cityRef });
      return [];
    }
  }

  /**
   * Create InternetDocument (shipment)
   * This creates a waybill/tracking number
   */
  async createInternetDocument(options: {
    senderAddress: string;
    recipientAddress: string;
    recipientName: string;
    recipientPhone: string;
    weight: number; // in grams
    cost?: number; // optional, for declaration
    description: string;
  }): Promise<{ Ref: string; Number: string }> {
    try {
      const result = await this.request('InternetDocument', 'save', {
        Sender: this.merchantName,
        SenderAddress: options.senderAddress, // Warehouse Ref
        Recipient: options.recipientName,
        RecipientType: 'PrivatePerson',
        RecipientAddress: options.recipientAddress, // Warehouse Ref
        RecipientPhone: options.recipientPhone,
        PaymentMethod: 'Cash', // Client pays on delivery
        CargoType: 'Parcel',
        Weight: options.weight,
        ServiceType: 'WarehouseWarehouse', // Pickup from warehouse to branch
        Cost: options.cost || 100, // Default cost
        Description: options.description,
        OptionsSMS: 1, // Send SMS to recipient
      }, { timeoutMs: NOVAPOSHTA_WRITE_TIMEOUT_MS });

      if (!result || result.length === 0) {
        throw new Error('No document reference returned');
      }

      const doc = result[0];
      logger.info('Internet document created', {
        Ref: doc.Ref,
        Number: doc.Number,
      });

      return {
        Ref: doc.Ref,
        Number: doc.Number, // This is the tracking number (TTN)
      };
    } catch (error) {
      logger.error('Failed to create internet document', { error, options });
      throw error;
    }
  }

  /**
   * Get tracking status
   */
  async getTrackingStatus(
    documentNumber: string
  ): Promise<{
    Number: string;
    Status: string;
    StatusCode: string;
    WarehouseRecipient: string;
  } | null> {
    try {
      const result = await this.request('TrackingDocument', 'getStatusDocuments', {
        Documents: [
          {
            DocumentNumber: documentNumber,
            Phone: '', // Optional
          },
        ],
      });

      if (!result || result.length === 0) {
        logger.warn('No tracking info found', { documentNumber });
        return null;
      }

      const doc = result[0];
      return {
        Number: doc.Number,
        Status: doc.Status,
        StatusCode: doc.StatusCode,
        WarehouseRecipient: doc.WarehouseRecipient,
      };
    } catch (error) {
      logger.error('Failed to get tracking status', { error, documentNumber });
      return null;
    }
  }

  /**
   * Get printable document
   */
  async getPrintForm(documentRef: string): Promise<string | null> {
    try {
      const result = await this.request('InternetDocument', 'printDocument', {
        DocumentRefs: [documentRef],
        Type: 'pdf',
      });

      if (!result || !result[0]) {
        logger.warn('No print form generated', { documentRef });
        return null;
      }

      return result[0].printDocumentLinkPrintDocument;
    } catch (error) {
      logger.error('Failed to get print form', { error, documentRef });
      return null;
    }
  }

  /**
   * Settlements whose name starts with `query` (`Address.searchSettlements`).
   * Only those Nova Poshta actually delivers to — a settlement without a
   * `DeliveryCity` has no warehouse to send to.
   */
  async searchCities(query: string, limit = 20): Promise<NovaPoshtaCity[]> {
    const result = await this.request('Address', 'searchSettlements', {
      CityName: query,
      Limit: String(limit),
      Page: '1',
    });
    const addresses = Array.isArray(result?.[0]?.Addresses) ? result[0].Addresses : [];
    return addresses
      .map((a: any) => ({
        ref: text(a.DeliveryCity),
        name: text(a.Present) || text(a.MainDescription),
        warehouses: Number(a.Warehouses) || 0,
      }))
      .filter((c: NovaPoshtaCity) => c.ref && c.name);
  }

  /**
   * Warehouses of one city (`Address.getWarehouses`), optionally narrowed by
   * the words or the number the buyer typed and by kind.
   */
  async findWarehouses(
    cityRef: string,
    query = '',
    kind?: NovaPoshtaWarehouse['kind'],
    limit = 50
  ): Promise<NovaPoshtaWarehouse[]> {
    // One kind only is filtered HERE, so a page of `limit` would come back
    // mostly of the other kinds — the first fifty of Kyiv are branches. Read
    // whole pages until enough of the kind are found or the city runs out.
    const pageSize = kind ? WAREHOUSE_PAGE : limit;
    const pages = kind ? WAREHOUSE_MAX_PAGES : 1;
    const found: NovaPoshtaWarehouse[] = [];
    for (let page = 1; page <= pages && found.length < limit; page += 1) {
      const result = await this.request('Address', 'getWarehouses', {
        CityRef: cityRef,
        FindByString: query,
        Limit: String(pageSize),
        Page: String(page),
      });
      const raw: any[] = Array.isArray(result) ? result : [];
      for (const w of raw) {
        const row: NovaPoshtaWarehouse = {
          ref: text(w.Ref),
          number: text(w.Number),
          name: text(w.Description),
          kind: warehouseKind(w.CategoryOfWarehouse),
        };
        if (row.ref && row.name && (!kind || row.kind === kind)) found.push(row);
      }
      if (raw.length < pageSize) break;
    }
    return found.slice(0, limit);
  }

  /**
   * The account's senders and their contact people
   * (`Counterparty.getCounterparties` / `getCounterpartyContactPersons`) —
   * what the owner picks themselves from, so a waybill names a reference Nova
   * Poshta knows rather than a typed name. Also the cheapest proof that a key
   * works: a wrong key is refused here.
   */
  async getSenders(): Promise<NovaPoshtaSender[]> {
    const result = await this.request('Counterparty', 'getCounterparties', {
      CounterpartyProperty: 'Sender',
      Page: '1',
    });
    const senders: NovaPoshtaSender[] = [];
    for (const c of Array.isArray(result) ? result : []) {
      const ref = text(c?.Ref);
      if (!ref) continue;
      const people = await this.request('Counterparty', 'getCounterpartyContactPersons', {
        Ref: ref,
        Page: '1',
      });
      senders.push({
        ref,
        name: text(c.Description) || text(c.FirstName),
        contacts: (Array.isArray(people) ? people : [])
          .map((p: any) => ({ ref: text(p.Ref), name: text(p.Description), phone: text(p.Phones) }))
          .filter((p: { ref: string }) => p.ref),
      });
    }
    return senders;
  }

  /**
   * A private person as a recipient (`Counterparty.save`, `PrivatePerson`,
   * `Recipient`) — what a waybill on references names. Harmless to repeat:
   * Nova Poshta finds or adds the person in the account's address book.
   */
  async createRecipient(person: {
    firstName: string;
    lastName: string;
    middleName?: string;
    phone: string;
  }): Promise<{ ref: string; contactRef: string }> {
    const result = await this.request('Counterparty', 'save', {
      FirstName: person.firstName,
      LastName: person.lastName,
      MiddleName: person.middleName ?? '',
      Phone: person.phone,
      Email: '',
      CounterpartyType: 'PrivatePerson',
      CounterpartyProperty: 'Recipient',
    });
    const row = Array.isArray(result) ? result[0] : null;
    const ref = text(row?.Ref);
    const contactRef = text(row?.ContactPerson?.data?.[0]?.Ref);
    if (!ref || !contactRef) {
      throw new NovaPoshtaRequestError('Nova Poshta made no recipient', 'refused', undefined, {
        refused: true,
        errors: ['Нова Пошта не повернула отримувача'],
      });
    }
    return { ref, contactRef };
  }

  /**
   * A waybill on references (`InternetDocument.save`, warehouse to warehouse):
   * the account's sender, contact person, city and warehouse, and the
   * recipient made by {@link createRecipient}. A write that may outlive our
   * timeout — see {@link NovaPoshtaRequestError.refused}.
   */
  async createWaybill(input: NovaPoshtaWaybillInput): Promise<NovaPoshtaWaybill> {
    const props: Record<string, unknown> = {
      PayerType: input.payer,
      PaymentMethod: 'Cash',
      DateTime: input.date,
      CargoType: 'Parcel',
      ServiceType: 'WarehouseWarehouse',
      Weight: decimal(input.weightKg),
      VolumeGeneral: decimal(input.volumeM3),
      SeatsAmount: String(input.seats),
      Description: input.description,
      Cost: String(input.declaredUah),
      CitySender: input.sender.cityRef,
      Sender: input.sender.counterpartyRef,
      SenderAddress: input.sender.warehouseRef,
      ContactSender: input.sender.contactRef,
      SendersPhone: input.sender.phone,
      CityRecipient: input.recipient.cityRef,
      Recipient: input.recipient.counterpartyRef,
      RecipientAddress: input.recipient.warehouseRef,
      ContactRecipient: input.recipient.contactRef,
      RecipientsPhone: input.recipient.phone,
    };
    if (input.clientNumber) props.InfoRegClientBarcodes = input.clientNumber;
    if (input.cod?.kind === 'money_transfer') {
      props.BackwardDeliveryData = [{ PayerType: 'Recipient', CargoType: 'Money', RedeliveryString: input.cod.amount }];
    } else if (input.cod?.kind === 'payment_control') {
      props.AfterpaymentOnGoodsCost = input.cod.amount;
    }
    const result = await this.request('InternetDocument', 'save', props, { timeoutMs: NOVAPOSHTA_WRITE_TIMEOUT_MS });
    const row = Array.isArray(result) ? result[0] : null;
    const ref = text(row?.Ref);
    const number = text(row?.IntDocNumber) || text(row?.Number);
    if (!ref || !number) {
      // It answered `success` and named nothing: a document may still exist.
      throw new NovaPoshtaRequestError('Nova Poshta answered without a waybill number');
    }
    const cost = Number(row?.CostOnSite);
    return {
      ref,
      number,
      costUah: Number.isFinite(cost) && row?.CostOnSite != null ? cost : null,
      estimatedDelivery: text(row?.EstimatedDeliveryDate) || null,
    };
  }

  /** Delete a waybill not yet handed in (`InternetDocument.delete`). */
  async deleteWaybill(ref: string): Promise<void> {
    await this.request('InternetDocument', 'delete', { DocumentRefs: ref });
  }

  /**
   * The waybill's sticker as a PDF. The address carries the key, so it is
   * fetched here and never handed to a browser, and never logged.
   */
  async waybillLabel(number: string): Promise<Buffer> {
    try {
      const response = await axios.get<ArrayBuffer>(
        `${LABEL_URL}/${encodeURIComponent(number)}/type/pdf/apiKey/${encodeURIComponent(this.apiKey)}`,
        { responseType: 'arraybuffer', timeout: NOVAPOSHTA_TIMEOUT_MS }
      );
      const bytes = Buffer.from(response.data);
      if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
        throw new NovaPoshtaRequestError('Nova Poshta sent no PDF for the sticker', 'not_pdf', response.status);
      }
      return bytes;
    } catch (error) {
      const failure = requestFailure(error);
      logger.error('Nova Poshta sticker failed', { message: failure.message, code: failure.code, status: failure.status });
      throw failure;
    }
  }

  /**
   * Check if API is configured
   */
  isConfigured(): boolean {
    return !!this.apiKey && !!this.merchantName;
  }
}

/** Build a client for one seller from their saved settings. */
export function createNovaPoshtaClient(
  credentials: NovaPoshtaCredentials
): NovaPoshtaClient {
  return new NovaPoshtaClient(credentials);
}

export type { NovaPoshtaResponse };
