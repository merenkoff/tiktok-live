// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The words of a store's storefront domains (track ІМ, phase ІМ6,
// TechDocs/POS_ONLINE_STORE.md): where the storefront is, and what the
// operator does outside this page so a domain opens.

/** Every store's storefront on the shared address: `shop.the-live.shop/<code>/` (Д14). */
export const SHOP_BASE = 'https://shop.the-live.shop';

export function sharedShopUrl(code: string): string {
  return `${SHOP_BASE}/${code}/`;
}

/** Where buyers land: the primary domain once there is one, the shared address otherwise. */
export function storefrontUrl(code: string, primary: string | null): string {
  return primary ? `https://${primary}/` : sharedShopUrl(code);
}

/** What the store's address does now, in one sentence. */
export function addressText(code: string, primary: string | null, count: number): string {
  if (primary) {
    return `Вітрина живе на ${primary}: адреса shop.the-live.shop/${code} та інші домени ведуть туди.`;
  }
  if (count > 0) {
    return `Основного домену немає: вітрина живе на shop.the-live.shop/${code}, а домени відкривають її як є — так перевіряють домен до перемикання.`;
  }
  return `Вітрина живе на shop.the-live.shop/${code}. Власний домен — за бажанням клієнта.`;
}

/** The steps outside this page, in order — DNS and the certificate are not ours to make here. */
export const DOMAIN_STEPS: readonly string[] = [
  'Railway → сервіс shop → Settings → Networking → Custom Domain: додайте домен. Railway покаже CNAME-запис.',
  'Cloudflare → DNS домену: CNAME з тим іменем на ту адресу, хмарка сіра (DNS only), доки Railway не видасть сертифікат.',
  'Додайте домен тут і відкрийте його: має показатися вітрина магазину.',
  'Коли відкривається — «Зробити основним». Тоді shop.the-live.shop/<код> веде на нього, а пошуковики бачать його як головну адресу.',
];
