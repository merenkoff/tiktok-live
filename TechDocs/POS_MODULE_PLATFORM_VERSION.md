# POS module-remote — версия платформы (`PLATFORM_VERSION` ↔ `minHostPlatform`)

Roadmap [#12 трек 2](POS_MODULE_REMOTE_ROADMAP.md). Контракт между **хостом**
(веб-сайт POS или десктоп-касса) и **модулем-remote**, который грузится в него
в рантайме: как хост узнаёт, что модуль собран под более новую поверхность
`@pos/platform`, чем у него есть, — и отказывается его импортировать вместо
того, чтобы упасть.

Связано: [POS_MODULE_REMOTE_SIGNING.md](POS_MODULE_REMOTE_SIGNING.md) (манифест
и подпись) · [POS_API_VERSIONING.md](POS_API_VERSIONING.md) (версия `/api/pos` —
**другой** контракт, это не она).

---

## Проблема

Модуль-remote (`returns`, `tiktok-live`, `fiscal-checkbox`, …) собирается с
`react`/`zustand`/`@pos/platform` как **external** и линкуется с ними в хосте
при `import()`. Именованный импорт (`import { apiOrigin } from '@pos/platform'`)
на хосте, у которого этого экспорта нет, — это `SyntaxError` при линковке, **до**
исполнения хоть одной строки модуля. Пользователь видит пункт меню, который
ведёт в общий `RouteErrorBoundary` без объяснений.

На вебе хост и модуль обычно деплоятся вместе. На кассе хост заморожен неделями
(киоск обновляется редко), а модуль на jsdelivr — новый. `tiktok-live` защищался
вручную (`lib/hostPlatform.ts`: `import * as host` + `missingHostApi()`); у
`returns`/`customers` такой защиты нет, а с #13 B касса применяет их
string-override тем же кодом, что и объектные записи.

## Контракт

| Сторона | Что | Где |
|---|---|---|
| Хост | `PLATFORM_VERSION` — целое, версия поверхности `@pos/platform` + `@pos/platform/ui` | [`pos/src/platform/version.ts`](../pos/src/platform/version.ts), экспортируется из баррела |
| Модуль | `minHostPlatform` в подписанном `manifest.json` = `PLATFORM_VERSION` чекаута, из которого собран | [`pos/scripts/sign-remote.mjs`](../pos/scripts/sign-remote.mjs) через [`scripts/platform-version.mjs`](../pos/scripts/platform-version.mjs) |

Правило: **хост импортирует модуль только если `PLATFORM_VERSION ≥ minHostPlatform`.**
Манифест без поля (собран до 2026-09-09) — `0`, требований нет. `schema` манифеста
остаётся `1`: старые хосты поле игнорируют (TS — лишний ключ, Rust serde — тоже),
новые проверяют.

Дефолт «модуль требует ровно ту платформу, против которой собран» —
консервативный: после бампа `PLATFORM_VERSION` каждая **новая** сборка модуля
требует новый хост, даже если новых символов не использует. Для first-party
модулей, которые выпускаются намеренно (`module-release.yml`), это правильно.
Понижать требование вручную (сайдкар `pos/src/modules/<id>/remote.json`) —
возможное расширение, пока не строим.

## Три точки проверки

| Где | Что происходит | При провале |
|---|---|---|
| **Веб** — `verifyRemoteEntry` ([`remoteVerify.ts`](../pos/src/modules/remoteVerify.ts)) | после подписи и `moduleId`, **до** хэша entry | `RemoteVerifyError('host too old: needs platform N, this build is M')` → `remote_load_fallback`; bundled-модуль остаётся, online-only отсутствует |
| **Касса, сеть** — `sync_module_remote` ([`module_remotes.rs`](../pos/src-tauri/src/module_remotes.rs)) | JS передаёт `hostPlatform: PLATFORM_VERSION`; манифест с `minHostPlatform > host` **не скачивается**, кеш не трогается | `status: 'incompatible'`, `active` = установленная версия, если она сама совместима, `error: 'needs host platform N, this build has M'` |
| **Касса, кеш** — `cachedOnly` там же | `installed.json` хранит `minHostPlatform`; кеш отдаётся только если `≤ host` (кейс даунгрейда приложения) | `offline` + `active: null` → сеть → `incompatible` → плейсхолдер |

Плюс на кассе `applyModuleRemotes` **не синкает** string-override модуля, у
которого в bundled-дескрипторе нет `'cashier'` в `shells` (`stock`, `products`)
— качать их на каждую кассу незачем; телеметрия `remote_load_fallback`
`'web-only module, not synced on the cashier'`.

## Что видит пользователь

- **Веб, Settings → «Модулі магазину».** Кнопка «Перевірити джерело» читает
  подписанный манифест (`inspectRemoteManifest`) и, если
  `minHostPlatform > PLATFORM_VERSION`, пишет жёлтым: «потребує платформу N, тут
  M — сайт і касу треба оновити, доти лишиться вбудований модуль». Сохранение
  **не** блокируется — запись заработает после обновления приложений.
- **Касса, string-override несовместим.** Bundled остаётся; фоновый чек
  (`checkModuleRemoteUpdates`) получает `incompatible` → баннер «Потребує новішої
  версії застосунку: «Чеки та повернення»» с кнопкой «Оновити застосунок» →
  `/hardware` (там живёт обновление). Без reload — он ничего не изменит.
- **Касса, online-only модуль несовместим на холодном старте.** Плейсхолдер как
  обычно; «Спробувати зараз» показывает «Модуль потребує новішої версії
  застосунку каси» вместо «немає з'єднання».

## Когда бампить `PLATFORM_VERSION`

**Вручную, +1**, когда меняется поверхность так, что модуль может на это
опереться: экспорт добавлен или удалён из `@pos/platform` или `@pos/platform/ui`,
изменилась семантика сигнатуры. Внутренние правки без изменения поверхности —
не бампят. `POS_API_CLIENT_VERSION` для этого **не** трогать.

Страховка — [`pos/src/platform/surface.test.ts`](../pos/src/platform/surface.test.ts)
+ [`surface.snapshot.json`](../pos/src/platform/surface.snapshot.json): набор
runtime-экспортов обоих баррелов зафиксирован вместе с версией. Тест падает,
если набор разошёлся со снапшотом или версия в снапшоте не совпадает с
константой. Обновление — `npm run platform:snapshot`; скрипт **отказывается**
записать изменившийся набор без бампа версии.

Что снапшот **не** ловит: изменение типов и сигнатур при том же имени — это
работа ревьюера. Его честный скоуп — класс «не слинковалось», то есть ровно то,
что доходит до пользователя пустым экраном.

## Ограничения

- Хосты, собранные **до** этого механизма, поле не проверяют — на них
  по-прежнему защищает только паттерн `import * as host` (см. `tiktok-live`
  `lib/hostPlatform.ts`, он остаётся).
- Проверяется поверхность `@pos/platform`, не версия `react`/`zustand` —
  они закреплены import map'ом хоста и меняются только релизом приложения.
- Версия `/api/pos` — отдельный контракт (roadmap #1, вторая половина), здесь не
  затрагивается.

## Проверка

- Unit: `remoteVerify.test.ts` (больше/равно/отсутствует), `registry.remotes.test.ts`
  (web-only на кассе не синкается), `desktopRemotes.test.ts` (`incompatible` →
  `needsAppUpdate`), `surface.test.ts`; Rust — `usable_cache`, дефолт поля.
- **e2e на web-пути** — [`pos/e2e/remotes.spec.ts`](../pos/e2e/remotes.spec.ts):
  тест подписывает throwaway-remote dev-ключом прямо в Node и отдаёт его с
  фейкового CDN через `page.route`; совместимый → в nav «Продажі (remote)»,
  `minHostPlatform + 1` → bundled «Продажі». Для этого e2e-сборка идёт с
  `VITE_REMOTE_ALLOW_DEV_KEY=1` (`playwright.config.ts`).
- Tauri-путь в браузере не воспроизводится — ручной чек-лист в roadmap #12.

## Історія версій

| `PLATFORM_VERSION` | Дата | Что добавилось | Кому понадобилось |
|---|---|---|---|
| 1 | 2026-09-09 | базовая поверхность на момент введения контракта (снапшот) | — |
| 2 | 2026-09-09 | `useOfflineStatus`, `registerOfflineModules` (+ тип `ModuleOfflineHooks`) | `stocktake` — первый модуль со своими оффлайн-данными ([POS_MODULE_OFFLINE_DATA.md](POS_MODULE_OFFLINE_DATA.md)) |

Бамп 1 → 2 — первая живая проверка механизма: `npm run platform:snapshot`
отказался записать изменившийся набор экспортов без бампа, после бампа
`sign-remote.mjs` стал писать `minHostPlatform: 2` в манифесты, и модули,
собранные после этого, не загрузятся в хост с версией 1.

### 3 (2026-09-17) — вертикалі продажів

`@pos/platform` отримав `useVertical` (схема атрибутів і одиниці магазину),
`@pos/platform/ui` — `AttributeFields` (поля, побудовані з цієї схеми).
Потрібні модулям, які редагують товар або малюють екран продажу під свою
вертикаль. Див. TechDocs/POS_VERTICALS.md.

### 4 (2026-09-17) — слот екрана продажу

`useSalesCatalog` (перегляд каталогу: теги, папки, пошук, сканування) і
компоненти, з яких вертикаль будує свій екран: `ProductTile`, `TagFolderTile`,
`VariantPicker`, `CatalogTagBar`, `ScanWedge`. Каркас каси (кошик, оплата,
ПРРО, чек) у платформу **не** виноситься — він лишається в хості.

### 5–12 (2026-09-17 … 2026-09-18) — стіл флориста

`startOfflineRuntime`/`refusalText` (5), `addAssembled` + `setQty`/`remove` за
`uid` (6), `withLabour`/`priceOfComponents`/`customBouquetLabel` (7),
`buildPriceTags`/`PriceTagsPrintable`/`triggerPrint` (8), `api.writeOffShowcase`
(9), `api.uploadBouquetPhoto`/`setShowcasePhoto` (10), `api.saveBouquetRecipe`
(11), `api.getFlowerAnalytics` (12) — усе для `vertical-flowers`, див.
TechDocs/POS_FLORIST_BENCH.md і коментар до `PLATFORM_VERSION` у `version.ts`.

### 13 (2026-09-19) — модифікатори на касі

Для кафе (TechDocs/POS_CAFE.md §3, фаза К2). `useCartStore.addItem` отримав
третій аргумент — `{ modifiers, note }`, відповіді й кухонний коментар рядка,
а `CartLine` — поля `modifiers`/`note`. Це зміна **сенсу** сигнатури, яку
снапшот імен не бачить: модуль, зібраний проти 13, на хості 12 злінкується, а
третій аргумент буде мовчки проігноровано і кожен латте піде за ціною картки —
тому бамп. `@pos/platform` експортує дзеркала серверної арифметики
(`resolveLineModifiers`, `lineCaption`, `cartLineUid`, `defaultModifierIds`,
`needsModifierSheet`, `shiftCompareAt`, `groupsOf`…) з `lib/modifiers.ts`, щоб
модуль їх не копіював; `@pos/platform/ui` — `ModifierSheet` (усі питання про
товар на одному листі, ціна відповіді на кнопці); `ProductTile` — `onMore`,
кутова кнопка «⋯». `Coffee` — у `NAV_ICONS`. `VerticalPublicConfig` несе
`maxCompositionDepth`.

### 14 (2026-09-21) — передчек

`@pos/platform` експортує `printPrecheck` і типи `PrecheckData`/`PrecheckItem`
(`lib/printer.ts`) — обгортку над десятою Tauri-командою, `print_precheck`.
Потрібна модулю `tables`: гості просять рахунок, і те, що їм дають на руки, —
**не** розрахунковий документ (TechDocs/POS_TABLES.md §4.5). Команда лишається
хостовою навмисно: модуль, який сам дотягнувся б до `invoke`, привіз би другу
копію Tauri API і вийшов би з цього контракту зовсім. Хост 13 модуля столів,
зібраного проти 14, не завантажить — і це правильно: на ньому кнопка
«Передчек» не мала б чим друкувати, а позначку про друк ставить сервер.

### 15 (2026-09-22) — фасування

К5b ([POS_CAFE.md](POS_CAFE.md)). `@pos/platform` експортує `packOf` /
`packToBase` / `baseToPack` / `toBase` / `packHint` / `defaultPackMode` з
`lib/pack.ts` — скільки базових одиниць в одній пляшці і як екран, що
приймає кількість, перераховує набране **до** того, як воно піде на сервер.
Та сама арифметика потрібна трьом модулям (`products`, `stock`, `stocktake`),
тому її видано з платформи, а не скомпільовано в кожен.

### 16 (2026-09-23) — планшет як PWA

[POS_PWA.md](POS_PWA.md). `PosShell` отримав третє значення, `'tablet'`:
модуль, що перевіряє `shell === 'cashier'` у сенсі «є десктопною касою»
(друк, тримання ПРРО-регістру), лишається правильним; той, що перевіряв
`=== 'web'` у сенсі «не каса», — ні (`tables` тепер `mirrored: shell !==
'web'`). Це зміна **сенсу**, яку снапшот імен не бачить — тому бамп. Разом із
тим `@pos/platform` експортує `enableOfflineReads` / `isOfflineReadsEnabled` /
`offlineMode` поруч із `isOfflinePosEnabled` (планшет читає дзеркало, але
ніколи не ставить запис у чергу) і `OfflineWriteError` — те, що запис без
мережі там кидає. Хост 15 бандл, зібраний проти 16, не завантажить, і це
правильно: на ньому `runsInShell` ще нема, а бандл із `shells: ['web',
'cashier', 'tablet']` він і так читає як «обидві старі» — просто планшета там
не існує.

### 17 (2026-09-24) — гліфи замість lucide

Каса переходить на власний набір іконок у стилі Things (`design/README.md`):
`scripts/gen-icons.mjs` генерує `src/platform/glyphs.tsx` з `design/icons/`,
а `@pos/platform/ui` реекспортує всі гліфи — кольорові на сітці 24 px зі своїм
відтінком, службові на 20 px (для дрібних — окремий малюнок на 16 px) у
`currentColor` — плюс `Glyph` / `GlyphProps` / `COLOR_GLYPHS` / `UI_GLYPHS`.
Імена нових експортів — отже бамп. `NAV_ICONS` лишив **ті самі ключі** (їх
зберігають `nav_overrides` і `module_remotes`), але тепер веде на гліфи і
отримав `ChefHat`, `Table`, `ShieldCheck`, `UtensilsCrossed`; де ім'я належить
службовому гліфу (`Search`, `Camera`, `Printer`, `RefreshCw`, `MapPin`), ключ
веде на кольоровий із суфіксом (`SearchColor`…). Старий модуль, що малював
lucide, на цьому хості працює як і був — жоден його імпорт не зник; новий,
зібраний проти 17, на хості 16 не завантажиться, і це правильно: там нема
`@pos/platform/ui` з гліфами.

До випуску 17 у ту саму версію увійшли ще (вона не була опублікована, тож
окремого бампу нема): гліфи `ChevronLeft`, `Banknote`, `Split`; каркас екрана
власника в мові Things — `PageHeader` (заголовок із кольоровим гліфом, «назад»,
дії), `SectionHead` (синій заголовок секції над волосяною лінією) і `Segmented`
(сегменти) — щоб сторінка модуля виглядала як сторінка хоста без копіювання
розмітки; `ModifierSheet` віддає ще й `quantity` (крокер у шторці) і приймає
`withQuantity` / `notePlaceholder`. Класи `.sq-input`, `.sq-btn-quiet`,
`.sq-row`, `.sq-table` живуть у `styles/tokens.css` і приходять разом зі
сторінкою хоста.

### 18–19

Обмін на касі (18) і заокруглення готівки (19) — у коментарі до `PLATFORM_VERSION` у
`pos/src/platform/version.ts`.

### 20 (2026-10-24) — гнізда для модулів функцій

Фаза Г2 «Продуктів» ([grocery/PLAN.md](grocery/PLAN.md) §4, [POS_MODULE_SLOTS.md](POS_MODULE_SLOTS.md)).
Рішення власника 2026-10-24 робить журнал боргу, ваги та інші функції окремими модулями, а досі малювати щось на
екрані хоста могла лише вертикаль магазину.

Дескриптор отримав:

- `checkout.Action` — спосіб завершити кошик біля «Оплатити»;
- `customer.Panel` — смужка про клієнта в кошику й на картці;
- `hardware.stations` — свій принтер на «Обладнанні».

`settings.Card` і `analytics.Panels` тепер приходять і від модулів функцій, після вертикальних.

Це зміна сенсу, якої знімок імен не бачить: модуль, зібраний під ці гнізда, на хості 19 завантажився б і нічого
не намалював. Тому бамп.

Разом із ним барель експортує:

- `printSlip` / `SlipData` / `SlipItem` / `SlipTotal` — обгортку над одинадцятою командою Tauri `print_slip`:
  нефіскальна квитанція, що каже про це двічі;
- `resolveModuleStationPrinter` / `moduleStationMetaKeys` / `MetaReader` / `TicketPrinter` — яким принтером
  станції модуля друкувати на цьому пристрої.

### 21 (2026-10-25) — ваговий товар

Фаза Г4 «Продуктів» ([grocery/G4_WEIGHED.md](grocery/G4_WEIGHED.md) §4). Варіант може мати ціну за 1 кг/1 л
(`price_per` = 1000), а рахуватися цілими грамами. Модуль, що показує чи пробиває такий рядок, мусить рахувати
суму так само, як сервер, — тому арифметика йде з бареля, а не копіюється в модуль.

Барель експортує:

- `lineAmountCents` — сума рядка (грами × ціна за кг, половина копійки вгору; штуки — точно), та сама таблиця
  випадків `LINE_AMOUNT_CASES`, що на сервері;
- `cartLineCents` / `cartItemCount` — сума рядка кошика й кількість товарів (зважування — один товар);
- слова навколо ваги: `formatQuantity` («0,350 кг»), `displayUnit`, `unitPriceLabel` («189,90 ₴/кг»),
  `weighedLineCaption`, `MANUAL_WEIGHT_NOTE` («вагу введено вручну»);
- клавіатура ваги: `weightPadInput`, `parseWeightInput`, `weightToPadText`, `weightProblem`, `WEIGHED_PRICE_PER`,
  `MAX_WEIGHED_QUANTITY`, типи `WeightSource` / `WeightPadKey`.

`@pos/platform/ui` отримує `WeightPad`.

Зміна сенсу, якої знімок імен не бачить: `useCartStore.addItem` тепер відмовляє ваговому варіанту, а пробиває
його `addWeighed` — завжди окремим рядком і без обмеження залишком. Модуль, зібраний під 20, що рахує кошик як
ціна × кількість, показав би 350 г сиру як 350 кілограмів, а рядок без `weight_source` сервер відмовить. Тому
бамп; модуль `debts` перезбирається під 21 (його Module Release іде після релізу застосунку).


### 22 (2026-11-03) — офіціант бере готівку як каса

Трек «Подвійна каса», рішення Д15 ([POS_DUAL_REGISTER.md](POS_DUAL_REGISTER.md), ДК3-Г). Барель експортує
`quickCashAmounts` — точну суму й три купюри, якими гість найімовірніше заплатить, — щоб аркуш оплати рахунку в
модулі `tables` показував «Отримано / Решта» тим самим рядком швидких сум, що й каса.

Додавання, без зміни сенсу: модуль, зібраний під 21, вантажиться як був. `tables` читає нове ім'я через імпорт
простору імен, тож на хості 21 просто не малює швидких сум — поле «Отримано» і решта працюють і там.

### 27 (2026-12-11) — банківський термінал як модуль

Платіжний термінал кожного банку — окремий онлайн-модуль ([POS_CARD_TERMINAL_PRIVATBANK.md](POS_CARD_TERMINAL_PRIVATBANK.md),
[POS_MODULE_SLOTS.md](POS_MODULE_SLOTS.md) «Платіжний термінал»). Два нові гнізда:

- `checkout.cardTerminal` — дані, не компонент: `() => Promise<CardTerminal | null>`. Екран оплати питає модулі
  щоразу, як відкривається, і бере перший термінал, що відповів; кнопки, очікування, скасування й загублену
  відповідь малює хост, тож правило «схвалене не списується вдруге» одне для всіх банків;
- `hardware.Card` — картка модуля на «Обладнанні» десктопної каси, пропс `{ className }`.

Барель експортує `privatTerminal` / `privatTerminalInterrupt` (обгортки команд Tauri `privat_terminal` /
`privat_terminal_interrupt`, як `printLabel` — команда хоста) і типи `CardTerminal`, `TerminalOutcome`,
`TerminalLastOperation`, `PrivatTerminal*`.

Зміна сенсу: модуль термінала, зібраний під 27, на хості 26 не має ні гнізд, ні команди, тож мусить чекати хоста 27.
Модулі, зібрані під 26, вантажаться як були.

### 28 (2026-12-16) — поле пошуку читає код у кожній вертикалі

Трек ТП, фаза ТП4-А ([POS_TILL_SEARCH.md](POS_TILL_SEARCH.md) §12). `@pos/platform/ui` експортує смугу «Точний збіг»
`CodeStrip` (з `CodeRowState`, `CLOTHING_AMBIGUOUS` / `DEFAULT_AMBIGUOUS`) і поле пошуку навколо неї — хук
`useCodeSearch` (з `CLOTHING_WORDS` / `DEFAULT_WORDS` і типами), а також `codeCards` / `isCodeWord` /
`tileArticleNote`. Каса одягу перейшла на них першою, без зміни поведінки (крім ТП-Д12: аркуш ваги, відкритий зі
смуги, лишає слово в полі до «Додати»).

Зміна сенсу, якої знімок назв не бачить: смуга читає поля, які `useSalesCatalog` отримав лише в 2.11.3 (опція
`code`, `codeHits`, `gridQuery`, `gridFailedFor`, `lookupCode`), а 2.11.1 і 2.11.2 — теж платформа 27, але без них.
Модуль вертикалі зі смугою мусить чекати хоста 28. Сам хук читає каталог без цих полів як «смуги немає». Модулі,
зібрані під 27, вантажаться як були. Модулі банківських терміналів (#611, #612) теж збиралися піднімати до 28:
хто з них зіллється після цього, дописує свою причину до 28, доки збірку з 28 не опубліковано.

### 29 (2026-12-28) — термінал Ingenico за протоколом «B-POS Light»

Трек ДК ([POS_CARD_TERMINAL_UKRSIBBANK.md](POS_CARD_TERMINAL_UKRSIBBANK.md)). Барель експортує `bposTerminal` /
`bposTerminalInterrupt` (обгортки команд Tauri `bpos_terminal` / `bpos_terminal_interrupt`) і типи `BposTerminalOp`,
`BposTerminalReply`, `BposFields`. Гнізда ті самі, що в 27.

Окремий номер, а не 28: POS Release 2.12.0 вийшов з платформою 28 без цих команд. `ukrsib-terminal`, зібраний під
29, на хості 28 і старше не має команди, тож мусить чекати хоста 29. Модулі, зібрані під 28, вантажаться як були.

