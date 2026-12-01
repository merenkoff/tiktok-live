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
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'NovaPoshtaRequestError';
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
        throw new Error(`Nova Poshta error: ${response.data.errors?.join(', ')}`);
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
