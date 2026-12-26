// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Local mirrors of the TikTok LIVE side's wire types. Deliberately NOT imported
// from the root backend or from `admin/`: this module is built as a standalone
// remote chunk with only `@pos/platform` shared, so everything it needs beyond
// that surface lives inside its own folder.

export type SessionLogType =
  | 'tiktok_comment'
  | 'telegram_message'
  | 'order'
  | 'error'
  | 'info';

export interface SessionLog {
  id: number;
  session_id: number;
  user_id: number;
  log_type: SessionLogType;
  message: string;
  data?: Record<string, unknown>;
  created_at: string;
}

export interface LiveSession {
  id: number;
  user_id: number;
  status: 'stopped' | 'running' | 'paused';
  started_at?: string | null;
  stopped_at?: string | null;
  created_at?: string;
}

/**
 * Response of the POS→LIVE bridge (`POST /api/pos/live/session-token`).
 * Declared locally rather than imported from the host's `types.ts`: the module
 * owns its view of the wire format, so a host type change can't silently
 * retype it. See `lib/hostPlatform.ts`.
 */
export interface BridgeTokenResponse {
  token: string;
  user: { id: number; tiktok_username: string };
  expiresAt: string;
}

/**
 * Broadcast settings, as the owner-only POS proxy reports them
 * (`GET /api/pos/live/settings`). Declared locally for the same reason as
 * `BridgeTokenResponse` above.
 *
 * Secrets are absent by design — only whether one is stored.
 */
export interface LiveSettings {
  user_id: number;
  tiktok_username: string | null;
  telegram_bot_token_set: boolean;
  /** `bigint` column — a string end to end so precision survives. */
  telegram_channel_id: string | null;
  novaposhta_api_key_set: boolean;
  novaposhta_merchant_name: string | null;
  reservation_timeout_minutes: number;
}

/** Omit a field to keep it, send `null` to clear it, send a value to set it. */
export interface LiveSettingsPatch {
  telegram_bot_token?: string | null;
  telegram_channel_id?: string | null;
  novaposhta_api_key?: string | null;
  novaposhta_merchant_name?: string | null;
  reservation_timeout_minutes?: number;
}

// ── The broadcast desk (track ЕФ, ЕФ2–ЕФ3) ─────────────────────────────
// Mirrors of `src/pos/live-desk.service.ts` and `src/pos/live-frame.service.ts`.

export type LiveClaimStatus = 'held' | 'waitlist' | 'needs_size' | 'unmatched' | 'cancelled' | 'expired' | 'ordered';

export interface LiveClaim {
  id: number;
  broadcast_id: number | null;
  status: LiveClaimStatus;
  /** Why it is so: `no_size`, `ambiguous`, `no_such_size`, `unknown_code`, `waitlist_full`, `blocked`, `desk`, `expired`… */
  reason: string | null;
  /** A remark the server left, e.g. «написали 110» on a single-variant code. */
  note: string | null;
  source: string;
  comment: string;
  code: string | null;
  quantity: number;
  requested: number;
  size_text: string | null;
  expires_at: string | null;
  created_at: string;
  held_at: string | null;
  closed_at: string | null;
  online_order_id: number | null;
  waitlist_position: number | null;
  /**
   * ЕФ8: the buyer is «лише після оплати» — the claim holds nothing and the
   * goods go to whoever orders first. Absent from an older server.
   */
  soft?: boolean;
  /**
   * ЕФ9: for a `waitlist` claim, how many of its variant are free on the shelf
   * now — «Віддати черзі» is offered above 0. Absent from an older server.
   */
  free_now?: number | null;
  buyer: LiveClaimBuyer | null;
  /**
   * `name` is the till's, what the desk shows. `site_name` (migration 153) is
   * the website's own where the store sells online — what a message to the
   * buyer calls the goods. Absent from an older server.
   */
  product: { id: number; name: string; site_name?: string | null } | null;
  variant: { id: number; label: string; price_cents: number } | null;
}

export interface LiveClaimBuyer {
  id: number;
  tiktok_user_id: string;
  handle: string | null;
  nickname: string | null;
  /** ЕФ8 — absent from an older server. */
  first_paid?: boolean;
  /** The rule put the mark (holds kept lapsing), not the desk. */
  first_paid_auto?: boolean;
  blocked?: boolean;
}

/** `POST /live/buyers/:id/marks` (ЕФ8). */
export interface LiveBuyerMarks {
  id: number;
  first_paid: boolean;
  first_paid_auto: boolean;
  blocked: boolean;
}

/** The broadcast's settings (ЕФ8, `GET|PUT /live/broadcast-settings`, the owner's). */
export interface LiveBroadcastSettings {
  hold_minutes: number;
  night_pause: boolean;
  waitlist_limit: number;
  /** Ф16: the seller's link, «Мої резерви», the bot. */
  paths: { link: boolean; reserves: boolean; bot: boolean };
  /** П3: a «беру» without a code takes the goods in the frame. */
  frame_claims: boolean;
  /** After this many lapsed holds a buyer is «лише після оплати» (0 = never). */
  hoarder_lapses: number;
}

export interface LiveBroadcast {
  id: number;
  started_at: string;
  ended_at: string | null;
  end_reason: string | null;
  live: boolean;
  /**
   * ЕФ8: what the server gives a «беру» without a code to; null when nothing,
   * absent from an older server.
   */
  frame?: { product_id: number; code: string | null } | null;
}

/** A broadcast in the review's list (ЕФ4, `GET /live/broadcasts`): when, and what it left. */
export interface LiveBroadcastSummary extends LiveBroadcast {
  claims: number;
  buyers: number;
  /** Claims that hold goods or became an order. */
  held: number;
  held_cents: number;
  waitlist: number;
  /** Rows still waiting for the desk. */
  action: number;
}

export interface LiveDesk {
  /** Absent from a server built before ЕФ3. */
  store_id?: number;
  broadcast: LiveBroadcast | null;
  /** ЕФ8's fields are absent from an older server. */
  settings: { hold_minutes: number; night_pause: boolean; waitlist_limit: number } & Partial<
    Pick<LiveBroadcastSettings, 'paths' | 'frame_claims' | 'hoarder_lapses'>
  >;
  claims: LiveClaim[];
  /**
   * ЕФ5 (path (в)); all three absent from an older server. `links` — the
   * storefront is on, so a buyer may get a personal link to their cart.
   */
  links?: boolean;
  /**
   * «Мої резерви з ефіру» (ЕФ6) — the address for the shop's TikTok profile;
   * null while the storefront is off, absent from an older server.
   */
  reserve_url?: string | null;
  /** The link state of the buyers the claims name. */
  buyers?: LiveDeskBuyer[];
  /** The site orders the claims became (`status: 'ordered'`). */
  orders?: LiveDeskOrder[];
}

/** A buyer's personal link, as the desk knows it (ЕФ5). */
export interface LiveDeskBuyer {
  id: number;
  link: { made: boolean; given_at: string | null; opened_at: string | null };
  /** The buyer found their cart by a code in the chat (ЕФ6); absent from an older server. */
  verified_at?: string | null;
}

/** A site order a broadcast cart became, by its state (ЕФ5). */
export interface LiveDeskOrder {
  id: number;
  /** «І-12». */
  number: string;
  status: string;
  status_text: string;
  /** A sale closed it — paid at the till or rung before the parcel left. */
  sold: boolean;
  /**
   * The buyer has paid: a sale, and for cash on delivery the parcel collected
   * too (it is rung before it leaves). Absent from an older server — then the
   * review says «Замовлення …», never «Оплачено».
   */
  paid?: boolean;
  total_cents: number;
}

/** `POST /live/buyers/links` (ЕФ5): a buyer's link to their cart on the storefront. */
export interface LiveBuyerLink {
  buyer_id: number;
  url: string;
  given_at: string | null;
  opened_at: string | null;
}

export interface LiveFindItem {
  product_id: number;
  name: string;
  image_url: string | null;
  thumb_url: string | null;
  codes: string[];
  match: 'code' | 'barcode' | 'name';
  code: string | null;
}

export interface LiveFrameVariant {
  id: number;
  label: string;
  attributes: Record<string, unknown>;
  price_cents: number;
  compare_at_cents: number | null;
  stock: number;
  free: number;
  held: number;
  waitlist: number;
}

export interface LiveFrame {
  product: { id: number; name: string; image_url: string | null; thumb_url: string | null };
  code: string | null;
  filter: Record<string, string>;
  codes: Array<{ code: string; filter: Record<string, string> }>;
  variants: LiveFrameVariant[];
}

/** A buyer the desk names by hand («+»): the permanent TikTok id when the chat line had one. */
export interface LiveBuyerRef {
  tiktok_user_id?: string | null;
  handle?: string | null;
  nickname?: string | null;
}
