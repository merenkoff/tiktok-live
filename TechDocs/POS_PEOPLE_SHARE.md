# Гості закладів → база людей транспорту

Власник платформи (2026-12-02): одна база людей у проєкті транспорту (`drivling/kyiv-malyn-booking`, вкладка
«Люди» на malin.kiev.ua). LiveShop передає туди гостей закладів, яким власник увімкнув галочку в супер-адмінці,
щоб бачити, хто і як користується його сервісами, і готувати аудиторії для реклами закладів (акції, новорічні
подарунки). Дизайн бази людей — `Docs/people.md` у репозиторії транспорту.

## Галочка закладу

`pos_stores.people_share` (міграція 136), за замовчуванням вимкнена. Пише лише супер-адмін:

- `GET /api/pos/super/stores/:id/people` — галочка, місто, з якого моменту ввімкнено, чи налаштована відправка,
  скільки гостей з міткою за 30 днів;
- `PUT /api/pos/super/stores/:id/people` — `{ people_share, people_city }`; журнал супер-адміна — `store.people`.

У супер-адмінці: магазин → «Модулі» → розділ «Гості → база людей транспорту». Вмикати лише закладу, у правилах
якого гостю сказано про участь в акціях. Увімкнення ставить `people_share_at`: клієнти, продажі й онлайн-замовлення
до цього моменту не передаються ніколи.

«Шабля» (`shablya`, ідея власника закладу) вмикається міграцією 136 один раз — на тому запуску, що додає
колонки, з містом `Malyn`. Вимкнена потім у супер-адмінці, вона вже не вмикається сама.

## Мітка гостя

Cookie `ls_guest` — випадковий id (`g` + 24 символи), без імені, номера й столу. `Path=/`, 395 днів, `HttpOnly`,
`Secure`, `SameSite=Lax`. Ставиться і продовжується на `/m/:token` і `/m/:token/d/:id` лише закладу з галочкою
(`src/pos/people-share/guest-cookie.ts`, список закладів читається раз на хвилину). Гість на сторінці нічого не
бачить: розмітка, скрипти й запити меню не змінились. Іншим закладам cookie не ставиться, і їхній журнал
відкриттів лишається журналом сторінок (099).

Пише id гостя в `pos_menu_opens.guest_id` і, коли гість замовляє з меню, в `pos_guest_orders.guest_id`.

## Відправка

`src/pos/people-share/export.ts`, cron щохвилини в `src/index.ts`. Курсор на кожне джерело в
`pos_people_share_cursors`, пачки до 200 подій, підпис як чекає база людей:

```
X-People-Timestamp: <unix-секунди>
X-People-Signature: v1=<hex HMAC-SHA256(PEOPLE_INGEST_SECRET, "<timestamp>.<тіло>")>
```

Курсор рухається лише після відповіді 2xx; база тримає одну подію на `id`, тож повтор нешкідливий. Рядки молодші
за 30 с чекають наступного тіку.

| Джерело | Подія | `id` | `guestId` | Що ще |
|---|---|---|---|---|
| `pos_menu_opens` з `guest_id` | `menu_open` / `dish_open` | `ls:open:<id>` | cookie | стіл, мітка посилання |
| `pos_guest_orders` з `guest_id` | `guest_order` | `ls:gorder:<id>` | cookie | стіл |
| `pos_customers` з `people_share_at` | `customer_added` | `ls:cust:<id>` | `cust:<id>` | імʼя, номер |
| `pos_sales` клієнту, `completed`, з `people_share_at` | `pos_sale` | `ls:sale:<id>` | `cust:<customer_id>` | сума, імʼя, номер |
| `pos_online_orders` з `people_share_at` | `online_order` | `ls:oorder:<id>` | `cust:<customer_id>` або `order:<id>` | сума, джерело, імʼя, номер |
| `pos_guest_feedback` з `people_share_at` | `review` | `ls:review:<id>` | cookie або `review:<id>` | оцінка, чипи словами, коментар, до 8 оцінених страв, стіл, звідки (`menu`/`bill`), номер |

Місце — `{ id: slug, name, city: people_city }`.

Відгук гостя (084) іде тихо, сервером: сторінка меню не змінюється, гість нічого не бачить. Cookie гостя
дописується в `pos_guest_feedback.guest_id` після відповіді, як у замовлення. Номер з відгуку йде разом з ним
(рішення власника, 2 грудня 2026): тут його стирає `wipeGuestFeedbackPhones` через 90 днів, у базі людей
транспорту він лишається. Відгуки там читають агенти аналізу.

## Railway (LiveShop → tiktok-live)

- `PEOPLE_INGEST_URL` = `https://kyiv-malyn-booking-production.up.railway.app/people/events`
- `PEOPLE_INGEST_SECRET` — той самий рядок, що в сервісі kyiv-malyn-booking.

Без них мітки збираються, але нікуди не йдуть (супер-адмінка так і пише).

## Далі

- Непомітна склейка з id браузера сайту транспорту (`webId`) через `malin.kiev.ua/hop.html` — `PEOPLE_HOP_URL`.
- Мітка на вітрині магазину (shop.the-live.shop).
