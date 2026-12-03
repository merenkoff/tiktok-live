# Railway: підняти POS (каса одягу)

POS ділить **той самий Postgres**, що й LIVE API. UI каси — окремий сервіс (як admin), API — існуючий backend, що слухає порт `API_PORT` (`src/index.ts`; змінну `PORT` від Railway він не читає, тож порт у доменах сервісу має збігатися з `API_PORT`).

Сайт як і раніше: **адмінка + каса в браузері**. Десктопна каса (Tauri 2, окремий entry) — не цей деплой, див. [[POS_DESKTOP]].

## Архітектура

```
[POS UI service]  --HTTPS-->  [API service]/api/pos + /pos-uploads
       |                              |
   custom domain                 custom domain / railway.app
                                      |
                               [Postgres plugin]
```

Таблиці: `pos_*` (міграції `002`, `003`). Фото: `data/pos-uploads` на **API**-сервісі.

## 1. API service (існуючий)

Після цього деплою Dockerfile:

- копіює `migrations/`
- на старті: `node dist/pos/migrate.js && node dist/index.js` (idempotent)

### Env (Variables)

| Variable | Значення |
|----------|----------|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (якщо ще не стоїть) |
| `DB_SSL` | `true` (зазвичай потрібно для Railway Postgres) |
| `CORS_ORIGINS` | повний URL POS UI **без** слеша в кінці, кілька через кому. Приклад: `https://pos-xxx.up.railway.app,https://kasa.yourdomain.com`. Origin десктоп-каси (`https://tauri.localhost`) уже в коді `src/api.ts`; додатково в env не обов’язково. |
| `NODE_ENV` | `production` |
| `POS_SECRETS_KEY` | 32 байти base64 — шифрування ПРРО-кредів ([POS_FISCAL_CHECKBOX_SETUP.md](prro/checkbox/POS_FISCAL_CHECKBOX_SETUP.md) п. 0.1) |
| `POS_SUPER_PASSWORD` | пароль супер-адмінки `/super` (усі магазини: модулі та їхні джерела), ≥ 12 символів — [POS_SUPER_ADMIN.md](POS_SUPER_ADMIN.md). Не задано → сторінка вимкнена |
| `OPS_TELEGRAM_BOT_TOKEN`, `OPS_TELEGRAM_CHAT_ID` | *(опц.)* бот і чат оператора: нова заявка з сайту, зачинені двері входу супер-адміна, зранку — магазини, що замовкли ([CRM_LEADS.md](CRM_LEADS.md), L4). Не задано → нічого не шлеться. `OPS_TELEGRAM_LEAD_PHONE=1` — класти телефон ліда в повідомлення (типово ні); `OPS_SUPER_URL` — адреса `/super` для посилань |
| `LICENSE_KEY` | *(опц.)* підписаний ліцензійний токен інсталяції — [POS_LICENSING.md](POS_LICENSING.md), фаза 2. Перевіряється локально; беззвучний пінг сумісності нічого не вимикає. Не задано → статус `unlicensed`, POS працює далі |
| `LICENSE_SERVER_URL` | *(опц.)* сервер активації для пінга, типово `https://the-live.shop` |
| `PEOPLE_INGEST_URL`, `PEOPLE_INGEST_SECRET` | *(опц.)* гості закладів з галочкою «Гості → база людей транспорту» йдуть у базу людей malin.kiev.ua ([POS_PEOPLE_SHARE.md](POS_PEOPLE_SHARE.md)). URL — `https://kyiv-malyn-booking-production.up.railway.app/people/events`, секрет — той самий, що в kyiv-malyn-booking. Не задано → мітки збираються, нічого не шлеться |
| `PEOPLE_HOP_URL` | *(опц.)* `https://malin.kiev.ua/hop.html`: перше відкриття меню закладу з галочкою в браузері, і далі одне раз на 30 днів, непомітно проходить через сайт транспорту, і база людей склеює гостя з відвідувачем зупинок ([POS_PEOPLE_SHARE.md](POS_PEOPLE_SHARE.md)). Потрібен ще `PEOPLE_INGEST_SECRET`. Не задано → без склейки |

Решту LIVE-змінних не чіпай.

### Volume (фото товарів)

Без volume файли зникнуть після redeploy:

1. API service → **Settings → Volumes**
2. Mount path: `/app/data/pos-uploads`
3. Redeploy API

**Наслідок: API — одна репліка.** Railway не дозволяє репліки на сервісі з томом («Replicas cannot be
used with volumes»), тож кеші, ліміти й сесії в пам'яті процесу (меню гостя, `guest-orders`,
`superAuth`, ПРРО, LIVE-сесії) правильні за конструкцією. Що зламається з другим інстансом і в якому
порядку це робити — `POS_SINGLE_INSTANCE.md`. Redis на Railway у цьому проєкті немає.

### Перевірка API

```bash
curl -s https://<API_HOST>/health
curl -s -X POST https://<API_HOST>/api/pos/auth/staff/pin \
  -H 'content-type: application/json' \
  -d '{"store_slug":"demo","pin":"1234"}'
```

Якщо міграції пройшли, PIN demo відповість токеном (або 401 якщо seed не робили).

### Seed демо (опційно, один раз)

One-off на API service (Railway shell / one-off run), з тим самим `DATABASE_URL`:

```bash
node -e "console.log('use local: npm run pos:seed')"
```

Локально проти Railway DB небезпечно; краще:

```bash
# у контейнері API після migrate, якщо seed зібраний у dist:
node dist/pos/seed.js
```

Якщо `dist/pos/seed.js` немає в образі — запусти seed локально з `DATABASE_URL` з Railway (обережно) або додай seed у CI окремо. Демо після seed: store `demo`, PIN продавця `1234`, owner `owner@demo.shop` / `owner123`.

## 2. Новий сервіс POS UI

1. **New Service** → Deploy from GitHub repo `tiktok-live`
2. Root Directory: **`pos`**
3. Builder: Dockerfile (`pos/Dockerfile`)
4. **Build Arg** (обов’язково):

   | Name | Value |
   |------|--------|
   | `VITE_API_BASE` | публічний URL API, напр. `https://creative-trust-….up.railway.app` |

   У Vite це bake-in на етапі `npm run build`. Після зміни URL — **Rebuild**.

5. Generate domain або свій домен (каса).
6. Додай цей HTTPS origin у `CORS_ORIGINS` на API → Redeploy API.
7. Start command — `serve dist -l 3002` **без `-s`** (так у `pos/Dockerfile` і
   `pos/railway.json`): `-s` ставить `** → /index.html` попереду правил
   `dist/serve.json`, і `/tablet/*` планшета офіціанта ніколи не дійшов би
   до `tablet.html`. SPA-fallback, редірект `/tablet → /tablet/` і кеш-заголовки
   (`immutable` на `/assets/**`, `no-cache` на `tablet-sw.js` і html) — у
   `pos/serve.json`, який `assemble-web-dist.mjs` копіює в `dist/`
   ([POS_PWA.md](POS_PWA.md) §3). Планшет — той самий сервіс, `/tablet/`.

## 3. Чеклист

- [ ] API задеплоєний з новим Dockerfile (migrate на старті)
- [ ] `CORS_ORIGINS` містить URL каси
- [ ] POS service Root Directory = `pos`, build arg `VITE_API_BASE` = URL API
- [ ] Volume `/app/data/pos-uploads` на API
- [ ] Відкривається каса → логін PIN → каталог
- [ ] Завантаження фото в адмінці POS зберігається після redeploy (volume)

## Локально (нагадування)

```bash
npm run pos:migrate && npm run pos:seed
npm run dev                 # API :3000
cd pos && npm run dev       # UI :3002 (адмінка + каса)
cd pos && npm run dev:cashier   # лише каса :3003
cd pos && npm run tauri:dev     # вікно Tauri, див. [[POS_DESKTOP]]
```

## Troubleshooting

| Симптом | Що перевірити |
|---------|----------------|
| CORS error у браузері | `CORS_ORIGINS` = точний origin каси (`https://…` без `/`) + redeploy API |
| CORS error у Tauri | origin `https://tauri.localhost` (або `http://tauri.localhost`) має бути в allowlist `src/api.ts` — див. [[POS_DESKTOP]] |
| API 404 на `/api/pos` | старий деплой без `src/pos`; потрібен цей коміт |
| Фото 404 | volume + API віддає `/pos-uploads/`; `VITE_API_BASE` на UI |
| 502 `connection refused` на домені API | порт домену (Settings → Networking) має збігатися з `API_PORT`; 2026-09-30 `the-live.shop` → 3000 (відповідає), а `www.the-live.shop` і `*.up.railway.app` → 8080 (502) |
| Порожня каса / login fail | migrate + seed; ті самі Postgres credentials |
| `VITE_API_BASE` не діє | змінна має бути **Docker build arg**, не лише runtime env |
