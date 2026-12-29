// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// What `GET /online-pay/settings` answers (src/pos/acquiring/settings.service.ts,
// `AcquiringSettingsView`, ОП2-А and ОП4-А). The keys never come back: only
// `secrets_set` and a masked public key.

export type ReceiptAt = 'payment' | 'handover';

/** The owner's note of the MCC check and the switches it opens (ОП-Д28). */
export interface AcquiringPrograms {
  mcc?: string;
  mcc_checked_on?: string;
  note?: string;
  child_cards?: true;
  old_packet?: true;
  old_packet_listed_on?: string;
}

export interface ChildCardMcc {
  mcc: string;
  title: string;
}

/** Appendix 1 as the server reads it (ОП-Д29): the module keeps no copy of its own. */
export interface ChildCardList {
  act: string;
  edition_of: string;
  read_on: string;
  source_url: string;
  codes: ChildCardMcc[];
}

/** One acquirer the server speaks to (`AcquirerChoice`). */
export interface AcquirerChoice {
  id: string;
  title: string;
  keys: Array<{ key: string; label: string; kind: 'text' | 'password'; hint?: string }>;
  /** The keys do not say whether they are test ones: the owner must. */
  asks_testing: boolean;
}

export interface AcquiringView {
  provider: string;
  title: string;
  /** Absent on a server that knows LiqPay alone. */
  acquirers?: AcquirerChoice[];
  enabled: boolean;
  secrets_set: boolean;
  public_key: string | null;
  testing: boolean;
  test_token: string | null;
  checked_at: string | null;
  receipt_at: ReceiptAt;
  programs: AcquiringPrograms;
  /** Absent on a server before ОП4-А: the child payment cards block then says so. */
  child_card_list?: ChildCardList;
  blocked: { code: string; text: string } | null;
  ready: boolean;
  notice?: string;
}

/** A save: absent fields keep what is stored (the server's rule). */
export interface AcquiringPatch {
  /** Only when it changes, and only together with its keys. */
  provider?: string;
  token?: string | null;
  testing?: boolean;
  public_key?: string | null;
  private_key?: string | null;
  enabled?: boolean;
  receipt_at?: ReceiptAt;
  programs?: AcquiringPrograms | null;
}
