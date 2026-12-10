// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The ticks a shop that sells online sets for its website (track ПШ, ПШ4-А,
 * ПШ-Д15): «Новинка» and «Хіт» as badges on the card, «Рекомендуємо» as the
 * home page's block of the same name — one word on the till and the site. The
 * same three codes the storefront API lets out
 * (`SHOP_LABELS` in `src/pos/online-store/catalog-query.ts`); a café's dish
 * labels («Гостре»…) are not offered there and never reach a website.
 */
export const SITE_LABEL_CODES: readonly string[] = ['new', 'hit', 'recommended'];
