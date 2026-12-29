# Storefront (`shop/`)

The online store's storefront — track ІМ, phase ІМ4 (`TechDocs/POS_ONLINE_STORE.md`, «Що зроблено в ІМ4»).
Private: not part of the public mirror.

One service for every store: `shop.the-live.shop/<store code>`. Server-rendered pages over the POS
storefront API (`/api/pos/public/shop/:key/*`), one small script for the cart and the checkout
(`public/shop.js`). The buyer's browser talks only to this server; `/<code>/api/*` passes the order,
Nova Poshta's address book and the cart's fresh prices on to the API.

```bash
npm ci
npm run dev        # SHOP_API_BASE=http://localhost:3000 SHOP_PUBLIC_BASE=http://localhost:3010 PORT=3010
npm test           # the API is faked; no database
npm run build && npm start
```

Environment: `SHOP_API_BASE` (default `https://the-live.shop`), `SHOP_PUBLIC_BASE` (default
`https://shop.the-live.shop`), `SHOP_SHARED_HOSTS` (more hosts that serve every store by path, comma separated),
`PORT`.

A store's own domain (ІМ6): any host that is not shared (the public base's, `SHOP_SHARED_HOSTS`, `*.up.railway.app`,
`localhost`) is looked up in the API (`/api/pos/public/shop-domain/:host`, a minute in memory) and serves that store at
the root — `rewriteUrl` moves it under the internal `/_h/<host>` prefix, and every store route is registered under both
`/:code` and `/_h/:host`. Once the super admin makes a domain primary, the shared address and the store's other domains
send pages there (302) and every canonical link points at it. Domains are written only on the super admin's store page,
tab «Інтернет-магазин»; DNS and the certificate are Railway's and Cloudflare's. Railway: a service whose root directory is `shop/`, built from
`shop/Dockerfile`. A store's own look is `src/theme.ts`.

Card payment on the site (track ОП, ОП5; `src/payment.ts`): the order's page has «Перейти до оплати», a plain form to
`/<code>/order/<uuid>/pay`. That page asks the API where the buyer goes and leads there — by its own refresh to plata by
mono's address, or by a form to LiqPay, whose origin only this page's `form-action` allows. An address outside
`ACQUIRER_ORIGINS` / `PAGE_HOSTS` is never followed. The buyer comes back to `/order/<uuid>?paid=1`, which asks the API
again every 5 s for a minute. `?pay_test=<token>` (the owner's test link from the module) keeps a day's cookie on this
store's pages; every call then carries `x-shop-pay-test`, and nothing of it is cached. Deploy after the API that answers
`card` (ОП5-А): before it, card payment is simply not offered.
