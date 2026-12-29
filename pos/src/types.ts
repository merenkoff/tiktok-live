// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * `marketer` (track МР, TechDocs/POS_MARKETER_ROLE.md): a café's menu, halls and
 * QR menu in the web cabinet, nothing else. The client hides from it every page
 * and menu entry that does not name it (`modules/roles.ts`), as the server
 * refuses every route that does not open itself to it.
 */
export type PosRole = 'owner' | 'seller' | 'marketer';

export type PaymentMethod = 'cash' | 'card' | 'qr';

export type QrPaymentMode = 'static' | 'dynamic';

/**
 * The object form of a `store.module_remotes` value (roadmap #13 Part C): a new
 * **online-only** feature module the desktop cashier downloads and runs but
 * ships no code for. It self-describes enough to render a nav entry + a route
 * before its full descriptor is available (cold offline first run). Mirrors the
 * backend `ModuleRemoteEntry` (`src/pos/core/modules.ts`). A bare string value
 * still means "override a bundled module's code" (roadmap #9).
 */
export interface ModuleRemoteEntry {
  url: string;
  title: string;
  routePath: string;
  nav: Array<{
    label: string;
    location: 'cashier-primary' | 'admin-sidebar';
    order: number;
    match?: string;
    /** nav icon name (a `NAV_ICONS` key), resolved host-side (roadmap #13 Part D). Falls back to `icon`. */
    icon?: string;
  }>;
  /** Default nav icon name (a `NAV_ICONS` key) for every nav entry that doesn't name its own. */
  icon?: string;
}

/**
 * One navigation entry's per-store appearance (`store.nav_overrides`). Every
 * field is optional and absent means «keep what the module declares» — that is
 * what lets a module rename or re-icon its own entry and still reach a store
 * that only reordered its menu. Mirrors the backend `NavOverride`
 * (`src/pos/core/nav.ts`). See TechDocs/POS_NAV_CUSTOMIZATION.md.
 */
export interface NavOverride {
  label?: string;
  /** nav icon name (a `NAV_ICONS` key), resolved host-side by `resolveNavIcon`. */
  icon?: string;
  order?: number;
}

/** Sparse `{ '<moduleId>:<location>:<path>': NavOverride }` — see `navItemKey`. */
export type NavOverrides = Record<string, NavOverride>;

export interface SalePaymentInput {
  method: PaymentMethod;
  amount_cents: number;
  /** Provider invoice id for a dynamic QR payment (Opendatabot). */
  provider_ref?: string | null;
}

export interface QrPaymentConfig {
  enabled: boolean;
  mode: QrPaymentMode;
  static_image_url: string | null;
}

/**
 * Sales verticals this build knows — mirrors `VerticalId` in
 * `src/pos/verticals/types.ts`. What a store sells decides its product
 * attribute schema, its units and which module renders the sell screen's
 * catalog (`vertical-<id>`).
 */
export type VerticalId = 'clothing' | 'flowers' | 'cafe' | 'grocery';

/** Normalised attribute values of one variant: only keys the schema declares. */
export type AttributeValues = Record<string, string | number>;

/** One product-variant attribute, as the store's vertical declares it. */
export interface AttributeSpec {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select';
  options?: string[];
  /** `number` only — rendered after the value ('см'), never stored. */
  unitSuffix?: string;
  required?: boolean;
  /** Feeds the server-built variant label and earns a column in the variants table. */
  inLabel?: boolean;
  /** Searchable on the till. */
  inSearch?: boolean;
  placeholder?: string;
}

/**
 * The store's vertical as the server reports it: schema and units, no rules.
 * The client renders attribute inputs from this and reads the server-built
 * `label` — it never composes a label itself.
 */
export interface VerticalPublicConfig {
  id: VerticalId;
  title: string;
  attributes: AttributeSpec[];
  units: string[];
  defaultUnit: string;
  /**
   * The units this store sells by weight, priced per kilogram or litre
   * (migration 075, TechDocs/grocery/G4_WEIGHED.md): a variant in one of them
   * gets `price_per` 1000 from the server, and the product card shows `г` as
   * «кг» and its price as «за 1 кг». Optional: a backend older than 075 sends
   * none, and none means nothing is weighed.
   */
  weighedUnits?: string[];
  /**
   * How deep a recipe may nest: 1 when a composite holds only simple products
   * (clothing, flowers), 3 in a café where a dish holds a sauce that is itself
   * a recipe. Optional because an auth cached before the field was on the
   * wire has none — read it as 1.
   */
  maxCompositionDepth?: number;
  /**
   * Why stock may be written off here, in the order the owner should see
   * them — a kitchen has words a boutique does not («Зіпсувалося», «Проба»,
   * «Харчування персоналу»), and each is its own line in the expense report.
   *
   * Optional for the same reason as `maxCompositionDepth`: an auth cached
   * before the field was on the wire carries none, and the screen falls back
   * to the generic four rather than drawing no buttons at all. The server is
   * the authority either way — it refuses a code outside its own list.
   */
  writeoffReasons?: WriteoffReason[];
  /**
   * Which product shapes the owner may create: `'composite'` is a bouquet or a
   * tech card, and a boutique's product form does not ask about it.
   *
   * Optional like the two above: an auth cached before the field was on the
   * wire has none, and the form then shows everything, as it always did.
   */
  productKinds?: Array<'simple' | 'composite'>;
  /**
   * Whether the product form asks for a dish's composition and allergens — the
   * store has a guest menu. Absent (an older cached auth) reads as «yes».
   */
  dishFacts?: boolean;
  /**
   * The staff roles the owner may give besides «Продавець» (track МР): the café
   * offers `marketer`. Absent (an older backend or cached auth) = sellers only.
   */
  staffRoles?: Array<'marketer'>;
  /**
   * The server gives a new variant a barcode of the store's own when none is
   * typed (clothing). Absent (an older cached auth) reads as «no», which only
   * means the form shows the old empty field.
   */
  autoBarcode?: boolean;
  /**
   * The product card asks «Підакцизний» — a bar and a grocery sell beer,
   * alcohol and tobacco; a boutique and a florist do not (ПШ4-А). Absent (an
   * older backend or cached auth) reads as «yes», as before; a card that
   * already is excise keeps its fields whatever this says.
   */
  exciseGoods?: boolean;
}

/** One answer to «чому списуємо»: the stored code and what the owner reads. */
export interface WriteoffReason {
  code: string;
  label: string;
}

/** Shape returned by GET /store and PATCH /store (owner settings). */
export interface StoreConfig {
  id: number;
  name: string;
  slug: string;
  currency: string;
  timezone: string;
  /** What this store sells. Read-only here — only the super admin writes it. */
  vertical: VerticalPublicConfig;
  qr_payment_enabled: boolean;
  qr_payment_mode: QrPaymentMode;
  qr_static_image_url: string | null;
  qr_purpose_template: string | null;
  qr_iban: string | null;
  qr_edrpou: string | null;
  qr_recipient: string | null;
  gtin_lookup_enabled: boolean;
  /** Whether a paid-provider API key is stored — the key itself is never returned. */
  auto_print_receipt: boolean;
  /**
   * The refund act («Акт про видачу коштів») prints on the desktop's receipt
   * printer as a slip instead of A4 (migration 114). Absent from an older server.
   */
  refund_act_on_receipt_printer?: boolean;
  /**
   * What the shop charges for assembling a composite, in basis points of its
   * components' retail sum (2500 = 25%). 0 = parts only.
   */
  florist_labour_bps: number;
  /**
   * Cash totals rounded to this many kopecks — 0 (off), 10 or 50 (Постанова
   * НБУ № 25, пп. 4 / 4-1; TechDocs/POS_CASH_ROUNDING.md). Optional: a backend
   * older than migration 071 does not send it, which reads as off.
   */
  cash_rounding?: number;
  /**
   * Ask «Покупцю є 18 років?» once per receipt with excise goods (migration
   * 102, TechDocs/POS_AGE_CHECK.md). Absent from an older backend → off.
   */
  age_check?: boolean;
  /**
   * The guest menu's feedback sheet — printed as the QR «Оцініть нас» on a
   * sale receipt (phase F7). Null unless the menu is published, the owner
   * takes feedback and the store has a kitchen. Optional: a backend older
   * than F7 does not send it, and a cached login from before it reads as none.
   */
  feedback_url?: string | null;
  /**
   * Something is poured from a bottle opened by its excise stamp (track ДК,
   * ДК5): draws «Пляшки». Read at login and `/auth/me`; absent from an older
   * API → no screen.
   */
  bottles?: boolean;
  /**
   * The store cooks for a linked cafe (track РК, TechDocs/POS_REMOTE_KITCHEN.md):
   * the desktop then drains the remote kitchen's printer queue too. Absent
   * from an older API → never asked.
   */
  remote_kitchen?: boolean;
  /** Toggleable module ids the store has enabled (effective set; core ids not listed). */
  enabled_modules: string[];
  /**
   * Per-store module-remote map. A string value = a bundled module's code
   * overridden at boot (web, roadmap #9); an object value = a new online-only
   * module for the desktop cashier (roadmap #13 Part C).
   */
  module_remotes: Record<string, string | ModuleRemoteEntry>;
  /** Per-store menu appearance — the owner's «Вигляд меню» screen. */
  nav_overrides: NavOverrides;
  /**
   * TikTok LIVE account this store sells from, or null when it isn't connected.
   * Drives `POST /api/pos/live/session-token` — see the `tiktok-live` module.
   */
  live_tiktok_username: string | null;
}

export type StorePatch = Partial<
  Pick<
    StoreConfig,
    | 'name'
    | 'qr_payment_enabled'
    | 'qr_payment_mode'
    | 'qr_static_image_url'
    | 'qr_purpose_template'
    | 'qr_iban'
    | 'qr_edrpou'
    | 'qr_recipient'
    | 'gtin_lookup_enabled'
    | 'auto_print_receipt'
    | 'refund_act_on_receipt_printer'
    | 'florist_labour_bps'
    | 'cash_rounding'
    | 'age_check'
    | 'enabled_modules'
    | 'module_remotes'
    | 'nav_overrides'
    | 'live_tiktok_username'
  >
> & {
  /** write-only: non-empty string sets it, null/"" clears it, omitted keeps it */
};

/**
 * The stores the owner of a store group may switch between (СК2,
 * TechDocs/POS_STORE_GROUPS.md), the session's own among them.
 */
export interface StoreGroupInfo {
  id: number;
  name: string;
  stores: Array<{ id: number; name: string; slug: string; vertical: string }>;
}

export interface AuthResponse {
  token: string;
  expires_at: string;
  /**
   * The owner's stores of a store group (СК2) — the cabinet's «Мої магазини».
   * Null or absent for everyone else, for a support visit, and from an API
   * older than СК2.
   */
  store_group?: StoreGroupInfo | null;
  /** Local PIN/owner session without a live JWT — cashier shell only. */
  offlineSession?: boolean;
  /**
   * Present only on a support visit — the super admin in the owner's place for
   * thirty minutes (TechDocs/POS_SUPER_ADMIN_V2.md, СА9). Draws the strip that
   * cannot be closed and its countdown; the server refuses what the visit may
   * not write.
   */
  support?: {
    expires_at: string;
    /** Seconds left when the server answered — the strip counts from its clock, not the device's. */
    seconds_left?: number;
  };
  staff: {
    id: number;
    display_name: string;
    role: PosRole;
    /**
     * The till's sections the owner closed for this person — module ids
     * (TechDocs/POS_STAFF_SECTIONS.md). Absent from an older server: nothing closed.
     */
    blocked_sections?: string[];
  };
  store: {
    id: number;
    name: string;
    slug: string;
    currency: string;
    /**
     * The store's sales vertical. Absent on older cached auth → the till treats
     * it as clothing (`DEFAULT_VERTICAL`), which is what every store was before
     * verticals existed.
     */
    vertical?: VerticalPublicConfig;
    /** Optional so a cashier build reading an older cached/offline auth still typechecks. */
    qr_payment?: QrPaymentConfig;
    auto_print_receipt?: boolean;
    /** The refund act on the receipt printer, not A4 (migration 114). Absent from an older server. */
    refund_act_on_receipt_printer?: boolean;
    /**
     * Assembly charge on a composite, in basis points. Optional for the same
     * reason as the rest: a cached auth from before this existed reads as 0,
     * which is exactly the old behaviour (parts only).
     */
    florist_labour_bps?: number;
    /**
     * Cash totals rounded to 0 (off), 10 or 50 kopecks (НБУ № 25). With the
     * login so a till that starts cold offline rounds what the server will
     * file; absent on an older cached auth → not rounded, the old behaviour.
     */
    cash_rounding?: number;
    /**
     * Ask the buyer's age once per receipt with excise goods (migration 102).
     * With the login so a till offline asks too; absent on an older auth → off.
     */
    age_check?: boolean;
    /**
     * The Live Shop's attribution (migration 108, the super admin's switch):
     * «Каса: The Live Shop» / «the-live.shop» as the last lines of every
     * receipt, pre-bill and slip, a small «the-live.shop» under a price tag.
     * The printers read it from the cached login (`lib/attribution.ts`);
     * absent on an older auth → off.
     */
    attribution?: boolean;
    /**
     * The guest menu's feedback sheet, printed as the QR «Оцініть нас» on a
     * sale receipt (phase F7). Null unless the menu is published, the owner
     * takes feedback and the store has a kitchen; absent on an older cached
     * auth or backend → no QR, the old paper.
     */
    feedback_url?: string | null;
    /** Pours from stamped bottles (ДК5): draws «Пляшки». Absent on older cached auth → no screen. */
    bottles?: boolean;
    /** Cooks for a linked cafe (РК): the desktop prints its tickets. Absent on older cached auth → none. */
    remote_kitchen?: boolean;
    /**
     * What this COPY tells every user when it runs without a valid licence key
     * and has served more client launches than its threshold (phase 2G): the
     * text of a strip that cannot be closed and blocks nothing. Null — or
     * absent on an older backend or cached auth — draws nothing.
     */
    license_notice?: { text: string } | null;
    /** Toggleable module ids the store has enabled. Absent on older cached auth → treat as "all defaults on". */
    enabled_modules?: string[];
    /** Module-remote map (roadmap #9 string form / #13 Part C object form). Absent on older cached auth. */
    module_remotes?: Record<string, string | ModuleRemoteEntry>;
    product_gallery?: true;
    /**
     * Per-store menu appearance. Absent on older cached auth → factory menus.
     * It ships with the login because the desktop cashier rebuilds its whole
     * session from the cached `pos_auth` when it starts cold offline.
     */
    nav_overrides?: NavOverrides;
    /**
     * Whether this store fiscalises, and with whom — no credentials.
     *
     * The desktop cashier reads this to refuse an offline sale, and cold-offline
     * the cached `pos_auth` is the only source, so it travels with the login.
     */
    fiscal?: FiscalPublicConfig;
  };
}

/**
 * One line of a `POST /sales/complete` payload.
 *
 * `components` is what a bouquet assembled at the counter took. Ids and counts
 * only: the server re-prices from them (`priceOfComposition` plus the store's
 * assembly charge), because a line price the till can set freely is a hole no
 * receipt would show. A line carrying it is never merged with another of the
 * same variant.
 */
export interface SaleItemInput {
  variant_id: number;
  quantity: number;
  components?: Array<{ component_variant_id: number; quantity: number }>;
  /**
   * Modifier ids this line chose («вівсяне молоко», «без цукру»). Ids only —
   * the server prices the line as the card price plus the deltas and writes
   * off what the modifiers take. Never together with `components`.
   */
  modifiers?: number[];
  /** Kitchen note, ≤ 120 characters. Never on the fiscal receipt. */
  note?: string;
  /**
   * How a weighed line's weight was taken (migration 075): `'manual'`, typed
   * from a plain scale's display. Required on a weighed line — the server
   * refuses one without it, in words that tell the cashier to update the
   * till — and never sent on any other line.
   */
  weight_source?: string;
  /**
   * The excise stamps of this line's units (ДК4-Б): exactly `quantity` of them
   * for goods sold with a stamp per unit (a bottle sold whole), none otherwise.
   */
  excise_labels?: string[];
}

/** One answer the till may pick for a product. */
export interface CatalogModifier {
  id: number;
  name: string;
  /** Signed. */
  price_delta_cents: number;
  /** Pre-selected on the till; the server never applies it on its own. */
  is_default: boolean;
  component_variant_id: number | null;
  component_quantity: number | null;
  /** The answer pours from excise goods (cognac in a coffee): adults only (migration 102). */
  age_restricted?: boolean;
}

/** One answer as the owner edits it — mirrors `Modifier` in `src/pos/modifiers.service.ts`. */
export interface Modifier {
  id: number;
  group_id: number;
  name: string;
  /** Signed: «половина −20 ₴» is a delta too. */
  price_delta_cents: number;
  /**
   * What the answer costs instead on variants with this label — the crust
   * that is dearer on the 50 см pizza (migration 066). Absent from a backend
   * older than that.
   */
  label_deltas?: { label: string; price_delta_cents: number }[];
  component_variant_id: number | null;
  component_quantity: number | null;
  /** The component named, for the list. */
  component: { product_name: string; label: string; unit: string } | null;
  is_default: boolean;
  sort_order: number;
  is_active: boolean;
}

/** A question as the owner edits it, with its answers in order. */
export interface ModifierGroup {
  id: number;
  name: string;
  min_select: number;
  max_select: number;
  sort_order: number;
  is_active: boolean;
  modifiers: Modifier[];
  /** The labels of the variants this group's products come in — what a size price can match. */
  labels_in_use?: string[];
  /** The active products that ask it, by id — absent from a backend that predates it. */
  product_ids?: number[];
}

export interface ModifierGroupInput {
  name?: string;
  min_select?: number;
  max_select?: number;
  sort_order?: number;
  is_active?: boolean;
}

export interface ModifierInput {
  name?: string;
  price_delta_cents?: number;
  /** Replaced wholesale; `[]` clears. */
  label_deltas?: { label: string; price_delta_cents: number }[];
  component_variant_id?: number | null;
  component_quantity?: number | null;
  is_default?: boolean;
  sort_order?: number;
  is_active?: boolean;
}

/** A question the till asks about a product and how many answers it takes. */
export interface CatalogModifierGroup {
  id: number;
  name: string;
  min_select: number;
  max_select: number;
  modifiers: CatalogModifier[];
}

export interface CatalogItem {
  variant_id: number;
  product_id: number;
  product_name: string;
  /** Vertical-defined attributes — the schema is `store.vertical.attributes`. */
  attributes: AttributeValues;
  /**
   * The variant's caption, built by the server from `attributes`. The client
   * never composes one: the rule belongs to the store's vertical, and four
   * hand-rolled composers on this side had already drifted apart.
   */
  label: string;
  /** Base unit of `quantity` ('шт', 'г'…). */
  unit: string;
  /**
   * The purchase pack (migration 054): `pack_qty` base units in one pack,
   * `pack_label` what it is called. A typing aid for the screens where a
   * person enters a quantity — stock, recipes and documents stay in base
   * units. Absent on an older cached payload, which `packOf` reads as «no
   * pack» and so draws nothing.
   */
  pack_qty?: number | null;
  pack_label?: string;
  /**
   * Poured by the millilitre from a bottle opened by its excise stamp (track
   * ДК, ДК5, migration 093): the bottle's size in ml. Absent = not one.
   */
  bottle_ml?: number | null;
  sku: string | null;
  barcode: string | null;
  /**
   * The broadcast's «код продажу» covering this variant — the most specific of
   * `sale_codes` (ІМ1; since ЕФ1, migration 138). Absent from an older server.
   */
  sale_code?: string | null;
  /** Every code covering this variant, most specific first (ЕФ1); absent from an older server. */
  sale_codes?: string[];
  price_cents: number;
  compare_at_cents?: number | null;
  /**
   * What `price_cents` and `compare_at_cents` are for (migration 075): 1000
   * on a weighed variant — the price of a kilogram or litre while `quantity`
   * counts grams or millilitres. Such a variant is rung through the weight
   * pad (`useCartStore.addWeighed`), never merged and never capped by stock.
   * Absent on an older snapshot → 1, which is every variant before 075.
   */
  price_per?: number;
  quantity: number;
  image_url: string | null;
  /**
   * The photo's 264 px thumbnail, which the till's tile draws
   * (`lib/productThumb.ts`). Absent from an older server or snapshot — the
   * tile then derives it from `image_url`; null where there is none.
   */
  thumb_url?: string | null;
  /**
   * What shape of product this variant belongs to. The till needs it to tell a
   * bouquet card from a rose — before this the only endpoint carrying it was
   * owner-only, so a cashier could not.
   *
   * Optional because the offline mirror can still hold rows snapshotted by an
   * older build: absent reads as `'simple'` / `'own'`, which is what every
   * product was before composites existed.
   */
  kind?: ProductKind;
  stock_mode?: ProductStockMode;
  /**
   * The register this item sells through (track ДК, migration 089) — already
   * resolved by the server: a product marked for a register that is switched
   * off reads 1. Absent from an older payload or snapshot → 1.
   */
  fiscal_register?: number;
  /** Excise goods (ДК4-Б): beer, alcohol. Absent = not excise. */
  fiscal_excise?: boolean;
  /** Each unit sold needs its own stamp scanned (a bottle sold whole). */
  excise_per_unit?: boolean;
  /**
   * Sold to an adult only (migration 102): excise goods, or a recipe that
   * pours from them. Where the store asks, the till asks the buyer's age once
   * per receipt. Absent = not restricted (and on an older cached catalog).
   */
  age_restricted?: boolean;
  /**
   * A card made at the bench for one physical bouquet. The window and a
   * catalogue bouquet are both `composite` + `own`; only this one may be
   * written off from the till. Absent on an older cached snapshot → false.
   */
  one_off?: boolean;
  /**
   * On the menu. A plain catalog answer only ever carries `true`; `false`
   * appears on rows the stock count asked for with `include_unsellable`
   * (an ingredient, a semi-finished product). Absent on an older snapshot →
   * true, which is what every product was before the column existed.
   */
  sellable?: boolean;
  /** Ticked «На головному екрані каси» by the owner (migration 112). Absent on an older payload → false. */
  till_home?: boolean;
  /**
   * 1..24 among the store's best sellers of the last 30 days — the till's home
   * screen while nothing is ticked. Sent only in the snapshot and for
   * `home: true`; null or absent elsewhere.
   */
  popular_rank?: number | null;
  /**
   * Only in an answer to `code` (track ТП, `lib/searchCode.ts`): why this row
   * is a «Точний збіг», and — when a series letter was corrected — what was
   * looked for («шукаю т00052»).
   */
  code_match?: 'barcode' | 'article' | 'series' | 'sale_code';
  code_note?: string;
  /**
   * On the day's manual stop-list («сьогодні не робимо», migration 050). The
   * row stays in the answer so the tile greys with a caption instead of
   * vanishing; `stop_listed_on` is the raw store-local day, so a snapshot
   * taken yesterday un-greys at midnight on the till's own clock. Absent on
   * an older snapshot → on the menu.
   */
  stop_listed?: boolean;
  stop_listed_on?: string | null;
  /**
   * The catalogue recipe, for a composite only. Rides into the offline
   * snapshot for free, because the snapshot is this same endpoint.
   */
  components?: CatalogComponent[];
  /** The product's modifier groups, in order — only when it has any. */
  modifier_groups?: CatalogModifierGroup[];
  tag_ids?: number[];
}

/**
 * What `POST /bench/showcase` gives back: the catalogue card a bouquet
 * assembled for the window became, and the production document that took its
 * stems off the shelf. Mirrors `ShowcaseResult` in `src/pos/bench.service.ts`.
 */
export interface ShowcaseResult {
  product_id: number;
  variant_id: number;
  name: string;
  /** Internal EAN-13 the price tag prints — GS1 prefix 2, issued server-side. */
  barcode: string;
  price_cents: number;
  cost_cents: number;
  document_id: number;
  /** `ВР-2026-00042`; its tail is the number the default name carries. */
  doc_number: string;
  /** False when this was a retry of a `client_uuid` already assembled. */
  created: boolean;
}

/**
 * A bouquet ordered now for a day that has not happened yet
 * (`TechDocs/POS_FLORIST_BENCH.md` §14). Mirrors `Preorder` in
 * `src/pos/preorders.service.ts`.
 *
 * `unit_price_cents` is the LOCKED price — what the shop promised. The till
 * never sends it back; handing the order over names its id and the server reads
 * the number out of its own table.
 */
export type PreorderStatus = 'new' | 'assembled' | 'handed_over' | 'cancelled';

export interface PreorderItem {
  id: number;
  variant_id: number;
  quantity: number;
  /** Locked at order time — the card's price plus the answers' deltas (К3). */
  unit_price_cents: number;
  /** The café answers promised with the line; absent on an older cached order. */
  modifiers?: LineModifierSnapshot[] | null;
  /** The kitchen note promised with it. */
  note?: string | null;
  components: Array<{ component_variant_id: number; quantity: number }> | null;
  product_name: string;
  label: string;
  unit: string;
  image_url: string | null;
  /** What it would cost if quoted today. Null when a stem was delisted. */
  current_unit_price_cents: number | null;
}

export interface Preorder {
  id: number;
  status: PreorderStatus;
  staff_id: number;
  staff_name: string | null;
  customer_id: number | null;
  customer_name: string | null;
  recipient_name: string | null;
  recipient_phone: string | null;
  fulfilment: 'pickup' | 'delivery';
  address: string | null;
  due_at: string;
  due_window_minutes: number | null;
  card_message: string | null;
  note: string | null;
  quoted_total_cents: number;
  sale_id: number | null;
  created_at: string;
  items: PreorderItem[];
  current_total_cents: number | null;
}

/**
 * The florist's own numbers (`TechDocs/POS_FLORIST_BENCH.md` §13). Mirrors
 * `FlowerAnalytics` in `src/pos/flowers-analytics.service.ts`.
 *
 * Basis points throughout for the same reason the store's assembly charge is:
 * a percentage with one decimal is a rounding argument waiting to happen.
 */
export interface FlowerLossRow {
  reason: 'damaged' | 'gift' | 'lost' | 'other';
  quantity: number;
  cost_cents: number;
}

export interface FlowerLossVariant {
  variant_id: number;
  product_name: string;
  label: string;
  unit: string;
  written_off: number;
  cost_cents: number;
  received: number;
  /** Written off as a share of what came in. Null when nothing came in. */
  waste_bps: number | null;
}

export interface FlowerStemRow {
  variant_id: number;
  product_name: string;
  label: string;
  unit: string;
  loose: number;
  in_bouquets: number;
  total: number;
}

export interface FlowerMarginRow {
  kind: 'bouquet' | 'other';
  lines: number;
  revenue_cents: number;
  cost_cents: number;
  margin_cents: number;
  markup_bps: number | null;
}

export interface FlowerAnalytics {
  from: string;
  to: string;
  loss: {
    total_cost_cents: number;
    by_reason: FlowerLossRow[];
    top_variants: FlowerLossVariant[];
  };
  stems: FlowerStemRow[];
  margin: {
    rows: FlowerMarginRow[];
    total_revenue_cents: number;
    total_cost_cents: number;
    total_margin_cents: number;
    /** What the shop charges for assembly — the number the margin is read against. */
    labour_bps: number;
  };
  daily_loss: Array<{ date: string; cost_cents: number }>;
}

/**
 * A cart put aside at one till, waiting to be rung up at another
 * (`TechDocs/POS_FLORIST_BENCH.md` §9). Mirrors `ParkedCart` in
 * `src/pos/parked-carts.service.ts`.
 *
 * The server holds the stock behind it, so nothing on the till reserves
 * anything: `quantity` here is what was parked, and the hold ends when the
 * cart is picked up, put back or lapses at `expires_at`.
 */
export interface ParkedCartComponent {
  component_variant_id: number;
  quantity: number;
  product_name: string;
  label: string;
  unit: string;
  unit_price_cents: number;
}

/**
 * A parked or pre-ordered line's answers as the server snapshotted them
 * (migration 051): ids to ring the line again, names and deltas to show it.
 */
export interface LineModifierSnapshot {
  /** Null once the answer was deleted in `/admin/modifiers`; the name and delta stay. */
  modifier_id: number | null;
  group_name: string;
  name: string;
  price_delta_cents: number;
  sort_order?: number;
}

export interface ParkedCartItem {
  id: number;
  variant_id: number;
  quantity: number;
  /** The café answers this line was parked with (К3); absent on an older cached cart. */
  modifiers?: LineModifierSnapshot[] | null;
  /** The kitchen note it was parked with. */
  note?: string | null;
  /** Absent on an ordinary line; the stems for a bouquet built at the bench. */
  components: ParkedCartComponent[] | null;
  product_name: string;
  label: string;
  unit: string;
  /** The catalogue card's price. For a bouquet, only a starting point. */
  price_cents: number;
  /**
   * What the line actually costs: the assembled price for a bouquet built at
   * the bench (stems plus the shop's assembly charge), the card's price
   * otherwise. Computed server-side by the same function checkout prices with.
   */
  line_price_cents: number;
  /**
   * 1000 on a weighed line (migration 075): `quantity` grams at a price per
   * kilogram. The restored line keeps its own weighing. Absent → 1.
   */
  price_per?: number;
  image_url: string | null;
}

export interface ParkedCart {
  id: number;
  label: string;
  note: string | null;
  status: 'open' | 'picked' | 'released' | 'expired';
  staff_id: number;
  staff_name: string | null;
  customer_id: number | null;
  customer_name: string | null;
  cart_discount: { type: 'percent' | 'fixed'; value: number } | null;
  expires_at: string;
  created_at: string;
  items: ParkedCartItem[];
  /** At today's prices — a line under a name in a list, not a promise. */
  total_cents: number;
}

/** One line of a composite's recipe, resolved for the till. Mirrors the server. */
export interface CatalogComponent {
  component_variant_id: number;
  /** Per one unit of the composite, in the component's own unit. */
  quantity: number;
  product_name: string;
  label: string;
  unit: string;
}

/** `composite` is a bouquet or a tech card, assembled from other variants. */
export type ProductKind = 'simple' | 'composite';

/**
 * Where a composite's stock lives: `own` = assembled in advance and counted on
 * its own row, `derived` = assembled when it sells, so its availability is the
 * components'. Meaningless for a simple product, which is always `own`.
 */
export type ProductStockMode = 'own' | 'derived';

/** One line of a composite variant's composition. */
export interface ProductComponent {
  id: number;
  component_variant_id: number;
  /** In the component's own unit — the GROSS weight, what leaves the shelf. */
  quantity: number;
  /**
   * The share of `quantity` that does not reach the dish, in basis points
   * (2000 = 20 %; migration 104). Absent from an older server → 0.
   */
  loss_bps?: number;
  sort_order: number;
  product_name: string;
  label: string;
  unit: string;
}

/** What a composition write sends — the server resolves the rest. */
export interface ProductComponentInput {
  component_variant_id: number;
  /** The gross weight: what the recipe takes off the shelf. */
  quantity: number;
  /**
   * What share of it is lost in preparation, in basis points. Left out, the
   * server keeps whatever the line already has — so a caller that knows
   * nothing about losses cannot erase one (migration 104).
   */
  loss_bps?: number;
}

/**
 * One of the shop's article-numbering series, read back out of the articles it
 * has already given out (`src/pos/sku-series.ts` on the server).
 *
 * A suggestion, never a mint: the barcode is ours to invent, the article is the
 * shop's own convention, and writing a guessed series in silently is worse than
 * leaving the field empty.
 */
export interface SkuSeries {
  /** Everything before the digits — `''` for «0001», `'т'` for «т001». */
  prefix: string;
  width: number;
  /** The highest article on live goods. */
  last: string;
  /** The first free number after it: the archive's are stepped over. */
  next: string;
  /** Archived articles past `next`, for a matrix that numbers on from it. Absent from an older API. */
  taken?: string[];
  /** Articles on live goods in this series (all of them when the whole series is archived). */
  count: number;
  /** How many of them share a tag with the card being edited. */
  inTag: number;
  /** A few product names, so the owner recognises which series this is. */
  samples: string[];
}

export interface ProductVariant {
  id: number;
  product_id: number;
  attributes: AttributeValues;
  label: string;
  unit: string;
  sku: string | null;
  barcode: string | null;
  /**
   * The broadcast's «код продажу» covering this variant — the most specific of
   * `sale_codes` (ІМ1; since ЕФ1, migration 138). Absent from an older server.
   */
  sale_code?: string | null;
  /** Every code covering this variant, most specific first (ЕФ1); absent from an older server. */
  sale_codes?: string[];
  price_cents: number;
  /** The purchase price rounded to whole kopecks per base unit — see `cost_milli`. */
  cost_cents: number;
  /**
   * The purchase price in thousandths of a kopeck per base unit (migration 103,
   * `lib/costUnits.ts`) — what every cost is computed from. Absent from an
   * older server; read it through `costMilliOf`.
   */
  cost_milli?: number;
  /**
   * The ingredient's usual preparation loss — peel, bones — in basis points
   * (migration 104): what the recipe editor offers when the ingredient is
   * added to a recipe. No sum reads it. Null or absent = not said.
   */
  prep_loss_bps?: number | null;
  /**
   * The composition is written for this many base units of the variant — a
   * kitchen tech card's «вихід» (migration 116): «шия 2000 г … вихід 1900 г».
   * Null or absent = for one unit.
   */
  recipe_yield?: number | null;
  compare_at_cents?: number | null;
  is_active: boolean;
  /**
   * When this variant was entered — a size added to an old card is newer than
   * the card. Read by the product list's «Відбір» (`lib/listNarrow.ts`).
   * Absent from an older server, which leaves the card's own day.
   */
  created_at?: string;
  /**
   * For a `derived` composite this is what the components allow, not a stored
   * number — the server computes it. Absent on an older cached payload.
   */
  quantity: number;
  components?: ProductComponent[];
  /**
   * The purchase pack (migration 054): `pack_qty` base units in one pack,
   * `pack_label` what it is called. A typing aid for the screens where a
   * person enters a quantity — stock, recipes and documents stay in base
   * units. Absent on an older cached payload, which `packOf` reads as «no
   * pack» and so draws nothing.
   */
  pack_qty?: number | null;
  pack_label?: string;
  /**
   * Poured by the millilitre from a bottle opened by its excise stamp (track
   * ДК, ДК5, migration 093): the bottle's size in ml. Absent = not one.
   */
  bottle_ml?: number | null;
  /**
   * 1000 when the price is per kilogram or litre (migration 075) — derived by
   * the server from the unit under the store's vertical, never sent. Absent
   * on an older payload → 1.
   */
  price_per?: number;
}

export interface ProductImage {
  url: string;
  color: string | null;
}

export interface Product {
  images?: ProductImage[];
  images_version?: number;
  images_conflict?: boolean;
  id: number;
  name: string;
  description: string | null;
  /** One line for the guest's QR menu, in the owner's words (migration 060). Absent on an older backend. */
  composition?: string | null;
  /** Allergen codes the owner ticked; empty = not said. Absent on an older backend. */
  allergens?: string[];
  /** Label codes for the guest menu («spicy», «hit»…, migration 086); empty = none. Absent on an older backend. */
  menu_labels?: string[];
  /**
   * The facts line's numbers on the guest menu (migration 087): calories of
   * the portion, the strength in tenths of a percent (45 = 4,5 %), minutes to
   * prepare. Each null = not said; absent on an older backend.
   */
  kcal?: number | null;
  strength_tenths?: number | null;
  prep_minutes?: number | null;
  image_url: string | null;
  is_active: boolean;
  needs_review?: boolean;
  created_from_document_id?: number | null;
  /** When the card was entered. Absent on an older cached payload. */
  created_at?: string;
  /** Optional: an older cached payload predates composites. */
  kind?: ProductKind;
  stock_mode?: ProductStockMode;
  /**
   * A card made at the bench for one physical bouquet. The window and a
   * catalogue bouquet are both `composite` + `own`; only this one may be
   * written off from the till. Absent on an older cached snapshot → false.
   */
  one_off?: boolean;
  /**
   * On the sell screen. `false` for an ingredient or a semi-finished product
   * — still on the shelf, in the documents and in recipes. Absent on an older
   * cached payload → true.
   */
  sellable?: boolean;
  /** Sold at the till but never listed in the guest QR menu (migration 083): a cork fee, a bag. Absent on an older payload → false. */
  menu_hidden?: boolean;
  /** «Не показувати на сайті» (migration 131, the online store). Absent on an older payload → false. */
  online_hidden?: boolean;
  /**
   * The name the website shows (migration 153, the online store); null — the
   * till's `name`. The till, receipts and price tags never read it. Absent on
   * an older payload → none.
   */
  online_name?: string | null;
  /** On the till's home screen (migration 112). Absent on an older payload → false. */
  till_home?: boolean;
  /**
   * The register the owner put this product on (track ДК, migration 089): null
   * or 1 = register 1, 2 = register 2. Stored as set, even while register 2
   * is off. Absent on an older payload → null.
   */
  fiscal_register?: number | null;
  /** Excise goods (ДК4-Б); needs `fiscal_uktzed`. Absent on an older payload → false. */
  fiscal_excise?: boolean;
  /** A stamp per unit sold (a bottle sold whole); only on excise goods. */
  excise_per_unit?: boolean;
  /** УКТ ЗЕД, 4–10 digits — printed on the receipt line. */
  fiscal_uktzed?: string | null;
  /** The store-local day the barista pulled it, or null (migration 050). */
  stop_listed_on?: string | null;
  tag_ids: number[];
  /** Modifier groups this product asks, in order. Absent on an older payload. */
  modifier_group_ids?: number[];
  variants: ProductVariant[];
}

export interface PosTag {
  id: number;
  store_id: number;
  parent_id: number | null;
  name: string;
  sort_order: number;
  color: string | null;
  show_in_catalog_bar: boolean;
  /**
   * Where a product wearing this tag is made (migration 050, café phase К3):
   * the kitchen ticket prints per station. Optional because an older cached
   * `tagsTree` predates the column; absent reads as «no station».
   */
  station?: TagStation | null;
  children?: PosTag[];
}

/** `pos_tags.station`: where the kitchen ticket for a tagged product goes. */
export type TagStation = 'kitchen' | 'bar';

/**
 * A cafe's paid order on the remote kitchen's printer (РК3,
 * TechDocs/POS_REMOTE_KITCHEN.md §7.2): one ticket per order, no prices.
 */
export interface RemotePrintJob {
  remote_order_id: number;
  /** `cancel`: the order was called back after its ticket was printed. */
  kind: 'fire' | 'cancel';
  /** The kitchen's daily number — printed as «П-12». */
  order_no: number | null;
  cafe_name: string;
  guest_label: string | null;
  note: string | null;
  /** ISO — when the cafe paid. */
  paid_at: string;
  /** ISO — when the guest was told it would be there. */
  promised_at: string | null;
  items: RoundPrintJob['items'];
}

/**
 * One station's ticket of a table's round, from the server's print queue
 * (`GET /kitchen/print-queue`, TechDocs/POS_TABLES.md §11). No prices: it is
 * not a receipt.
 */
export interface RoundPrintJob {
  round_id: number;
  /**
   * `cancel`: the round was taken back after its ticket was printed — print
   * «СКАСОВАНО». Absent from a server before 2.9.3, which reads as `fire`.
   */
  kind?: 'fire' | 'cancel';
  /** Which station's printer it goes to. */
  station: TagStation;
  /** The ticket's heading — null when the store routes nothing by station. */
  heading: TagStation | null;
  table_name: string;
  hall_name: string;
  round_seq: number;
  /** ISO — when the round was fired. */
  fired_at: string;
  /** Who fired it, or «Гість · QR-меню». */
  staff_name: string;
  /** The bill's own note. */
  note: string | null;
  items: Array<{
    product_name: string;
    /** The caption the round fixed — «M · вівсяне». */
    variant_label: string;
    quantity: number;
    /** The answers, by name. */
    modifiers: string[];
    note: string | null;
  }>;
}

// ── ПРРО fiscalisation ──────────────────────────────────────────────────────
// Everything here is optional: an older cached `pos_auth`, the synthetic
// offline receipt, and every non-fiscalising store must all still typecheck.

/** Mirrors `FISCAL_PROVIDER_IDS` in the backend. Types-only here by design. */
export type FiscalProviderId = 'checkbox' | 'cashalot' | 'vchasno' | 'echeck';

/** Projection on a sale/refund. `'none'` = this store does not fiscalise. */
export type SaleFiscalStatus = 'none' | 'pending' | 'done' | 'failed';

export type FiscalDocStatus = 'pending' | 'sent' | 'done' | 'failed' | 'abandoned';

export interface FiscalPublicConfig {
  enabled: boolean;
  provider: FiscalProviderId | null;
  /**
   * The store sells from an offline-code reserve when the provider is down
   * (TechDocs/prro/POS_FISCAL_OFFLINE.md). Optional: older cached auth lacks it.
   */
  offline_mode?: boolean;
  /** ФН ПРРО (рядок 34 of the receipt), cached from the provider. Optional: older cached auth lacks it. */
  register_fiscal_number?: string | null;
  /** The rate code sales are fiscalised under; picks the letter printed next to each line. */
  default_tax_code?: string | null;
  /**
   * What the receipt header says about the store, as the provider last
   * reported it. Travels with the login so the desktop till prints it offline.
   */
  requisites?: FiscalRequisites | null;
  /**
   * The store's further ПРРО registers that are switched on (track ДК,
   * TechDocs/POS_DUAL_REGISTER.md) — another ФОП's, so another receipt
   * header. Absent for a store with one register. Mirrors the backend.
   */
  registers?: FiscalPublicRegister[];
}

/** A register 2.. as the till needs it to print that register's receipt. */
export interface FiscalPublicRegister {
  register_no: number;
  label: string | null;
  register_fiscal_number: string | null;
  default_tax_code: string | null;
  requisites: FiscalRequisites | null;
}

/** One tax rate as the provider lists it — the letter printed next to a receipt line. */
export interface FiscalTaxRate {
  /** The provider's id of the rate, the value `default_tax_code` holds. */
  code: string;
  symbol: string;
  label: string;
  /** Percent. */
  rate: number;
  no_vat: boolean;
  is_default: boolean;
  /**
   * The retail excise row (track ДК, ДК4): added to an excise line's letters,
   * never a line's own. Absent on VAT rows and from an older backend.
   */
  excise?: boolean;
}

/**
 * One tax row a fiscal document registered (ДК4-А, migration 091): what the
 * receipt prints — «ПДВ А 20 %», «Акциз Г 5 %» — instead of its own arithmetic.
 */
export interface FiscalTaxLine {
  kind: 'vat' | 'excise';
  name: string;
  letter: string;
  rate: number;
  amount_cents: number;
}

/**
 * The store as the provider knows it — mirrors `FiscalRequisites` on the
 * backend field for field (Положення № 13, розділ II п. 2).
 */
export interface FiscalRequisites {
  organization: {
    name: string | null;
    edrpou: string | null;
    tax_number: string | null;
    is_vat: boolean | null;
  };
  point: { name: string | null; address: string | null };
  register: { fiscal_number: string | null; title: string | null; address: string | null };
  taxes: FiscalTaxRate[];
}

/**
 * The fiscal document attached to a sale by `getSale`.
 *
 * Deliberately NOT the same interface as {@link FiscalActionResult}: this one
 * carries `error_message`, that one `message`. Collapsing them would make
 * `.message` silently `undefined` on every reloaded receipt.
 */
export interface SaleFiscalDoc {
  status: FiscalDocStatus | string;
  /** `offline` = stamped from the tax-office code reserve; the provider confirms it on replay. */
  mode?: FiscalDocMode;
  fiscal_code: string | null;
  fiscal_date: string | null;
  /** Контрольне число — an offline document gets it from the provider on replay. */
  control_number?: string | null;
  tax_url: string | null;
  qr_payload: string | null;
  receipt_text: string | null;
  /** The VAT the provider registered (Cashalot's own CHECKTAX); the receipt
   * prints it over the till's arithmetic. Null or absent where none (Checkbox). */
  vat_cents?: number | null;
  /** Every tax row registered — VAT and the retail excise (ДК4); null or absent where unknown. */
  tax_rows?: FiscalTaxLine[] | null;
  error_code: string | null;
  error_message: string | null;
}

/**
 * `offline` — stamped by us from the tax-office code reserve, confirmed on
 * replay (`pending`); `provider_offline` — registered live, but in the
 * provider's OWN offline session (Cashalot): `done`, a final number, reaches
 * the tax office later. Both print «ОФЛАЙН».
 */
export type FiscalDocMode = 'online' | 'offline' | 'provider_offline';

/** Owner-facing ПРРО settings. Credentials are reported by presence only. */
export interface FiscalSettingsView {
  enabled: boolean;
  provider: FiscalProviderId | null;
  config: Record<string, unknown>;
  /** Which credential keys hold a value. Never the values themselves. */
  secrets_set: string[];
  default_tax_code: string | null;
  auto_open_shift: boolean;
  fail_mode: string;
  /** `local` = our layout + fiscal block; `provider` = the provider's text, printed verbatim. */
  receipt_source: FiscalReceiptSource;
  /** Characters per line the provider renders at: 32 = 58mm roll, 48 = 80mm. */
  receipt_width: FiscalReceiptWidth;
  /** Sell without the provider, stamping receipts from the tax-office code
   * reserve. Only ever true for a provider that can do it — the backend
   * refuses to store it otherwise. */
  offline_mode: boolean;
  /** How many offline codes the refill cron keeps in the pool. 50…2000. */
  offline_codes_target: number;
  /** The chosen provider's adapter implements `FiscalProvider.offline`.
   * False ⇒ `offline_mode` cannot be switched on at all, so the owner is not
   * shown a switch that only ever errors. */
  offline_capable: boolean;
  /** The adapter renders the provider's own receipt text. False ⇒ «Джерело
   * чека» is not offered: `provider` would silently print our layout anyway.
   * Optional — a backend older than CA6 does not say, and then the choice stays. */
  receipt_text_capable?: boolean;
  /** As last fetched from the provider; null until the first online contact. */
  requisites: FiscalRequisites | null;
  requisites_fetched_at: string | null;
  /** Offline hours spent this calendar month, of the tax office's 168. */
  offline_month?: FiscalOfflineMonth | null;
  updated_at: string | null;
  /** False when the server has no `POS_SECRETS_KEY` — credentials cannot be saved. */
  secrets_key_configured: boolean;
  /** False when this build ships no adapter for `provider` — every sale would 503. */
  adapter_available?: boolean;
  /** Which register this view describes (track ДК); absent from an older backend = 1. */
  register_no?: number;
  /** The owner's name for a register 2..; null for register 1. */
  label?: string | null;
  /** Register 1's view lists the store's further registers; absent where there are none. */
  extra_registers?: FiscalRegisterSummary[];
}

/** One further register of a store, as register 1's settings view lists it. */
export interface FiscalRegisterSummary {
  register_no: number;
  label: string | null;
  enabled: boolean;
  provider: FiscalProviderId;
  /** Credentials stored (some key set). */
  configured: boolean;
}

export type FiscalReceiptSource = 'local' | 'provider';
export type FiscalReceiptWidth = 32 | 48;

/** What the till stamps on a receipt it prints without a connection (фаза 3). */
export interface FiscalOfflineStamp {
  /** The till's own id for this offline stretch; every receipt of it carries the same one. */
  client_session_id: string;
  /** Position inside the stretch, from 1. */
  seq: number;
  /** The tax-office code spent on this receipt. */
  fiscal_code: string;
  /** ISO date and time printed on the receipt, by the till's clock. */
  fiscal_date: string;
}

export interface FiscalLeaseCode {
  fiscal_code: string;
  serial_id: number | null;
}

export interface FiscalLeaseShift {
  id: number;
  opened_at: string | null;
  auto_close_due_at: string | null;
}

export interface FiscalLeaseSession {
  id: number;
  holder: 'server' | 'device';
  device_id: string | null;
  client_session_id: string | null;
  status: 'open' | 'replaying' | 'closed' | 'stuck';
  ready_at: string | null;
}

/**
 * The 168 hours a ПРРО may spend offline in a calendar month (Положення № 13),
 * as the server counted them. The till adds the stretch it is living through.
 */
export interface FiscalOfflineMonth {
  used_ms: number;
  limit_ms: number;
  measured_at: string;
  month_start: string;
}

/** `POST /fiscal/offline/lease` — the reserve this till may sell from. */
export interface FiscalLeaseResponse {
  lease_size: number;
  codes: FiscalLeaseCode[];
  shift: FiscalLeaseShift | null;
  register_fiscal_number: string | null;
  session: FiscalLeaseSession | null;
  offline_month?: FiscalOfflineMonth;
}

export interface FiscalSettingsPatch {
  enabled?: boolean;
  provider?: FiscalProviderId | null;
  default_tax_code?: string | null;
  auto_open_shift?: boolean;
  receipt_source?: FiscalReceiptSource;
  receipt_width?: FiscalReceiptWidth;
  offline_mode?: boolean;
  offline_codes_target?: number;
}


/**
 * The result of one fiscalisation attempt, as returned by a sale or refund.
 *
 * `pending` + `mode: 'offline'` is a sale stamped while the provider was
 * unreachable (server-side offline session): the fiscal number is real, the
 * control number and QR arrive once the session is replayed.
 */
export interface FiscalActionResult {
  status: 'done' | 'failed' | 'pending';
  mode?: FiscalDocMode;
  fiscal_code: string | null;
  fiscal_date: string | null;
  control_number?: string | null;
  tax_url: string | null;
  qr_payload: string | null;
  receipt_text: string | null;
  /** See `SaleFiscalDoc.vat_cents`. */
  vat_cents?: number | null;
  /** See `SaleFiscalDoc.tax_rows`. */
  tax_rows?: FiscalTaxLine[] | null;
  error_code: string | null;
  message: string | null;
}

export interface SaleListItem {
  id: number;
  receipt_number: string;
  /** Short daily order number (migration 047); null on older sales. */
  order_no?: number | null;
  /** Client-generated UUID (offline idempotency key) — links a server sale to its local row. */
  client_uuid?: string | null;
  status: string;
  total_cents: number;
  /** Cash rounding (migration 071): paid `total_cents + rounding_cents`. Absent from an older server. */
  rounding_cents?: number;
  refunded_cents: number;
  staff_name: string;
  customer_name?: string | null;
  created_at: string;
  /** true when the sale has a QR payment not yet confirmed by the provider. */
  qr_pending?: boolean;
  /** ПРРО projection. Absent/`'none'` for a store that does not fiscalise. */
  fiscal_status?: SaleFiscalStatus;
  /** This sale is the sale half of an exchange: the receipt the goods came back from (migration 064). */
  exchange_of_receipt_number?: string | null;
  /** A refund of this sale became an exchange: the new receipt's number. */
  exchange_sale_number?: string | null;
  /** A «внесок» toward goods taken «під запис» (migration 078): money with no goods lines. */
  debt_prepayment?: boolean;
}

/**
 * Filters for `GET /sales` (clothing R3): what was typed or scanned, the
 * store's days (inclusive, `YYYY-MM-DD`) and a page. A bare number is still
 * accepted by the clients as «limit», for modules built before the search.
 */
export interface ListSalesParams {
  limit?: number;
  offset?: number;
  q?: string;
  from?: string;
  to?: string;
}

export interface SaleDetail {
  id: number;
  receipt_number: string;
  /**
   * The short daily number the counter calls out (migration 047). Null on a
   * sale made before it existed, and on a sale the desktop till stamped
   * offline until it syncs. Shown where the vertical wants it.
   */
  order_no?: number | null;
  /**
   * The desktop till's own daily number for a sale it queued offline — shown
   * as «К17» while `order_no` is null, and gone once sync replaces this row
   * with the server's sale. Never sent to the server; never on a web sale.
   */
  local_order_no?: number | null;
  /** Client-generated UUID (offline idempotency key) — links a server sale to its local row. */
  client_uuid?: string | null;
  /**
   * The register this sale was fiscalised through (track ДК, migration 089):
   * picks the ФОП whose requisites its receipt prints. Absent → 1.
   */
  fiscal_register?: number;
  status: string;
  subtotal_cents: number;
  /** What the goods came to — the fiscal lines sum to it. */
  total_cents: number;
  /**
   * The cash part's rounding (НБУ № 25, migration 071), signed: the customer
   * paid `total_cents + rounding_cents`. Absent from an older server → 0.
   */
  rounding_cents?: number;
  /** The step it was rounded by — 0, 10 or 50 kopecks. */
  cash_rounding?: number;
  cart_discount_cents?: number;
  cart_discount_type?: string | null;
  cart_discount_value?: number | null;
  refunded_cents: number;
  staff_name: string;
  customer_id?: number | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  created_at: string;
  /** Pays off goods taken «під запис» (073): a receipt for debt lines, or a «внесок» (078). */
  repays_debt?: boolean;
  /** Set on a «внесок» (078): which «під запис» goods the money went to. No goods lines of its own. */
  debt_prepayment?: {
    line_id: number;
    product_name: string;
    variant_label: string;
    amount_cents: number;
  } | null;
  items: Array<{
    id: number;
    variant_id: number;
    product_name: string;
    variant_label: string;
    /** Unit the quantity is counted in, snapshotted at sale time. */
    unit?: string;
    quantity: number;
    unit_price_cents: number;
    compare_at_unit_cents?: number | null;
    line_discount_cents?: number;
    line_total_cents: number;
    refunded_quantity: number;
    /**
     * What this line actually consumed, for a composite. For a bouquet
     * assembled at the counter this is the only place its recipe exists —
     * there is no catalogue card to look it up on. Absent on an ordinary line
     * and on an older cached sale.
     */
    components?: Array<{
      component_variant_id: number;
      /** Per one unit of the composite. */
      quantity_per_unit: number;
      product_name: string;
      label: string;
      unit: string;
    }>;
    /** What the line chose, by name and delta, as it was at the time. */
    modifiers?: Array<{
      modifier_id: number | null;
      group_name: string;
      name: string;
      price_delta_cents: number;
    }>;
    /** Kitchen note. */
    note?: string;
    /**
     * 1000 on a weighed line (migration 075): `quantity` grams or millilitres
     * at `unit_price_cents` per kilogram or litre. Absent on an older sale → 1.
     */
    price_per?: number;
    /** How a weighed line's weight was taken — `manual` prints «вагу введено вручну». */
    weight_source?: string | null;
    /** Excise goods (ДК4): the receipt adds the excise letter to the line's («АГ»). */
    excise?: boolean;
    /** The excise stamps this line still holds (ДК4-Б) — printed under it, offered to a return. */
    excise_labels?: string[];
    /**
     * The stamps of the bottles this line was the FIRST pour from (ДК5): the
     * tax office wants an open bottle's stamp once, on that receipt. Printed
     * under the line with its own stamps; never offered to a return — a pour
     * does not come back into its bottle.
     */
    bottle_labels?: string[];
    /**
     * The dish is cooked by a remote kitchen (track РК, migration 117): the
     * kitchen prints its own ticket, so this store's kitchen ticket leaves the
     * line out. Absent on every other line.
     */
    remote_order_item_id?: number;
    /** The stamps a return already gave back. */
    excise_labels_returned?: string[];
  }>;
  payments: Array<{
    id: number;
    method: PaymentMethod;
    amount_cents: number;
    /** Set once a QR payment is confirmed paid by the provider; null while pending. */
    confirmed_at?: string | null;
    /** `internet_acquiring` — a card paid on the store's website; absent on any other payment. */
    means?: string;
  }>;
  refunds: Array<{
    id: number;
    /** Document number (RF-00001); null on refunds predating the column. */
    refund_number: string | null;
    client_uuid: string | null;
    /** How the money went back; null on refunds predating the column. */
    method: PaymentMethod | null;
    total_cents: number;
    /** A cash refund's rounding: the cash handed back is `total_cents + rounding_cents`. */
    rounding_cents?: number;
    cash_rounding?: number;
    reason: string | null;
    staff_name: string;
    created_at: string;
    /** Why the goods came back (migration 064); absent from a backend older than it. */
    reason_code?: RefundReasonCode | null;
    /** The buyer named on the «Акт про видачу коштів» — optional, the buyer may decline. */
    buyer_name?: string | null;
    buyer_document?: string | null;
    /** The posted write-off a «Брак» return made (`СП-…`); null for a proper-quality return. */
    writeoff_doc_number?: string | null;
    /** The REFUND's own ПРРО projection and document, so a re-opened receipt can say whether the return receipt was registered. */
    fiscal_status?: SaleFiscalStatus | string;
    fiscal?: SaleFiscalDoc | null;
    /** The sale half of an exchange this refund opened; null for a plain refund. */
    exchange_sale?: { id: number; receipt_number: string; status: string } | null;
    /** What came back, line by line — the act names the goods. */
    items?: Array<{
      sale_item_id: number;
      variant_id: number;
      quantity: number;
      unit_price_cents: number;
      line_total_cents: number;
    }>;
  }>;
  /** ПРРО projection. Absent/`'none'` for a store that does not fiscalise. */
  fiscal_status?: SaleFiscalStatus;
  /** The sale's own fiscal document. Null until it has one. */
  fiscal?: SaleFiscalDoc | null;
  /**
   * Set only on the immediate response to a refund — it describes the REFUND's
   * document, not the sale's, and is never persisted on the sale.
   */
  refund_fiscal?: FiscalActionResult | null;
  /**
   * Set when THIS sale is the sale half of an exchange (migration 064): the
   * refund it completes and the receipt the goods came back from.
   */
  exchange_of?: {
    refund_id: number;
    refund_number: string | null;
    refund_total_cents: number;
    sale_id: number;
    receipt_number: string;
  } | null;
}

/** One line of a refund request — how many units of a sale item go back. */
export interface RefundLineInput {
  sale_item_id: number;
  quantity: number;
  /** The stamps of the bottles coming back, picked from the line's own (ДК4-Б, Д16). */
  excise_labels?: string[];
}

/**
 * Why the goods came back (migration 064). The first three are ст. 9 of the
 * consumer law — proper quality, did not fit; `defect` is ст. 8 and is the one
 * that changes what happens to the goods: the server writes them off instead
 * of putting them back on the shelf.
 */
export type RefundReasonCode = 'size' | 'color' | 'style' | 'defect' | 'other';

/** What a refund says about itself beyond its lines. All optional on the wire. */
export interface RefundOptions {
  method?: PaymentMethod | null;
  /** Free text — the cashier's comment, kept beside the code. */
  reason?: string;
  reason_code?: RefundReasonCode | null;
  /** For the «Акт про видачу коштів» (refunds over 100 ₴); the buyer may decline. */
  buyer_name?: string | null;
  buyer_document?: string | null;
  /**
   * The cash-rounding step the dialog showed (0, 10, 50; НБУ № 25 rounds the
   * money handed back in cash too). Ignored by the server for card and QR.
   */
  cash_rounding?: number;
}

/**
 * The return half of an exchange, as the refund dialog hands it to the sell
 * screen (clothing R1, TechDocs/POS_CLOTHING.md «R1/R2/R4»). The refund's own
 * idempotency key is minted when the draft is made, so a retry after a timeout
 * cannot refund twice; the sale half is the cart the cashier goes on to fill.
 */
export interface ExchangeDraft {
  /** Server id of the receipt the goods come back from; 0 / negative for a till sale not yet synced. */
  saleId: number;
  /** The receipt's local key — how the till finds its server id after a sync. */
  saleClientUuid: string;
  receiptNumber: string;
  saleCreatedAt: string;
  refund: {
    items: RefundLineInput[];
    method: PaymentMethod;
    reason_code: RefundReasonCode | null;
    reason: string | null;
    buyer_name: string | null;
    buyer_document: string | null;
    client_uuid: string;
  };
  /** What the return receipt will be for — shown to the cashier, never sent. */
  returnedCents: number;
  returnedLines: Array<{ name: string; label: string; quantity: number; amount_cents: number }>;
}

/** The body of `POST /sales/:id/exchange` — both halves, each with its own key. */
/**
 * The stamp of a new bottle a pour opens (track ДК, ДК5, Д4): sent as
 * `open_bottles` after the server refused a sale with `bottle_needed`.
 */
export interface OpenBottleStamp {
  variant_id: number;
  excise_label: string;
}

export interface ExchangeInput {
  refund: ExchangeDraft['refund'];
  sale: {
    items: SaleItemInput[];
    payments: SalePaymentInput[];
    cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
    /** Omitted → the server keeps the original receipt's customer. */
    customer_id?: number | null;
    note?: string;
    client_uuid: string;
    /** Stamps of new bottles the new goods open (ДК5), after a `bottle_needed` refusal. */
    open_bottles?: OpenBottleStamp[];
    /** «Покупцю є 18» answered for the new receipt (migration 102). */
    age_confirmed?: boolean;
  };
  /** The cash-rounding step for both halves — each is its own document and rounds its own cash. */
  cash_rounding?: number;
}

/**
 * What an exchange answers with: the original receipt carrying its new refund
 * (`refund_fiscal` is the RETURN receipt's document; `fiscal` on that object
 * is still the original sale's), the new receipt, and the difference the
 * customer paid (> 0) or was handed back (< 0). Both receipts are for their
 * full amounts — the difference is only what the till says out loud.
 */
export interface ExchangeResult {
  refund: SaleDetail & { refund_id: number; refund_fiscal?: FiscalActionResult | null };
  sale: SaleDetail;
  difference_cents: number;
}

export interface CustomerChild {
  name: string;
  birthday: string;
}

export interface PosCustomer {
  id: number;
  store_id: number;
  name: string;
  phone: string;
  email: string | null;
  children_birthdays: CustomerChild[];
  /**
   * Personal discount, whole percent 0..100 (0 or absent = none). Optional on
   * purpose: a till that cached its customers before the field existed, or an
   * older backend, has rows without it, and «no discount» is the right reading.
   */
  discount_percent?: number;
  created_at: string;
  updated_at: string;
  client_uuid?: string | null;
}

export interface SalesSummary {
  from: string;
  to: string;
  sales_count: number;
  gross_cents: number;
  refunded_cents: number;
  net_cents: number;
  avg_check_cents: number;
  /**
   * Cash rounding of the window's sales (migration 071), signed — why the
   * payment split comes to `gross_cents + rounding_cents`. Absent from an
   * older server.
   */
  rounding_cents?: number;
  /** Cash rounding of the refunds made in the window, signed. */
  refund_rounding_cents?: number;
  top_items: Array<{
    product_name: string;
    variant_label: string;
    /** In base units — grams of a weighed line. */
    qty_sold: number;
    /** What `qty_sold` counts in; absent from an older server. */
    unit?: string;
    /** 1000 on a weighed line, shown as kilograms (migration 075); absent → 1. */
    price_per?: number;
    revenue_cents: number;
    /** Absent from an older server. */
    image_url?: string | null;
  }>;
  payments: Array<{
    method: PaymentMethod;
    amount_cents: number;
    unconfirmed_cents: number;
  }>;
  daily: Array<{
    date: string;
    gross_cents: number;
    net_cents: number;
    sales_count: number;
  }>;
  /**
   * The same window by register (track ДК) — two registers are two ФОП, and
   * the owner needs to see whose money is whose. Present only in a store
   * that has a register 2.
   */
  registers?: RegisterTakings[];
}

/**
 * A till cart for two registers rung as one receipt per register (track ДК,
 * ДК2-Б: `POST /sales/complete` with `split_registers: true`). Register 1's
 * receipt first; the change, if any, is on the last.
 */
/**
 * Where a receipt's paper stands in the computer's print queue (Т2): asked for
 * when, printed when, and until when the computer may still print it.
 */
/** A receipt the server's print queue hands the computer (migrations 090, 113). */
export interface ReceiptPrintJob extends SaleDetail {
  /** Queued again after it printed once — the paper says «КОПІЯ ЧЕКА». */
  print_copy?: boolean;
}

export interface ReceiptPrintStatus {
  requested_at: string | null;
  printed_at: string | null;
  expires_at: string | null;
  /**
   * The computer with the printer: `online` — asked for receipts within half a
   * minute; `offline` — not lately; `none` — never (absent from an older server).
   */
  till?: 'none' | 'online' | 'offline';
}

export interface SplitSaleResult {
  split: true;
  parts: SplitSalePart[];
  /** Set when a receipt is paid but its ПРРО document is still to be registered. */
  warning: string | null;
}

export interface SplitSalePart {
  register_no: number;
  sale: SaleDetail;
}

/** `POST /sales/split-quote` — what each receipt will come to, written nowhere. */
export interface SplitQuote {
  parts: SplitQuotePart[];
  /** Everything together, after each receipt's own cash rounding. */
  due_cents: number;
}

export interface SplitQuotePart {
  register_no: number;
  /** The owner's name for a register 2..; null for register 1. */
  label: string | null;
  /** Which lines of the request this receipt carries. */
  item_indexes: number[];
  total_cents: number;
  rounding_cents: number;
  /** What the customer hands over for this receipt: total + its cash rounding. */
  due_cents: number;
}

/** One register's share of the window: its sales, its refunds, its money by method. */
export interface RegisterTakings {
  register_no: number;
  /** The owner's name for a register 2..; null for register 1. */
  label: string | null;
  sales_count: number;
  gross_cents: number;
  refunded_cents: number;
  net_cents: number;
  rounding_cents: number;
  payments: Array<{ method: PaymentMethod; amount_cents: number }>;
}

export interface StaffMember {
  id: number;
  display_name: string;
  role: PosRole;
  login: string | null;
  is_active: boolean;
  has_pin: boolean;
  /**
   * The till's sections the owner closed for this person — module ids
   * (TechDocs/POS_STAFF_SECTIONS.md). Absent from an older server.
   */
  blocked_sections?: string[];
  /**
   * A row tied to a store group's person (СК5, TechDocs/POS_STORE_GROUPS.md):
   * whether the person works at all and the stores where their one PIN opens
   * a till. Null — this store's own row; absent from an older server.
   */
  person?: StaffPersonInfo | null;
}

/** The person behind a «Співробітники» row (СК5). */
export interface StaffPersonInfo {
  id: number;
  /** Off — switched off in every store at once; only the group's owner switches it back. */
  is_active: boolean;
  /** Where the person's PIN opens a till, this store among them. */
  stores: Array<{ id: number; name: string }>;
  /** A marketer in some store, so the PIN is six digits everywhere. Absent from an older server. */
  marketer?: boolean;
}

/** A PIN write's answer: the stores a person's one PIN opens now, or null for a store's own row (СК5). */
export interface StaffPinAnswer {
  shared_stores: Array<{ id: number; name: string }> | null;
}

export type StockDocumentType =
  | 'receipt'
  | 'writeoff'
  | 'adjustment'
  | 'inventory'
  /** Assembles a composite from its components. */
  | 'production'
  /**
   * The two halves of a store group's stock transfer (СК6): «ПМ» in each
   * store, born posted, reversed only whole from «Переміщення». Absent from a
   * server older than migration 149.
   */
  | 'transfer_out'
  | 'transfer_in';
export type StockDocumentStatus = 'draft' | 'posted' | 'voided' | 'reversed';

export interface StockDocumentLine {
  id: number;
  document_id: number;
  store_id: number;
  variant_id: number | null;
  quantity: number;
  unit_cost_cents: number | null;
  /** The line's price in thousandths of a kopeck per base unit (migration 103); absent from an older server. */
  unit_cost_milli?: number | null;
  system_qty: number | null;
  counted_qty: number | null;
  line_note: string | null;
  is_placeholder?: boolean;
  placeholder_name?: string | null;
  placeholder_attributes?: AttributeValues;
  placeholder_label?: string;
  placeholder_unit?: string;
  placeholder_sku?: string | null;
  placeholder_barcode?: string | null;
  placeholder_price_cents?: number | null;
  /** The card a stub becomes a variant of when posted (clothing S1); null → a new product. */
  placeholder_product_id?: number | null;
  product_name?: string;
  /** Resolved caption: the variant's, or the placeholder's for a stub line. */
  label?: string;
  unit?: string;
  product_id?: number;
  /**
   * The variant's CURRENT price, old price, article and barcode — what a price
   * tag printed from this document says (clothing L4). Only `getStockDocument`
   * carries them; null on a stub line, which has no variant yet.
   */
  price_cents?: number | null;
  compare_at_cents?: number | null;
  /** 1000 when that price is per kilogram or litre (migration 075); absent → 1. */
  price_per?: number | null;
  sku?: string | null;
  barcode?: string | null;
  is_active?: boolean | null;
  /**
   * What the document did to this variant's shelf, and the shelf today. Null on
   * a draft and on a line that changed nothing; absent from an older server.
   */
  movement?: { delta: number; before: number; after: number; now: number } | null;
}

export interface StockDocument {
  id: number;
  store_id: number;
  type: StockDocumentType;
  status: StockDocumentStatus;
  doc_number: string;
  occurred_at: string;
  supplier_id: number | null;
  reason_code: string | null;
  note: string | null;
  created_by: number;
  posted_by: number | null;
  posted_at: string | null;
  reversed_at: string | null;
  reversal_of_id: number | null;
  /** Set on documents submitted idempotently from the till (roadmap #12 track 3). */
  client_uuid?: string | null;
  created_at: string;
  updated_at: string;
  lines?: StockDocumentLine[];
}

export interface Supplier {
  id: number;
  store_id: number;
  name: string;
  phone: string | null;
  note: string | null;
  is_active: boolean;
}

export interface OnHandRow {
  variant_id: number;
  product_id: number;
  product_name: string;
  label: string;
  unit: string;
  sku: string | null;
  barcode: string | null;
  quantity: number;
  cost_cents: number;
  /** The precise purchase price, thousandths of a kopeck per base unit (migration 103); absent from an older server. */
  cost_milli?: number;
  price_cents: number;
  /**
   * The purchase pack (migration 054): `pack_qty` base units in one pack,
   * `pack_label` what it is called. A typing aid for the screens where a
   * person enters a quantity — stock, recipes and documents stay in base
   * units. Absent on an older cached payload, which `packOf` reads as «no
   * pack» and so draws nothing.
   */
  pack_qty?: number | null;
  pack_label?: string;
  /**
   * 1000 when the price is per kilogram or litre (migration 075): the stock
   * screens show and take such a row in kilograms while `quantity` and
   * `cost_cents` stay per gram. Absent from a server older than that → 1.
   */
  price_per?: number | null;
}

export interface StockMovementRow {
  id: number;
  variant_id: number;
  product_name: string;
  label: string;
  unit: string;
  /** 1000 for a weighed variant, whose grams the history reads as kilograms; absent → 1. */
  price_per?: number | null;
  delta: number;
  reason: string;
  reference_type: string | null;
  reference_id: number | null;
  note: string | null;
  staff_name: string | null;
  unit_cost_cents: number | null;
  /** The same price in thousandths of a kopeck per base unit (migration 103); absent from an older server. */
  unit_cost_milli?: number | null;
  occurred_at: string;
}

export interface MovementSummaryRow {
  variant_id: number;
  product_name: string;
  label: string;
  unit: string;
  /** 1000 for a weighed variant, whose grams the report reads as kilograms; absent → 1. */
  price_per?: number | null;
  opening: number;
  receipt: number;
  sale: number;
  writeoff: number;
  adjust: number;
  inventory: number;
  refund: number;
  void: number;
  /**
   * Goods given «під запис» and taken back from unpaid lines (migration 073).
   * Absent from a server older than that.
   */
  credit?: number;
  /**
   * A store group's transfers (СК6, migration 149): − sent to another store,
   * + received from one. Absent from a server older than that.
   */
  transfer?: number;
  closing: number;
}

export interface LowStockRow {
  variant_id: number;
  product_name: string;
  label: string;
  unit: string;
  /**
   * 1000 for a weighed variant: it is «low» at 3 kg rather than 3 g, and its
   * grams read as kilograms. Absent from a server older than that → 1.
   */
  price_per?: number | null;
  quantity: number;
}

/**
 * Response of `POST /api/pos/live/session-token` — a TikTok LIVE token minted
 * from the store's `live_tiktok_username`. Consumed by the `tiktok-live`
 * feature module; the LIVE side verifies it as a stateless HMAC, so the client
 * simply caches it and re-mints on 401 or near `expiresAt`.
 */
export interface LiveBridgeToken {
  token: string;
  user: { id: number; tiktok_username: string };
  expiresAt: string;
}

/**
 * TikTok LIVE broadcast settings, as the owner-only proxy
 * (`GET /api/pos/live/settings`) reports them.
 *
 * Secrets are absent by design — only whether one is stored. Returning them
 * masked meant a form round-trip wrote the mask over the real credential.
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

/** Omit a field to keep it, send `null`/`''` to clear it, send a value to set it. */
export interface LiveSettingsPatch {
  telegram_bot_token?: string | null;
  telegram_channel_id?: string | null;
  novaposhta_api_key?: string | null;
  novaposhta_merchant_name?: string | null;
  reservation_timeout_minutes?: number;
}

/**
 * One row of the shared GTIN cache (`pos_gtin_cache`), as the owner's repair
 * page sees it. `gtin` is the canonical GTIN-14 storage key — show it through
 * `displayGtin` rather than raw.
 */
export interface GtinCacheEntry {
  gtin: string;
  name: string | null;
  brand: string | null;
  image_url: string | null;
  best_source: string | null;
  /** An owner cleared this entry; automatic sources may not refill it. */
  blocked: boolean;
  filled_at: string;
  updated_at: string;
}

export interface GtinCachePage {
  items: GtinCacheEntry[];
  total: number;
  limit: number;
  offset: number;
}

/** Result of `POST /api/pos/gtin/learn/batch`. */
export interface GtinLearnResult {
  /** Rows the server took in (a valid barcode, a name, an allowed source). */
  accepted: number;
  /** Of those, the ones that actually changed the cache row. */
  upserted: number;
  skipped: Array<{ gtin: string; reason: string }>;
}

/**
 * Kitchen dishes the cashier agreed with the remote kitchen by phone while the
 * till had no network (РК5, TechDocs/POS_REMOTE_KITCHEN.md §8): the sale's
 * `remote_phone`, and the cart's `remotePhone` (platform 25).
 */
export interface RemotePhoneAgreement {
  /** The whole promise the kitchen named, road included. */
  minutes: number;
  /** When it was agreed, ISO, by the till's clock. */
  agreed_at: string;
}
