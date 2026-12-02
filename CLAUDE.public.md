# CLAUDE.md

Guidance for Claude Code — or any other coding agent, or a person — working in this repository.

## What this repository is

The open part of **The Live Shop**: the backend, the point-of-sale platform with its bundled modules, the desktop cashier, the retired LIVE admin and the marketing site. It is source-available under the OwnNet Source License 1.1 — read `LICENSE`, `NOTICE` and the licence section of `README.md` before reusing anything.

It is an **automatic export**. Development happens in a private monorepo (`merenkoff/liveshop`); every commit of its `main` is replayed here with the private paths removed and an `Exported-From:` trailer added. What follows from that:

- Nothing is committed to `main` here by hand — the export only fast-forwards, so a stray commit would stop it. A pull request opened here is applied in the source repository and arrives with the next export (inbound terms: `LICENSE`, section 6).
- In a commit message `merenkoff/liveshop#12` is a pull request of the source repository; a pull request of this repository made before the split is written `merenkoff/tiktok-live#399`.
- Comments and documents sometimes point at a design document under `TechDocs/` that is not here. Those stay with the private modules; where one is missing, the code and its tests are the reference.

### What is not here

The **online-only modules** — `pos/private-modules.json` is the list: the flowers, café and grocery verticals, `tables`, `pass` («Роздача», what of a round the waiters carried), `remote-kitchen` («Віддалена кухня», a cafe's till asking another store's kitchen for a time and paying its dishes with its own receipt), `debts`, `tiktok-live`, the two ПРРО cabinets (`fiscal-checkbox`, `fiscal-cashalot`) and their shared `fiscal-core` library. They reach a store as signed bundles named in `pos_stores.module_remotes`; the server routes, services and migrations they call are part of this backend.

- A store runs without them. The clothing vertical ships in the host, and a store whose own vertical module is missing falls back to its catalog (`resolveSalesCatalog`, `pos/src/modules/verticals.ts`).
- `npm run check:private-imports` (in `pos/`) keeps open code from importing a private module — go through `@pos/platform` instead — and one private remote from importing another: each is its own bundle, released and switched on per store on its own, so what two of them share lives in the host or in a library.
- `pos/package.json` still names scripts for those bundles (`build:tables-remote`, …). Their Vite configs are not here, so they fail — that is expected. End-to-end specs that need a private bundle skip themselves.
- You can write a module of your own against `@pos/platform`: start from `TechDocs/POS_MODULE_REMOTE_POC.md` and `TechDocs/POS_MODULE_SLOTS.md`.

## Repo layout — separately deployed apps, one Postgres

- **root (`src/`)** — Fastify + TypeScript backend. Owns the database and serves the REST/WebSocket API for LIVE automation and for the POS. One replica by design (it mounts the uploads volume and keeps in-process caches and limiters): `TechDocs/POS_SINGLE_INSTANCE.md`.
- **`pos/`** — React + Vite SPA for the point of sale, with a Tauri 2 desktop shell («LiveShop POS») for an offline cashier and a tablet PWA for waiters. Own `package.json`.
- **`admin/`** — React + Vite SPA of the TikTok LIVE side. Retired: its login is a notice pointing at the POS. The code and its tests stay.
- **`site/`** — the marketing site (React + Vite + Tailwind, statically prerendered). Not a separate deployment: the `Dockerfile` builds it and the root API serves `site/dist`.

Each of `admin/`, `pos/` and `site/` has its own `node_modules` and dev server — `cd` into it (or use `npm --prefix`). Root `npm` scripts only touch `src/`.

## Commands

### Root backend (`src/`)
```bash
npm run dev          # tsx watch src/index.ts — API on :3000
npm run build        # tsc -> dist/
npm run typecheck
npm run lint
npm test             # vitest, src/__tests__ (needs Postgres)
npx vitest run src/__tests__/parser.test.ts
npm run pos:migrate  # apply the pos_* migrations
npm run pos:seed     # demo store, products and staff; prints the logins
npm run docker:deps  # local Postgres on :5433 (and Redis on :6380, which src/ does not use)
```

### POS (`pos/`)
```bash
npm run dev            # web (admin + cashier) on :3002, proxies the local API on :3000
npm run dev:cashier    # cashier-only entry on :3003 (the one Tauri opens)
npm run build          # tsc --noEmit && vite build -> dist/
npm run lint
npm test
npm run test:coverage  # gate: module platform + pure helpers ≥80 % lines, ≥70 % branches
npm run test:e2e:install && npm run test:e2e   # Playwright against `vite preview`, routes mocked
npm run tauri:dev      # the desktop window
```
`pos/TESTING.md` describes the test stack; `pos/UI_CASHIER.md` the UI conventions.

### Admin (`admin/`) and site (`site/`)
```bash
cd admin && npm run lint && npm test && npm run build
cd site && npm run dev      # :3005
cd site && npm run build    # client build, SSR build, prerender -> dist/
cd site && npm run sitemap:stamp   # after changing what a page says; commit sitemap-lastmod.json
```

### Running the POS locally
```bash
cp .env.example .env     # DB on localhost:5433
npm run docker:deps
npm run pos:migrate
npm run pos:seed         # store `demo`
npm run dev              # API :3000
cd pos && npm run dev    # http://localhost:3002
```
`vite dev` is enough while a store uses only bundled modules. A **runtime-loaded** module resolves `@pos/platform` through the import map that only a build has — for one, use `npm run build:local` and `npm run preview:local`. Mind the trap: a plain `npm run build` bakes `https://the-live.shop` into the shared platform chunk unless `VITE_API_BASE` is set, so a "local" build made that way talks to someone else's production. `build:local` points it at `http://localhost:3002`.

## Architecture, briefly

**LIVE automation** (`src/`): multi-tenant — each seller account has one settings row and at most one running session, held in memory by `SessionManager`. A TikTok comment is parsed (`parser.ts`), reserved (`reservations.ts`), completed through a Telegram bot, and shipped with a Nova Poshta label. Every per-seller setting lives in `user_settings`, never in the environment; environment variables are infrastructure only — except the Nova Poshta key, which a POS store now keeps itself, encrypted (`pos_delivery_settings`, migration `130`, `src/pos/delivery/`; owner routes `/api/pos/delivery/*`, open only to a store running `tiktok-live` or `online-store`): the broadcast reads the store's key first and falls back to `user_settings`, an edit of the broadcast's settings follows onto every store that broadcasts as that account (a store whose copy cannot follow loses its key, so the fresh fallback wins), a key cleared on the store is cleared in the broadcast's settings too, a failed Nova Poshta request never logs the key, and an existing key is copied over once at boot. Each route awaits its own auth — do not reintroduce a `preHandler` auth hook in `src/api.ts`.

**POS backend** (`src/pos/`): a Fastify plugin at `/api/pos` over `pos_*` tables. Sales are idempotent on `client_uuid`. What a store sells is its **vertical** (`pos_stores.vertical`, definitions in `src/pos/verticals/`): it decides the product attributes, the units and which module draws the catalog half of the sell screen. Every variant write goes through `normalizeVariant`, which derives the stored `label` — a client never sends one. Fiscal (ПРРО) adapters and all their credentials live in the backend (`src/pos/fiscal/`). Stores of one owner may form a **store group** (migration `128`, `src/pos/store-groups.service.ts`, written only by the super admin at `/api/pos/super/store-groups*`): its one person (`pos_people`) holds the password, each store's owner row is tied to it by `person_id` and keeps none of its own (a CHECK insists, so a reader that forgets the person lets nobody in), and the files that name `password_hash` / `pin_hash` are held to a list by `src/__tests__/pos.credential-readers.test.ts`. A store with the `online-store` module sells on its website through `src/pos/online-store/` (migration `131`): a public storefront API `/api/pos/public/shop/:key/*` that is a projection with «in stock / not» per size and never the till's catalogue, orders that hold their goods through the same `pos_stock_reserved` view parked carts use (redefined after `042` on every boot) until they lapse, are sold, cancelled or released by hand, a sale that closes an order with `online_order_id` at the order's prices, and a Nova Poshta waybill made from an order on the store's sender references (migration `132`, `src/pos/online-store/waybill.service.ts`) — the order is marked before Nova Poshta is asked, and a request that got no answer leaves it in doubt, so the next waybill needs the clerk's `confirm_retry` rather than silently making a second paid document; the sticker's address carries the store's key, so the server fetches the PDF itself. A store's own storefront domains (migration `135`, `src/pos/store-domains.service.ts`) are written only by the super admin (`/api/pos/super/stores/:id/domains*`, journalled); the storefront asks whose a host is through `GET /api/pos/public/shop-domain/:host`, answered only while that store's storefront is on, and at most one domain per store is primary. The owner keeps the key and picks the sender (from the account's own lists and the Nova Poshta address book) on «Доставка», `/admin/delivery` (`pos/src/pages/admin/DeliveryPage.tsx`), shown only where `tiktok-live` or `online-store` is connected.

**Migrations**: the ordered list is `src/pos/migrations.ts` and nowhere else. The runner keeps no tracking table — **every file is re-applied on every container start**, and the API comes up only if that succeeds. So every migration must be re-runnable, and a later file may not break an earlier one's re-run. `src/__tests__/pos.migrations-idempotent.test.ts` is what remembers this. A demo store's migration rebuilds its catalogue when its version is bumped, and so deletes its variants: a new table that RESTRICTs a variant must be cleared there too (behind a `to_regclass` guard when it comes later), or that rebuild — and the API — fails on the boot after the next bump. `src/__tests__/pos.demo-rebuilds.test.ts` checks every such file against `pg_constraint`.

**POS front end** (`pos/src/`): three entries sharing components and one store — web (`main.tsx`, everything incl. `/admin`), desktop (`cashier-main.tsx`, the only shell that writes offline: IndexedDB snapshot, local PIN check, an outbox that syncs), tablet (`tablet-main.tsx`, reads offline, writes online). `TechDocs/POS_DESKTOP.md` and `TechDocs/POS_PWA.md`.

**Modules**: features live under `pos/src/modules/*` behind a `ModuleDescriptor`; a store's `enabled_modules` and `module_remotes` decide what it runs. The owner switches the bundled modules (`enabled_modules`); which online modules a store runs, and from which release, is the super admin's alone — the owner's `PATCH /api/pos/store` ignores `module_remotes`. The super admin connects one with a tick from the **module catalog** (migration `120`, `src/pos/module-catalog.service.ts`, `/api/pos/super/modules*`): `pos_module_catalog` says what a module is and which release is current, `pos_module_releases` lists the releases the server has heard of, and `PATCH /api/pos/super/stores/:id { connect: [ids] }` has the server compose each `module_remotes` entry from the card and its current release. A new release only registers — a private module's by its upload, an open one's by the «Register the release» step of the Module Release workflow (`POST /api/modules/register/:id/:version`); it reaches the tills when the operator rolls it out from the module's page (migration `121`, `src/pos/module-rollout.service.ts`): a trial on the stores named, then every store that is not pinned, each act journalled with the address every store had before, so a rollback is one request. A pin (`pos_module_pins`) keeps one store's module on the version it runs. The server also keeps a registry of the tills each store runs (migration `126`, `src/pos/devices.service.ts`): the desktop and the tablet say their program and `@pos/platform` version to their own server (`POST /api/pos/devices/hello`, sent by `pos/src/offline/deviceHello.ts` after a sign-in, when the build or its platform changes and every six hours; never the web cabinet), a desktop built before that is noted by its `X-POS-Device-ID` header with its versions unknown, and the super admin reads which tills do not load an online module their store runs (a bare-URL override of a module the app ships is never missing: the till keeps its own copy) (`GET /api/pos/super/devices`, `src/pos/super-devices.service.ts`) — a till's key never leaves the server, and nothing personal is kept. The operator of a deployment keeps a ledger of what each store pays for (migration `127`, `src/pos/super-billing.ts` + `super-billing.service.ts`, `/api/pos/super/billing*` and `/api/pos/super/stores/:id/billing*`): a tariff with its agreed price, the tills it includes, the last paid day, paid extras (modules priced in `pos_billing_addon_prices`) and payments written down by hand; the server only COUNTS what a store is over (the paid day passed, more devices at work than the tariff includes — desktop tills and tablets or phones together, the tariff widened by the extras on the account that add devices (`ADDON_EXTRA_DEVICES`: the waiters' `pass` adds four), a paid module connected that is not on the account) and nothing there blocks, limits or slows a store. A free launch is a flag on the account rather than a tariff (migration `129`): the account carries the tariff the store goes on to, `launch_free` + `launch_until` (NULL — no end date yet); while it runs nothing is charged, extras included, and once its last day passes the paid time counts as having run to it; a one-time extra taken during the launch waits for the operator to write down whether it was paid (`POST /api/pos/super/stores/:id/billing/addons/:moduleId/settle`), and an extra may carry a price of its own for one store, 0 ₴ included. The one thing a store may be shown is the operator's notice (`src/pos/store-notice.ts`, `PUT/DELETE /api/pos/super/stores/:id/notice`): one line of text in `store.license_notice`, the field of the session answer the licence notice uses, so the same strip draws it in every shell — to the owner alone or to all staff; it is the only billing table a store session reads, and a notice sent because a store was over its account remembers what it was over (`issue_keys`) and is taken back by the first ledger write that leaves none of that — one sent to a store over nothing stays until the operator takes it back, and while the copy shows its own licence notice the strip is taken by that one, which the ledger's answers say (`licence_notice`). A release also carries the module's catalog card (migration `125`, `src/pos/module-presentation.ts`): `pos/scripts/sign-remote.mjs` copies the module's entry of `pos/module-presentation.json` into the signed manifest as `presentation`, a module the catalog did not list is listed from its first release with NO current release, and a card that exists takes a release's card only when the operator makes that release current (a rollback of a rollout puts back the card that rollout replaced, kept as `pos_module_rollouts.card_before`) — so a new online module needs an entry in that file, which `pos/src/modules/modulePresentation.test.ts` compares with the module's own `manifest.ts` (here only for the modules whose source is in this repository; a card without one must name a module of `pos/private-modules.json`). Every super-admin write leaves a row in `pos_super_audit` (migration `122`, `src/pos/super-audit.ts`): two hooks on the plugin diff a state read before and after, so a route knows nothing of the journal — but a new writing `/super` route needs an entry in `SUPER_AUDIT`, or the sweep in `pos.super.audit.test.ts` fails; wrong super-admin passwords are counted per address in the database (`src/pos/super-login.ts`). A read that hands out personal data in bulk — the site leads as a CSV, `GET /api/pos/super/leads/export.csv` (`src/crm/export.ts`) — writes its own journal row with the strict `insertAudit` and hands nothing out when that row cannot be written, since the hooks only hear writes; a message anyone without a token can cause (the operator's Telegram «вхід закрито») is held to a ceiling; and a response header a page reads must be listed in `exposedHeaders` in `src/api.ts`, the POS web being another origin. The leads themselves (`src/crm/`) are tied to the store each became (migration `124`), with a funnel (`funnel.ts`) and an optional Telegram message to the operator about a new one (`notify.ts`, env `OPS_TELEGRAM_BOT_TOKEN` / `OPS_TELEGRAM_CHAT_ID`; the lead's phone is left out unless `OPS_TELEGRAM_LEAD_PHONE=1`). The super admin may also open a store's cabinet as its owner for thirty minutes, with a reason (migration `123`): such a session reads what the owner reads and writes only the routes named in `src/pos/core/support.ts` — closed by default, so a new store route that writes is closed to it until it is added there (`pos.support-session.test.ts` sweeps every route) — and each of its writes is journalled BEFORE it is made (a write the journal cannot take is refused); it never outlives the super login that asked for it and ends when the super password changes; on the client it lives in a tab of its own (`pos/src/lib/sessionKeys.ts`). A module — bundled or loaded at runtime — sees the host only through `@pos/platform`, whose surface has a version (`PLATFORM_VERSION`, pinned by `pos/src/platform/surface.test.ts`; bump it when the barrel's exports change). Remote bundles are Ed25519-signed and verified before `import()`. A feature lives in its own module, not inside a vertical: a module never draws inside another module's page, so the host offers slots (`TechDocs/POS_MODULE_SLOTS.md`) — `checkout.Action` beside «Оплатити», `customer.Panel`, `settings.Card`, `analytics.Panels`, `hardware.stations`, and since platform 25 `till.Banner`, a strip over every till screen — and a module may hold «Оплатити» with `useCartStore.setCheckoutHold(moduleId, reason)`, which lifts only its own reason, and put a word on the store's catalog tiles by variant id with `useCartStore.setTileMarks(moduleId, marks)` (platform 25; the vertical's catalog draws it — `ProductTile`'s `note`, or a grey tile when every variant is `blocked`). `TechDocs/POS_MODULE_*.md` cover the mechanism, signing, slots, offline data and what a module may reach inside the desktop app.

**Site** (`site/`): one HTML template per page, prerendered at build time (crawlers do not run JavaScript). Everything it claims about the product comes from `src/lib/productFacts.ts`; JSON-LD is built in `src/lib/jsonLd/` and attached in `routes.tsx`, never rendered from a component.

**Releases**: both release workflows read the Actions variable `RELEASE_ROLE`. Here it is `mirror`: «POS Release» starts from an exported `pos-v*` tag, builds the installers and drafts the GitHub Release — it never commits or moves a tag; «Module Release» publishes only open modules.

## Conventions

- Backend: strict TypeScript, ESM throughout — relative imports carry `.js` even though the source is `.ts`.
- ESLint passes with zero warnings in every app and CI enforces it. `_`-prefixed names may be unused; `no-console` allows `warn`/`error` — in the backend use `logger` (`src/logger.ts`).
- Money is integer kopecks; quantities are whole units of the variant's `unit` (250 g is quantity 250).
- DB-backed tests share `src/__tests__/helpers/pos-fixtures.ts` (`createTestStore` / `dropTestStore`, `buildPosTestApp()`); migrations are applied once per run by `vitest.global-setup.ts`.
- A test that moves a row to «yesterday» moves it on the **store's** calendar (`AT TIME ZONE st.timezone`), never by 24 hours of UTC: on the day the clocks change a Kyiv day is 23 or 25 hours long.
- User-facing text of the POS and the site is Ukrainian; code and comments are English.

## Where to read more

`TechDocs/` holds the open design documents: the module platform (`POS_MODULE_*.md`), `POS_API_VERSIONING.md`, `POS_DESKTOP.md`, `POS_PWA.md`, `POS_LICENSING.md`, `POS_SUPER_ADMIN.md` (the operator's back office as it is: rules, sections, every `/super` route, env vars, jobs), `POS_ONBOARDING.md`, `RAILWAY_POS.md` (deployment), `POS_CLOTHING.md`, `POS_CASH_ROUNDING.md`, the GTIN pipeline (`POS_GTIN_*.md`), and `guides/` — the owner's and cashier's manuals the site publishes. `TechDocs/archive/` is the single-user MVP's documentation, kept as history only.
