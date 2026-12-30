// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * Version of the `/api/pos` contract this POS build expects. Sent on every
 * request as `X-POS-API-Version` (see `services/api.ts`); the backend
 * (`src/pos/version.ts`) currently only logs a skew, never rejects.
 *
 * Keep it at the current backend version. Bump it — together with
 * `src/pos/version.ts` — only when a feature module starts shipping on its own
 * cadence and a `/api/pos` change would break an older module build. Until
 * then every build is "v1" and the header is advisory. See
 * `TechDocs/POS_API_VERSIONING.md`.
 */
export const POS_API_CLIENT_VERSION = 2;

/**
 * Version of the `@pos/platform` / `@pos/platform/ui` **surface** this host
 * build exposes to runtime-loaded modules (roadmap #12 track 2,
 * `TechDocs/POS_MODULE_PLATFORM_VERSION.md`). A single integer.
 *
 * A module-remote's signed manifest carries `minHostPlatform` — the value this
 * constant had in the build the module was made from. A host whose
 * `PLATFORM_VERSION` is lower never imports that module: on the web
 * `verifyRemoteEntry` rejects it, on the desktop Rust refuses to download it and
 * the cache check refuses to serve it. That is what stops a module built against
 * a newer platform from failing to *link* (a `SyntaxError` on a missing export)
 * inside a till that has not updated in weeks.
 *
 * Bump it — by hand, +1 — whenever the surface changes in a way a module could
 * depend on: an export added or removed from either barrel, or a signature's
 * meaning changed. Internal refactors that keep the surface do not bump it.
 * `src/platform/surface.test.ts` pins the export set to a snapshot and refuses
 * to update it without a bump. Never bump `POS_API_CLIENT_VERSION` for this —
 * that is the `/api/pos` contract, a different thing.
 */
// 2 (2026-09-09): `useOfflineStatus`, `registerOfflineModules` — roadmap #12 track 3.
// 3 (2026-09-17): sales verticals — `useVertical` (the store's attribute
//     schema and units) and `AttributeFields` (the inputs built from it).
// 4 (2026-09-17): the sell-screen slot — `useSalesCatalog` plus the catalog
//     components a vertical module renders with (`ProductTile`,
//     `TagFolderTile`, `VariantPicker`, `CatalogTagBar`, `ScanWedge`).
// 5 (2026-09-17): `startOfflineRuntime` and `refusalText` — the two names the
//     cashier shell was still reaching relatively, i.e. through a second copy
//     of the offline runtime and its module-hooks registry.
// 6 (2026-09-17): the florist's bench groundwork. `useCartStore` gained
//     `addAssembled`, and — the reason this is a bump and not a no-op —
//     `setQty` and `remove` now take a line's `uid`, not a `variant_id`. The
//     snapshot test compares export NAMES, so it cannot see that; a module
//     built against 5 calling `setQty(123, 2)` would silently do nothing.
//     `CatalogItem` also carries `kind`/`stock_mode`/`components` now.
// 7 (2026-09-17): the florist's bench. `withLabour`, `priceOfComponents` and
//     `customBouquetLabel` — a vertical module prices a bouquet with the
//     host's arithmetic instead of a third copy of it — plus the
//     `CartLineComponent` / `AssembledLineInput` types `addAssembled` takes.
//     `ProductTile` also gained an optional `count` badge.
// 8 (2026-09-17): the bench's second ending — a bouquet made for the window.
//     `buildPriceTags` / `expandCopies` / `defaultCopies` / `triggerPrint` and
//     `PriceTagsPrintable`, so a vertical module prints the tag that ties the
//     flowers in the bucket to the card in the database. `triggerPrint`
//     especially: `window.print()` silently no-ops in WKWebView, and a module
//     that called it directly would work everywhere but on the shop's Mac.
// 9 (2026-09-17): the window's write-off. `api.writeOffShowcase` and
//     `CatalogItem.one_off` — the flag that tells a bouquet made at the bench
//     for one object from a catalogue bouquet assembled in batches, which are
//     otherwise both composite+own. A module built against 9 calling
//     `writeOffShowcase` on an older host would hit undefined, which is the
//     case this guard exists for.
// 10 (2026-09-17): the bouquet's photo. `api.uploadBouquetPhoto` and
//     `api.setShowcasePhoto` — staff-level, because `/uploads` is owner-only
//     and takes a picture for any product in the catalogue, which is a
//     different thing.
// 11 (2026-09-17): `api.saveBouquetRecipe` — the bench's third ending, keeping
//     a composition as a catalogue template instead of selling or displaying it.
// 12 (2026-09-18): `api.getFlowerAnalytics` — the florist's own numbers, read
// by the flowers module's admin page (фаза B7).
// 13 (2026-09-19): modifiers at the till (café, К2a). `useCartStore.addItem`
//     takes a third argument — the line's modifier ids and kitchen note — and
//     `CartLine` carries `modifiers` / `note`; the pure mirrors of the server's
//     arithmetic (`resolveLineModifiers`, `lineCaption`, `cartLineUid`,
//     `defaultModifierIds`, `needsModifierSheet`…) are exported so a module
//     never copies them; `@pos/platform/ui` gains `ModifierSheet`, `ProductTile`
//     an `onMore` corner action; `Coffee` joins the nav icons;
//     `VerticalPublicConfig.maxCompositionDepth` is on the wire.
// 14 (2026-09-21): `printPrecheck` — the pre-bill the `tables` module hands the
//     guests (К4h). The Tauri command stays the host's: a module that reached
//     `invoke` itself would bundle a second copy of the Tauri API and step
//     outside this contract entirely.
// 15 (2026-09-22): the purchase pack (К5b). `packOf` / `packToBase` /
//     `baseToPack` / `toBase` / `packHint` / `defaultPackMode` — how many base
//     units are in one bottle, and how a screen that types a quantity in
//     converts what the person typed BEFORE it leaves. Three modules need the
//     same arithmetic (`products`, `stock`, `stocktake`), so it is handed out
//     rather than compiled into each of them.
// 16 (2026-09-23): the tablet PWA (TechDocs/POS_PWA.md). `PosShell` gains a
//     third value, `'tablet'` — a module that tests `shell === 'cashier'` to
//     mean "the desktop till" is still right, one that tests `=== 'web'` to
//     mean "not the till" is not. `enableOfflineReads` / `isOfflineReadsEnabled`
//     / `offlineMode` join `isOfflinePosEnabled`: the tablet reads its mirror
//     but never queues a write, and `OfflineWriteError` is what a write with no
//     network throws there.
// 17 (2026-09-24): the glyph set replaces lucide (design/icons, drawn in the
//     style of Things). `@pos/platform/ui` re-exports every glyph — colour ones
//     on a 24 px grid, UI ones on 20 (with 16 px drawings) — and `Glyph` /
//     `GlyphProps` / `COLOR_GLYPHS` / `UI_GLYPHS`; `NAV_ICONS` keeps its keys
//     (stored in `nav_overrides` / `module_remotes`) but resolves to glyphs and
//     gains `ChefHat`, `Table`, `ShieldCheck`, `UtensilsCrossed`. A module that
//     drew lucide keeps working on this host — nothing it imported went away.
//     Before 17 shipped it also took `PageHeader` / `SectionHead` / `Segmented`
//     (the owner screen's frame) and the `Banknote` / `Split` / `ChevronLeft`
//     glyphs; the modifier sheet hands back a `quantity`.
// 18 (2026-10-04): the exchange on the till (clothing R1). `useCartStore`
//     gains `exchange` / `startExchange` / `cancelExchange` — the cart as the
//     sale half of an exchange whose return half the refund dialog drafted —
//     `cashierApi.exchangeSale` sends both halves in one request, and
//     `OfflineExchangeError` is what a till without a connection throws
//     instead of queueing a transaction it could only replay as a second
//     one. `ExchangeDraft` / `ExchangeInput` / `ExchangeResult` are the types.
// 19 (2026-10-23): cash rounding (НБУ № 25, TechDocs/POS_CASH_ROUNDING.md).
//     The arithmetic the server files a receipt by — `cashRoundingDelta`,
//     `saleRoundingCents`, `refundRoundingCents`, `cashPartCents`,
//     `storeCashRounding`, `CASH_ROUNDING_STEPS` / `isCashRoundingStep` and the
//     `CashRoundingStep` / `CashRoundingPayment` types — so a module that takes
//     or hands back cash shows the sum the server will store. Additive: a
//     module built against 18 still runs here and simply does not round.
// 20 (2026-10-24): slots for feature modules (TechDocs/grocery/PLAN.md, Г2).
//     The owner's decision of 2026-10-24 makes features such as the debt
//     journal and the scales modules of their own, and until now only the
//     store's vertical could put anything on a host screen. The descriptor
//     gains `checkout.Action` (a way to finish the cart beside «Оплатити»),
//     `customer.Panel` (a strip about one customer, in the cart and on the
//     card) and `hardware.stations` (a printer of the module's own on
//     «Обладнання»), and `settings.Card` / `analytics.Panels` now come from
//     any loaded module after the vertical's. That is a change of meaning the
//     name snapshot cannot see — a module built for these slots on a host 19
//     would load and draw nothing — hence the bump. With it the barrel exports
//     `printSlip` / `SlipData` / `SlipItem` / `SlipTotal` (the eleventh Tauri
//     command, `print_slip`: a non-fiscal slip that says so twice) and
//     `resolveModuleStationPrinter` / `moduleStationMetaKeys` / `MetaReader` /
//     `TicketPrinter` (which printer a module's station prints to here).
// 21 (2026-10-25): weighed goods (TechDocs/grocery/G4_WEIGHED.md, Г4). A
//     variant may be priced per kilogram or litre (`price_per` 1000) while it
//     still counts whole grams, and the barrel hands out the server's own sum
//     of a line, `lineAmountCents` (grams × price per kg, half a kopeck up),
//     with `cartLineCents` / `cartItemCount` for a cart and the words around a
//     weight — `formatQuantity` («0,350 кг»), `displayUnit`, `unitPriceLabel`
//     («189,90 ₴/кг»), `weighedLineCaption`, `MANUAL_WEIGHT_NOTE` — plus the
//     weight pad's arithmetic (`weightPadInput`, `parseWeightInput`,
//     `weightToPadText`, `weightProblem`, `WEIGHED_PRICE_PER`,
//     `MAX_WEIGHED_QUANTITY`, `WeightSource` / `WeightPadKey`).
//     `@pos/platform/ui` gains `WeightPad`. The change of meaning the name
//     snapshot cannot see: `useCartStore.addItem` now refuses a weighed
//     variant and `addWeighed` rings one, always its own line and never capped
//     by stock — a module built for 20 that totals the cart as price ×
//     quantity would show 350 g of cheese as 350 kilograms, and one that
//     writes a weighed line without `weight_source` is refused by the server.
//     Hence the bump: the debts module is rebuilt for 21 (its Module Release
//     follows the app's).
// 22 (2026-11-03): the waiter takes cash like the till (track ДК, decision
//     Д15, TechDocs/POS_DUAL_REGISTER.md): the barrel exports `quickCashAmounts`
//     — the exact sum and the three notes a guest is likely to pay with — so
//     the `tables` bill sheet shows «Отримано / Решта» with the till's own row
//     of quick amounts. Additive; a module built for 21 loads unchanged, and
//     the `tables` remote reads the new name through the namespace import, so
//     on a host still at 21 it simply draws no quick amounts.
// 23 (2026-11-04): the waiter scans a bottle's excise stamp before the round
//     goes to the kitchen (track ДК, ДК4-Г): `@pos/platform/ui` exports the
//     till's `ExciseStampSheet` (and its `ExciseStampLine`), with a
//     `doneLabel` and `busy` of its own. Additive; 22 has not shipped, so both
//     reach stores in the same POS Release.
// 24 (2026-11-16): `api.skuSeries` — the shop's own article-numbering series,
//     read back out of the articles already given out, so the product card can
//     offer the next number instead of the owner keeping the series in their
//     head. A module built against 24 calling it on an older host would hit
//     undefined, which is the case this guard exists for. `SkuSeries` joins the
//     data barrel with it.
// 25 (2026-11-25): the remote kitchen (TechDocs/POS_REMOTE_KITCHEN.md §11),
//     the `remote-kitchen` module. `useCartStore` gained `remoteOrderId` /
//     `setRemoteOrderId` — the kitchen order the guest agreed to, sent with the
//     sale — and `checkoutHolds` / `setCheckoutHold(moduleId, reason)`, each
//     module's own reason «Оплатити» must wait (per module, so one lifting its
//     hold never lifts another's). The till's frame draws a new feature slot,
//     `till.Banner` (TechDocs/POS_MODULE_SLOTS.md): a module's strip over every
//     till screen. A module built against 25 calling the setters on 24 would
//     hit undefined; a 24 host simply draws no banner. Also in 25, still
//     unshipped: `useCartStore.tileMarks` / `setTileMarks(moduleId, marks)` —
//     a word a module puts on catalog tiles by variant id («≈30 хв», «пауза»),
//     drawn by the store's catalog through `ProductTile`'s new `note`, so the
//     remote kitchen marks the cafe's dishes without touching `vertical-cafe`.
//     And `useCartStore.remotePhone` / `setRemotePhone(agreement)` — kitchen
//     dishes agreed with the kitchen by phone offline (§8), sent as the sale's
//     `remote_phone` and, unlike `remoteOrderId`, queued with an offline receipt.
// 26 (2026-12-04): `PhotoThumb` in `@pos/platform/ui` — a product's picture
//     wherever it is drawn small (the thumbnail, then the photo, then the
//     caller's placeholder, lazily), so a module's list stops unpacking every
//     original at once; and `printLabel` with its `LabelJob` — a price label
//     sent to the receipt printer as the head's own dots, with no print
//     dialog (`TechDocs/POS_CLOTHING.md` «L2b»).
// 27 (2026-12-11): bank card terminals as online modules, one bank a module
//     (TechDocs/POS_MODULE_SLOTS.md «Платіжний термінал»,
//     TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md). Two new slots:
//     `checkout.cardTerminal` — a module's `CardTerminal` the payment screen
//     sends «Картка» and the card part of «Змішана» to, the host drawing the
//     wait, the cancel and the lost answer — and `hardware.Card`, a module's
//     own card on the desktop's «Обладнання». `@pos/platform` exports
//     `privatTerminal` / `privatTerminalInterrupt` (the Tauri commands
//     `privat_terminal` / `privat_terminal_interrupt`, host-owned like
//     `printLabel`) and the types `CardTerminal` / `TerminalOutcome` /
//     `TerminalLastOperation` / `PrivatTerminal*`. A 26 host neither draws the
//     slots nor has the commands, so it must not load a terminal module.
// 28 (2026-12-16): the till's search box reads a code in every vertical
//     (track ТП, phase ТП4-А, TechDocs/POS_TILL_SEARCH.md §12).
//     `@pos/platform/ui` exports «Точний збіг» — `CodeStrip` (with
//     `CodeRowState`, `CLOTHING_AMBIGUOUS` / `DEFAULT_AMBIGUOUS`) — and the box
//     around it, `useCodeSearch` (with `CLOTHING_WORDS` / `DEFAULT_WORDS` and
//     its types), plus `codeCards` / `isCodeWord` / `tileArticleNote`. The
//     change of meaning the name snapshot cannot see: they read the fields
//     `useSalesCatalog` gained in 2.11.3 (the option `code`, `codeHits`,
//     `gridQuery`, `gridFailedFor`, `lookupCode`), and 2.11.1 / 2.11.2 are
//     platform 27 without them — so a module drawing the strip must not load
//     there. The hook still reads a catalog without them as «no strip».
//     Track ДК's terminal modules (#611, #612) were to bump to 28 as well:
//     whichever merges first bumps, the others add their reason here under
//     the same number while no 28 build is published.
// 29 (2026-12-28): SSI's «ECR JSON» protocol for the card terminal slot
//     (TechDocs/POS_CARD_TERMINAL_SSI.md) — monobank's, PUMB's (Verifone
//     X990, Newland 950), Pivdennyi's, Ukreximbank's and A-Bank's terminals.
//     The barrel exports `ssiTerminal` / `ssiTerminalInterrupt` (the Tauri
//     commands `ssi_terminal` / `ssi_terminal_interrupt`) and the types
//     `SsiTerminalOp` / `SsiTerminalReply` / `SsiTerminalMessage`. Additive:
//     a module built for 28 loads here unchanged; the `ssi-terminal` module,
//     built for 29, must not load on a 28 host (2.12.x), which has no command.
export const PLATFORM_VERSION = 29;

/**
 * Build version of this bundle — the host web/cashier build, or a module-remote
 * built from its own checkout. Stamped by every Vite config as
 * `__POS_APP_VERSION__` (`pos/scripts/pkg-version.mjs`, reads `package.json`);
 * `0.0.0-dev` under `vite dev`, where nothing is defined.
 *
 * Reported per module in the boot `session_manifest` telemetry event (roadmap
 * #6) so a version skew between the host and a runtime-loaded remote is visible.
 */
export const POS_APP_VERSION: string =
  typeof __POS_APP_VERSION__ === 'string' ? __POS_APP_VERSION__ : '0.0.0-dev';
