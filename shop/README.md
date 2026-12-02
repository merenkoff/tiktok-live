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
`https://shop.the-live.shop`), `PORT`. Railway: a service whose root directory is `shop/`, built from
`shop/Dockerfile`. A store's own look is `src/theme.ts`.
