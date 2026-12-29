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
  /** The shop's bot as the API runs it (ЕФ9-Б); absent from an older API. */
  telegram_bot?: LiveBotStatus;
}

/** `off` — this copy runs no bots (a developer's), `refused` — Telegram said no. */
export interface LiveBotStatus {
  state: 'polling' | 'starting' | 'refused' | 'none' | 'off';
  username: string | null;
  error: string | null;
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
  /**
   * ЕФ10, Е22: the price of ONE unit agreed with this buyer («Ціна для
   * покупця»), or null — the card's (`variant.price_cents`). Absent from an
   * older server.
   */
  price_cents?: number | null;
}

export interface LiveClaimBuyer {
  id: number;
  /** Null for a buyer the till made by phone without a nick (ЕФ10). */
  tiktok_user_id: string | null;
  handle: string | null;
  nickname: string | null;
  /** ЕФ10: what the shop called a buyer it put goods aside for. Absent from an older server. */
  display_name?: string | null;
  /** ЕФ10: `tiktok` | `till` — who first knew the buyer. Absent from an older server. */
  source?: string;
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
  /** ЕФ10, Е21: how long a cart put aside at the till holds, in minutes (60…10080). Absent from an older server. */
  till_hold_minutes?: number;
  /** ЕФ10, Е19: «Кошик за ніком без коду» on the reserve page. Absent from an older server. */
  nick_cart?: boolean;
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
  /** ЕФ10-Г: card payment the cart offers; absent from an older server. */
  card_payment?: LiveCardOffer | null;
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
  /** How the buyer chose to pay; absent from an older server. */
  payment?: string;
  /**
   * ЕФ10-Г: how a card payment on the site stands; null for another way to
   * pay, absent from an older server.
   */
  card?: LiveCardState | null;
}

export type LiveCardState = 'awaiting' | 'pending' | 'paid' | 'failed' | 'expired' | 'reversed';

/**
 * ЕФ10-Г: card payment the buyer's cart offers (on the store's real keys), or
 * null. `child_cards` — the owner's switch for the state child payment cards.
 */
export interface LiveCardOffer {
  child_cards: boolean;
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

// ── The cart made at the till (ЕФ10, TechDocs/POS_LIVE_DESK.md §21) ─────
// Mirrors of `src/pos/live-till-cart.service.ts`.

/** Who a cart is for: the desk's id, or a phone and/or a nick (Е18), a name, the till's chosen customer. */
export interface TillBuyerSpec {
  buyer_id?: number;
  phone?: string;
  handle?: string;
  name?: string;
  customer_id?: number;
}

/** One line of «Відкласти»: `total_cents` — what the till shows for it after every discount. */
export interface TillCartLine {
  variant_id: number;
  quantity: number;
  total_cents?: number | null;
  /** Е23: what is not on the shelf waits in the queue, only on the shop's word. */
  queue?: boolean;
}

export interface TillCartBuyer {
  id: number;
  name: string;
  phone: string | null;
  handle: string | null;
  claimed_handle: string | null;
  created: boolean;
}

/** A line that got less than it asked. */
export interface TillShortLine {
  variant_id: number;
  name: string;
  label: string;
  wanted: number;
  held: number;
  queued: number;
}

/** `POST /live/carts`. */
export interface TillCartResult {
  buyer: TillCartBuyer;
  claims: LiveClaim[];
  short: TillShortLine[];
  link: { url: string } | null;
  /** Why there is no link (the storefront or the links are off), in words. */
  link_error: string | null;
  replay: boolean;
  /** ЕФ10-Г: card payment the cart offers; absent from an older server. */
  card_payment?: LiveCardOffer | null;
}

/** `GET /live/carts` — one buyer with something held or queued, from the broadcast or the till. */
export interface TillCartSummary {
  buyer: {
    id: number;
    name: string;
    source: string;
    display_name: string | null;
    handle: string | null;
    nickname: string | null;
    claimed_handle: string | null;
    phone: string | null;
    first_paid: boolean;
  };
  claims: LiveClaim[];
  total_cents: number;
  hold_until: string | null;
  link: { url: string; given_at: string | null; opened_at: string | null } | null;
  /** Е20: other buyers who look like the same person — the shop joins them, or not. */
  same_as: Array<{ id: number; name: string; source: string }>;
  /**
   * ЕФ10-Г: the buyer's site orders of the last days, newest first — a cart
   * that became an order stays here a while. Absent from an older server.
   */
  orders?: LiveDeskOrder[];
}
