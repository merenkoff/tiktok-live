// Single source of truth for everything the site claims about the product:
// names, prices and per-feature status. Page copy, FAQ answers, JSON-LD and the
// generated llms.txt all read from here, so a feature flips from «у розробці»
// to «є» in one line.

export const SITE_URL = 'https://the-live.shop';
export const RELEASES_URL = 'https://github.com/merenkoff/tiktok-live/releases/latest';
// «LiveShop POS» in the Microsoft Store (Store ID 9N6R32NDZHTB). `cid` is the
// campaign Partner Center reports the visits under; the listing is Ukrainian.
export const MS_STORE_URL =
  'https://apps.microsoft.com/detail/9n6r32ndzhtb?cid=DevShareMTGPCS&hl=uk-UA&gl=UA';
// The owner's company site. Its Organization (https://technologies.llc/#organization) is the
// same legal entity as ORG below: the footer links it and the JSON-LD lists it in sameAs.
export const COMPANY_URL = 'https://technologies.llc/';

export const ORG = {
  name: 'ТОВ «Технології»',
  legalName: 'Товариство з обмеженою відповідальністю «Компанія Технології»', // as in the ЄДР extract
  alternateName: ['The Live Shop', 'LiveShop'],
  taxId: '46288273',
  url: SITE_URL,
  // GitHub stays first: AboutPage links the repository as sameAs[0].
  sameAs: ['https://github.com/merenkoff/tiktok-live', COMPANY_URL],
} as const;

export const PRODUCT = {
  pos: {
    name: 'The Live Shop POS',
    alternateName: 'LiveShop POS',
    url: `${SITE_URL}/pos`,
    operatingSystem: 'Windows, macOS, Linux',
    description:
      'Каса для магазину одягу, продуктового магазину, квіткової крамниці, кав\'ярні й ресторану — товари, штрихкоди, ваговий товар, склад, знижки, продаж під запис, QR-оплата, фіскалізація ПРРО через Checkbox або Cashalot і десктопний термінал з офлайн-режимом.',
  },
  live: {
    name: 'The Live Shop — TikTok LIVE',
    alternateName: 'LiveShop LIVE',
    url: `${SITE_URL}/live`,
    operatingSystem: 'Web',
    description:
      'Каса читає коментарі TikTok LIVE з кодом товару й розміром («A12 98»), тримає товар бронею на тому самому складі, що й у залі, ставить у чергу на розмір, показує все на пульті ефіру, а покупець отримує кошик — за посиланням, через «Мої резерви» чи бота в Telegram — і оформлює замовлення сам; ТТН Нової Пошти — з картки замовлення.',
  },
} as const;

export type PlanStatus = 'available' | 'coming';

export interface PosPlan {
  id: 'external-prro' | 'cashalot-prro' | 'own-prro';
  name: string;
  /** UAH per month, per store. */
  price: number;
  note: string;
  status: PlanStatus;
  /** How long the price is locked for whoever joins during the launch. */
  lock: string;
  /**
   * What the locked price stands for, in euros a month: the hryvnia figure is
   * today's equivalent, recalculated only on a substantial UAH/EUR move.
   */
  eurAnchor?: number;
}

/**
 * A paid extra on top of a plan. `month` is billed like the plans; `once` is a
 * single payment (decision Д6, 2026-10-25: «Борги» — 400 грн один раз).
 */
export interface PosAddon {
  id: 'tables' | 'debts' | 'pass' | 'store-group' | 'remote-kitchen';
  name: string;
  /** UAH — a month for `month`, the whole price for `once`. */
  price: number;
  period: 'month' | 'once';
  /** What the add-on gives, in one line: the card and the JSON-LD offer read it. */
  note: string;
  /** Who it is for, under the card. */
  forWhom: string;
  /**
   * Devices — tills, tablets or phones — the add-on adds to the plan's «до N
   * кас» while a store has it. The super admin's ledger counts the same number
   * (`ADDON_EXTRA_DEVICES` in src/pos/super-billing.ts; a test holds the two
   * together).
   */
  devices?: number;
}

/** «+150 грн/міс» or «400 грн один раз» — an add-on's price in a sentence. */
export function addonPriceText(addon: Pick<PosAddon, 'price' | 'period'>): string {
  return addon.period === 'once' ? `${addon.price} грн один раз` : `+${addon.price} грн/міс`;
}

/**
 * What «Роздача» adds to the plan's «до N кас»: four more tills, tablets or
 * waiters' phones (the owner's decision of 2026-12-01).
 */
const PASS_EXTRA_DEVICES = 4;

/**
 * The paid extras, ahead of `PRICING` so that its `detail` sentence names their
 * prices from here instead of typing them a second time. Tables are 150 грн a
 * month since 2026-10-25 (50 before — the owner's word that day); «Роздача»,
 * the waiters' dish runner, 100 грн a month since 2026-12-01, with four more
 * devices in the plan. «Мережа магазинів» (a month per store of a group) and
 * «Віддалена кухня» (a month per point; the kitchen of the pair pays nothing
 * for it) are the owner's decision Д24 of 2026-11-30, published with track
 * СК's launch (TechDocs/POS_STORE_GROUPS.md §8а). Each id is the module the
 * super admin's ledger prices (`pos_billing_addon_prices`, seeded by
 * migrations 127 and 150 — a test holds the two lists equal).
 */
const POS_ADDONS = [
  {
    id: 'tables',
    name: 'Столи й офіціанти (ресторан)',
    price: 150,
    period: 'month',
    note: 'План залу, рахунки столів, раунди на кухню, передчек і розділення рахунку.',
    forWhom: 'Для ресторану з офіціантами.',
  },
  {
    id: 'debts',
    name: 'Продаж під запис («Борги»)',
    price: 400,
    period: 'once',
    note: 'Борги покупців у журналі каси замість зошита: ліміт від власника, погашення частинами — будь-якою сумою — з фіскальним чеком.',
    forWhom: 'Для будь-якого магазину, де беруть «до зарплати».',
  },
  {
    id: 'pass',
    name: 'Роздача для офіціантів',
    price: 100,
    period: 'month',
    note: `Екран «Роздача»: офіціанти відмічають, які страви раунду вже винесли на стіл, а кухня бачить «Винесено 3 з 5». І ще до ${PASS_EXTRA_DEVICES} кас або планшетів понад тариф — для телефонів офіціантів.`,
    forWhom: 'Для ресторану з офіціантами — поверх «Столів».',
    devices: PASS_EXTRA_DEVICES,
  },
  {
    id: 'store-group',
    name: 'Мережа магазинів',
    price: 100,
    period: 'month',
    note: 'За кожен магазин групи — від двох магазинів одного власника: один пароль і перемикач магазинів, виторг усіх разом, меню з магазину в магазин, один PIN працівника на касах кількох магазинів і переміщення товару між ними.',
    forWhom: 'Для власника кількох магазинів чи закладів.',
  },
  {
    id: 'remote-kitchen',
    name: 'Віддалена кухня',
    price: 300,
    period: 'month',
    note: 'За точку — кав\'ярню чи кіоск, — що продає страви вашої окремої кухні (dark kitchen): точка питає кухню, коли буде страва, і продає її своїм чеком. Кухня отримує модуль у парі без доплати.',
    forWhom: 'Для власника точки й окремої кухні.',
  },
] satisfies PosAddon[];

/** One add-on by id — the copy that names an add-on's price reads it from here, never a typed figure. */
export function posAddon(id: PosAddon['id']): PosAddon {
  const addon = POS_ADDONS.find((a) => a.id === id);
  if (!addon) throw new Error(`No POS add-on «${id}»`);
  return addon;
}

/** «Столи й офіціанти» — a restaurant's tables, by the month. */
export const TABLES_ADDON = posAddon('tables');

/** «Борги» — sales «під запис» for any vertical, paid once (decision Д6). */
export const DEBTS_ADDON = posAddon('debts');

/** «Роздача» — the waiters' dish runner over «Столи», with more devices in the plan. */
export const PASS_ADDON = posAddon('pass');

/** «Мережа магазинів» — a month per store of an owner's group (decision Д24, track СК). */
export const STORE_GROUP_ADDON = posAddon('store-group');

/** «Віддалена кухня» — a month per point that sells a kitchen's dishes (decision Д24). */
export const REMOTE_KITCHEN_ADDON = posAddon('remote-kitchen');

/** The footnote behind the «*» on a locked price: what is actually fixed is its euro equivalent. */
export function priceLockNote(plan: PosPlan): string | null {
  if (!plan.eurAnchor) return null;
  return `* ${plan.price} грн — це ≈ ${plan.eurAnchor} € на місяць, і закріплюємо ми саме їх: гривнева сума перерахується, лише якщо курс гривні до євро суттєво зміниться.`;
}

/**
 * The two plan prices, UAH a month per store: the owner's decision of
 * 2026-10-25 raised them from 100 (≈ 2 €) and 200 to 200 (≈ 4 €) and 300.
 * Every sentence that prints them reads `PRICING`, so they are typed here once.
 */
const BASE_PLAN_PRICE = 200;
const OWN_PRRO_PLAN_PRICE = 300;

/**
 * POS pricing, decided 2026-09-23 and raised 2026-10-25 (`BASE_PLAN_PRICE`,
 * `OWN_PRRO_PLAN_PRICE`). Free during the launch, then a monthly fee per STORE
 * (up to `perStoreRegisters` registers) that depends on who does the
 * fiscalisation: an external ПРРО provider the store pays separately, or our
 * own ПРРО — which is not built yet (`FEATURES.ownPrro` says so), so its plan
 * is `coming` and its JSON-LD offer is a PreOrder. Tables are an add-on by the
 * month (150 грн since 2026-10-25); «Борги» (sales «під запис», any vertical)
 * one paid once — the owner's decision Д6 of 2026-10-25. Whoever joins now
 * keeps the price; nothing is prepaid.
 */
export const PRICING = {
  pos: {
    currency: 'UAH',
    launch: { price: 0, label: 'Безкоштовно на період запуску' },
    perStoreRegisters: 4,
    plans: [
      {
        id: 'external-prro',
        name: 'Каса + Checkbox',
        price: BASE_PLAN_PRICE,
        note: 'Фіскалізація через Checkbox; підписку Checkbox магазин оплачує окремо.',
        status: 'available',
        lock: 'назавжди для тих, хто підключився на період запуску',
        eurAnchor: 4,
      },
      {
        id: 'own-prro',
        name: 'Каса + власний ПРРО',
        price: OWN_PRRO_PLAN_PRICE,
        note: 'Фіскалізація вбудована — без окремої підписки на ПРРО. У розробці.',
        status: 'coming',
        lock: 'на 2 роки для тих, хто підключився на період запуску',
      },
      // The second external provider (ПРРО track CA): available since
      // 2026-11-03 — the owner's decision after a store ran it end to end in
      // test mode on a live register (TechDocs/prro/cashalot/POS_FISCAL_CASHALOT.md).
      // Third in the array on purpose: `PricingSection` and the articles read
      // `plans[0]`/`plans[1]` by index.
      {
        id: 'cashalot-prro',
        name: 'Каса + Cashalot',
        price: BASE_PLAN_PRICE,
        note: 'Фіскалізація через Cashalot; підписку Cashalot магазин оплачує окремо.',
        status: 'available',
        lock: 'назавжди для тих, хто підключився на період запуску',
        eurAnchor: 4,
      },
    ] satisfies PosPlan[],
    addons: POS_ADDONS,
    /**
     * The day a price here last changed: an article or a landing that prints
     * our prices says it was updated no earlier than this (`latestDay`).
     */
    changedAt: '2026-12-11',
    billing: 'Помісячно, без передплати за рік.',
    label: `Безкоштовно на період запуску, далі від ${BASE_PLAN_PRICE} грн/міс за магазин`,
    detail: `Зараз каса безкоштовна — на період запуску, без обмежень за кількістю продажів. Далі — ${BASE_PLAN_PRICE} грн/міс за магазин (до 4 кас) з фіскалізацією через Checkbox або Cashalot чи ${OWN_PRRO_PLAN_PRICE} грн/міс із власним ПРРО, коли він вийде; столи для ресторану — ще ${TABLES_ADDON.price} грн/міс, роздача для офіціантів — ще ${PASS_ADDON.price} грн/міс і з нею ще до ${PASS_EXTRA_DEVICES} кас або планшетів, кілька магазинів в одному кабінеті (тариф «${STORE_GROUP_ADDON.name}») — ще ${STORE_GROUP_ADDON.price} грн/міс за кожен магазин групи, віддалена кухня — ${REMOTE_KITCHEN_ADDON.price} грн/міс за точку, а продаж під запис (модуль «Борги») — ${addonPriceText(DEBTS_ADDON)}. Оплата помісячно, без передплати за рік, і ціна закріплюється за тими, хто підключився на період запуску.`,
  },
  live: {
    trialMonths: 6,
    price: 500,
    currency: 'UAH',
    label: '6 місяців безкоштовно, далі 500 грн/міс',
    detail:
      'Для перших користувачів: 6 місяців безкоштовно, далі 500 грн на місяць — і ця ціна закріплюється за вами, поки ви з нами. Усі нові функції LIVE-модуля входять у ваш тариф без доплат.',
  },
} as const;

/**
 * The only place a competitor's numbers live, with the date they were read
 * and where. Copy that compares prices must read from here so the claim and
 * its source never drift apart.
 */
export const COMPETITOR_FACTS = {
  checkbox: {
    name: 'Checkbox',
    source: 'https://checkbox.ua/blog/onovlennia-tarifiv-checkbox-ta-iak-zafiksuvati-potochnu-tsinu/',
    checkedAt: '2026-09-23',
    /** UAH per register per month before the change. */
    priceNow: 249,
    /** UAH per register per month from `priceFromDate`. */
    priceFrom: 348,
    priceFromDate: '2026-10-19',
    /** The old price can be kept only by prepaying before this date… */
    lockBy: '2026-10-18',
    /** …for at most this many months… */
    lockMaxMonths: 12,
    /** …and never past this date. */
    lockUntil: '2027-10-19',
    /**
     * The price as the tariff page shows it today (checkbox.ua/pricing/, read
     * on `checkedAt` here): 348 per register per month with VAT, no annual
     * price, the first 30 days free. Separate from the blog's dated facts above.
     */
    pricing: { source: 'https://checkbox.ua/pricing/', checkedAt: '2026-11-03', priceMonthly: 348, freeDays: 30 },
  },
  /**
   * Read from cashalot.ua/sale on `checkedAt`: the «КАСА» module is priced
   * «200 грн/місяць за умови оплати річної ліцензії — 2400 грн», «за
   * користування однією касою», and new clients get «перший місяць
   * безкоштовно». The page shows no monthly-only price.
   */
  cashalot: {
    name: 'Cashalot',
    source: 'https://cashalot.ua/sale',
    checkedAt: '2026-11-03',
    /** UAH per register per month, only with the annual licence paid. */
    priceMonthlyAnnual: 200,
    /** UAH per register per year. */
    priceYear: 2400,
    firstMonthFree: true,
  },
  /**
   * Read from kavapp.com on `checkedAt`, page by page — the tariff page's own
   * FAQ («Чим відрізняються тарифні плани?») is what says which plan carries
   * what, because the cards above it list every feature under every plan.
   * «Not mentioned» below means not mentioned on those pages, never «does not
   * exist»; the comparison article words it that way.
   */
  kavapp: {
    name: 'Kavapp',
    checkedAt: '2026-09-29',
    sources: {
      tariffs: 'https://kavapp.com/uk/tariffs',
      prro: 'https://kavapp.com/uk/prro',
      seller: 'https://kavapp.com/uk/seller',
      coffeeShop: 'https://kavapp.com/uk/for-whom/coffee-shop',
    },
    /** USD per outlet per month, exactly as the tariff page prints it. */
    plans: [
      { id: 'S', priceUsd: 3.85, note: 'без розрахунку собівартості позицій' },
      { id: 'M', priceUsd: 6.28, note: 'собівартість, облік закупівель, дисконтна система, конструктор акцій, заготівлі, месенджер' },
      { id: 'L', priceUsd: 9.48, note: 'конструктор позицій меню (параметри й модифікатори напоїв), централізована логістика, різні меню й ціни по точках, QR-меню' },
    ],
    /** The tariff page's own <title>: «від 154 грн/міс». */
    fromUah: 154,
    trialDays: 14,
    /** «ПРРО входить у всі тарифи Kavapp і не потребує додаткової оплати». */
    prroIncluded: true,
  },
  /**
   * monobank Expirenza — read on `checkedAt`, the service's own page first and
   * two press pieces for what the page does not say. Same rule as above:
   * «not mentioned» means not mentioned on those pages, never «does not
   * exist». Until 2026-09-30 the page printed no commission; on 2026-10-18 it
   * carries a tariff table («Які тарифи?») and a FAQ that names the POS
   * systems, recorded below exactly as printed. Figures in older press still
   * differ from each other and are still not ours to repeat. Re-read
   * 2026-10-31: the table, the POS list and the figures unchanged; the guest's
   * feedback recorded (`guestFeedback`).
   */
  expirenza: {
    name: 'monobank Expirenza',
    publishedAt: '2026-09-30',
    checkedAt: '2026-10-31',
    sources: {
      service: 'https://expz.monobank.ua/',
      /** mind.ua, 25.06.2024: guests do not need the monobank app, they scan a QR. */
      press: 'https://mind.ua/news/20272773-monobank-zapuskae-mobilnij-zastosunok-dlya-klientiv-kafe-bariv-i-restoraniv',
      /** kosht.media, 15.07.2024: the partnership with ChoiceQR. */
      partnership: 'https://kosht.media/choiceqr-ta-expirenza-vid-mono-ob-iednuiutsia-shcho-zminylos-dlia-kliientiv/',
    },
    /** A guest calling a waiter from the phone: not mentioned on the page or in its FAQ. */
    waiterCall: false,
    /**
     * A guest's feedback: «CRM і відгуки — … отримуйте чесні відгуки зразу
     * після оплати» and «миттєві push-сповіщення про кожну оплату та відгуки
     * гостей» in the business app (the service page, 2026-10-31).
     */
    guestFeedback: true,
    guestFeedbackNote: 'одразу після оплати; сповіщення в бізнес-застосунку',
    /** «3 800+ закладів по всій Україні» / «95 міст та містечок» — the service page's own figures. */
    establishments: 3800,
    cities: 95,
    /** What a guest does with the table's QR, as the service page lists it. */
    guestDoes: ['бачить цифрове меню', 'отримує рахунок в один дотик', 'платить', 'залишає чайові', 'залишає відгук', 'бронює стіл'],
    /** The page: «рахунки — з вашої POS-системи». */
    billFrom: 'з POS-системи закладу',
    /**
     * The tariff table: «Комісія за оплату — 1,3% за картками українських
     * емітентів та 2% за картками закордонних емітентів», «Щомісячне
     * обслуговування — Безкоштовно», «Оренда обладнання — Немає (QR-код) /
     * Безкоштовно (термінал)», «Чайові — 4%». The table does not say what the
     * 4 % of tips is taken for, so the article quotes the row as it stands.
     */
    commissionUaCardsPercent: 1.3,
    commissionForeignCardsPercent: 2,
    tipsRowPercent: 4,
    /** FAQ «З якими POS-системами працює Expirenza?» — the list as printed. */
    posIntegrations: ['Syrve', 'r-keeper', 'Poster', 'Servio', 'SmartTouch', 'LunchPOS', 'BarBoss', 'SkyService', 'Profit Solutions', 'Trio POS', 'TurboPos', 'Libro'],
    /** FAQ: «Наш улюблений кейс — підключення за 2 години». */
    connectHours: 2,
  },
  /**
   * ChoiceQR — read on `checkedAt`: the Ukrainian page (products and named
   * integrations), the English page for what only it lists (bill splitting,
   * delivery and pickup) and the tariff page. On 2026-09-30 the tariff page's
   * prices did not render for us; on 2026-10-18 they did, rendered in a
   * browser and read for each of its three billing periods — the page opens on
   * the 12-month one, so its first figures are NOT the monthly price. The
   * 14-day trial the first read recorded is no longer printed anywhere we
   * read; «Спробувати безкоштовно» and a free Basic tariff are. Re-read
   * 2026-10-31 (every billing period again, prices unchanged): the «Відгуки»
   * product page added as a source, and the «Онлайн-меню» card on the UA page
   * now names «склад, калорії, алергени» (`dishFacts`).
   */
  choiceqr: {
    name: 'ChoiceQR',
    publishedAt: '2026-09-30',
    checkedAt: '2026-10-31',
    sources: {
      ua: 'https://choiceqr.com/uk',
      en: 'https://choiceqr.com/',
      tariffs: 'https://choiceqr.com/uk/pricing/',
      /** «“Відгуки” від Choice для HoReCa» — the product's own page. */
      reviews: 'https://choiceqr.com/uk/products/vidguky/',
      /** kosht.media, 15.07.2024: ChoiceQR ↔ Expirenza. */
      partnership: 'https://kosht.media/choiceqr-ta-expirenza-vid-mono-ob-iednuiutsia-shcho-zminylos-dlia-kliientiv/',
    },
    /** A guest calling a waiter: not mentioned on the pages or the tariffs («Чайові офіціантам» is marked «незабаром»). */
    waiterCall: false,
    /**
     * «Відгуки» is a product of its own (`sources.reviews`, 2026-10-31): after
     * an order, a delivery «або відсканувавши QR у вбиральні, на столі чи
     * чеку» the guest rates the staff and the kitchen separately, the owner
     * gets it in a Telegram bot, and its FAQ says the system «пропонує
     * залишити позитивні в Google maps і Tripadvisor» — the positive ones. The
     * tariff page lists «Збір відгуків (інтеграція з Google Maps)» from Basic.
     */
    guestFeedback: true,
    guestFeedbackNote: 'окремий продукт «Відгуки», з тарифу Basic: оцінка персоналу й кухні окремо, сповіщення в Telegram',
    /** Quoted as printed in the product page's FAQ — the sentence our «Google for everyone» row answers. */
    reviewsGatingQuote: 'пропонує залишити позитивні в Google maps і Tripadvisor',
    /** «Онлайн-меню»: «детальні описи страв (склад, калорії, алергени)» — the UA page, 2026-10-31. */
    dishFacts: true,
    /**
     * Dish labels, read 2026-11-01 from a client's public menu page and the
     * menu client's own code (`menu_labels[].type`): «Гостре» and
     * «Середньо-гострий», «Вегетаріанська», «Веганське», «Не містить
     * глютену», «Рекомендовано», «Новинка», plus a place's own custom
     * labels with their own names. Wider than ours by the gluten-free one and
     * the custom ones — said as is.
     */
    dishLabels: true,
    dishLabelsNote:
      'гостре (двох ступенів), вегетаріанське, веганське, «не містить глютену», рекомендовано, новинка — і власні позначки закладу своїми словами',
    /** «25 000+ закладів вже з Choice» у «25+ країнах світу». */
    establishments: 25000,
    countries: 25,
    /** Products the Ukrainian page names (among others: delivery site, marketplaces, CRM, reservations, reviews). */
    products: ['Онлайн-меню', 'Замовлення до столу', 'Оплата по QR коду'],
    /**
     * «Одна локація» tariffs, UAH per month: billed monthly, for 6 months
     * (−10 %) and for 12 months (−20 %). Basic is free with «Мінімум 100
     * замовлень/місяць» and a commission on delivery and pickup orders.
     * `tableOrders` — «QR-замовлення до столу» is in the tariff (from
     * Standard); on Basic it is an add-on for `tableOrdersAddonUah`.
     */
    plans: [
      { id: 'Basic', monthlyUah: 0, sixMonthUah: 0, annualUah: 0, tableOrders: false },
      { id: 'Standard', monthlyUah: 1700, sixMonthUah: 1530, annualUah: 1360, tableOrders: true },
      { id: 'Smart', monthlyUah: 2750, sixMonthUah: 2475, annualUah: 2200, tableOrders: true },
      { id: 'Pro', monthlyUah: 4200, sixMonthUah: 3780, annualUah: 3360, tableOrders: true },
    ],
    /** «QR-замовлення до столу — 500 грн / місяць: самостійне замовлення та дозамовлення через QR-меню без участі офіціанта». */
    tableOrdersAddonUah: 500,
    /** «Налаштування функціоналу» — once, from Basic to Pro. */
    setupUah: [1500, 1500, 2500, 3000],
    /** «При оплаті на розрахунковий рахунок +20% ПДВ». */
    vatOnTransferPercent: 20,
    /** Cash-register programs the Ukrainian page names as integrations. */
    posIntegrations: ['Poster', 'Syrve', 'Servio', 'Profit', 'R-Keeper'],
  },
  /**
   * RestoApp by Binotel — read on `checkedAt`: the product's own page (its
   * functions, the one tariff, the setup steps), the card ТОВ «Бінотел» filled
   * in on the Дія.Бізнес IT-market (the only place the price is printed WITH
   * its unit — the landing shows a bare «999» under «Тариф за один заклад»)
   * and the staff app's App Store page. Same rule as above: «not mentioned»
   * means not mentioned on those pages, never «does not exist». Neither page
   * prints how long the free trial lasts («Спробувати безкоштовно», «Trial»),
   * so no length is recorded, whatever an ad says. Re-read 2026-10-31: the
   * price and the gift unchanged; «Виклик офіціанта в 1 клік» and
   * «Замовлення без офіціанта» sit in the landing's «Додаткові переваги»
   * slides, in the page's text though not on the first screen.
   */
  restoapp: {
    name: 'RestoApp',
    vendor: 'Binotel',
    publishedAt: '2026-10-15',
    checkedAt: '2026-10-31',
    sources: {
      site: 'https://restoapp.binotel.ua/',
      diia: 'https://business.diia.gov.ua/it-market/restoapp',
      staffApp: 'https://apps.apple.com/ua/app/restoapp-biz/id6743811951',
    },
    /** «999 грн\місяць за один заклад» — the Дія.Бізнес card. */
    priceUah: 999,
    /** «+3 місяці у подарунок (при підключенні першого)» — the landing. */
    giftMonths: 3,
    /** «Знижка -10% за промокодом Diia» — the Дія.Бізнес card. */
    diiaDiscountPercent: 10,
    /** The only cash-register program either page names. */
    posIntegrations: ['Poster POS'],
    /** «Виклик офіціанта в 1 клік — Ваша кнопка для виклику офіціанта прямо в меню. Один клік — і офіціант знає, який столик потребує уваги.» */
    waiterCall: true,
    /** «Відгуки гостей — Відгуки допоможуть тримати якість сервісу та страв на висоті. Підвищуйте рейтинг на Google та миттєво реагуйте на негатив.» */
    guestFeedback: true,
    guestFeedbackNote: 'з прицілом на рейтинг у Google',
  },
  /**
   * Poster QR — read on `checkedAt`. It is an add-on of the Poster POS
   * cash register rather than a service of its own, so the price that matters
   * is the tariff under it: the Ukrainian pricing page for cafés and
   * restaurants, read from its markup — its «Оплата за рік» switch only
   * toggles which of two prices is visible, and its comparison table marks
   * each row per tariff as included, «Доступно як додатковий модуль» or
   * absent. The English knowledge-base page is the only one that mentions
   * allergens. Same rule as above: «not mentioned» means not mentioned on
   * those pages, never «does not exist». Re-read 2026-10-31: the add-on's
   * price, the commissions and every Poster tariff unchanged (the pricing
   * page's hidden annual figures read from the markup again); the guest's
   * feedback recorded, and the marketplace page beside the add-on lists a
   * free app «QR-код на чек» («Додавайте посилання як QR-код прямо у чек»).
   */
  posterqr: {
    name: 'Poster QR',
    vendor: 'Poster',
    publishedAt: '2026-10-15',
    checkedAt: '2026-10-31',
    sources: {
      page: 'https://joinposter.com/ua/applications/poster-qr',
      pageEn: 'https://joinposter.com/en/applications/poster-qr',
      pricing: 'https://joinposter.com/ua/pricing',
      kb: 'https://knowledge-base.joinposter.com/en/what-is-poster-qr',
    },
    /** «За 280 грн/міс» — the add-on itself, on top of a Poster tariff. */
    priceUah: 280,
    /** «Комісія за послуги еквайрингу: 1,3% — від суми рахунка, 1,7% — від суми чайових». */
    billCommissionPercent: 1.3,
    tipsCommissionPercent: 1.7,
    /** A guest calling a waiter: not mentioned on either language page or the knowledge-base article. */
    waiterCall: false,
    /**
     * «Отримуйте відгуки після оплати замовлення й одразу реагуйте на негатив
     * … Оцінка обслуговування миттєво надходитиме в Telegram» (the UA page);
     * «Collect feedback right after payment» (the knowledge base).
     */
    guestFeedback: true,
    guestFeedbackNote: 'після оплати; оцінка приходить у Telegram',
    /** A free marketplace app beside the add-on: «QR-код на чек — Додавайте посилання як QR-код прямо у чек». */
    receiptQrApp: 'QR-код на чек',
    /** «15 днів безкоштовно» on the pricing page, «free for the first 15 days» on the English one. */
    trialDays: 15,
    /**
     * Poster POS tariffs for cafés and restaurants, UAH per month: billed
     * monthly, and per month when paid for a year. `qrAddon` — Poster QR can be
     * added (it is absent on Starter); `items` — «К-ть товарів та тех. карток».
     */
    posPlans: [
      { id: 'Starter', monthlyUah: 600, annualUah: 540, qrAddon: false, floorPlan: false, modifiers: false, items: 50 },
      { id: 'Mini', monthlyUah: 1200, annualUah: 1080, qrAddon: true, floorPlan: true, modifiers: false, items: 100 },
      { id: 'Business', monthlyUah: 1700, annualUah: 1530, qrAddon: true, floorPlan: true, modifiers: true, items: 300 },
      { id: 'Pro', monthlyUah: 2400, annualUah: 2160, qrAddon: true, floorPlan: true, modifiers: true, items: 1500 },
    ],
    /** «У кожен тариф уже включено одну касу»; «Додаткова каса — 760 ₴» (printed without a period). */
    extraRegisterUah: 760,
    /** «Ціна за одну касу з ПРРО — 200 ₴/міс», an add-on on every tariff. */
    prroUah: 200,
    /** Kitchen Kit, «за один кухонний екран», an add-on from Business. */
    kitchenScreenUah: 280,
    /** Poster Site, «Сайт для замовлень» — delivery and pickup. */
    siteUah: 760,
  },
  /**
   * Poster for several locations — read on `checkedAt` for track СК's prices
   * (TechDocs/POS_STORE_GROUPS.md §8а): the pricing page, the knowledge-base
   * article on paying for several locations and the franchise page. Its own
   * record, so the Poster QR article keeps the day ITS pages were read. The
   * tariffs are the same figures `posterqr.posPlans` holds, read again that
   * day. Not stated on these pages, so never claimed: on which tariff stock
   * transfers between locations come, and the size of the discount from the
   * fifth location.
   */
  posterchain: {
    name: 'Poster',
    checkedAt: '2026-12-10',
    sources: {
      pricing: 'https://joinposter.com/ua/pricing',
      locations: 'https://knowledge-base.joinposter.com/uk-ua/how-to-prepay-poster-if-you-have-several-locations',
      franchise: 'https://joinposter.com/ua/business/franchise',
    },
    /**
     * «Кожен додатковий заклад оплачується відповідно до вартості тарифу
     * акаунта» (pricing); «Додатковий заклад коштує так само як тариф вашого
     * акаунта», «В усіх закладах в одному акаунті буде однаковий тариф»
     * (knowledge base).
     */
    perLocationAtAccountTariff: true,
    /** «Починаючи з 5-го закладу діють знижки» — no figure printed. */
    discountFromLocation: 5,
    /**
     * Poster Connect, «Модуль для управління мережею закладів чи франшизою»:
     * «Спільне меню та база гостей — 200 ₴/міс за акаунт» (pricing); «Кожний
     * під’єднаний акаунт коштує 200 ₴/міс» (franchise) — the same figure on
     * both since 2026-12-10 (on 2026-11-30 they read as two different sums).
     */
    connectUah: 200,
    /** The tariffs, UAH a month: billed monthly, and a month when paid for a year; modifiers from Business. */
    posPlans: [
      { id: 'Starter', monthlyUah: 600, annualUah: 540, modifiers: false },
      { id: 'Mini', monthlyUah: 1200, annualUah: 1080, modifiers: false },
      { id: 'Business', monthlyUah: 1700, annualUah: 1530, modifiers: true },
      { id: 'Pro', monthlyUah: 2400, annualUah: 2160, modifiers: true },
    ],
    /** «Ціна за одну касу з ПРРО — 200 ₴/міс». */
    prroUah: 200,
  },
  /**
   * Торгсофт — read on `checkedAt`: the home page (its feature list, where
   * «Реалізація товару в борг» stands), its page for grocery shops, the
   * licence and option price lists, the pages of the scales, ПРРО and mobile
   * app options, and three of its own articles on customer debts — the one
   * that says which licences carry the debt mode at all («Торгсофт-Старт:
   * режим продажу в борг відсутній»), the guide to it and the one on
   * fiscalising a debt through ПРРО. A Windows program bought per workplace;
   * scales, ПРРО and reminders are options, most of them paid yearly per
   * device. Same rule as above: «not mentioned» means not mentioned on those
   * pages, never «does not exist». Торгсофт-Онлайн, the subscription edition,
   * prints two different starting prices on two of its pages, so none is
   * recorded.
   */
  torgsoft: {
    name: 'Торгсофт',
    publishedAt: '2026-10-23',
    checkedAt: '2026-10-25',
    sources: {
      home: 'https://torgsoft.ua/',
      grocery: 'https://torgsoft.ua/soft/grocery/',
      licenses: 'https://torgsoft.ua/price/licenses/',
      options: 'https://torgsoft.ua/price/options/',
      scales: 'https://torgsoft.ua/options/scales/',
      prro: 'https://torgsoft.ua/options/prro/',
      app: 'https://torgsoft.ua/options/app/',
      debts: 'https://torgsoft.ua/articles/guide/customer-debts/',
      debtors: 'https://torgsoft.ua/support/crm-marketing/debtors-control/',
      debtFiscalization: 'https://torgsoft.ua/support/ppo/debt-fiscalization/',
    },
    /** «Програма Торгсофт встановлюється на комп'ютер з Windows». */
    platform: 'Windows',
    /**
     * One workplace, UAH: «Безстрокова» (paid once) and «Оренда на 1 рік».
     * `debts` — the licence carries the debt mode for «VIP-клієнти»; the
     * debtors article: «Торгсофт-Старт: режим продажу в борг відсутній»,
     * «Торгсофт-Ультра та Термінальна: функціонал роботи з VIP-клієнтами,
     * кредитними лімітами та розшифровкою заборгованості включено». The
     * terminal edition's price includes «+ 3 клієнтських підключення».
     */
    licences: [
      { id: 'Старт', perpetualUah: 8850, yearUah: 4780, debts: false },
      { id: 'Ультра', perpetualUah: 17990, yearUah: 9720, debts: true },
      { id: 'Термінал', perpetualUah: 41000, yearUah: 22140, debts: true },
    ],
    /** «Програмний РРО», UAH a year, bought «на кожне робоче місце (касу), де відбувається фіскалізація». */
    prroYearUah: 3990,
    /** «Торгсофт не працює зі сторонніми ПРРО». */
    thirdPartyPrro: false,
    /** «Інтеграція з вагами на касі», UAH a year, bought «на кожен комп’ютер або пристрій». */
    tillScalesYearUah: 3790,
    /** The scales page's «Сумісне обладнання», every make in its order (the Ukrainian ones first). */
    scaleBrands: ['Промприлад', 'AXIS', 'Дніпровес', 'ІКС-Маркет', 'VAGAR', 'BTHE', 'CAS', 'Digi', 'Datalogic', 'Aclas', 'Mettler Toledo', 'Dibal', 'Штрих-принт'],
    /** «Фасування та маркування вагового товару» («з вагами з чекодруком і друком власних штрихкодів»), UAH a year per device. */
    labelScalesYearUah: 3870,
    /** «Масові розсилки клієнтам» — what sends the debt reminders by SMS, Viber and e-mail; UAH a year per workplace of Ультра. */
    mailingsYearUah: 3990,
    /** «Мобільний додаток Торгсофт», UAH per device, no period printed; it works with the base through the shop's server over the internet. */
    mobileAppUah: 4590,
    /** «Торгсофт-Гібрид: продажі без інтернету для віддаленого сервера», UAH per client connection. */
    hybridUah: 2480,
    /** «Демоверсія на 30 днів». */
    demoDays: 30,
    /**
     * The «Програма для квіткового магазину» page, read on its own
     * `checkedAt` (the licence and option facts above keep theirs). It
     * describes flowers as goods: «облік штучного товару з маркуванням
     * штрихкодом та без нього, товару в рулонах, вагового товару, продаж
     * комплектів та розукомплектацію». Assembling a bouquet at the till with
     * the price counted stem by stem is not described there — «not
     * mentioned», never «cannot».
     */
    flowers: {
      source: 'https://torgsoft.ua/soft/kvitkovyj-magazyn/',
      checkedAt: '2026-10-25',
      h1: 'Програма для квіткового магазину',
      goodsModel: 'облік штучного товару з маркуванням штрихкодом та без нього, товару в рулонах, вагового товару, продаж комплектів та розукомплектацію',
      stemAssemblyMentioned: false,
    },
    /**
     * The «Програма для магазину одягу та аксесуарів» page, read in the
     * browser on its own `checkedAt` (the licence and option facts above keep
     * theirs). Goods are kept «за моделями та розмірами: можна вводити одну
     * ціну на весь розмірний ряд або різну ціну на кожен розмір», with
     * articles, colours, seasons, collections, brands, manufacturers and
     * gender; a label can show «повний розмірний ряд моделі», the missing
     * sizes crossed out; a whole size run is received at once. A return is
     * made by scanning the receipt. Not mentioned on that page: an exchange,
     * work without the internet, the ПРРО (an option priced above) — «not
     * mentioned», never «cannot».
     */
    clothing: {
      source: 'https://torgsoft.ua/soft/magazyn-odjagu/',
      checkedAt: '2026-10-26',
      h1: 'Програма для магазину одягу та аксесуарів',
      attributes: ['модель', 'розмір', 'артикул', 'колір', 'сезон', 'колекція', 'бренд', 'виробник', 'стать'],
      /** «одну ціну на весь розмірний ряд або різну ціну на кожен розмір». */
      pricePerSizeRunOrSize: true,
      /** «На етикетці можна зобразити повний розмірний ряд моделі. Відсутні розміри викреслюються». */
      sizeRunOnLabel: true,
      /** «оприбуткувати можна одразу всю ростовку», or load the supplier's invoice electronically. */
      receiveWholeSizeRun: true,
      /** «Кожен артикул отримує унікальний штрихкод»; «Готові цінники зі штрихкодами друкуються на принтері етикеток». */
      ownBarcodes: true,
      /** «Інвентаризація проводиться скануванням штрихкодів». */
      stocktakeByScanner: true,
      /** «Продавець сканує чек, товар автоматично повертається на склад … друкується чек повернення». */
      returnsByReceiptScan: true,
      exchangeMentioned: false,
      /** Discount cards (накопичувальні, фіксовані, разові), gift certificates and coupons, SMS and e-mail mailings, bonuses on the card. */
      loyalty: ['дисконтні картки', 'подарункові сертифікати', 'купони', 'SMS- і e-mail-розсилки', 'бонуси'],
      /** «Автоматизований облік товару у мережі магазинів одягу» — through the terminal licence and a server. */
      networkViaTerminalLicence: true,
      onlineShopIntegration: true,
      offlineMentioned: false,
      prroNamedOnPage: false,
      faqCount: 0,
    },
  },
  /**
   * Posbox by Checkbox — read on `checkedAt`: its site (the home page, the
   * tariffs, the page for grocery shops and minimarkets) and its public
   * knowledge base, all 159 of whose Ukrainian pages were searched for
   * debts and for work without the internet; neither is mentioned. The
   * tariff page prices extras through a calculator whose rules come from the
   * page's own script (500 goods in the price, +18 ₴ for each thousand begun
   * above that). The same script carries a second price set the page did not
   * show on `checkedAt` (Business 798 ₴, Pro 1 200 ₴, with a promotional price
   * for Checkbox clients until 31.12.2026): re-read the tariffs before
   * relying on the figures below. Same rule as above: «not mentioned» means
   * not mentioned on those pages, never «does not exist».
   */
  posbox: {
    name: 'Posbox',
    vendor: 'Checkbox',
    publishedAt: '2026-10-23',
    checkedAt: '2026-10-25',
    sources: {
      site: 'https://posbox.ai/',
      prices: 'https://posbox.ai/prices/',
      grocery: 'https://posbox.ai/markets/',
      weighed: 'https://wiki.posbox.ai/uk/goods/by_weight',
      scales: 'https://wiki.posbox.ai/uk/devices/scale_list',
      fiscalDown: 'https://wiki.posbox.ai/uk/selling/fiscalization_is_temporarily_unavailable',
      excise: 'https://wiki.posbox.ai/uk/selling/excise_tax',
      /** Checkbox's own post: «каса вже включена у вартість рішення». */
      blog: 'https://checkbox.ua/blog/posbox-zruchna-alternatyva-1c-ta-bas/',
    },
    /**
     * UAH a month, each «(Місяць безкоштовно)»; one outlet and one register are
     * in the price, with the Checkbox ПРРО. `stock` — «Складський облік»
     * (receiving, stocktake, write-off) is in the tariff; Start, «Тільки для
     * клієнтів Checkbox», carries «Товари — до 500 найменувань» and no stock.
     */
    plans: [
      { id: 'Start', monthlyUah: 348, stock: false },
      { id: 'Business', monthlyUah: 549, stock: true },
      { id: 'Pro', monthlyUah: 849, stock: true },
    ],
    /** Start: «Товари — до 500 найменувань». */
    startGoodsLimit: 500,
    /** The calculator of Business and Pro: goods in the price, then a step and its price a month. */
    goodsIncluded: 500,
    goodsStep: 1000,
    goodsStepUah: 18,
    /** «Додаткова каса (+249₴)», «Торгові точки (+519₴)». */
    extraRegisterUah: 249,
    extraOutletUah: 519,
    /** «Фіскалізація з ПРРО Checkbox уже включена». */
    prroIncluded: true,
    /** The grocery page: «Усе в хмарі: працює всюди, де є інтернет». */
    cloud: true,
    /** Scales «через протокол METTLER TOLEDO», connected through their POSPort program. */
    scaleBrands: ['CAS', 'Acom', 'Mettler Toledo', 'Vagar', 'Дніпровес', 'Промприлад'],
    /** Weight barcodes «у якому вже закодована кількість товару», prefixes as printed. */
    weightBarcodePrefixes: ['20', '21', '22', '23'],
  },
  /**
   * Poster for shops — read on `checkedAt`: the retail tariff page («Тарифи
   * Poster для магазинів»), read from its markup the same way as the café one
   * above (every row of its comparison table is ticked, marked «Доступно як
   * додатковий модуль» or empty, per tariff), and the «Poster для магазину»
   * page. That page prints «Ціна за одну касу з ПРРО — 5 ₴/міс» from a price
   * element without its Ukrainian figure; the tariff page's 200 ₴ is the one
   * recorded. Neither page mentions selling on credit or weight barcodes from
   * label scales. All three pages were read again on 2026-10-25 for the
   * florist comparison article (every figure below unchanged); the tariff
   * page's comparison table is also where `loyaltyFrom`, `siteFrom` and
   * `deliveryManagementFrom` come from.
   */
  posterretail: {
    name: 'Poster',
    publishedAt: '2026-10-23',
    checkedAt: '2026-10-25',
    sources: {
      pricing: 'https://joinposter.com/ua/pricing-retail',
      shop: 'https://joinposter.com/ua/business/shop',
    },
    /**
     * UAH a month, billed monthly and per month when paid for a year; `items` —
     * «Кількість товарів»; `stocktake` — «Інвентаризації» is ticked (from Mini).
     */
    plans: [
      { id: 'Starter', monthlyUah: 600, annualUah: 540, items: 500, stocktake: false },
      { id: 'Mini', monthlyUah: 1200, annualUah: 1080, items: 1000, stocktake: true },
      { id: 'Business', monthlyUah: 1700, annualUah: 1530, items: 3000, stocktake: true },
      { id: 'Pro', monthlyUah: 2400, annualUah: 2160, items: 15000, stocktake: true },
    ],
    /** «Ціна за одну касу з ПРРО — 200 ₴/міс», an add-on on every tariff. */
    prroUah: 200,
    /** «Додаткова каса — 760 ₴» (printed without a period); offered from `extraRegisterFrom`, Starter's cell is empty. */
    extraRegisterUah: 760,
    extraRegisterFrom: 'Mini',
    trialDays: 15,
    /** The FAQ «Чи можна підключити ваги до Poster?». */
    recommendedScale: 'ВІС Промприлад BTA-60/15-5D-AC',
    /** «Робота в офлайні» is ticked in every tariff of the comparison table. */
    offlineAllPlans: true,
    /** «Програми лояльності» and «Сайт для онлайн-замовлень» are in Mini's «плюс» list; «Управління доставкою» in Business's. */
    loyaltyFrom: 'Mini',
    siteFrom: 'Mini',
    deliveryManagementFrom: 'Business',
    /**
     * The «Програма для квіткового магазину» page, read on its own
     * `checkedAt` (the tariff facts above keep theirs). «від 1 080 ₴ на
     * місяць» is Mini paid for a year, the same figure as `plans`; its ПРРО
     * price comes from the element without a figure (see above), so
     * `prroUah` stands. Not mentioned on that page: assembling a bouquet from
     * stems at the till, writing off wilted flowers — «not mentioned» ≠
     * «does not exist».
     */
    flowers: {
      source: 'https://joinposter.com/ua/business/shop/kvitkovyi-magazyn',
      checkedAt: '2026-10-25',
      h1: 'Програма для квіткового магазину',
      fromUahPrinted: 1080,
      /** «Замовлення на різні дати — і жодне не загубиться», tagged with where the order came from (Instagram, site, phone). */
      preordersScreen: true,
      /** The page's FAQ: the online till takes sales without the internet and syncs afterwards. */
      offlineSales: true,
      aiAssistant: 'Postie',
      deliveryPartners: ['Glovo', 'Uklon Delivery', 'Dots'],
      /** The FAQ «Як враховувати упаковку для квітів?»: as a separate item. */
      packagingAsItem: true,
      stemAssemblyMentioned: false,
      wiltedWriteoffMentioned: false,
      faqCount: 8,
      /** The FAQ «Чи підходить Poster як CRM для магазину квітів?»: customer cards, purchase history and bonuses, so yes. */
      crmFaq: true,
      /** Bonuses and discounts for regular customers, in the features section. */
      loyaltyMentioned: true,
      /** «Приєднатися до 27 000+ закладів, які вже працюють з Poster» — the page's own figure. */
      establishmentsPrinted: 27000,
    },
  },
  /**
   * Skynum — the «Автоматизація магазину квітів» page and, for the florist
   * comparison article, the tariff page, both read on `checkedAt`. The flower
   * page prints no prices and names no ПРРО provider; what it does describe
   * is the one thing the generic tills' flower pages leave out — assembling a
   * bouquet at the register with the price updating per flower. The tariff
   * page prints every price in EURO a month, as the value of a read-only
   * input beside «€ / місяць» (its FAQ: «Вартість вказана в євро, списання
   * відбувається за актуальним курсом платіжної системи»), so `tariffs`
   * records euros and nothing on the site converts them to hryvnia. «Not
   * mentioned» below means not mentioned on those pages, never «does not
   * exist».
   */
  skynum: {
    name: 'Skynum',
    publishedAt: '2026-10-25',
    checkedAt: '2026-10-25',
    sources: {
      flowers: 'https://skynum.ua/programs/flowers-store-automation',
      tariffs: 'https://skynum.ua/tariffs',
    },
    h1: 'Автоматизація магазину квітів',
    /** No figure anywhere on the flower page; the prices are on `sources.tariffs`, in euros — `tariffs` below. */
    pricesPrinted: false,
    /** «Безкоштовна версія» / «Безкоштовний тариф» — the flower page's own words, no term or limits stated; the tariff page has no free tariff, only `tariffs.trialDays` on each paid one. */
    freeTier: true,
    /** The cashier builds a bouquet from different flowers and the price updates as each is added. */
    bouquetAssemblyAtRegister: true,
    sets: true,
    readyBouquetBarcodes: true,
    packagingInCost: true,
    /** Flowers that lost their look are written off through an inventory count. */
    wiltedWriteoffViaStocktake: true,
    loyaltyCards: true,
    onlineShopBuilder: true,
    offline: true,
    prroNamedOnPage: false,
    preordersMentioned: false,
    /**
     * The tariff page as the browser shows it with every counter at one: a
     * card's price is its base with one user, one «Скайнум.Каса» and one
     * integration, and each further one adds its own price (checked by
     * clicking «+»: Прогрес 37 → 52 with a second till → 59 with a second
     * user). `till` — «Скайнум.Каса», «окремий застосунок для роздрібних
     * продажів», is crossed out on Старт, so the register that assembles a
     * bouquet starts at Прогрес; `prro` — «Інтеграція з ПРРО» is listed from
     * Прогрес too, with «Інтернет-вітрина», «SMS-розсилки та сповіщення»,
     * «Інтеграція з Instagram» and «Програма лояльності». Enterprise:
     * «Вартість визначається індивідуально та суттєво перевищує стандартні
     * тарифи».
     */
    tariffs: {
      checkedAt: '2026-10-25',
      currency: 'EUR',
      /** «30 днів безкоштовно» under every paid card. */
      trialDays: 30,
      start: { id: 'Старт', monthlyEur: 20, till: false, prro: false, users: 1, warehouses: 1 },
      progress: {
        id: 'Прогрес',
        monthlyEur: 37,
        till: true,
        prro: true,
        extraUserEur: 7,
        extraTillEur: 15,
        extraIntegrationEur: 7,
        maxUsers: 25,
        maxTills: 10,
        maxIntegrations: 5,
      },
      company: { id: 'Компанія', monthlyEur: 80, till: true, prro: true, extraUserEur: 9, extraTillEur: 20, extraIntegrationEur: 9, extraBranchEur: 20 },
      enterpriseIndividual: true,
    },
    /**
     * The «Автоматизація магазину одягу» page, read in the browser on its own
     * `checkedAt`. No price on it either («Безкоштовний тариф» — the free
     * version, no term or limits stated); goods are kept «за розміром,
     * брендом, колекцією, кольором» as «модифікації» of one card, so the
     * seller sees «розмірну сітку, кольорову гаму та наявність»; «Зразки
     * цінників і штрих-кодів для маркування одягу»; discounts and markdowns
     * of old collections, «накопичувальна система бонусів», the online-shop
     * builder, several shops and warehouses in one account. Not mentioned on
     * that page: returns or an exchange, the ПРРО, a mobile app — «not
     * mentioned», never «cannot».
     */
    clothing: {
      source: 'https://skynum.ua/programs/clothing-store-automation',
      checkedAt: '2026-10-26',
      h1: 'Автоматизація магазину одягу',
      pricesPrinted: false,
      freeTier: true,
      /** «Річ певної моделі може бути в різних модифікаціях - розмірі або кольорі»; «розмірну сітку, кольорову гаму та наявність одягу». */
      variantsAsModifications: true,
      attributes: ['розмір', 'бренд', 'колекція', 'колір', 'сезон', 'модель'],
      priceTagSamples: true,
      /** «уцінку старих колекцій» among the promotions. */
      markdownsMentioned: true,
      bonuses: true,
      onlineShopBuilder: true,
      /** «каса працює в офлайн-режимі» — on the page, when the connection is slow. */
      offline: true,
      returnsMentioned: false,
      exchangeMentioned: false,
      prroNamedOnPage: false,
      faqCount: 0,
    },
  },
  /**
   * Flora24 — read on `checkedAt`: its one page, flora24.online (the «Ціни»
   * link is an anchor on the same page; there is no separate tariff page).
   * The page's own <title> calls it «CRM для флористів». Prices are in
   * hryvnia a month, as printed: «₴1200 /місяць» for one shop, «від ₴2050
   * /місяць» for two to five, a network «Індивідуально». Not mentioned
   * anywhere on the page: work without the internet (the desktop app «працює
   * без браузера», which is not the same thing), assembling a bouquet from
   * stems at the till with the price counted («Формуйте букети у програмі»
   * is said of the online showcase), barcodes. «Not mentioned» means not
   * mentioned on that page, never «does not exist».
   */
  flora24: {
    name: 'Flora24',
    publishedAt: '2026-10-25',
    checkedAt: '2026-10-25',
    sources: {
      site: 'https://flora24.online/',
      pricing: 'https://flora24.online/#pricing',
    },
    h1: 'Керуйте квітковим бізнесом легко та ефективно',
    /** The page's <title>: «Flora24 - Автоматизація квіткового бізнесу | CRM для флористів». */
    titleSaysCrm: true,
    /** UAH a month, as printed; `fromPrinted` — the card says «від». */
    plans: [
      { id: 'Базовий', monthlyUah: 1200, fromPrinted: false, forWhom: 'Для одного магазину' },
      { id: 'Професійний', monthlyUah: 2050, fromPrinted: true, forWhom: 'Від двох до п\'яти магазинів' },
    ],
    /** «Ентерпрайз — для Мережі магазинів — Індивідуально». */
    enterpriseIndividual: true,
    /** What the Базовий card lists, in its order. */
    basicIncludes: [
      'Необмежена кількість товарів',
      'Уся аналітика',
      'Telegram підтримка',
      'Необмежена кількість користувачів',
      'Інтеграції з ПРРО Checkbox, Платіжними системами і сервісом Uklon Delivery',
    ],
    /** «Почати 30-денний тест». */
    trialDays: 30,
    /** «Фіскалізація — Інтеграція з ПРРО Checkbox та Вчасно.Каса»; whether a ПРРО subscription is inside the plan price, the page does not say. */
    fiscalProviders: ['Checkbox', 'Вчасно.Каса'],
    deliveryPartners: ['Uklon Delivery'],
    paymentSystems: ['LiqPay', 'Plata by mono', 'WayForPay', 'Hutko', 'PayPal', 'Stripe'],
    /** «Календар замовлень — відстежуйте, плануйте і контролюйте усі замовлення та бронювання в одному місці». */
    orderCalendar: true,
    /** «Онлайн вітрина — додавайте товари, налаштовуйте ціну й вигляд вітрини — приймайте оплату онлайн». */
    onlineShowcase: true,
    /** «Штучний інтелект NEW — автоматичне розпізнавання композицій за фото, генерація назв та описів букетів за допомогою AI». */
    aiPhotoRecognition: true,
    /** «SMS розсилки — акції, масові розсилки та автоматизована комунікація». */
    sms: true,
    /** Analytics: «Топ продажів та Топ Списання», «Звіти по залишках та рух товару»; the quick-start service teaches «уцінку й списання». */
    writeoffReport: 'Топ Списання',
    /** A loyalty programme is named only inside the paid quick-start service («допоможемо створити та використовувати програму лояльності»). */
    loyaltyMentioned: true,
    /** Web, iPhone/iPad/Android apps, desktop apps for macOS, Windows and Linux («працює без браузера»). */
    platforms: ['браузер', 'iPhone, iPad і Android', 'macOS, Windows і Linux'],
    /** Paid one-off services, UAH: «Швидкий старт із менеджером Flora24», «Підключення та налаштування ПРРО у Flora24» (a Checkbox account «під ключ») and the two together. */
    services: { quickStartUah: 2500, prroSetupUah: 1700, bundleUah: 3400 },
    offlineMentioned: false,
    stemAssemblyMentioned: false,
    barcodesMentioned: false,
    preordersMentioned: true,
  },
  /**
   * ARM20 (АРМ «Роздрібна торгівля») — read in the browser on `checkedAt`:
   * the «Програма для магазину одягу» page and the tariff page in both of
   * its modes («Оренда» and «Купівля», `?term=lifetime`). A Windows program
   * with an Android till and a SaaS cabinet; every tariff says «ПРРО
   * безкоштовно» and names no provider. The clothing page describes size
   * grids per product group, photos, colours, seasons, brands and
   * collections, price tags and labels, returns and «офлайн-робота
   * Windows-каси» — while the tariff table marks «Робота каси без
   * інтернету» as absent on Старт. Not mentioned on those pages: an exchange,
   * a markdown with the old price kept — «not mentioned», never «cannot».
   */
  arm20: {
    name: 'ARM20',
    publishedAt: '2026-10-26',
    checkedAt: '2026-10-26',
    sources: {
      clothing: 'https://arm20.com/for-clothing-store/',
      tariffs: 'https://arm20.com/tariffs/',
      tariffsLifetime: 'https://arm20.com/tariffs/?term=lifetime',
    },
    h1: 'Програма для магазину одягу: розмірна сітка, каса, склад і ПРРО',
    /** «Windows-робочому місці, Android-пристрої або в браузері через SaaS»; the tariff page also links an App Store till. */
    platforms: ['Windows', 'Android', 'браузер (SaaS)', 'iPhone, iPad і MacBook'],
    /**
     * UAH: rent a month and a year («Оренда на рік»), and a one-off purchase
     * («Купівля»). `tills` — «Касові місця»; `offlineTill` — «Робота каси без
     * зв'язку з Internet»; `fiscalHardware` — «Підтримка фіскальної техніки».
     */
    plans: [
      { id: 'Старт', monthlyUah: 450, yearUah: 1800, lifetimeUah: 2400, tills: '1', offlineTill: false, fiscalHardware: false, giftCertificates: false, onlineShop: false },
      { id: 'Магазин', monthlyUah: 750, yearUah: 7200, lifetimeUah: 10900, tills: '1–2', offlineTill: true, fiscalHardware: true, giftCertificates: true, onlineShop: true },
      { id: 'Маркет', monthlyUah: 1900, yearUah: 9500, lifetimeUah: 15900, tills: 'без обмежень', offlineTill: true, fiscalHardware: true, giftCertificates: true, onlineShop: true },
    ],
    /** «ПРРО безкоштовно» under every tariff; «Програмне РРО (ПРРО) — Безкоштовно» in the comparison table. No provider named. */
    prroFree: true,
    prroProviderNamed: false,
    /** «Безкоштовний старт включає робочу версію програми, тариф «Магазин» і хмарне зберігання бази даних» — no term printed. */
    freeStartTariff: 'Магазин',
    /** «Створюйте сітки для футболок, штанів, взуття або інших груп товарів»; «розміри, кольори, фото, характеристики і штрихкоди». */
    sizeGrids: true,
    attributes: ['розмір', 'колір', 'фото', 'сезон', 'бренд', 'колекція'],
    /** «друкуйте цінники й етикетки, проводьте переоцінку, акції та маркування товару без заводського штрихкоду». */
    priceTagsAndLabels: true,
    repricingMentioned: true,
    returnsMentioned: true,
    exchangeMentioned: false,
    oldPriceOnTagMentioned: false,
    /** «знижки, дисконтні картки»; a loyalty programme is not named on the clothing page («Android модуль лояльності» is a tariff row). */
    discountCards: true,
    /** «Питання про програму для магазину одягу» — eight questions. */
    faqCount: 8,
  },
} as const;

export type FeatureStatus = 'available' | 'coming';

export interface Feature {
  status: FeatureStatus;
  label: string;
}

export const FEATURES = {
  fiscalOnlineCheckbox: { status: 'available', label: 'Фіскалізація ПРРО через Checkbox: зміни, Z-звіт, фіскальний чек' },
  fiscalReceiptPrint: { status: 'available', label: 'Фіскальний чек із QR-кодом на чековому принтері' },
  fiscalOffline: { status: 'available', label: 'Офлайн-фіскальні чеки з резерву кодів і подальшою відправкою в ДПС' },
  fiscalOnlineCashalot: { status: 'available', label: 'Фіскалізація ПРРО через Cashalot: зміни, Z-звіт, фіскальний чек' },
  tillHandover: { status: 'available', label: 'Передача каси на інший комп\'ютер без закриття зміни' },
  cashRounding: {
    status: 'available',
    label: 'Заокруглення готівки до 10 або 50 копійок за постановою НБУ № 25: рядки «Заокруглення» і «До сплати» в чеку, картка — до копійки',
  },
  offlineDesktop: { status: 'available', label: 'Десктопна каса, що продає без інтернету' },
  stocktakeOffline: { status: 'available', label: 'Інвентаризація на касі сканером, навіть офлайн' },
  qrPayment: { status: 'available', label: 'QR-оплата на касі з автоматичним підтвердженням' },
  customersDiscounts: {
    status: 'available',
    label: 'Довідник покупців із персональною знижкою, що підставляється в чек, і знижки на чек чи окремий товар — без стороннього CRM',
  },
  gtinLookup: { status: 'available', label: 'Розпізнавання товару по штрихкоду через GTIN-довідники' },
  clothingVariants: { status: 'available', label: 'Облік одягу за розміром і кольором на рівні варіантів' },
  // The clothing track's features that the landing did not name until the
  // SEO/AEO pass of 2026-10-26 (TechDocs/CLOTHING_SEO_AEO.md) — each records
  // code that ships: TechDocs/POS_CLOTHING.md C1-B/S1/C1d, D2/D3, R1/R2/R4,
  // L4/L2a, R3.
  clothingSizeMatrix: {
    status: 'available',
    label:
      'Матриця «кольори × розміри» у картці товару й на приході; дитячі розміри зростом і віком із підказкою під кожним, пошук розміру дитини на касі',
  },
  markdowns: {
    status: 'available',
    label: 'Масова уцінка за міткою з датою завершення й поверненням цін; стара ціна на плитці, у виборі розміру й на цінику',
  },
  returnsExchange: {
    status: 'available',
    label:
      'Повернення з причиною («Брак» списує товар), тим самим способом, яким платили, з актом понад 100 ₴; обмін — два фіскальні чеки за одну операцію',
  },
  priceTagsLabels: {
    status: 'available',
    label: 'Цінники на чековій стрічці й на наліпках будь-якого розміру з поворотом; з приходу — лише на те, що приїхало',
  },
  receiptSearch: {
    status: 'available',
    label: 'Пошук чека за номером, телефоном покупця, назвою товару чи штрихкодом — на касі й без інтернету',
  },
  floristBench: { status: 'available', label: 'Стіл флориста: «Зібрати букет» зі стебел із підрахунком ціни й роботи' },
  floristShowcase: { status: 'available', label: 'Букет на вітрину з власним цінником і списанням стебел' },
  floristPreorders: { status: 'available', label: 'Передзамовлення букетів з датою видачі, адресою й листівкою' },
  floristAnalytics: { status: 'available', label: 'Аналітика флориста: списання, частка букетів, реалізована націнка' },
  cafeModifiers: { status: 'available', label: 'Модифікатори: розмір, молоко, сироп, соус — ціна рахується сама, доплата може залежати від розміру' },
  cafeTechCards: { status: 'available', label: 'Техкарти з фудкостом, рецепт у рецепті' },
  cafeKitchenBoard: { status: 'available', label: 'Дошка кухні та бару: «Готово» → «Видано», стоп-лист на день' },
  cafeKitchenTicket: { status: 'available', label: 'Кухонний тікет на принтер станції (десктоп-каса)' },
  cafeMenuMatrix: { status: 'available', label: 'Матриця меню, середній чек, замовлення за годинами' },
  qrMenu: {
    status: 'available',
    label: 'QR-меню для гостей зі стоп-листом наживо й карткою страви за дотиком: велике фото, вага, опис, склад, алергени й додатки',
  },
  qrMenuTables: { status: 'available', label: 'QR на кожен стіл із номером столу й лист QR для друку' },
  qrMenuProfile: { status: 'available', label: 'Профіль закладу в QR-меню: логотип, адреса, телефон і години роботи' },
  dishAllergens: { status: 'available', label: 'Склад і алергени страв у QR-меню: 14 позицій за переліком ЄС, які вказує власник' },
  dishLabels: {
    status: 'available',
    label:
      'Позначки страв у QR-меню: «Гостре», «Вегетаріанське», «Веганське», «Новинка», «Хіт», «Рекомендуємо» — кольорові чіпи з іконкою під назвою страви, які відмічає власник',
  },
  // F14 (TechDocs/POS_QR_MENU_FEEDBACK.md §11.7, 2026-11-01): the three
  // numbers under the price, typed by the owner in the product card.
  dishNutrition: {
    status: 'available',
    label:
      'Калорійність порції, міцність напою і час приготування в QR-меню — одним рядком під ціною страви («420 ккал · готується ≈ 25 хв»), які вписує власник',
  },
  // The guest-feedback track (TechDocs/POS_QR_MENU_FEEDBACK.md, phases F1–F7,
  // deployed 2026-10-31): the place's contacts, its own-alcohol terms and the
  // guest's feedback — all on the same QR-menu page, nothing of it a separate
  // service or tariff.
  qrMenuSocials: {
    status: 'available',
    label: 'Контакти закладу в QR-меню: «На карті» за посиланням на картку Google, Instagram, Facebook, TikTok і email — рядком під годинами роботи',
  },
  menuHouseRules: {
    status: 'available',
    label:
      'Умови свого алкоголю (корковий збір) у QR-меню: збір за пляшку, мінімальне замовлення страв на гостя й умови закладу — під назвою закладу з будь-якого QR, у рахунку столу й на QR-картках',
  },
  guestFeedback: {
    status: 'available',
    label:
      'Відгук гостя з QR-меню одним дотиком: оцінка з п\'яти облич, що сподобалось чи пішло не так, кілька слів, телефон за бажанням і страви рахунку з 👍/👎; після відгуку — посилання на картку Google кожному гостю; власник читає відгуки на сторінці «Відгуки» й на «Сьогодні»',
  },
  guestBill: { status: 'available', label: 'Рахунок столу на телефоні гостя: що вже на кухні й сума до сплати' },
  guestOrder: {
    status: 'available',
    label: 'Замовлення й дозамовлення гостя з телефону: за замовчуванням офіціант приймає одним тапом, до цього нічого не йде на кухню й склад',
  },
  guestAutoKitchen: {
    status: 'available',
    label: 'Замовлення гостя одразу на кухню й бар — за вибором власника: лише дозамовлення або всі, до ліміту суми; офіціант отримує сповіщення',
  },
  waiterCall: {
    status: 'available',
    label: 'Виклик офіціанта й прохання принести рахунок з телефону гостя: офіціант бачить стіл на плані залу, чує сигнал і відповідає «Іду»',
  },
  tablesFloorPlan: { status: 'available', label: 'План залу з відкритими рахунками столів' },
  tablesRounds: { status: 'available', label: 'Раунди на кухню: ціна замикається, склад списується при відправці' },
  tablesPrecheck: { status: 'available', label: 'Передчек на принтері (десктоп-каса)' },
  tablesSplitBill: { status: 'available', label: 'Розділити рахунок: за стравами або порівну' },
  // «Роздача», the `pass` module (TechDocs/POS_PASS.md), with its kitchen card
  // and the bill's marks — available once the three Module Releases are out.
  dishRunner: {
    status: 'available',
    label:
      'Роздача: офіціанти відмічають, які страви раунду вже винесли на стіл, — по одній і різні офіціанти; кухня бачить «Винесено 3 з 5», а повністю винесений раунд сам зникає з дошки',
  },
  waiterTablet: { status: 'available', label: 'Планшет офіціанта як застосунок: відкривається без мережі й показує зал, рахунки й меню' },
  // Track РК (TechDocs/POS_REMOTE_KITCHEN.md): POS 2.10.0 and the module
  // `remote-kitchen` 2.10.0, released 2026-11-29/30; the super admin links the
  // two stores of one owner and connects the modules on both.
  remoteKitchen: {
    status: 'available',
    label:
      'Віддалена кухня (dark kitchen): точка — кав\'ярня чи кіоск — питає вашу окрему кухню, коли буде страва, гість погоджується, і один чек точки оплачує і своє, і страви кухні; кухня відповідає одним дотиком (або сервер — сам, до порогу), друкує тікет і бачить замовлення на дошці; точка бачить «Готується → Їде → Привезли»; звіт, скільки замовлень вчасно',
  },
  // Track СК (TechDocs/POS_STORE_GROUPS.md, СК1–СК6): stores of one owner
  // joined into a group by the super admin — one password and the cabinet's
  // switcher, the group's day («Усі магазини»), the menu from store to store,
  // one PIN in several stores and transfers between them. `available` from the
  // launch at the first client (СК7; decision Д23: no promise before it). The
  // label names only what ships: no shared catalogue, no locations inside a
  // store.
  ownerStoreGroup: {
    status: 'available',
    label:
      'Кілька магазинів одного власника в одному кабінеті: один пароль і перемикач магазинів, виторг усіх разом і кожного окремо, меню з магазину в магазин, один PIN працівника на касах кількох магазинів і переміщення товару між магазинами; склад, ціни й чеки в кожного магазину свої, об\'єднуємо на запит',
  },
  // Track МР (TechDocs/POS_MARKETER_ROLE.md): live at «Шабля» since 2026-11-07.
  marketerRole: {
    status: 'available',
    label:
      'Роль «Маркетолог» для кав\'ярні й ресторану: вхід за PIN з браузера одразу в кабінет — меню, ціни, фото, алергени, модифікатори, QR-меню з наклейками для столів, зали й столи на плані ресторану і відгуки гостей, без виторгу, складу, закупівельних цін і ПРРО',
  },
  // Track ДК (TechDocs/POS_DUAL_REGISTER.md), shipped with POS 2.7.0 and the
  // `tables` module 2.7.0 on 2026-11-05/06 and selling at «Шабля» since. The
  // excise row of the receipt and the second register are Cashalot's only
  // (decision Д5: Checkbox gets the stamps, never the excise tax code), so the
  // labels say so. The buyer's age check followed on 2026-11-12 (`ageCheck`,
  // TechDocs/POS_AGE_CHECK.md), and with it the grocery promise
  // `grocery-excise` left ROADMAP whole.
  exciseStamps: {
    status: 'available',
    label:
      'Алкоголь і пиво через ПРРО Cashalot: акцизна марка кожної цілої пляшки сканером (і в українській розкладці), код УКТ ЗЕД у рядку чека й роздрібний акциз 5 % окремим рядком; одну марку не продати двічі, при поверненні вона звільняється',
  },
  openBottles: {
    status: 'available',
    label:
      'Розлив з відкритої пляшки: марка пляшки — у чек першої порції з неї, лічильник мілілітрів кожної пляшки, екран «Пляшки» для бару; той самий напій продається й цілою пляшкою з одного складу',
  },
  ageCheck: {
    status: 'available',
    label:
      'Підакцизні товари: каса один раз на чек питає «Покупцю є 18 років?», коли в чеку алкоголь, пиво чи тютюн — сам по собі, у порції, коктейлі чи в модифікаторі «+ коньяк»; «Ні» прибирає їх з чека, «Так» записується в продаж (вмикає власник)',
  },
  menuChangeLog: {
    status: 'available',
    label:
      'Історія змін меню: хто — власник, маркетолог чи продавець — і коли змінив товар, ціну, опис, алергени, мітки чи модифікатори, що було → стало; для всього меню й для кожної картки',
  },
  dualRegister: {
    status: 'available',
    label:
      'Дві каси ПРРО Cashalot в одному закладі: їжа через одного ФОП, алкоголь через іншого — два чеки однією оплатою, один склад',
  },
  ownPrro: { status: 'coming', label: 'Власний ПРРО без стороннього провайдера' },
  // The grocery vertical (TechDocs/grocery/README.md); each line here turns
  // `available` with its own phase. «Під запис» shipped first, on 2026-10-24
  // (`pos-v2.6.0` + `module-debts-v2.6.0`), as the `debts` module — for every
  // vertical by the owner's decision Д1, presented under «Продукти». What it
  // does not do yet (the customer's own statement, reminders — phase Г7) is the
  // ROADMAP item `grocery-credit-reminders`. Weighed goods followed with phase
  // Г4 (`pos-v2.6.3` + `module-vertical-grocery-v2.6.3`), and with them the
  // landing left «Скоро» (decision Д14). The weight is typed by hand: label
  // scales and a scale at the till are their own phases (Г6, Г9) and stay
  // `coming` — `groceryScaleLabels` and the ROADMAP items.
  groceryCredit: {
    status: 'available',
    label:
      'Продаж під запис (модуль «Борги»): борг покупця в журналі каси замість зошита — ліміт від власника, погашення частинами будь-якою сумою (решта — внеском на товар, у ПРРО Checkbox — з чеком передплати), виписка, фіскальний чек при оплаті; на десктопі записує й без інтернету',
  },
  groceryWeighed: {
    status: 'available',
    label:
      'Ваговий товар: ціна за 1 кг (на розлив — за 1 л), вага в чеку до грама з позначкою «вагу введено вручну», на цінику — ціна за 1 кг і за 100 г',
  },
  groceryScaleLabels: { status: 'coming', label: 'Ваги з друком етикеток: каса читає вагу й ціну зі штрихкоду наліпки' },
  groceryPhone: { status: 'coming', label: 'Каса на телефоні для торгівлі на ринку: продаж, борги покупців і залишки з одного екрана' },
  tiktokLive: {
    status: 'available',
    label: 'TikTok LIVE: коментар → бронь → кошик покупця (посилання, «Мої резерви» або бот у Telegram) → замовлення і ТТН Нової Пошти',
  },
  liveSaleCodes: {
    status: 'available',
    label:
      'Коди продажу для ефіру на картці товару: «A12 98» у коментарі — бронь на тому самому складі, що й у залі; розміри зростом, віком і літерами S/M/L, кирилицею й латиницею',
  },
  liveWaitlist: {
    status: 'available',
    label: 'Бронь на час ефіру й після нього з нічною паузою і черга на розмір: річ, від якої відмовились, сама переходить наступному',
  },
  liveDesk: {
    status: 'available',
    label:
      'Пульт ефіру на ноутбуці й телефоні: «Зараз у кадрі» з вільними розмірами, заявки з однією дією, весь чат, заявка вручну, «лише після оплати» й блокування покупця, розбір ефіру',
  },
  liveBuyerCart: {
    status: 'available',
    label:
      'Кошик покупця з ефіру на сторінці магазину: доставка Новою Поштою й оплата — покупець вписує сам; посилання від продавця, «Мої резерви» через код у чаті ефіру або бот Telegram, що надсилає кошик і нагадування',
  },
  liveTillCart: {
    status: 'available',
    label:
      'Кошик з каси: «Відкласти для покупця» за телефоном чи ніком TikTok — речі тримаються за ним за вашою ціною (нижчою за цінник, якщо в ефірі дешевше), а посилання на кошик іде у Viber чи Telegram; «Кошики» на пульті й «Це той самий покупець?»',
  },
  liveAiComments: { status: 'coming', label: 'AI-відповіді в коментарях ефіру' },
  liveStockOverlay: { status: 'coming', label: 'Оверлей залишків для ефіру' },
  liveAnalytics: { status: 'coming', label: 'Аналітика ефірів' },
} as const satisfies Record<string, Feature>;

export type FeatureId = keyof typeof FEATURES;

export const POS_FEATURE_IDS: FeatureId[] = [
  'fiscalOnlineCheckbox',
  'fiscalReceiptPrint',
  'fiscalOffline',
  'fiscalOnlineCashalot',
  'tillHandover',
  'cashRounding',
  'offlineDesktop',
  'stocktakeOffline',
  'qrPayment',
  'customersDiscounts',
  'gtinLookup',
  'clothingVariants',
  'clothingSizeMatrix',
  'markdowns',
  'returnsExchange',
  'priceTagsLabels',
  'receiptSearch',
  'floristBench',
  'floristShowcase',
  'floristPreorders',
  'floristAnalytics',
  'cafeModifiers',
  'cafeTechCards',
  'cafeKitchenBoard',
  'cafeKitchenTicket',
  'cafeMenuMatrix',
  'qrMenu',
  'qrMenuTables',
  'qrMenuProfile',
  'dishAllergens',
  'dishLabels',
  'dishNutrition',
  'qrMenuSocials',
  'menuHouseRules',
  'guestFeedback',
  'guestBill',
  'guestOrder',
  'guestAutoKitchen',
  'waiterCall',
  'tablesFloorPlan',
  'tablesRounds',
  'tablesPrecheck',
  'tablesSplitBill',
  'dishRunner',
  'waiterTablet',
  'remoteKitchen',
  'ownerStoreGroup',
  'marketerRole',
  'exciseStamps',
  'openBottles',
  'ageCheck',
  'dualRegister',
  'menuChangeLog',
  'ownPrro',
  'groceryCredit',
  'groceryWeighed',
  'groceryScaleLabels',
  'groceryPhone',
];

export const LIVE_FEATURE_IDS: FeatureId[] = [
  'tiktokLive',
  'liveSaleCodes',
  'liveWaitlist',
  'liveDesk',
  'liveBuyerCart',
  'liveTillCart',
  'liveAiComments',
  'liveStockOverlay',
  'liveAnalytics',
];

export function isAvailable(id: FeatureId): boolean {
  return FEATURES[id].status === 'available';
}

export function availableFeatureLabels(ids: FeatureId[]): string[] {
  return ids.filter(isAvailable).map((id) => FEATURES[id].label);
}

export type VerticalId = 'clothing' | 'flowers' | 'cafe' | 'restaurant' | 'grocery';

export interface VerticalFact {
  id: VerticalId;
  /**
   * `coming` — the vertical is not in the code yet: its landing is a «Скоро»
   * page that may promise (through `ROADMAP`) but never says it works, and the
   * menus and cards that list what the POS sells leave it out or mark it.
   */
  status: FeatureStatus;
  /** URL slug under /pos/. */
  slug: string;
  path: string;
  /** Short name for menus and cards. */
  title: string;
  /** «Каса для …» — the page's eyebrow and the card's subtitle. */
  eyebrow: string;
  tagline: string;
  bullets: readonly [string, string, string];
  /**
   * The feature each bullet names, in the same order, so a card ticks only the
   * bullets whose feature is `available` and keeps a hollow bullet on the rest
   * — a «Скоро» vertical's bullets start working one at a time, and a working
   * vertical's card must never tick a promise. Without it every bullet of a
   * «Скоро» card is a promise, and every bullet of a working one works.
   */
  bulletFeatureIds?: readonly [FeatureId, FeatureId, FeatureId];
  featureIds: FeatureId[];
  /** Flat SVGs from the demo stores, served from /public. */
  illustrations: readonly string[];
  /** Tailwind colour token for the card background. */
  tint: string;
  /**
   * `false` while the owner has not decided whether this vertical's ROADMAP
   * comes with the launch tariff («Усі нові функції — у тарифі перших»). Its
   * promises are then listed in its own section of llms.txt rather than under
   * «входить у тариф перших користувачів», and its landing's «Скоро» cards get
   * a heading that promises no price (TechDocs/GROCERY_SEO_AEO.md, «Що вирішити
   * власнику»). A «Скоро» vertical is treated the same way regardless.
   */
  roadmapInLaunchTariff?: false;
}

/**
 * The five businesses the POS is sold to, plus any it is being built for
 * (`status: 'coming'`). A restaurant is the café vertical plus the tables
 * module rather than a vertical of its own in code, but for a buyer it is a
 * different shop, so it gets its own page.
 */
export const VERTICALS: readonly VerticalFact[] = [
  {
    id: 'clothing',
    status: 'available',
    slug: 'odyah',
    path: '/pos/odyah',
    title: 'Одяг',
    eyebrow: 'Каса для магазину одягу',
    // Widened 2026-10-26 for the words a shop owner types into Google
    // («програма для магазину одягу», «облік», «CRM») — the old sentence is
    // still inside it (TechDocs/CLOTHING_SEO_AEO.md).
    tagline:
      'Програма для магазину одягу з обліком за розмірами й кольорами, уцінкою, поверненням і обміном за законом, базою покупців і ПРРО: розміри й кольори, сканер штрихкодів, склад документами — і TikTok LIVE як другий канал.',
    bullets: ['Варіанти за розміром і кольором', 'Штрихкоди й GTIN-довідники', 'Інвентаризація сканером офлайн'],
    // The clothing features first, then the shared ones a shop asks about
    // («CRM», ПРРО, «без інтернету») — the JSON-LD featureList and llms.txt
    // read this list (TechDocs/CLOTHING_SEO_AEO.md).
    featureIds: [
      'clothingVariants',
      'clothingSizeMatrix',
      'markdowns',
      'returnsExchange',
      'priceTagsLabels',
      'receiptSearch',
      'gtinLookup',
      'stocktakeOffline',
      'customersDiscounts',
      'fiscalOnlineCheckbox',
      'fiscalOnlineCashalot',
      'fiscalOffline',
      'offlineDesktop',
      'qrPayment',
      'cashRounding',
      'ownerStoreGroup',
      'tiktokLive',
      'liveSaleCodes',
    ],
    illustrations: ['/demo-clothing/tee-basic.svg', '/demo-clothing/sneakers.svg', '/demo-clothing/dress-midi.svg'],
    tint: 'bg-tint-clothing',
  },
  {
    id: 'flowers',
    status: 'available',
    slug: 'kvity',
    path: '/pos/kvity',
    title: 'Квіти',
    eyebrow: 'Каса для квіткової крамниці',
    tagline:
      'Програма для квіткового магазину з обліком квітів, базою покупців і ПРРО: стіл флориста рахує букет по стеблах, вітрина знає свій цінник, передзамовлення — з датою й адресою.',
    bullets: ['«Зібрати букет» на касі', 'Букет на вітрину з цінником', 'Передзамовлення на дату'],
    // The florist's own features first, then the shared ones a flower shop
    // asks about («облік», «CRM», «без інтернету», ПРРО) — the JSON-LD
    // featureList and llms.txt read this list (TechDocs/FLOWERS_SEO_AEO.md).
    featureIds: [
      'floristBench',
      'floristShowcase',
      'floristPreorders',
      'floristAnalytics',
      'customersDiscounts',
      'fiscalOnlineCheckbox',
      'fiscalOnlineCashalot',
      'fiscalOffline',
      'offlineDesktop',
      'stocktakeOffline',
      'qrPayment',
      'cashRounding',
      'ownerStoreGroup',
    ],
    illustrations: ['/demo-flowers/rose-freedom.svg', '/demo-flowers/bouquet-compliment.svg', '/demo-flowers/tulip-pink.svg'],
    tint: 'bg-tint-flowers',
  },
  {
    id: 'cafe',
    status: 'available',
    slug: 'kafe',
    path: '/pos/kafe',
    title: 'Кафе',
    eyebrow: 'Програма для кав\'ярні за стійкою',
    tagline: 'Тап — і «як завжди»; модифікатори, дошка кухні, стоп-лист, техкарти з фудкостом і матриця меню.',
    bullets: ['Модифікатори з ціною на кнопці', 'Дошка кухні й бару, стоп-лист', 'Техкарти й фудкост'],
    featureIds: ['cafeModifiers', 'cafeKitchenBoard', 'cafeTechCards', 'cafeMenuMatrix', 'cafeKitchenTicket', 'qrMenu', 'qrMenuProfile', 'dishAllergens', 'dishLabels', 'dishNutrition', 'qrMenuSocials', 'guestFeedback', 'remoteKitchen', 'ownerStoreGroup', 'marketerRole', 'menuChangeLog', 'exciseStamps', 'openBottles', 'ageCheck', 'dualRegister'],
    illustrations: ['/demo-cafe/latte.svg', '/demo-cafe/croissant.svg', '/demo-cafe/espresso.svg'],
    tint: 'bg-tint-cafe',
  },
  {
    id: 'restaurant',
    status: 'available',
    slug: 'restoran',
    path: '/pos/restoran',
    title: 'Ресторан',
    eyebrow: 'Програма для ресторану зі столами',
    tagline: 'План залу, відкриті рахунки, раунди на кухню, передчек і розділення рахунку — з планшета офіціанта.',
    bullets: ['План залу з рахунками столів', 'Раунди на кухню з планшета', 'Розділити рахунок, передчек'],
    featureIds: ['tablesFloorPlan', 'tablesRounds', 'tablesSplitBill', 'tablesPrecheck', 'dishRunner', 'cafeKitchenBoard', 'qrMenu', 'qrMenuTables', 'qrMenuProfile', 'dishAllergens', 'dishLabels', 'dishNutrition', 'qrMenuSocials', 'menuHouseRules', 'guestFeedback', 'guestBill', 'guestOrder', 'waiterCall', 'guestAutoKitchen', 'waiterTablet', 'remoteKitchen', 'ownerStoreGroup', 'marketerRole', 'menuChangeLog', 'exciseStamps', 'openBottles', 'ageCheck', 'dualRegister'],
    illustrations: ['/demo-restaurant/borscht.svg', '/demo-restaurant/ribeye.svg', '/demo-restaurant/wine-red.svg'],
    tint: 'bg-tint-restaurant',
  },
  {
    // Built around «під запис» by the owner's decision of 2026-10-23; the
    // resume point for its copy and search terms is TechDocs/GROCERY_SEO_AEO.md.
    // `available` since weighed goods shipped with their demo store (decision
    // Д14, phase Г4); the phone till stays a promise, so the card's bullets
    // name only what works — an available card ticks every one it shows.
    id: 'grocery',
    status: 'available',
    slug: 'produkty',
    path: '/pos/produkty',
    title: 'Продукти',
    eyebrow: 'Каса для продуктового магазину',
    tagline:
      'Продаж під запис замість зошита боргів — для будь-якого магазину — і ваговий товар із ціною за кілограм уже працюють; каса на телефоні для ринку — у розробці.',
    bullets: ['Продаж під запис замість зошита', 'Ваговий товар із ціною за кілограм', 'Продає без світла й інтернету'],
    bulletFeatureIds: ['groceryCredit', 'groceryWeighed', 'offlineDesktop'],
    featureIds: [
      'groceryCredit',
      'groceryWeighed',
      'groceryScaleLabels',
      'groceryPhone',
      'fiscalOnlineCheckbox',
      'fiscalOnlineCashalot',
      'exciseStamps',
      'ageCheck',
      'fiscalOffline',
      'cashRounding',
      'offlineDesktop',
      'gtinLookup',
      'stocktakeOffline',
      'qrPayment',
      'ownerStoreGroup',
    ],
    illustrations: ['/demo-grocery/cheese.svg', '/demo-grocery/potato.svg', '/demo-grocery/milk.svg'],
    tint: 'bg-tint-grocery',
    roadmapInLaunchTariff: false,
  },
];

/** What the POS sells today — the menus, the «Для якого бізнесу» copy and anything that says «вже працює». */
export const AVAILABLE_VERTICALS: readonly VerticalFact[] = VERTICALS.filter((v) => v.status === 'available');

/**
 * What the site promises next, with a readiness figure. These are commitments
 * to build, not descriptions of code that exists — `TechDocs/SITE_PROMISES.md`
 * is the list to work from, and a figure moves here when the work moves.
 * `vertical: 'pos'` is shared by every store.
 */
export interface RoadmapItem {
  id: string;
  vertical: VerticalId | 'pos';
  title: string;
  body: string;
  /** Readiness in percent, 0–100. */
  progress: number;
}

export const ROADMAP: readonly RoadmapItem[] = [
  {
    id: 'own-prro',
    vertical: 'pos',
    title: 'Власний ПРРО без стороннього провайдера',
    body: `Фіскальний реєстратор усередині каси: чек іде в ДПС напряму, без окремої підписки й без окремої програми. ${OWN_PRRO_PLAN_PRICE} грн/міс за магазин — і жодних доплат за касу.`,
    progress: 35,
  },
  {
    id: 'loyalty',
    vertical: 'pos',
    title: 'Програма лояльності з балами',
    body: 'Бали за покупку і знижка за бали просто на касі — без стороннього CRM. Клієнта впізнає номер телефону, як зараз для знижок.',
    progress: 20,
  },
  {
    id: 'fiscal-providers',
    vertical: 'pos',
    title: 'Вчасно.Каса та Є-Чек як провайдери',
    body: 'Якщо у вас уже є ключ іншого ПРРО — каса підключиться до нього так само, як зараз до Checkbox і Cashalot.',
    progress: 15,
  },
  {
    id: 'marketplaces',
    vertical: 'clothing',
    title: 'Маркетплейси: Prom і Rozetka',
    body: 'Залишки й ціни з каси — на маркетплейс, замовлення звідти — у продажі, без ручного перенесення.',
    progress: 15,
  },
  {
    id: 'price-tags',
    vertical: 'clothing',
    title: 'Цінники з QR і власним дизайном',
    body: 'Свій шаблон цінника, QR на сторінку товару чи на оплату — друк тим самим чековим принтером.',
    progress: 10,
  },
  {
    id: 'couriers',
    vertical: 'flowers',
    title: 'Кур\'єрська доставка',
    body: 'Призначити кур\'єра прямо із замовлення, статус «в дорозі» і фото букета при врученні — одержувачу в SMS.',
    progress: 25,
  },
  {
    id: 'deposit',
    vertical: 'flowers',
    title: 'Аванс за передзамовлення',
    body: 'Частина оплати при прийомі — з фіскальним чеком на аванс — і решта при видачі. Букет на 8 березня більше не відміняють у переддень.',
    progress: 30,
  },
  {
    id: 'bench-offline',
    vertical: 'flowers',
    title: 'Стіл флориста без інтернету',
    body: 'Зібрати букет і пробити чек, коли мережа впала, а черга стоїть — картка й документ виробництва доїдуть на сервер потім.',
    progress: 10,
  },
  {
    id: 'holiday-forecast',
    vertical: 'flowers',
    title: 'Календар свят і прогноз закупівлі',
    body: '14 лютого і 8 березня — каса підкаже, скільки троянд купити, за минулорічними продажами й списаннями.',
    progress: 5,
  },
  {
    id: 'aggregators',
    vertical: 'cafe',
    title: 'Доставка через Glovo і Bolt Food',
    body: 'Замовлення з агрегаторів падають на ту саму дошку кухні, зі своїм номером і своїм списанням складу.',
    progress: 15,
  },
  {
    id: 'kds-timers',
    vertical: 'cafe',
    title: 'KDS із таймерами по станціях',
    body: 'Кухонний екран з нормативом на страву: кава — 2 хв, сендвіч — 6, і червоне, коли бар відстає від кухні.',
    progress: 40,
  },
  {
    id: 'tips',
    vertical: 'cafe',
    title: 'Чайові на касі',
    body: 'Кнопка чайових на екрані оплати й QR на чеку — окремо від виручки, з розподілом між зміною.',
    progress: 20,
  },
  {
    // Phase Г4 sells by weight in the grocery vertical only (`weighedUnits`); a
    // café's grams stay ingredients priced per gram, and no scale is connected
    // anywhere yet (Г6, Г9) — so the promise stands, widened, never deleted.
    id: 'scales',
    vertical: 'cafe',
    title: 'Вагові товари з ваг',
    body: 'Салат-бар і випічка на вагу: підключені ваги, дробова кількість, ціна за 100 г. У продуктовому магазині ваговий товар уже продається — ціна за кілограм, вага до грама в чеку, набрана на касі вручну; для кав\'ярні й для ваг, підключених до каси, — у роботі.',
    progress: 40,
  },
  {
    id: 'reservations',
    vertical: 'restaurant',
    title: 'Бронювання столів',
    body: 'Бронь на час із телефону гостя, стіл підсвічується на плані залу за годину до приходу.',
    progress: 15,
  },
  {
    id: 'guest-pay',
    vertical: 'restaurant',
    title: 'Оплата рахунку столу з телефону',
    body: 'Гість платить свій рахунок за QR-кодом столу, а чек фіксується так само, як на касі. Фіскалізація оплати рахунків столу вже працює: кожна частина рахунку реєструється в ПРРО; лишилось прийняти оплату від самого гостя.',
    progress: 25,
  },
  {
    id: 'courses',
    vertical: 'restaurant',
    title: 'Курси подачі',
    body: '«Гарячі після салатів»: офіціант відправляє рахунок цілком, а кухня отримує другий курс по команді «пробити далі».',
    progress: 30,
  },
  {
    id: 'merge-bills',
    vertical: 'restaurant',
    title: 'Об\'єднання рахунків',
    body: 'Дві компанії зсунули столи — два рахунки стають одним без скасування раундів.',
    progress: 35,
  },
  {
    id: 'restaurant-tips',
    vertical: 'restaurant',
    title: 'Чайові з розподілом між офіціантами',
    body: 'Чайові з картки й QR на передчеку, звіт по кожному офіціанту за зміну.',
    progress: 20,
  },
  {
    id: 'waiter-pwa',
    vertical: 'restaurant',
    title: 'Планшет офіціанта без мережі',
    body: 'Прийняти замовлення на терасі, де не ловить Wi-Fi, і відправити на кухню, щойно зв\'язок повернеться. Відкриватися без мережі й показувати зал, рахунки й меню планшет, доданий на екран, уже вміє; лишилось записувати.',
    progress: 10,
  },
  // The grocery vertical (owner's decision 2026-10-23: «під запис» first). «Під
  // запис» itself shipped on 2026-10-24 and left this list (it is
  // `FEATURES.groceryCredit` now); what it promised and does not do yet — the
  // customer's own statement and reminders, phase Г7 of TechDocs/grocery/PLAN.md
  // — stays here as `grocery-credit-reminders`. Weighed goods left it the same
  // way with phase Г4 (`FEATURES.groceryWeighed`); what that promise said and Г4
  // does not do — a scale's label read at the till, a scale at the till itself —
  // was already promised on its own below. The other figures are where the
  // work is: research done (TechDocs/grocery/), no code.
  {
    id: 'grocery-credit-reminders',
    vertical: 'grocery',
    title: 'Виписка й нагадування для покупця',
    body: 'Покупець бачить свій борг у телефоні — що брав, коли, скільки погасив і скільки лишилось — і підтверджує записи, щоб борг можна було довести. Нагадування про борг — лише тим, хто погодився їх отримувати. Сам продаж під запис уже працює: журнал боргу, ліміт, погашення з фіскальним чеком; виписку зараз видно на екрані каси.',
    progress: 10,
  },
  {
    id: 'grocery-scale-labels',
    vertical: 'grocery',
    title: 'Ваги з друком етикеток',
    body: 'Зважили на вагах, наклеїли етикетку — каса читає вагу й ціну зі штрихкоду наліпки. Формат коду налаштовується під ваші ваги, список товарів і цін вивантажується для них.',
    progress: 5,
  },
  {
    id: 'grocery-till-scales',
    vertical: 'grocery',
    title: 'Ваги на касі',
    body: 'Товар на ваги біля каси — і вага сама стає в чек, щойно показ стабільний. Поки ваги підключені, вписати вагу руками не можна.',
    progress: 5,
  },
  {
    id: 'grocery-phone',
    vertical: 'grocery',
    title: 'Каса на телефоні для ринку',
    body: 'Продати, записати борг і подивитися залишки з телефона — для торгівлі на ринку, з лотка й з виїзду, без окремого комп\'ютера.',
    progress: 10,
  },
];

export function roadmapFor(vertical: VerticalId): RoadmapItem[] {
  return ROADMAP.filter((item) => item.vertical === vertical);
}

export function findVertical(slug: string): VerticalFact | undefined {
  return VERTICALS.find((v) => v.slug === slug);
}
