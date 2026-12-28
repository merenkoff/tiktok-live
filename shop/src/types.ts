// The shapes the POS storefront API answers (`src/pos/online-store/
// storefront.service.ts` and `orders.service.ts` there). Written out here: the
// storefront is its own app and reads the wire, never the server's source.

export type DeliveryMethod = 'np_warehouse' | 'np_postomat' | 'pickup';
export type PaymentMethod = 'cod_np' | 'iban_bank' | 'card_or_payment_account' | 'pay_on_pickup';

export interface ShopCategory {
  id: number;
  parent_id: number | null;
  name: string;
}

export interface Storefront {
  hero?: { title: string; intro?: string };
  announcement?: string;
  about?: string;
  timezone?: string;
  dispatch_days?: number[];
  live?: {
    room: string | null;
    alternatives: string[];
    weekly?: Array<{ day: number; time: string }>;
    cancelled_on?: string;
  };
}

export interface Shop {
  storefront?: Storefront;
  code: string;
  name: string;
  currency: 'UAH';
  logo_url: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  instagram: string | null;
  facebook: string | null;
  tiktok: string | null;
  /** Telegram and Viber addresses the API built itself (track ПШ, ПШ1-Б). Absent from an older API. */
  telegram?: string | null;
  viber?: string | null;
  texts: Partial<Record<'delivery' | 'payment' | 'returns', string>>;
  delivery_methods: DeliveryMethod[];
  payment_methods: PaymentMethod[];
  hold_hours: number;
  /** Who sells, and the public offer (migration 158). Absent from an older API, null while not filled in. */
  seller?: { name: string; tax_id: string | null; address: string | null } | null;
  offer?: string | null;
  categories: ShopCategory[];
  /** The store's primary domain (ІМ6), or null. Absent from an API older than ІМ6. */
  domain?: string | null;
}

/** Whose a store's own domain is (ІМ6, `GET /public/shop-domain/:host`). */
export interface ShopDomain {
  code: string;
  host: string;
  /** The store's primary domain, or null — the shared address is canonical then. */
  primary_host: string | null;
}

export interface ShopVariant {
  id: number;
  label: string;
  color: string | null;
  size: string | null;
  /** Absent from an API older than ІМ4. */
  size_hint?: string | null;
  price_cents: number;
  compare_at_cents: number | null;
  available: boolean;
  /** The shop's own article. Only in a product's own answer, and absent from an older API. */
  sku?: string | null;
}

/**
 * A photo with the smaller copies the server made of it (ПШ1-В): its width
 * and height as shown, and the copies narrowest first, the photo itself among
 * them only when it is small enough to serve.
 */
export interface ShopImage {
  url: string;
  width: number;
  height: number;
  sizes: Array<{ url: string; width: number }>;
}

export interface ShopPhoto {
  url: string;
  color: string | null;
  thumb_url: string | null;
  image: ShopImage | null;
}

export interface ShopProduct {
  /** Only on detail responses from an API with galleries. The cover is first. */
  images?: ShopPhoto[];
  id: number;
  name: string;
  description: string | null;
  image_url: string | null;
  thumb_url: string | null;
  /** Absent from an API older than ПШ1-В; null for a photo the server does not hold. */
  image?: ShopImage | null;
  /** The owner's website ticks (ПШ4-А): «Новинка», «Хіт», «Рекомендуємо»; absent from an older API. */
  labels?: Array<'new' | 'hit' | 'recommended'>;
  /**
   * In a catalogue answer (ПШ4-А): the price the list shows on the card and
   * orders by — the cheapest variant in stock that answers the size and price
   * asked. Absent from a product's own answer and from an older API.
   */
  list_price?: { cents: number; compare_at_cents: number | null; from: boolean };
  tag_ids: number[];
  price_from_cents: number;
  available: boolean;
  variants: ShopVariant[];
}

/** What the API understood of a catalogue request (ПШ4-А); absent from an older API. */
export interface CatalogApplied {
  sort: 'name' | 'new' | 'price_asc' | 'price_desc';
  size: string[];
  price_min: number | null;
  price_max: number | null;
  tag: number[];
  label: 'new' | 'hit' | 'recommended' | null;
  sale: boolean;
  available: boolean;
}

/** What each filter would still find — products, not pieces. */
export interface CatalogFacets {
  sizes: Array<{ value: string; label: string; hint: string | null; count: number }>;
  price: { min: number; max: number } | null;
  labels: { new: number; hit: number; recommended: number };
  sale: number;
}

export interface ShopPage {
  products: ShopProduct[];
  page: number;
  pages: number;
  total: number;
  applied?: CatalogApplied;
  facets?: CatalogFacets | null;
}

export interface BuyerOrder {
  client_uuid: string;
  number: string;
  status: string;
  status_text: string;
  created_at: string;
  hold_until: string | null;
  total_cents: number;
  payment: PaymentMethod;
  prepay_details: string | null;
  delivery: { method: DeliveryMethod; city_name: string | null; warehouse_name: string | null };
  ttn: string | null;
  items: Array<{ name: string; label: string; quantity: number; unit_price_cents: number }>;
}

/** `GET …/live-verify` (ЕФ6): the store keeps reservations by code; is a broadcast on now. */
export interface LiveVerifyInfo {
  live: boolean;
  /** Ф16: the code in the chat is a way in; absent from an older API (= on). */
  codes?: boolean;
  /** ЕФ10, Е19: «Кошик за ніком без коду» is on; absent from an older API. */
  nick_cart?: boolean;
}

/** `POST …/live-cart-by-nick` (ЕФ10, Е19): a day's key to the cart, or «вкажіть номер». */
export interface NickCartAnswer {
  token: string | null;
  phone_needed: boolean;
}

/** A broadcast buyer's personal cart (ЕФ5): `GET /public/shop/:code/live/:token`. */
export interface LiveCart {
  /**
   * ЕФ10: `asks_handle` — nobody knows this buyer's TikTok nick, so the page
   * asks (Е20); `contact_known` — the shop has their phone, else the page asks
   * them to follow its channels (Е18); `day_key` — the page was opened by
   * «Кошик за ніком» with a key that lives a day (Е19). All absent from an older API.
   */
  buyer: { name: string | null; asks_handle?: boolean; contact_known?: boolean; day_key?: boolean };
  items: Array<{
    claim_id: number;
    product_id: number;
    variant_id: number;
    name: string;
    label: string;
    quantity: number;
    price_cents: number;
    compare_at_cents: number | null;
    image_url: string | null;
    thumb_url: string | null;
  }>;
  total_cents: number;
  /** Some goods are held by a broadcast still on. */
  live: boolean;
  /** The earliest end among the holds shown that have one — while `live` too. */
  hold_until: string | null;
  /** More holds than one order takes; absent from an older API. */
  more?: boolean;
  /** Holds the page cannot order — the seller settles them; absent from an older API. */
  other?: Array<{ name: string; label: string }>;
  /** ЕФ8: the buyer is «лише після оплати» and someone else took these first; absent from an older API. */
  taken?: Array<{ name: string; label: string }>;
  /** ЕФ8: nothing in the cart is held for this buyer — the first to order takes it. */
  first_paid?: boolean;
  waitlist: Array<{ name: string; label: string; position: number }>;
  orders: Array<{ client_uuid: string; number: string; status_text: string; total_cents: number; created_at: string }>;
}
