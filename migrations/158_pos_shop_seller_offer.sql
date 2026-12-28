-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 158: what a card acquirer (and the law on electronic commerce) asks a
-- website to say and to show.
--
--   pos_online_store.seller        — who sells: { name, tax_id, address },
--                                    shown on the storefront; '{}' = not said.
--   pos_online_store.offer         — the public offer's text, its own page.
--                                    Apart from `texts`: an older online-store
--                                    client replaces that object whole.
--   pos_online_store.complete_only — show only goods that have a photo AND a
--                                    description; one of them added later puts
--                                    the goods on the website by itself.
--
-- No personal data is written here: the seller is copied, inside the database,
-- from the requisites the store's own ПРРО gave (`pos_fiscal_settings`).
--
-- One store is filled in — ONCE, on the boot that adds the columns, so what
-- its owner changes afterwards stays changed. Re-runnable.

DO $once$
DECLARE
  v_store BIGINT;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'pos_online_store' AND column_name = 'seller'
  ) THEN
    RETURN;
  END IF;

  ALTER TABLE pos_online_store
    ADD COLUMN seller JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(seller) = 'object'),
    ADD COLUMN offer TEXT,
    ADD COLUMN complete_only BOOLEAN NOT NULL DEFAULT FALSE;

  SELECT s.id INTO v_store
    FROM pos_stores s JOIN pos_online_store o ON o.store_id = s.id
   WHERE s.slug = 'evelin';
  IF v_store IS NULL THEN
    RETURN;
  END IF;

  -- The seller, as the ПРРО registered them. Ten digits is a person (ФОП).
  UPDATE pos_online_store o
     SET seller = jsonb_build_object(
           'name', CASE WHEN r.tax ~ '^\d{10}$' AND r.name !~* '^ФОП\s' THEN 'ФОП ' || r.name ELSE r.name END,
           'tax_id', r.tax)
    FROM (SELECT f.store_id,
                 btrim(f.requisites #>> '{organization,name}') AS name,
                 btrim(f.requisites #>> '{organization,edrpou}') AS tax
            FROM pos_fiscal_settings f) r
   WHERE o.store_id = v_store AND r.store_id = v_store
     AND r.name <> '' AND r.tax ~ '^(\d{8}|\d{10})$';

  UPDATE pos_online_store SET complete_only = TRUE, updated_at = NOW() WHERE store_id = v_store;

  -- The cards the owner takes off the website; the till sells them as before.
  UPDATE pos_products SET online_hidden = TRUE, updated_at = NOW()
   WHERE store_id = v_store AND NOT online_hidden
     AND id IN (6, 37, 39, 42, 44, 50, 51, 52, 54, 55, 58, 62, 64, 65, 67, 69, 72, 79,
                644, 657, 658, 670, 672, 679, 681, 682, 729, 733, 734, 735, 736,
                1219, 1485, 1492, 1495, 1496, 1509, 1567, 1611, 1612, 1613, 1614);

  -- The one card with a photo and no words.
  UPDATE pos_products
     SET online_name = COALESCE(online_name, 'Ромпер плюшевий «Зірочки», темно-синій'),
         description = 'Плюшевий ромпер темно-синього кольору в білих зірочках, з довгим рукавом і м''якими манжетами.',
         updated_at = NOW()
   WHERE store_id = v_store AND id = 332 AND COALESCE(btrim(description), '') = '';

  UPDATE pos_online_store SET offer = $offer$Редакція від 28 грудня 2026 року.

1. Загальні положення

Цей документ — публічна оферта: пропозиція продавця, зазначеного внизу цієї сторінки (далі — Продавець), укласти договір купівлі-продажу товарів, представлених на цьому сайті. Прийняти її може будь-яка дієздатна особа (далі — Покупець). Умови договору однакові для всіх покупців.

Договір укладається в електронній формі за Цивільним кодексом України (статті 633, 641), Законом України «Про електронну комерцію» та Законом України «Про захист прав споживачів».

2. Як укладається договір

Покупець обирає товар і розмір, додає їх у кошик, вказує ім'я, телефон, спосіб доставки й оплати та натискає «Підтвердити замовлення». Перед цим він може перевірити й змінити склад замовлення та свої дані. Натискання цієї кнопки означає, що Покупець ознайомився з умовами оферти й приймає їх.

Після оформлення Покупець бачить на сайті номер замовлення, його склад і суму. Продавець телефонує або пише, щоб підтвердити розмір і доставку. Якщо замовленого товару не виявилося, Продавець повідомляє про це, а сплачені за нього гроші повертає повністю.

3. Товар і ціна

Назва, фото, опис, розміри, ціна й наявність указані на сторінці товару. Відтінок на екрані може трохи відрізнятися від справжнього.

Ціни вказані в гривнях, остаточні й містять усі податки. Вартість доставки в ціну товару не входить. Після оформлення замовлення ціна товарів у ньому не змінюється.

4. Оплата

Доступні способи оплати показані під час оформлення замовлення й описані на сторінці «Доставка, оплата й повернення».

Коли на сайті доступна оплата карткою, платіж приймає сервіс LiqPay (АТ КБ «ПриватБанк») на своїй захищеній сторінці. Даних картки Продавець не отримує й не зберігає.

На кожну покупку Продавець видає фіскальний чек — паперовий або електронний.

5. Доставка

Способи, строки й вартість доставки вказані на сторінці «Доставка, оплата й повернення». Продавець передає товар для доставки не пізніше ніж за 30 днів від укладення договору, якщо сторони не домовилися про інше.

Під час отримання перевірте товар і цілість пакування. Якщо щось не так, повідомте Продавця.

6. Обмін і повернення

Покупець може відмовитися від договору й повернути товар належної якості протягом 14 днів від дня його отримання, якщо річ не носили й не прали, збережено її товарний вигляд і бирки. Виняток — товари, які за законодавством обміну й поверненню не підлягають.

Якщо товар має недолік, Покупець може вимагати заміни, зниження ціни, безоплатного усунення недоліку або повернення грошей — як установлює Закон України «Про захист прав споживачів».

За покупку, оплачену карткою на сайті, гроші повертаються на ту саму картку. Порядок обміну й повернення описано на сторінці «Доставка, оплата й повернення». Ці умови не обмежують прав, які Покупець має за законом.

7. Персональні дані

Щоб виконати замовлення, Продавець обробляє ім'я, телефон, адресу доставки й коментар Покупця, а для речей, заброньованих в ефірі, — також його нік. Дані передаються лише тим, хто потрібен для виконання замовлення: службі доставки, платіжному сервісу та постачальнику програми, на якій працює магазин.

Покупець має права, визначені Законом України «Про захист персональних даних», зокрема може дізнатися, які його дані обробляються, виправити їх або попросити видалити. Для цього достатньо звернутися до Продавця за контактами на цій сторінці.

8. Відповідальність і спори

Сторони відповідають за невиконання договору за законодавством України. Звернення й претензії Продавець приймає за контактами на цій сторінці. Якщо домовитися не вдалося, спір вирішує суд за законодавством України.

9. Строк дії

Оферта діє від дня публікації на цьому сайті й до її зміни або відкликання. Нова редакція публікується на цій сторінці. До кожного замовлення застосовується редакція, що діяла в день його оформлення.$offer$
   WHERE store_id = v_store;
END
$once$;
