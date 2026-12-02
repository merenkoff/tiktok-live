// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * HTTP client for `/api/pos/super/*` (TechDocs/POS_SUPER_ADMIN.md). Separate
 * from `services/api.ts` on purpose: a different credential in a different
 * header (`X-POS-Super-Token`), kept in `sessionStorage` so it dies with the
 * tab, and a 401 here means "show the password form", not "log the cashier
 * out".
 */

import axios, { type AxiosAdapter, type AxiosInstance } from 'axios';
import { posApiBase } from '../lib/urls';
import type { AuthResponse, ModuleRemoteEntry, VerticalId } from '../types';

export const SUPER_TOKEN_KEY = 'pos_super_token';
export const SUPER_EXPIRES_KEY = 'pos_super_expires';
const SUPER_TOKEN_HEADER = 'X-POS-Super-Token';

/** A store's own storefront domain (ІМ6). */
export interface SuperStoreDomain {
  id: number;
  host: string;
  is_primary: boolean;
  created_at: string;
}

export interface SuperStoreRow {
  id: number;
  name: string;
  slug: string;
  currency: string;
  created_at: string;
  /** What the store sells — writable here and nowhere else. */
  vertical: VerticalId;
  enabled_modules: string[];
  module_remotes: Record<string, string | ModuleRemoteEntry>;
  /**
   * Modules kept on the version the store runs (СА3-Б): a rollout for everyone
   * and the bulk update pass them by. Absent from an older server → none.
   */
  module_pins?: Record<string, { reason: string | null; pinned_at: string }>;
  live_tiktok_username: string | null;
  /**
   * The Live Shop's attribution on the store's receipts, price tags and guest
   * menu — writable here and nowhere else (migration 108). Absent from an
   * older server → off.
   */
  attribution?: boolean;
  fiscal: { enabled: boolean; provider: string | null };
  staff_count: number;
  last_sale_at: string | null;
  /**
   * The operator's own card of the store and what the store did lately
   * (TechDocs/POS_SUPER_ADMIN_V2.md, СА2). All absent from a server older than
   * migration 119 — the pages then show what they showed before.
   */
  status?: SuperStoreStatus;
  contact?: string | null;
  note?: string | null;
  activity?: {
    receipts_today: number;
    receipts_7d: number;
    receipts_prev_28d: number;
    turnover_7d_cents: number;
    first_sale_at: string | null;
    /** Whole days since the last sale that was not voided; null — never sold. */
    days_silent: number | null;
    products: number;
    last_login_at: string | null;
  };
  fiscal_attention?: { docs: number; sessions: number; shifts: number };
  health?: SuperStoreHealth;
  /** The group of stores of one owner it is in (СК1). Absent on an older server; null — on its own. */
  store_group?: SuperStoreGroupRef | null;
  /**
   * Other stores that name the same TikTok account (case-blind, without «@»):
   * one broadcast and one Nova Poshta key between them. `same_group` — the
   * same owner's group; otherwise somebody may use an account not theirs.
   * Absent on an older server.
   */
  tiktok_shared_with?: Array<{ id: number; name: string; same_group: boolean }>;
}

/** A store group as other pages name it. */
export interface SuperStoreGroupRef {
  id: number;
  name: string;
}

/** The operator's mark of a group's tariff (Д4) — read by nothing that switches anything. */
export type SuperStoreGroupPlan = 'pilot' | 'network';

export interface SuperStoreGroupMember {
  id: number;
  name: string;
  slug: string;
  currency: string;
  vertical: string;
  status: string;
  /** The store's owner row tied to the group's person. */
  owner: { staff_id: number; display_name: string; login: string | null } | null;
  /** Active owners of the store not tied to the person — they keep their own password. */
  other_owners: number;
  /** The online modules the store has connected (СК3); absent from an older server. */
  modules?: string[];
}

/** What «Підключити на всіх» did (СК3, `POST /super/store-groups/:id/connect`). */
export interface SuperStoreGroupConnect {
  module_id: string;
  connected: Array<{ store_id: number; name: string }>;
  already: Array<{ store_id: number; name: string }>;
  /** Refused after the check passed — the others were kept. */
  failed: Array<{ store_id: number; name: string; error: string }>;
  group: SuperStoreGroup;
}

/**
 * Several stores of one owner (TechDocs/POS_STORE_GROUPS.md, СК1): one person
 * holds the password, and every store's owner row is tied to it.
 */
export interface SuperStoreGroup {
  id: number;
  name: string;
  plan: SuperStoreGroupPlan | null;
  note: string | null;
  created_at: string;
  updated_at: string;
  person: { id: number; display_name: string; login: string; last_store_id: number | null } | null;
  currency: string | null;
  stores: SuperStoreGroupMember[];
}

export interface SuperStoreGroupCreate {
  name: string;
  plan?: SuperStoreGroupPlan | null;
  note?: string | null;
  members: Array<{ store_id: number; staff_id?: number }>;
  /** The store whose owner's login and password become the group's (Д7); absent — `login` + `new_password`. */
  source_store_id?: number;
  login?: string;
  new_password?: string;
  reason: string;
}

/**
 * A module's catalog card as one of its builds declares it (СА3-В). `requires`
 * are what the card would take: the server's rule where it has one, else the
 * build's.
 */
export interface SuperModulePresentation {
  title: string;
  routePath: string;
  nav: ModuleRemoteEntry['nav'];
  icon: string | null;
  verticals: string[];
  requires: string[];
  description: string | null;
}

/** A release of a module the server has heard of (СА3-А, migration 120). */
export interface SuperModuleRelease {
  id: number;
  module_id: string;
  version: string;
  url: string;
  /** The `@pos/platform` version a till needs to load the build; null — unknown. */
  min_host_platform: number | null;
  key_id: string | null;
  built_at: string | null;
  /** `upload` — the Module Release workflow; `manual` — registered here; `stores` — found in the stores once. */
  source: 'upload' | 'manual' | 'stores';
  created_at: string;
  /** The card this build declares; null — it brought none. Absent from a server older than СА3-В. */
  presentation?: SuperModulePresentation | null;
}

/** A module of the catalog: what it is, and the release a tick connects. */
export interface SuperCatalogModule {
  id: string;
  title: string;
  route_path: string;
  nav: ModuleRemoteEntry['nav'];
  icon: string | null;
  kind: 'vertical' | 'feature' | 'fiscal';
  /** Types of business the module is for; empty — any. */
  verticals: string[];
  requires: string[];
  description: string | null;
  sort_order: number;
  is_active: boolean;
  /**
   * The release the card was last taken from; null — typed or edited by hand.
   * Absent from a server older than СА3-В.
   */
  card_release_id?: number | null;
  /**
   * The catalog listed the module from a release's card by itself, and no
   * release has been made current since. Absent from a server older than СА3-В.
   */
  listed_by_release?: boolean;
  current: SuperModuleRelease | null;
  /** Newest first. */
  releases: SuperModuleRelease[];
  stores: number;
  /** Stores on a release older than the current one; a pinned store is in `pinned`, never here. */
  behind: number;
  /** Absent from a server older than СА3-Б. */
  pinned?: number;
  /** A release tried on a few stores and not yet the current one (СА3-Б). */
  trial?: SuperModuleTrial | null;
}

export interface SuperModuleTrial {
  release_id: number;
  version: string;
  stores: number;
  since: string;
}

/** Why a rollout passed a store by; `text` is the server's sentence. */
export type SuperRolloutSkip = 'pinned' | 'own' | 'already' | 'ahead' | 'absent' | 'changed';

/** What one act of a rollout did, store by store (`src/pos/module-rollout.service.ts`). */
export interface SuperRolloutReport {
  updated: Array<{ id: number; slug: string; name: string; from_version: string | null; to_version: string | null }>;
  skipped: Array<{ id: number; slug: string; name: string; reason: SuperRolloutSkip; text: string }>;
  failed: Array<{ id: number; slug: string; name: string; error: string }>;
}

/** A row of a module's rollout journal. */
export interface SuperRollout {
  id: number;
  module_id: string;
  release_id: number | null;
  version: string;
  kind: 'trial' | 'all' | 'rollback';
  made_current: boolean;
  previous_version: string | null;
  /** Making the release current replaced the card; «Відкотити» gives it back (СА3-В). */
  card_replaced?: boolean;
  reverted_at: string | null;
  created_at: string;
  stores: Array<{
    store_id: number;
    name: string;
    slug: string;
    from_version: string | null;
    to_version: string | null;
    outcome: 'updated' | 'failed';
    error: string | null;
    /** A rollback settled this store; null — still waiting for one (a pin, a refusal). */
    reverted_at?: string | null;
  }>;
}

/** One field an act changed: what it was and what it became (`src/pos/super-audit.ts`). */
export interface SuperAuditChange {
  field: string;
  from: string | number | boolean | null;
  to: string | number | boolean | null;
}

/** A row of the super admin's journal (СА5, migration 122). */
export interface SuperAuditRow {
  id: number;
  created_at: string;
  action: string;
  store_ids: number[];
  module_id: string | null;
  changes: SuperAuditChange[];
  /** The request as it was sent, secrets blotted out, plus what the act reported. */
  details: Record<string, unknown> | null;
  reason: string | null;
  ip: string | null;
  /** A fingerprint of the login the act was made under. */
  session: string | null;
}

export interface SuperAuditPage {
  items: SuperAuditRow[];
  total: number;
  /** Wrong passwords at the super admin's door in the last 24 hours. */
  failed_logins: { count: number; addresses: number };
}

export interface SuperModuleCatalog {
  modules: SuperCatalogModule[];
  /** Releases of modules the catalog has no card for yet. */
  unlisted: Array<{ module_id: string; releases: SuperModuleRelease[] }>;
}

/** The fields of a catalog card the operator edits. */
export interface SuperCatalogModuleInput {
  id?: string;
  title?: string;
  route_path?: string;
  nav?: ModuleRemoteEntry['nav'];
  icon?: string | null;
  verticals?: string[];
  description?: string | null;
  sort_order?: number;
  is_active?: boolean;
}

/** Where a store stands for the operator. */
export type SuperStoreStatus = 'demo' | 'onboarding' | 'live' | 'paused' | 'left';

/** How a store is doing — the server's word and the sentence that explains it (`src/pos/super-health.ts`). */
export interface SuperStoreHealth {
  band: 'ok' | 'cooling' | 'cliff' | 'cold' | 'dormant' | 'setup' | 'off';
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
  reason: string;
  attention: boolean;
}

/** A module of a till's store that the till does not load: its release needs a newer platform. */
export interface SuperDeviceBlock {
  module_id: string;
  title: string;
  version: string;
  needs: number;
}

export type SuperDeviceShell = 'cashier' | 'tablet';

/** One till of a store (`GET /super/devices`, a store's card): versions and when it was seen — never its key. */
export interface SuperDevice {
  id: number;
  store_id: number;
  shell: SuperDeviceShell;
  os: string | null;
  /** Null — a desktop that has never said its versions: a program older than the one that reports. */
  app_version: string | null;
  platform_version: number | null;
  api_version: number | null;
  reported_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  last_staff: string | null;
  /** Seen within the fleet's `active_days`. */
  active: boolean;
  state: 'current' | 'behind' | 'silent';
  blocked: SuperDeviceBlock[];
}

export interface SuperDeviceFleet {
  devices: SuperDevice[];
  stores: Array<{ id: number; name: string; slug: string; status: SuperStoreStatus }>;
  newest: Partial<Record<SuperDeviceShell, { app_version: string; platform_version: number }>>;
  /** A till that never reported is on this platform at most. */
  silent_max_platform: number;
  active_days: number;
}

/** «Огляд»: what needs the operator today (`GET /super/overview`). */
export interface SuperOverview {
  counts: {
    stores: number;
    by_status: Partial<Record<SuperStoreStatus, number>>;
    measured: number;
    sold_today: number;
    receipts_today: number;
    attention: number;
  };
  attention: Array<{
    store_id: number;
    name: string;
    slug: string;
    /** `devices` — tills that do not load a module the store runs (СА6); `billing` — over its account (СА8). */
    kind: 'health' | 'fiscal' | 'pin' | 'devices' | 'billing' | 'tiktok';
    tone: 'warn' | 'danger';
    text: string;
  }>;
  onboarding: Array<{ store_id: number; name: string; slug: string; days: number; reason: string }>;
  inbox: { leads_new: number; printer_reports: number };
  /** The ledger's sums (СА8); absent on an older server, null when it could not be read. */
  billing?: SuperBillingSummary | null;
}

/** `super-billing.ts` on the server is the source of these shapes (СА8). */
/** `launch` — the free launch runs (Д21); an older server never says it. */
export type SuperBillingState = 'untracked' | 'launch' | 'free' | 'undated' | 'paid' | 'due_soon' | 'overdue';
export type SuperAddonPeriod = 'month' | 'once';
export type SuperNoticeAudience = 'owner' | 'staff';

export interface SuperBillingIssue {
  kind: 'overdue' | 'tills' | 'addon';
  text: string;
  hint: string;
  module_id?: string;
}

export interface SuperAddonPrice {
  module_id: string;
  title: string;
  price_cents: number;
  period: SuperAddonPeriod;
  /** Devices the extra adds to the tariff while it is on an account («Роздача»: 4); absent on an older server. */
  extra_devices?: number;
}

export interface SuperBillingPlan {
  id: string;
  title: string;
  /** A month, in kopecks; null — the operator types it. */
  price_cents: number | null;
}

export interface SuperStoreNotice {
  text: string;
  audience: SuperNoticeAudience;
  /** What the store was over when it was sent; empty — the operator's own word. Absent on an older server. */
  issue_keys?: string[];
  created_at: string;
}

export interface SuperBillingSummary {
  mrr_cents: number;
  tracked: number;
  untracked: number;
  paying: number;
  overdue: number;
  due_soon: number;
  /** Measured stores in their free launch (Д21); absent on an older server. */
  launch?: number;
  /** Of them, the ones whose launch ends within a week. */
  launch_ending?: number;
  /** A month of those stores' accounts once their launch is over. */
  launch_recurring_cents?: number;
  /** One-time extras taken during a launch that wait for the owner's decision (Д22). */
  launch_once?: number;
  over: number;
  notices: number;
  stale_notices: number;
}

/** A one-time extra's single payment as written down: the owner pays, or not (Д22). */
export type SuperSettledOutcome = 'paid' | 'waived';

/** A one-time extra taken during the free launch, waiting for the owner's decision. */
export interface SuperLaunchOnce {
  module_id: string;
  title: string;
  price_cents: number;
}

/** One store in the operator's ledger: its account, where it stands, what it is told. */
export interface SuperBillingRow {
  store_id: number;
  name: string;
  slug: string;
  status: SuperStoreStatus;
  measured: boolean;
  account: {
    plan: string;
    plan_title: string;
    price_cents: number;
    tills_included: number;
    paid_until: string | null;
    /** The account began with a free launch (Д21); absent on an older server. */
    launch_free?: boolean;
    /** The launch's last free day; null — its end is not known yet. */
    launch_until?: string | null;
    note: string | null;
    created_at: string;
  } | null;
  addons: Array<
    SuperAddonPrice & {
      connected: boolean;
      /** The day it went onto the account; absent on an older server. */
      added_on?: string;
      /** A one-time extra's decision (Д22); null — not decided. */
      settled?: SuperSettledOutcome | null;
    }
  >;
  unbilled: SuperAddonPrice[];
  usage: { tills: number; tablets: number };
  /** Devices the account covers: the tariff's and what its extras add; absent on an older server. */
  devices_included?: number;
  state: SuperBillingState;
  /** What a month is charged now: 0 while the free launch runs. */
  monthly_cents: number;
  /** A month of the account once it is paid for — what follows the launch; absent on an older server. */
  recurring_cents?: number;
  days_left: number | null;
  /** The free launch has ended; absent on an older server. */
  launch_over?: boolean;
  /** One-time extras taken during the launch that wait for the owner's decision (Д22). */
  launch_once?: SuperLaunchOnce[];
  issues: SuperBillingIssue[];
  notice: SuperStoreNotice | null;
  suggested_notice: string;
}

export interface SuperBillingPayment {
  id: number;
  amount_cents: number;
  paid_on: string;
  paid_until: string | null;
  method: string | null;
  note: string | null;
  created_at: string;
}

export interface SuperBillingOverview {
  today: string;
  stores: SuperBillingRow[];
  summary: SuperBillingSummary;
  prices: SuperAddonPrice[];
  plans: SuperBillingPlan[];
  defaults: { tills_included: number; due_soon_days: number; active_days: number };
  /** This copy shows its licence notice, so no store sees the operator's notice for now. */
  licence_notice?: boolean;
}

export interface SuperStoreBilling extends SuperBillingRow {
  today: string;
  payments: SuperBillingPayment[];
  prices: SuperAddonPrice[];
  plans: SuperBillingPlan[];
  /** This copy shows its licence notice in the same strip: the store does not see this one for now. */
  licence_notice?: boolean;
  /** A write's answer: the notice was taken back because none of what it was sent for is left. */
  notice_lifted?: boolean;
  /** Deleting a payment: what happened to «paid until». */
  paid_until_change?: 'restored' | 'kept' | 'none';
}

export interface SuperAccountInput {
  plan?: string;
  price_cents?: number;
  tills_included?: number;
  paid_until?: string | null;
  /** The free launch (Д21): on or off, and its last free day — null, its end is not known yet. */
  launch_free?: boolean;
  launch_until?: string | null;
  note?: string | null;
}

export interface SuperSettleInput {
  /** null — take the decision back. */
  outcome: SuperSettledOutcome | null;
  paid_on?: string;
  method?: string;
  note?: string | null;
}

export interface SuperPaymentInput {
  amount_cents: number;
  paid_on?: string;
  paid_until?: string | null;
  method?: string | null;
  note?: string | null;
}

export interface SuperOnboardingStep {
  id: string;
  label: string;
  done: boolean;
  detail: string | null;
  optional?: boolean;
}

/** One store's 360 card (`GET /super/stores/:id`): counts and names, never a receipt. */
/**
 * «Гості → база людей транспорту» of one store (migration 136): the switch, the
 * town in Latin, since when it is on, whether the server really sends, and how
 * many guests carry the cookie. A server older than it answers 404.
 */
export interface SuperPeopleShare {
  people_share: boolean;
  people_share_at: string | null;
  people_city: string | null;
  export_configured: boolean;
  guests_30d: number;
}

export interface SuperStoreCard {
  store: SuperStoreRow;
  /** The site lead this store came from — a name and a source, never the phone. Absent on an older server. */
  lead?: { id: number; name: string | null; source: string } | null;
  timezone: string;
  contacts: { phone: string | null; email: string | null; address: string | null };
  staff: Array<{
    id: number;
    name: string;
    role: string;
    login: string | null;
    is_active: boolean;
    last_login_at: string | null;
    /** The row is tied to its store group's person (СК1): a new password is the group's. Absent on an older server. */
    store_group_password?: boolean;
  }>;
  days: Array<{ day: string; receipts: number; turnover_cents: number }>;
  fiscal: {
    enabled: boolean;
    provider: string | null;
    offline_mode: boolean;
    registers: number;
    shift: { status: string; opened_at: string | null } | null;
    stuck: Array<{ doc_type: string; receipt_number: string | null; error: string | null; created_at: string; register_no: number }>;
  };
  guests: { menu_enabled: boolean; opens_7d: number; feedback_30d: number; score_30d: number | null; low_unhandled: number } | null;
  printers: Array<{ driver: string; prints: number; last_reported_at: string }>;
  /**
   * The store's tills and tablets (СА6). Absent on a server older than the
   * registry; null — the server could not read it this time.
   */
  devices?: SuperDevice[] | null;
  pin_locked_until: string | null;
  onboarding: SuperOnboardingStep[];
}

export interface RepointReport {
  updated: Array<{ id: number; slug: string }>;
  skipped: Array<{ id: number; slug: string }>;
  failed: Array<{ id: number; slug: string; error: string }>;
}

/** A lead's place in the CRM (TechDocs/CRM_LEADS.md). */
export type SuperLeadStatus = 'new' | 'contacted' | 'demo' | 'client' | 'lost';

/** The visitor's path as the server kept it (`src/crm/journey.ts`). */
export interface SuperLeadJourney {
  first?: SuperLeadTouchOrigin;
  last?: SuperLeadTouchOrigin;
  visits?: number;
  firstVisitAt?: string;
  pages?: Array<{ p: string; at?: string }>;
  ctas?: Array<{ id: string; p?: string; at?: string }>;
  device?: 'mobile' | 'desktop';
}

export interface SuperLeadTouchOrigin {
  at?: string;
  ref?: string;
  landing?: string;
  utm?: Partial<Record<'source' | 'medium' | 'campaign' | 'term' | 'content', string>>;
  click?: Partial<Record<'gclid' | 'fbclid' | 'ttclid', string>>;
}

/** One form the person sent, with the server's reading of it. */
export interface SuperLeadTouch {
  id: number;
  created_at: string;
  form_id: string;
  intent: string | null;
  product: string | null;
  business: string | null;
  page_path: string | null;
  name_given: string | null;
  journey: SuperLeadJourney;
  source: string;
  first_source: string;
  signals: string[];
  days_to_lead: number | null;
}

/** A store a lead turned into (migration 124): its name and two dates, nothing of what it sells. */
export interface SuperLeadStore {
  id: number;
  name: string;
  slug: string;
  linked_at: string;
  opened_at: string;
  /** The store's first receipt that was not voided; null while it has not sold. */
  first_sale_at: string | null;
}

/** How leads become shops that sell (`src/crm/funnel.ts`) — counts, days and our clients' shop names. */
export interface SuperLeadFunnel {
  days: number;
  leads: number;
  contacted: number;
  demo: number;
  client: number;
  lost: number;
  with_store: number;
  selling: number;
  median_days: { lead_to_store: number | null; store_to_first_sale: number | null; lead_to_first_sale: number | null };
  sources: Array<{ source: string; leads: number; clients: number }>;
  interests: Array<{ interest: string | null; leads: number; clients: number }>;
  onboarding: {
    opened: number;
    selling: number;
    median_days_to_first_sale: number | null;
    waiting: Array<{ id: number; name: string; slug: string; days: number }>;
  };
}

export interface SuperLeadRow {
  id: number;
  phone: string;
  name: string | null;
  status: SuperLeadStatus;
  note: string;
  created_at: string;
  last_touch_at: string;
  touches: number;
  /** Absent from a server older than migration 124: read as «none». */
  stores?: SuperLeadStore[];
  interest: string | null;
  last: SuperLeadTouch | null;
}

export interface SuperLeadList {
  items: SuperLeadRow[];
  total: number;
  counts: Record<SuperLeadStatus, number>;
}

export interface SuperLeadCard extends Omit<SuperLeadRow, 'last'> {
  history: SuperLeadTouch[];
}

export interface SuperLeadFilter {
  status?: SuperLeadStatus;
  interest?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

/**
 * A licence as the activation ingest sees it (TechDocs/POS_LICENSING.md, phase
 * 2F). `fingerprint` is '' for the «без ключа» group; the detail is fetched by
 * `fingerprint || 'none'`.
 */
export interface SuperLicenseSummary {
  fingerprint: string;
  verified: boolean;
  licensee: string | null;
  plan: string | null;
  instance_limit: number | null;
  installs: number;
  /** How many of the installs are development runs (migration 106); an older server sends none. */
  dev_installs?: number;
  origins: number;
  over_limit: boolean;
  cloned: boolean;
  first_seen: string;
  last_seen: string;
  total_pings: number;
}

export interface SuperLicenseOrigin {
  url: string;
  /** Where the last ping came from, when the server kept it (an older server sends none). */
  ip?: string | null;
  first_seen: string;
  last_seen: string;
  seen_count: number;
}

export interface SuperLicenseInstance {
  instance_id: string;
  verified: boolean;
  /** The copy said it is a development run — `npm run dev`, a developer's machine, a cloud session. */
  dev?: boolean;
  /** Client launches the copy last reported; only a copy without a valid key counts them. */
  client_launches?: number | null;
  /** The copy's own notice settings; null or absent = it follows the settings for everyone. */
  notice?: SuperCopyNotice | null;
  last_seen: string;
  origins: SuperLicenseOrigin[];
  cloned: boolean;
}

export interface SuperLicenseDetail extends SuperLicenseSummary {
  instances: SuperLicenseInstance[];
}

/** One place in the super admin's «QR-меню» tab (TechDocs/POS_MENU_WALL.md). */
export interface MenuScansStoreRow {
  id: number;
  name: string;
  slug: string;
  menu_enabled: boolean;
  today: number;
  last7d: number;
  last30d: number;
  total: number;
  table_today: number;
  tables_total: number;
  last_at: string | null;
}

export interface MenuScansSummary {
  /** The Kyiv day the counts are of. */
  day: string;
  today: number;
  last7d: number;
  last30d: number;
  total: number;
  table_today: number;
  stores: MenuScansStoreRow[];
}

/** The television's snapshot — `src/pos/menu-opens.service.ts` is the source of these shapes. */
export interface MenuWallTable {
  id: number;
  name: string;
  pos_x: number;
  pos_y: number;
  width: number;
  height: number;
  shape: 'rect' | 'round';
  today: number;
  lastAt: string | null;
}

export interface MenuWallHall {
  id: number;
  name: string;
  tables: MenuWallTable[];
}

export interface MenuWallStore {
  id: number;
  name: string;
  slug: string;
  logoUrl: string | null;
  today: number;
  lastHour: number;
  last3h: number;
  lastAt: string | null;
  hourly: number[];
  tableToday: number;
  tablesScanned: number;
  tablesTotal: number;
  /** The floor plan, only for a place whose tables were scanned today. */
  halls: MenuWallHall[] | null;
}

export interface MenuWallEvent {
  id: number;
  storeId: number;
  tableId: number | null;
  tableName: string | null;
  hallName: string | null;
  openedAt: string;
}

export interface MenuWallSnapshot {
  now: string;
  day: string;
  total: number;
  yesterdaySameTime: number;
  hourly: number[];
  tableToday: number;
  bestDay: { day: string; count: number } | null;
  stores: MenuWallStore[];
  events: MenuWallEvent[];
  lastId: number;
}

export function getSuperToken(): string | null {
  try {
    return sessionStorage.getItem(SUPER_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSuperToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(SUPER_TOKEN_KEY, token);
    else {
      sessionStorage.removeItem(SUPER_TOKEN_KEY);
      sessionStorage.removeItem(SUPER_EXPIRES_KEY);
    }
  } catch {
    /* storage blocked — the session simply does not persist */
  }
}

/**
 * When the session ends, as the server said at login — so the frame can say
 * «сесія до 18:40» instead of the operator learning it from a 401 in the
 * middle of an edit. Null for a token stored before this was kept.
 */
export function getSuperExpiry(): Date | null {
  try {
    const raw = sessionStorage.getItem(SUPER_EXPIRES_KEY);
    if (!raw) return null;
    const at = new Date(raw);
    return Number.isNaN(at.getTime()) ? null : at;
  } catch {
    return null;
  }
}

function setSuperExpiry(iso: string | undefined): void {
  try {
    if (iso) sessionStorage.setItem(SUPER_EXPIRES_KEY, iso);
    else sessionStorage.removeItem(SUPER_EXPIRES_KEY);
  } catch {
    /* storage blocked */
  }
}

type UnauthorizedListener = () => void;

/** One cafe ↔ kitchen link (TechDocs/POS_REMOTE_KITCHEN.md §5.1), both stores named. */
export interface SuperKitchenLink {
  id: number;
  cafe_store_id: number;
  kitchen_store_id: number;
  cafe_name: string;
  kitchen_name: string;
  status: 'active' | 'paused' | 'revoked';
  kitchen_title: string;
  kitchen_phone: string | null;
  transit_minutes: number;
}

/** A store that cooks, with what a kitchen link needs of it (СА4) — facts; the words are `lib/kitchenLink.ts`. */
export interface SuperNetworkStore {
  id: number;
  name: string;
  slug: string;
  status: SuperStoreStatus;
  /** The phone on the place's guest menu — the wizard's default for the kitchen's. */
  public_phone: string | null;
  /** Its type of business has a kitchen; one that does not is listed only as an end of a link. */
  cooks: boolean;
  has_vertical_module: boolean;
  has_module: boolean;
  sellers: number;
  /** Sellers the owner keeps off the «Віддалена кухня» section. */
  sellers_closed: number;
  accepting: boolean;
  paused_until: string | null;
  load_minutes: number;
  /** The group of stores of one owner it is in (СК1). Absent on an older server. */
  store_group?: SuperStoreGroupRef | null;
}

export interface SuperNetworkLink {
  id: number;
  cafe_store_id: number;
  kitchen_store_id: number;
  status: 'active' | 'paused' | 'revoked';
  kitchen_title: string;
  kitchen_phone: string | null;
  transit_minutes: number;
  answer_seconds: number;
  quote_ttl_seconds: number;
  auto_confirm_max_min: number | null;
  /** Kitchen dishes the cafe sells; 0 — its owner has imported no menu yet. */
  dishes: number;
  /** Paid orders of the last seven days. */
  week: { orders: number; on_time: number; untimed: number; cancelled: number; last_order_at: string | null };
}

export interface SuperKitchenNetwork {
  stores: SuperNetworkStore[];
  links: SuperNetworkLink[];
}

/** What the operator may change on a link. */
export interface SuperLinkSettings {
  status?: SuperNetworkLink['status'];
  kitchen_title?: string;
  kitchen_phone?: string | null;
  transit_minutes?: number;
  answer_seconds?: number;
  auto_confirm_max_min?: number | null;
}

export class SuperApi {
  private client: AxiosInstance;
  private listeners = new Set<UnauthorizedListener>();

  constructor(adapter?: AxiosAdapter) {
    this.client = axios.create({ baseURL: `${posApiBase()}/super`, timeout: 20000, adapter });
    this.client.interceptors.request.use((config) => {
      const token = getSuperToken();
      if (token) config.headers[SUPER_TOKEN_HEADER] = token;
      return config;
    });
    this.client.interceptors.response.use(
      (res) => res,
      (error) => {
        if (axios.isAxiosError(error) && error.response?.status === 401 && !error.config?.url?.endsWith('/login')) {
          setSuperToken(null);
          for (const fn of this.listeners) fn();
        }
        return Promise.reject(error);
      }
    );
  }

  /** Called when a request comes back 401 — the token expired or was revoked. */
  onUnauthorized(fn: UnauthorizedListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async login(password: string): Promise<void> {
    const { data } = await this.client.post<{ token: string; expires_at: string }>('/login', { password });
    setSuperToken(data.token);
    setSuperExpiry(data.expires_at);
  }

  logout(): void {
    setSuperToken(null);
  }

  async listStores(): Promise<SuperStoreRow[]> {
    const { data } = await this.client.get<SuperStoreRow[]>('/stores');
    return data;
  }

  /**
   * «Новий магазин» (TechDocs/POS_ONBOARDING.md, O1). The owner's password goes
   * out once, in this body, and the answer never carries it back.
   */
  async createStore(body: {
    name: string;
    slug: string;
    template_store_id: number | null;
    owner_login?: string;
    owner_password?: string;
    owner_name?: string;
    /** «Відкрити магазин» on a lead's card: the store is linked to that lead as it is made. */
    lead_id?: number;
    /** A store group to open the store in (СК1): its person is the owner, and no login or password is sent. */
    store_group_id?: number;
  }): Promise<SuperStoreRow & { lead_linked?: boolean }> {
    // `lead_linked` comes only with `lead_id`: false — the store was opened, the link was not made.
    const { data } = await this.client.post<SuperStoreRow & { lead_linked?: boolean }>('/stores', body);
    return data;
  }

  async patchStore(
    id: number,
    body: {
      enabled_modules?: string[];
      module_remotes?: Record<string, string | ModuleRemoteEntry>;
      vertical?: VerticalId;
      attribution?: boolean;
      /** The operator's own card (СА2); `null` clears a text. */
      status?: SuperStoreStatus;
      contact?: string | null;
      note?: string | null;
      /**
       * Module ids to connect from the catalog (СА3-А): the server composes
       * each entry from the module's card and its current release. Sent only
       * when non-empty — a server older than the catalog would ignore it.
       */
      connect?: string[];
    }
  ): Promise<SuperStoreRow> {
    const { data } = await this.client.patch<SuperStoreRow>(`/stores/${id}`, body);
    return data;
  }

  /** The module catalog with its releases; throws a 404 on a server older than СА3-А. */
  async modules(): Promise<SuperModuleCatalog> {
    const { data } = await this.client.get<SuperModuleCatalog>('/modules');
    return { modules: Array.isArray(data?.modules) ? data.modules : [], unlisted: Array.isArray(data?.unlisted) ? data.unlisted : [] };
  }

  async createModule(body: SuperCatalogModuleInput): Promise<SuperCatalogModule> {
    const { data } = await this.client.post<SuperCatalogModule>('/modules', body);
    return data;
  }

  async patchModule(id: string, body: SuperCatalogModuleInput): Promise<SuperCatalogModule> {
    const { data } = await this.client.patch<SuperCatalogModule>(`/modules/${id}`, body);
    return data;
  }

  /** Put a release into the registry. It moves no store and is not made current. */
  async registerRelease(
    id: string,
    body: { url: string; version?: string; min_host_platform?: number; key_id?: string; built_at?: string; presentation?: unknown }
  ): Promise<{ module: SuperCatalogModule; release: SuperModuleRelease; status: 'registered' | 'already' }> {
    const { data } = await this.client.post(`/modules/${id}/releases`, body);
    return data;
  }

  /** The release a tick connects from now on. */
  async setCurrentRelease(id: string, releaseId: number): Promise<SuperCatalogModule> {
    const { data } = await this.client.post<SuperCatalogModule>(`/modules/${id}/current`, { release_id: releaseId });
    return data;
  }

  /** A module's rollout journal, newest first; throws a 404 on a server older than СА3-Б. */
  async rollouts(id: string): Promise<SuperRollout[]> {
    const { data } = await this.client.get<{ rollouts: SuperRollout[] }>(`/modules/${id}/rollouts`);
    return Array.isArray(data?.rollouts) ? data.rollouts : [];
  }

  /**
   * Move stores onto a release: `stores` — a trial on the ones named, `all` —
   * everyone who is not pinned, with the module's name typed as `confirm`; the
   * release then becomes the current one.
   */
  async rollOut(
    id: string,
    body: { release_id: number; scope: 'stores'; store_ids: number[] } | { release_id: number; scope: 'all'; confirm: string }
  ): Promise<{ rollout: SuperRollout | null; report: SuperRolloutReport; module: SuperCatalogModule }> {
    const { data } = await this.client.post(`/modules/${id}/rollouts`, body, { timeout: 60_000 });
    return data;
  }

  /** «Відкотити»: every store a rollout of this release moved gets back what it had. */
  async revertRelease(
    id: string,
    releaseId: number
  ): Promise<{
    rollout: SuperRollout | null;
    report: SuperRolloutReport;
    current_restored: string | null;
    /** The release was the module's first current one: now nothing is current. */
    current_cleared?: boolean;
    /**
     * The module's card: `restored` — back as it was before the rollout; `kept`
     * — edited since, so left as it is; null/absent — the rollout did not change it.
     */
    card?: 'restored' | 'kept' | null;
    module: SuperCatalogModule;
  }> {
    const { data } = await this.client.post(`/modules/${id}/rollouts/revert`, { release_id: releaseId }, { timeout: 60_000 });
    return data;
  }

  /** Keep a store's module on the version it runs. */
  async pinModule(storeId: number, moduleId: string, reason: string): Promise<SuperStoreRow> {
    const { data } = await this.client.put<SuperStoreRow>(`/stores/${storeId}/pins/${moduleId}`, { reason });
    return data;
  }

  async unpinModule(storeId: number, moduleId: string): Promise<SuperStoreRow> {
    const { data } = await this.client.delete<SuperStoreRow>(`/stores/${storeId}/pins/${moduleId}`);
    return data;
  }

  /** A store's own storefront domains (ІМ6); throws a 404 on a server older than ІМ6. */
  async storeDomains(storeId: number): Promise<SuperStoreDomain[]> {
    const { data } = await this.client.get<{ domains: SuperStoreDomain[] }>(`/stores/${storeId}/domains`);
    return data.domains;
  }

  async addStoreDomain(storeId: number, host: string, primary = false): Promise<SuperStoreDomain[]> {
    const { data } = await this.client.post<{ domains: SuperStoreDomain[] }>(`/stores/${storeId}/domains`, { host, primary });
    return data.domains;
  }

  async setPrimaryDomain(storeId: number, domainId: number, primary: boolean): Promise<SuperStoreDomain[]> {
    const { data } = await this.client.patch<{ domains: SuperStoreDomain[] }>(`/stores/${storeId}/domains/${domainId}`, {
      primary,
    });
    return data.domains;
  }

  async removeStoreDomain(storeId: number, domainId: number): Promise<SuperStoreDomain[]> {
    const { data } = await this.client.delete<{ domains: SuperStoreDomain[] }>(`/stores/${storeId}/domains/${domainId}`);
    return data.domains;
  }

  /** The journal, newest first; throws a 404 on a server older than СА5. */
  async audit(
    query: { store_id?: number; module_id?: string; store_group_id?: number; group?: string; limit?: number; offset?: number } = {}
  ): Promise<SuperAuditPage> {
    const { data } = await this.client.get<SuperAuditPage>('/audit', { params: query });
    return {
      items: Array.isArray(data?.items) ? data.items : [],
      total: Number(data?.total ?? 0),
      failed_logins: data?.failed_logins ?? { count: 0, addresses: 0 },
    };
  }

  /**
   * A new password for a store's owner. It travels once, in this request: the
   * server keeps its hash and never sends it back, so the page that typed it is
   * the only place it can be read.
   */
  async resetOwnerPassword(
    storeId: number,
    staffId: number,
    body: { password: string; reason: string }
  ): Promise<{
    staff_id: number;
    login: string | null;
    sessions_ended: number;
    /** The owner's row is tied to a store group (СК1): the password changed is the group's. */
    store_group?: SuperStoreGroupRef & { stores: number };
  }> {
    const { data } = await this.client.post(`/stores/${storeId}/staff/${staffId}/password`, body);
    return data;
  }

  // ── Store groups (СК1) ────────────────────────────────────────────────────

  async storeGroups(): Promise<SuperStoreGroup[]> {
    const { data } = await this.client.get<{ groups?: SuperStoreGroup[] }>('/store-groups');
    return Array.isArray(data?.groups) ? data.groups : [];
  }

  async storeGroup(id: number): Promise<SuperStoreGroup> {
    const { data } = await this.client.get<SuperStoreGroup>(`/store-groups/${id}`);
    return data;
  }

  /** A new group. A new password travels once, in this body; the answer never carries it back. */
  async createStoreGroup(body: SuperStoreGroupCreate): Promise<SuperStoreGroup & { sessions_ended: number }> {
    const { data } = await this.client.post<SuperStoreGroup & { sessions_ended: number }>('/store-groups', body);
    return data;
  }

  async patchStoreGroup(
    id: number,
    body: { name?: string; plan?: SuperStoreGroupPlan | null; note?: string | null; reason: string }
  ): Promise<SuperStoreGroup> {
    const { data } = await this.client.patch<SuperStoreGroup>(`/store-groups/${id}`, body);
    return data;
  }

  async addStoreToGroup(id: number, body: { store_id: number; staff_id?: number; reason: string }): Promise<SuperStoreGroup> {
    const { data } = await this.client.post<SuperStoreGroup>(`/store-groups/${id}/stores`, body);
    return data;
  }

  async removeStoreFromGroup(id: number, storeId: number, reason: string): Promise<SuperStoreGroup> {
    const { data } = await this.client.delete<SuperStoreGroup>(`/store-groups/${id}/stores/${storeId}`, { data: { reason } });
    return data;
  }

  /** «Підключити на всіх» (СК3): a module from the catalog in every store of the group that lacks it. */
  async connectStoreGroupModule(id: number, body: { module_id: string; reason: string }): Promise<SuperStoreGroupConnect> {
    const { data } = await this.client.post<SuperStoreGroupConnect>(`/store-groups/${id}/connect`, body);
    return data;
  }

  async resetStoreGroupPassword(
    id: number,
    body: { new_password: string; reason: string }
  ): Promise<{ login: string; sessions_ended: number; stores: number }> {
    const { data } = await this.client.post(`/store-groups/${id}/owner/password`, body);
    return data;
  }

  /**
   * «Увійти як власник» (СА9): a thirty-minute session of this store's owner.
   * `auth` is the store session the new tab runs on — it is handed over to
   * that tab and kept nowhere else on this page.
   */
  async startSupportSession(
    storeId: number,
    staffId: number,
    body: { reason: string }
  ): Promise<{ support_id: number; staff_id: number; login: string | null; auth: AuthResponse }> {
    const { data } = await this.client.post(`/stores/${storeId}/staff/${staffId}/support-session`, body);
    return data;
  }

  /** «Огляд»: what needs the operator today. */
  async overview(): Promise<SuperOverview> {
    const { data } = await this.client.get<SuperOverview>('/overview');
    return data;
  }

  /** Every till of every store (СА6). A 404 is a server older than the registry. */
  async devices(): Promise<SuperDeviceFleet> {
    const { data } = await this.client.get<SuperDeviceFleet>('/devices');
    return data;
  }

  // ── The ledger (СА8). Every read throws a 404 on a server older than it. ──

  async billing(): Promise<SuperBillingOverview> {
    const { data } = await this.client.get<SuperBillingOverview>('/billing');
    return data;
  }

  async storeBilling(storeId: number): Promise<SuperStoreBilling> {
    const { data } = await this.client.get<SuperStoreBilling>(`/stores/${storeId}/billing`);
    return data;
  }

  /** Start keeping a store's account, or change it; an absent field keeps what is stored. */
  async saveAccount(storeId: number, input: SuperAccountInput): Promise<SuperStoreBilling> {
    const { data } = await this.client.put<SuperStoreBilling>(`/stores/${storeId}/billing`, input);
    return data;
  }

  async stopAccount(storeId: number): Promise<SuperStoreBilling> {
    const { data } = await this.client.delete<SuperStoreBilling>(`/stores/${storeId}/billing`);
    return data;
  }

  async setStoreAddon(storeId: number, moduleId: string, input: { price_cents?: number; period?: SuperAddonPeriod } = {}): Promise<SuperStoreBilling> {
    const { data } = await this.client.put<SuperStoreBilling>(`/stores/${storeId}/billing/addons/${moduleId}`, input);
    return data;
  }

  /** The owner's decision on a one-time extra (Д22): 'paid' writes its payment down too. */
  async settleStoreAddon(storeId: number, moduleId: string, input: SuperSettleInput): Promise<SuperStoreBilling> {
    const { data } = await this.client.post<SuperStoreBilling>(`/stores/${storeId}/billing/addons/${moduleId}/settle`, input);
    return data;
  }

  async removeStoreAddon(storeId: number, moduleId: string): Promise<SuperStoreBilling> {
    const { data } = await this.client.delete<SuperStoreBilling>(`/stores/${storeId}/billing/addons/${moduleId}`);
    return data;
  }

  async addPayment(storeId: number, input: SuperPaymentInput): Promise<SuperStoreBilling> {
    const { data } = await this.client.post<SuperStoreBilling>(`/stores/${storeId}/billing/payments`, input);
    return data;
  }

  async deletePayment(storeId: number, paymentId: number): Promise<SuperStoreBilling> {
    const { data } = await this.client.delete<SuperStoreBilling>(`/stores/${storeId}/billing/payments/${paymentId}`);
    return data;
  }

  /** «Натяк»: one line the store's own screens show as a strip. */
  async setStoreNotice(storeId: number, input: { text: string; audience: SuperNoticeAudience }): Promise<SuperStoreBilling> {
    const { data } = await this.client.put<SuperStoreBilling>(`/stores/${storeId}/notice`, input);
    return data;
  }

  async clearStoreNotice(storeId: number): Promise<SuperStoreBilling> {
    const { data } = await this.client.delete<SuperStoreBilling>(`/stores/${storeId}/notice`);
    return data;
  }

  async setAddonPrice(moduleId: string, input: { price_cents: number; period: SuperAddonPeriod }): Promise<SuperAddonPrice[]> {
    const { data } = await this.client.put<{ prices: SuperAddonPrice[] }>(`/billing/addons/${moduleId}`, input);
    return data.prices;
  }

  async deleteAddonPrice(moduleId: string): Promise<SuperAddonPrice[]> {
    const { data } = await this.client.delete<{ prices: SuperAddonPrice[] }>(`/billing/addons/${moduleId}`);
    return data.prices;
  }

  /** One store's 360 card; throws a 404 on a server older than СА2. */
  async peopleShare(id: number): Promise<SuperPeopleShare> {
    const { data } = await this.client.get<SuperPeopleShare>(`/stores/${id}/people`);
    return data;
  }

  async setPeopleShare(id: number, body: { people_share?: boolean; people_city?: string | null }): Promise<SuperPeopleShare> {
    const { data } = await this.client.put<SuperPeopleShare>(`/stores/${id}/people`, body);
    return data;
  }

  async storeCard(id: number): Promise<SuperStoreCard> {
    const { data } = await this.client.get<SuperStoreCard>(`/stores/${id}`);
    return data;
  }

  async previewChoiceQr(storeId: number, url: string): Promise<ChoiceQrPlan> {
    const { data } = await this.client.post<ChoiceQrPlan>(`/stores/${storeId}/import/choiceqr`, { url }, { timeout: 60_000 });
    return data;
  }

  /** One chunk of the import; each downloads its cards' photos, hence the longer timeout. */
  async importChoiceQrChunk(storeId: number, url: string, offset: number, limit: number): Promise<ChoiceQrChunk> {
    const { data } = await this.client.post<ChoiceQrChunk>(
      `/stores/${storeId}/import/choiceqr`,
      { url, apply: true, offset, limit },
      { timeout: 180_000 }
    );
    return data;
  }

  /** «Віддалена кухня»: every link this store is either end of, revoked ones included. */
  async remoteKitchenLinks(storeId: number): Promise<SuperKitchenLink[]> {
    const { data } = await this.client.get<{ links: SuperKitchenLink[] }>('/remote-kitchen/links', {
      params: { store_id: storeId },
    });
    return Array.isArray(data?.links) ? data.links : [];
  }

  /**
   * A cafe may now ask this kitchen; creating a revoked pair again revives it.
   * With `connect_modules` the server first connects, from the catalog, the
   * modules either end lacks (СА4) and says which in `connected` — empty from a
   * server older than that, which links and connects nothing.
   */
  async createRemoteKitchenLink(body: {
    cafe_store_id: number;
    kitchen_store_id: number;
    kitchen_title: string;
    kitchen_phone?: string | null;
    transit_minutes?: number;
    connect_modules?: boolean;
  }): Promise<{ id: number; connected: Array<{ store_id: number; modules: string[] }> }> {
    const { data } = await this.client.post<{ id?: number; connected?: Array<{ store_id: number; modules: string[] }> }>(
      '/remote-kitchen/links',
      body
    );
    return { id: Number(data?.id ?? 0), connected: Array.isArray(data?.connected) ? data.connected : [] };
  }

  async setRemoteKitchenLinkStatus(linkId: number, status: SuperKitchenLink['status']): Promise<void> {
    await this.client.patch(`/remote-kitchen/links/${linkId}`, { status });
  }

  /** A link's own settings: the name the cashier sees, the phone, the road, the waits. */
  async patchRemoteKitchenLink(linkId: number, body: SuperLinkSettings): Promise<void> {
    await this.client.patch(`/remote-kitchen/links/${linkId}`, body);
  }

  /** «Кухні»: every store that cooks and every link; throws a 404 on a server older than СА4. */
  async kitchenNetwork(): Promise<SuperKitchenNetwork> {
    const { data } = await this.client.get<SuperKitchenNetwork>('/remote-kitchen/network');
    return { stores: Array.isArray(data?.stores) ? data.stores : [], links: Array.isArray(data?.links) ? data.links : [] };
  }

  async repoint(body: { module_id: string; url: string; store_ids?: number[] }): Promise<RepointReport> {
    const { data } = await this.client.post<RepointReport>('/module-remotes/repoint', body);
    return data;
  }

  /**
   * The address a till of this copy gets for a module URL: a private module on
   * the licence server comes back with this copy's delivery token in its path,
   * anything else unchanged. For «Перевірити джерело» only — never stored.
   */
  async moduleProbeUrl(url: string): Promise<string> {
    const { data } = await this.client.post<{ url?: unknown }>('/module-remotes/probe-url', { url });
    return typeof data?.url === 'string' && data.url ? data.url : url;
  }

  /** The marketing site's leads, newest activity first (TechDocs/CRM_LEADS.md). */
  async listLeads(filter: SuperLeadFilter = {}): Promise<SuperLeadList> {
    const params = Object.fromEntries(Object.entries(filter).filter(([, v]) => v !== undefined && v !== ''));
    const { data } = await this.client.get<SuperLeadList>('/leads', { params });
    return data;
  }

  async getLead(id: number): Promise<SuperLeadCard> {
    const { data } = await this.client.get<SuperLeadCard>(`/leads/${id}`);
    return data;
  }

  /** The two things the super admin writes: the status and the note. */
  async patchLead(id: number, body: { status?: SuperLeadStatus; note?: string }): Promise<SuperLeadCard> {
    const { data } = await this.client.patch<SuperLeadCard>(`/leads/${id}`, body);
    return data;
  }

  /** How the leads of the last `days` days became shops that sell. */
  async leadFunnel(days: number): Promise<SuperLeadFunnel> {
    const { data } = await this.client.get<SuperLeadFunnel>('/leads/funnel', { params: { days } });
    return data;
  }

  /**
   * The list under the page's filters as a CSV file. Fetched, not linked: the
   * key travels in a header a plain link cannot send.
   */
  async exportLeads(filter: Pick<SuperLeadFilter, 'status' | 'interest' | 'q'> = {}): Promise<{
    blob: Blob;
    filename: string;
    /** Null — the answer's headers were not readable (a proxy, or CORS on an older server). */
    rows: number | null;
    truncated: boolean;
  }> {
    const params = Object.fromEntries(Object.entries(filter).filter(([, v]) => v !== undefined && v !== ''));
    const res = await this.client.get<Blob>('/leads/export.csv', { params, responseType: 'blob' });
    const named = /filename="([^"]+)"/.exec(String(res.headers['content-disposition'] ?? ''));
    return {
      blob: res.data,
      filename: named?.[1] ?? 'leads.csv',
      rows: res.headers['x-leads-rows'] === undefined ? null : Number(res.headers['x-leads-rows']),
      truncated: res.headers['x-leads-truncated'] === '1',
    };
  }

  /** This store is what that lead turned into; the lead becomes a client. */
  async linkLeadStore(leadId: number, storeId: number): Promise<SuperLeadCard> {
    const { data } = await this.client.put<SuperLeadCard>(`/leads/${leadId}/stores/${storeId}`);
    return data;
  }

  async unlinkLeadStore(leadId: number, storeId: number): Promise<SuperLeadCard> {
    const { data } = await this.client.delete<SuperLeadCard>(`/leads/${leadId}/stores/${storeId}`);
    return data;
  }

  /** Whether the server's Telegram for new leads is set up, and whether it sends phones. */
  async leadNotify(): Promise<{ configured: boolean; with_phone: boolean }> {
    const { data } = await this.client.get<{ configured: boolean; with_phone: boolean }>('/leads/notify');
    return data;
  }

  async testLeadNotify(): Promise<void> {
    await this.client.post('/leads/notify/test');
  }

  /** Licence activations, most recently seen first (TechDocs/POS_LICENSING.md). */
  /** The «QR-меню» tab: opens of the guest menu per place (TechDocs/POS_MENU_WALL.md). */
  async menuScans(): Promise<MenuScansSummary> {
    const { data } = await this.client.get<MenuScansSummary>('/menu-scans');
    return data;
  }

  /** The read-only key the television's page carries in its address. */
  async menuWallKey(): Promise<string> {
    const { data } = await this.client.get<{ key: string }>('/menu-wall-key');
    return data.key;
  }

  /**
   * The television's snapshot. Gated by the key, not the super token: the
   * screen never logs in. `after` is the cursor of the last seen open.
   */
  async menuWall(key: string, after: number): Promise<MenuWallSnapshot> {
    const { data } = await this.client.get<MenuWallSnapshot>('/menu-wall', { params: { key, after } });
    return data;
  }

  /** «Принтери»: profiles the tills reported and the ones approved for every till (TechDocs/POS_PRINTER_PROFILES.md). */
  async printerProfiles(): Promise<SuperPrinterProfiles> {
    const { data } = await this.client.get<SuperPrinterProfiles>('/printer-profiles');
    return data;
  }

  /** Approves a reported profile for its driver under a readable name; replaces the driver's previous one. */
  async approvePrinterReport(reportId: number, title: string): Promise<SuperPrinterProfile> {
    const { data } = await this.client.post<SuperPrinterProfile>(`/printer-profiles/reports/${reportId}/approve`, { title });
    return data;
  }

  async renamePrinterProfile(id: number, title: string): Promise<SuperPrinterProfile> {
    const { data } = await this.client.patch<SuperPrinterProfile>(`/printer-profiles/${id}`, { title });
    return data;
  }

  async removePrinterProfile(id: number): Promise<void> {
    await this.client.delete(`/printer-profiles/${id}`);
  }

  async removePrinterReport(id: number): Promise<void> {
    await this.client.delete(`/printer-profiles/reports/${id}`);
  }

  async listLicenses(): Promise<SuperLicenseSummary[]> {
    const { data } = await this.client.get<SuperLicenseSummary[]>('/licenses');
    return data;
  }

  async getLicense(fingerprint: string): Promise<SuperLicenseDetail> {
    const { data } = await this.client.get<SuperLicenseDetail>(`/licenses/${fingerprint || 'none'}`);
    return data;
  }

  /** Forget every ping of one licence — the «Без ключа» row a copy left before its key was set. */
  async deleteLicense(fingerprint: string): Promise<{ deleted: number }> {
    const { data } = await this.client.delete<{ deleted: number }>(`/licenses/${fingerprint || 'none'}`);
    return data;
  }

  /** The notice settings for every copy without a valid key, and the built-in ones (phase 2G). */
  async getLicenseNotice(): Promise<SuperNoticeSettings> {
    const { data } = await this.client.get<SuperNoticeSettings>('/license-notice');
    return data;
  }

  async setLicenseNotice(policy: SuperNoticePolicy): Promise<SuperNoticePolicy> {
    const { data } = await this.client.put<{ policy: SuperNoticePolicy }>('/license-notice', policy);
    return data.policy;
  }

  /** One copy's own settings; a null field follows the settings for everyone, all null removes them. */
  async setCopyNotice(instanceId: string, notice: SuperCopyNotice): Promise<SuperCopyNotice | null> {
    const { data } = await this.client.put<{ notice: SuperCopyNotice | null }>(
      `/license-copies/${instanceId}/notice`,
      notice
    );
    return data.notice;
  }
}

/** What a copy without a valid key is told with the answer to its ping (TechDocs/POS_LICENSING.md, 2G). */
export interface SuperNoticePolicy {
  /** Client launches after which the copy shows its notice; 0 switches the notice off. */
  warn_after: number;
  /** The text; null = the built-in one. */
  text: string | null;
  /** Also under each dish of the copy's guest QR menu. */
  guests: boolean;
}

/** The same three settings for one copy; null = «as for everyone». */
export interface SuperCopyNotice {
  warn_after: number | null;
  text: string | null;
  guests: boolean | null;
}

export interface SuperNoticeSettings {
  policy: SuperNoticePolicy;
  defaults: { warn_after: number; text: string; text_max: number };
}


/** «Імпорт з ChoiceQR»: what the page would become (TechDocs/POS_ONBOARDING.md, O2). */
export interface ChoiceQrPlan {
  place: { name: string; address: string | null; phone: string | null; hours: Record<string, { open: string; close: string }> | null; logo: boolean };
  tags: Array<{ name: string; station: 'kitchen' | 'bar'; exists: boolean; products: number }>;
  products: Array<{ name: string; tag: string; variants: Array<{ size: string | null; price_cents: number }>; photo_url: string | null; exists: boolean }>;
  warnings: string[];
  totals: { tags_new: number; products_new: number; products_existing: number; variants_new: number; photos: number };
}

export interface ChoiceQrChunk {
  total: number;
  next_offset: number;
  done: boolean;
  created: string[];
  skipped_existing: number;
  photos_failed: string[];
  profile?: string[];
}

export const superApi = new SuperApi();

/** Human text for a failed super request. */
export function superErrorText(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const body = error.response?.data as { error?: string } | undefined;
    if (status === 503 && body?.error === 'super_not_configured') {
      return 'На сервері не задано POS_SUPER_PASSWORD — супер-адмінка вимкнена.';
    }
    if (status === 429) return 'Забагато спроб. Зачекайте хвилину.';
    if (status === 401) return 'Невірний пароль.';
    if (body?.error) return body.error;
    if (!error.response) return 'Немає зв’язку з сервером.';
  }
  return error instanceof Error ? error.message : 'Помилка';
}

/** Shared printer profiles — `src/pos/printer-profiles.service.ts` is the source of these shapes. */
export type PrinterEncodingTableId = 'windows1251' | 'cp866' | 'cp1125';

export interface SuperPrinterReport {
  id: number;
  driver: string;
  table: PrinterEncodingTableId;
  esc_t: number;
  paper_width_mm: number | null;
  prints: number;
  store_id: number;
  store_code: string;
  store_name: string;
  first_reported_at: string;
  last_reported_at: string;
  approved: boolean;
}

export interface SuperPrinterProfile {
  id: number;
  driver: string;
  title: string;
  table: PrinterEncodingTableId;
  esc_t: number;
  source_store_id: number | null;
  source_store_code: string | null;
  approved_at: string;
  updated_at: string;
}

export interface SuperPrinterProfiles {
  reports: SuperPrinterReport[];
  profiles: SuperPrinterProfile[];
}
