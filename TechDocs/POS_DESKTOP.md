# POS Desktop (Tauri 2)

Десктопна каса: те саме React-UI, окремий Vite entry, оболонка **Tauri 2**. Адмінка лишається сайтом. Офлайн (каталог, PIN, продажі, клієнти) — лише в cashier-shell.

Пов’язано: [[RAILWAY_POS]] · [[POS_POST_MVP]] · [`pos/UI_CASHIER.md`](../pos/UI_CASHIER.md)

## Рішення

| Шар | Технологія | Навіщо |
|-----|------------|--------|
| Сайт (Railway `pos/`) | Vite + React SPA як раніше | Адмінка + каса в браузері; деплой не ламаємо |
| Десктоп | Той самий React, entry каси + Tauri 2 | Вікно Win / Mac / Ubuntu 22.04 лише з касою |
| Бізнес-логіка | TypeScript (Zustand, Axios, сторінки каси) | Rust не містить продажів, каталогу, синку |
| Офлайн каса | IndexedDB (Dexie) + черга в TS | PIN, каталог, продажі, клієнти; адмінка/склад — лише онлайн |

**Чому Tauri 2, а не Electron.** Каса — кіоск на слабшому ПК, UI вже веб. Tauri дає системний webview, малий інсталятор і RAM. Slack/Electron має сенс, коли потрібен той самий Chromium скрізь; для цієї каси зайвий. Уся логіка в TS: офлайн не вимагає міграції на Electron.

**Не в скоупі** (станом на першу поставку; ESC/POS і автооновлення відтоді з'явилися — `src-tauri/src/hardware/`, `update.rs`)**:** підпис/нотарізація бінарів, офлайн на сайті адмінки, складські документи офлайн (виняток з 2026-09-09: лист інвентаризації на касі — модуль `stocktake` зі своєю офлайн-чергою, проводка лишається на вебі — [POS_MODULE_OFFLINE_DATA.md](POS_MODULE_OFFLINE_DATA.md)), Rust-SQLite.

```
[Браузер: index.html + App.tsx]
    /admin ─────────────────────────┐
    /register /customers ───────────┤
                                    ▼
[Tauri: cashier.html + CashierApp.tsx] ──► Fastify /api/pos
    /login /register /customers
```

## Два entry

Код каси спільний: `RegisterPage`, `CustomersPage`, `api.ts`, Zustand.

| | Веб | Десктоп |
|--|-----|---------|
| HTML | [`pos/index.html`](../pos/index.html) | [`pos/cashier.html`](../pos/cashier.html) |
| Entry | [`pos/src/main.tsx`](../pos/src/main.tsx) | [`pos/src/cashier-main.tsx`](../pos/src/cashier-main.tsx) |
| Роутер | `BrowserRouter` | `HashRouter` (SPA всередині webview без 404 на `/register`) |
| Роути | повний SPA, див. `App.tsx` | екрани каси (`/login`, `/register`, `/orders`, `/customers`, `/sales`, `/hardware`) + для власника сторінки кабінету з прапорцем `desktop` — лише «Товари» (`/admin/products…`, `/admin/modifiers`, `/admin/tech-cards`) у рамці каси, бо принтери тут (2026-10-19) |
| Shell | `PosShellContext` = `web` | `cashier` |
| Owner після логіну | `/admin` | `/register` |
| Посилання в rail/nav на адмінку | так, для owner | приховані |

Контекст: [`pos/src/shell.tsx`](../pos/src/shell.tsx). Збірка каси: [`pos/vite.cashier.config.ts`](../pos/vite.cashier.config.ts) → `dist-cashier/` (порт **3003**). Сайт як і раніше: `vite.config.ts` → `dist/`, порт **3002**, Dockerfile Railway без змін.

`VITE_API_BASE` bake-in у [`pos/src/lib/urls.ts`](../pos/src/lib/urls.ts). **Десктоп-каса за замовчуванням** б’є в прод API `https://the-live.shop` ([`pos/vite.cashier.config.ts`](../pos/vite.cashier.config.ts)) — після clone `npm run tauri:dev` / `tauri:build` без `.env`. Перевизначити: змінна оточення або [`pos/.env`](../pos/.env) (шаблон [`pos/.env.example`](../pos/.env.example)). Сайт (`npm run dev` / Railway Docker ARG) цим дефолтом не користується.

## Запуск

Потрібні **Node 20+**, **Rust** (rustup) і системні бібліотеки webview.

### Ubuntu 22.04

```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
  librsvg2-dev patchelf build-essential curl wget file
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Актуальний список: [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/).

### Команди (з каталогу `pos/`)

Після clone каса вже ходить на `https://the-live.shop`. Локальний `.env` не обов’язковий.

```bash
# Лише каса в браузері (той самий entry, що Tauri): :3003
npm run dev:cashier

# Вікно Tauri (піднімає dev:cashier сам; перша компіляція Rust ~кілька хвилин)
npm run tauri:dev

# Інсталятор поточної ОС → pos/src-tauri/target/release/bundle/
npm run tauri:build
```

Сайт каса+адмінка лишається `npm run dev` на `:3002` (прокси на локальний API). Для десктопа локальний `:3000` не потрібен.

`tauri.conf.json`: `bundle.targets = all`. Збірка `.msi` / `.dmg` — на відповідній ОС (на Ubuntu вийде AppImage/deb). Автооновлення є (`update.rs`, кнопка на «Обладнанні»; macOS, Linux AppImage, Linux `.deb` і Windows `setup.exe` ставлять самі — `.deb` після пароля адміністратора, Windows `.msi` дає посилання) — див. «Встановлення й оновлення» нижче; code signing — ні.

## Встановлення й оновлення

| ОС | Перше встановлення | Оновлення |
|---|---|---|
| macOS | `curl -fsSL https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-macos.sh \| bash` — збірка не підписана, тож браузерне завантаження Gatekeeper не відкриє | «Обладнання» → «Встановити оновлення», без пароля (якщо бандл належить користувачу; скрипт це забезпечує) |
| Ubuntu / Debian (`.deb`) | `wget -qO- https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-linux.sh \| bash` | «Обладнання» → «Встановити оновлення», система питає пароль адміністратора |
| Linux AppImage | файл зі сторінки релізу | та сама кнопка, без пароля |
| Windows | `irm https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-windows.ps1 \| iex` у PowerShell — збірка не підписана, тож браузерне завантаження зупиняє SmartScreen | «Обладнання» → «Встановити оновлення», без жодного питання (каса встановлена з `setup.exe`; з `.msi` — посилання, скрипт переводить її на `setup.exe`) |

**`install-linux.sh`** (`pos/scripts/`): лише `amd64` з apt/dpkg; бере останній `pos-v*` (або тег аргументом: `… | bash -s -- pos-vX.Y.Z`), завантажує `LiveShop.POS_<версія>_amd64.deb` (curl, а як його немає — wget: на свіжій Ubuntu desktop curl немає, тому в нотатках команда через wget), закриває запущену касу, ставить пакет через `apt-get install` — apt доставляє WebKitGTK, чого `dpkg -i` не робить, — ставить `pkexec`, якщо немає жодного вікна пароля (`pkexec`/`zenity`/`kdialog`), прибирає старий пакет `cloth-pos` (до 2.7.x; дані переносить `legacy_profile.rs`) і запускає касу, якщо це не root і є графічна сесія. Повторний запуск ставить реліз поверх — так касу оновлюють, коли кнопки немає.

**Оновлення `.deb` з каси.** Бандлер позначає програму всередині `.deb` (`tauri::utils::platform::bundle_type()` = `Deb`), і плагін апдейтера сам бере з `latest.json` запис `linux-x86_64-deb` (підписаний тим самим ключем, що й решта), пише пакет у тимчасову теку і запускає `dpkg -i` від root: через `pkexec` (системне вікно пароля), інакше вікно `zenity`/`kdialog` + `sudo -S`, інакше `sudo`, якому в програмі без термінала нема де спитати. Тому `update.rs` (`linux_self_update`) пропонує кнопку лише там, де є одне з цих вікон, і каже UI `asks_admin_password` — «Обладнання» пише під кнопкою, що система спитає пароль адміністратора. Після встановлення `app.restart()` запускає новий `/usr/bin/liveshop-pos` (шлях закешовано на старті, файл на місці). Обмеження:

- **Пароль адміністратора — щоразу.** Пакет у системі змінює лише root, а дозволити `dpkg -i` без пароля безпечно не можна (будь-хто поставив би будь-який пакет від root). Касир без прав адміністратора (`kasyr` з «Кіоск Ubuntu» нижче) отримає вікно polkit із паролем адміністратора — його вводить власник.
- **Нових залежностей `dpkg -i` не доставляє.** Якщо реліз додасть бібліотеку, кнопка скаже, що система не дала поставити пакет, — тоді касу оновлюють скриптом. Те саме, коли система саме ставить свої оновлення і тримає блокування dpkg: спробувати за кілька хвилин.
- **Каса з `.deb` до 2.11.0 кнопки не має** (її `update.rs` пропонував лише AppImage): один раз — скрипт, далі кнопка.
- `.rpm` працював би так само (`rpm -U`), але жоден магазин його не має — лишається посилання, доки хтось не перевірить.

**`install-windows.ps1`** (`pos/scripts/`): Windows 10/11, 64 біт; `irm … | iex` виконує текст у пам'яті, тож політика виконання скриптів (вона про файли) не заважає, а запускати PowerShell від адміністратора не треба. Бере останній `pos-v*` (або `$env:POS_TAG = 'pos-vX.Y.Z'` перед командою), завантажує `LiveShop.POS_<версія>_x64-setup.exe` через `Invoke-WebRequest` — такий файл не має позначки «з інтернету» (Mark of the Web), тож SmartScreen його не зупиняє, а `Unblock-File` знімає її, якщо вона все ж з'явиться, — закриває запущену касу (і стару `cloth-pos`), запускає інсталятор з `/P /R`, як це робить апдейтер (смужка прогресу, без питань, каса відкривається сама наприкінці), і чекає саме на інсталятор (`WaitForExit`, не `-Wait`, яке чекало б і на касу, запущену через `/R`). Касу з `.msi` той самий інсталятор у режимі `/P` спершу видаляє (`FindWixInstall` у шаблоні NSIS Tauri; UAC один раз), дані лишаються. «Cloth POS» не видаляє: її дані переносить `legacy_profile.rs` на першому старті нової, тож скрипт лише каже видалити стару, коли нова покаже товари. Якщо ввімкнено Smart App Control (`VerifiedAndReputablePolicyState` = 1, чиста Windows 11), непідписану програму не запустить ніщо — скрипт так і каже, нічого не завантажуючи. Скрипт не викликає `exit` (він закрив би вікно PowerShell власника): усе в одному блоці, помилка — червоний рядок.

**Оновлення Windows з каси.** Інсталятор NSIS у Tauri — для поточного користувача (`%LOCALAPPDATA%\LiveShop POS`, `RequestExecutionLevel user`), тож UAC не з'являється; бандлер позначає програму як `Nsis`, і плагін бере з `latest.json` запис `windows-x86_64-nsis`, пише `setup.exe` у тимчасову теку, запускає його з `/P /UPDATE /R` і завершує касу (`std::process::exit`), а інсталятор наприкінці відкриває її знову. Сертифікат підпису коду для цього не потрібен: файл, який записав апдейтер, не має позначки «з інтернету», і SmartScreen його не оцінює; `.sig` поруч — це підпис ключем апдейтера (minisign), той самий, що для macOS і Linux, і `pos-release.yml` тепер збирає його й для Windows (`updaterJsonPreferNsis`, щоб і голий `windows-x86_64` вів на `setup.exe`). Обмеження:

- **Каса на Windows до 2.11.0 кнопки не має** — один раз скрипт (або `setup.exe` зі сторінки релізу), далі кнопка.
- **`.msi` — посилання.** Він ставить касу для всіх користувачів комп'ютера, і його оновлення — це щоразу UAC. `update.rs` (`windows_self_update`) пропонує кнопку лише касі з `setup.exe`.
- **Smart App Control** блокує і непідписаний інсталятор, і саму касу — тут допоможе лише сертифікат.

**Нотатки до релізу.** Кожен `.github/releases/pos-vX.Y.Z.md` новіший за 2.11.0 закінчується розділом «## Як встановити» з трьома командами (macOS, Ubuntu/Debian і Windows) — текст для копіювання в `pos/src/releaseNotes.test.ts` (`INSTALL_SECTION`), і цей тест падає на нотатках без нього. Заглушка тіла релізу без нотаток (`pos-release.yml`) несе ті самі команди. Каса показує лише перші рядки нотаток (`line-clamp-3`), тож розділ на її екран не потрапляє.

## CORS

Прод-webview Tauri шле Origin `https://tauri.localhost` (інколи `http://tauri.localhost` / `tauri://localhost`). Вони в allowlist [`src/api.ts`](../src/api.ts). Dev на `:3003` покриває `isLocalDev` (будь-який localhost-порт).

Якщо API на іншому хості — `VITE_API_BASE` = публічний URL API без слеша в кінці (як у [[RAILWAY_POS]]).

## Офлайн каса

Повний офлайн (черга продажів, резерв кодів ПРРО, device id) працює лише в десктопному entry (`cashier-main.tsx` → `enableOfflinePos()` **через `@pos/platform`**, не відносним імпортом — `offline/enabled.ts` живе в чанку платформи, і відносний імпорт вмикав другу копію прапорця, якої чанк не читав, тож релізна каса офлайн не запускала; закрито в [[POS_PWA]] §2). Планшет офіціанта (`tablet-main.tsx` → `enableOfflineReads()`) читає дзеркало, але не пише — [[POS_PWA]]. Веб-адмінка як і раніше ходить в API напряму.

Перший запуск на пристрої **потребує інтернету** (логін + знімок каталогу/тегів/клієнтів + PBKDF2-verifier PIN/пароля). Сирий PIN на диск не пишеться.

Далі без мережі:

- PIN / пароль власника, хто вже входив на цій касі, перевіряється локально.
- Каталог і клієнти читаються з IndexedDB; фільтр тег/пошук/штрихкод — у TS.
- Продаж одразу закривається локально (чек `OFF-…`, мінус з кешу залишку, черга outbox).
- Новий/змінений клієнт — локально + черга; на сервері upsert по `(store, phone)` / `client_uuid`.

Синк (коли є живий JWT і мережа): **спочатку клієнти, потім продажі**. Повтор `POST /sales/complete` з тим самим `client_uuid` повертає той самий чек без другого списання.

Конфлікт залишків з іншою касою: сервер **приймає** продаж, `reason = sale` може піти в мінус. Adjust / writeoff як і раніше не опускають qty нижче 0. Локально каса не дає продати більше **кешу** (`max_quantity`).

JWT: last-good токен тримається до `expires_at` (14 днів). Якщо протух і мережі немає — каса працює з локальним PIN, черга копиться, синк після наступного **онлайн**-логіна. `401` з сервера скидає сесію, PIN на пристрої лишається.

**Одна каса — один магазин (СК8, 2.11.1).** Офлайн-таблиці каси — знімок каталогу, клієнти, локальні чеки, резерв кодів ПРРО й черга — належать одному магазину (`pos/src/offline/tillStore.ts`, трек СК, етап СК8). Рядок черги пам'ятає свій магазин (`OutboxRow.storeId`; у рядка старої версії — магазин знімка) і йде на сервер із `X-POS-Store`: сесія іншого магазину отримує 409 `store_switched`, і синк зупиняється, не позначаючи рядок. Онлайн-вхід в інший магазин відмовлено, поки в черзі каси (або в черзі модуля, як «Борги») є ненадіслане чи чек, відхилений сервером, — словами, що й де зробити; відповідь сервера тоді не зберігається, а його сесія закривається. Без інтернету вхід в інший магазин відмовлено завжди: товари на касі — свого магазину. Вхід, що переводить касу в інший магазин, очищає каталог, клієнтів, локальні чеки й резерв кодів ПРРО старого магазину. Тримач реєстратора ПРРО старого магазину лишається за цим пристроєм, доки його не передадуть з іншої каси (примусова передача).

Фото каталогу кешуються через Cache API після знімка; якщо URL недоступний — плитка як раніше (плейсхолдер).

### Магазин із ПРРО

Фіскальний чек реєструється в момент продажу, тож до 2026-09-12 каса з
увімкненим ПРРО офлайн **не продавала зовсім**. Тепер (фаза 3,
[POS_FISCAL_OFFLINE.md](prro/POS_FISCAL_OFFLINE.md)) вона продає з власного
резерву кодів ДПС, якщо магазин має `offline_mode`:

- поки є мережа, каса тримає **оренду** кодів (`POST /fiscal/offline/lease`,
  50 штук, оновлюється в кінці кожного синку) — разом із зміною, ФН ПРРО і
  станом сесії; резерв і причина відмови видні в баннері;
- без мережі каса сама ставить на чек код, свою дату й час, друкує чек
  повністю (шапка з реквізитів, «ОФЛАЙН», QR ДПС — без контрольного числа,
  воно приходить після синку) і кладе продаж у чергу зі штампом;
- гейти локальні (`pos/src/offline/lease.ts`): немає кодів, немає зміни,
  до автозакриття зміни < 15 хв, офлайн > 36 год, касу зайнято іншим
  пристроєм, реквізити ще не отримані — кожна відмова називає себе;
- **перший чек реєстратора — тільки онлайн**: шапку чека (Положення № 13,
  п. 2) вигадати не можна, її дає ПРРО;
- на синку чек іде з полем `fiscal_offline`, сервер приймає його як є, а не
  реєструє наново; 409 означає «більше не пробуй» (чек лишається в
  «непроведених», залишок **не** повертається — товар пішов), 503 — «спробуй
  за хвилину».

Кеш холодного входу (`staffUnlock`) тримає **весь** публічний блок `fiscal`
(реквізити, ФН ПРРО, код ставки, `offline_mode`): без нього каса після
перезапуску надрукувала б чек із порожньою шапкою.

Той самий рядок тримає й налаштування магазину, які читають екран продажу та
чек: крок заокруглення готівки (`cashRounding`), «Покупцю є 18 років?»
(`ageCheck`), адресу QR «Оцініть нас» (`feedbackUrl`), націнку за збирання
букета (`floristLabourBps`) і ознаку «Пляшки» (`bottles`). Вихід із каси стирає
`pos_auth`, тож вхід без мережі збирає магазин лише з цього рядка: до
2026-11-20 цих п'яти полів у ньому не було, і каса магазину із заокругленням
до 50 копійок після такого входу продавала без заокруглення (а квіткова —
рахувала зібраний букет без націнки). Рядок оновлюється на онлайн-вході та на
кожному вдалому `/me` (`updateStaffUnlockStoreFlags`); поле, якого відповідь
не має зовсім, означає «не сказано» й лишає те, що рядок уже знає. Рядок,
записаний старішою збіркою, дає стару поведінку до першого онлайн-входу чи
`/me`. Додаючи нове поле в `AuthResponse['store']`, яке каса читає без мережі,
додавайте його й сюди — `pos/src/offline/auth-local.test.ts` перевіряє коло
«зберегли → увійшли без мережі».

Код: [`pos/src/offline/`](../pos/src/offline/). Баннер «Офлайн» / «Офлайн —
чеки ПРРО з резерву (N)» / «Очікує синк: N» на касі та клієнтах.

## Кіоск Ubuntu 22.04

Fullscreen лише в **release** (`npm run tauri:build`), не в `tauri:dev`. Rust: `set_fullscreen(true)`, без рамки, не resizable, не closable. Alt+F4 на Ubuntu все одно може закрити GTK-вікно — обмеження ОС.

Бінар після збірки: `pos/src-tauri/target/release/liveshop-pos` (до 2.7.x — `cloth-pos`). Після `.deb` зазвичай `/usr/bin/liveshop-pos`.

### Автологін користувача каси

GNOME Settings → Users → Automatic Login, або в `/etc/gdm3/custom.conf`:

```
[daemon]
AutomaticLoginEnable=true
AutomaticLogin=kasyr
```

(`kasyr` — системний юзер каси, не POS PIN.)

### Автостарт

`~/.config/autostart/liveshop-pos.desktop`:

```ini
[Desktop Entry]
Type=Application
Name=LiveShop POS
Exec=/usr/bin/liveshop-pos
X-GNOME-Autostart-enabled=true
```

Підставте `Exec=` на фактичний шлях (release-бінар або `/usr/bin` після deb).

### Блокування екрана і сон

Settings → Privacy → Screen Lock → off; Power → Blank screen → never. Або:

```bash
gsettings set org.gnome.desktop.screensaver lock-enabled false
gsettings set org.gnome.desktop.session idle-delay 0
gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 'nothing'
gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-battery-type 'nothing'
```

### Wayland vs X11

GTK fullscreen Tauri працює на обох. Огляд GNOME (Super) ОС не ховає — для «жорсткого» кіоска опційно `gnome-kiosk` / окрема сесія, не в коді v1.

### Вихід з каси

Не прибирати logout. Owner — кнопка «Вихід» у rail (і довгий тап на мобільній навігації). Після виходу PIN на пристрої лишається; потрібен повторний ввід.

### Вікно каси: згорнути, у вікні, закрити (2.9.3)

Релізна каса відкривається на весь екран, без рамки, і закрити вікно не можна (`lib.rs`) — на Windows і Linux з неї не було виходу, крім диспетчера задач. Тепер **на екрані входу** (і лише там: після входу каса знову кіоск) зверху намальовано три кнопки, схожі на системні (`components/WindowControls.tsx`, платформа за `navigator.userAgent` — `lib/desktopWindow.ts`):

- **macOS** — «світлофор» ліворуч: червона «закрити», жовта «сховати», зелена «у вікні / на весь екран»; значки з'являються під курсором;
- **Windows** — праворуч три кнопки 46×32, як у Windows 11: «—», «▢» / «❐», «✕» з червоним `#c42b1c` під курсором;
- **Linux** — праворуч круглі сірі кнопки GNOME (Adwaita).

Вони викликають чотири команди (`src-tauri/src/window_controls.rs`): `window_minimize` (на macOS повноекранне вікно не згортається, тож програма ховається, як Cmd+H), `window_toggle_fullscreen` (з повного екрана — звичайне вікно з рамкою системи, яке можна рухати, міняти розмір і закрити; назад — кіоск), `window_is_fullscreen`, `window_close` (`app.exit(0)`: черга продажів у IndexedDB не губиться, сесії на екрані входу немає). Це команди, а не `core:window:*` — права вікна лишаються одним дозволом ([POS_MODULE_TAURI_CAPABILITIES.md](POS_MODULE_TAURI_CAPABILITIES.md) §1, §7).

Камера (`html5-qrcode`) залежить від webview; на Linux WebKit буває гірше, ніж Chrome. USB-сканер як клавіатура працює без native API.

## Microsoft Store (MSIX)

Каса є в Partner Center як **«LiveShop POS»** (тип «MSIX or PWA app», Store ID `9N6R32NDZHTB`, ім'я зарезервовано 2026-12-14; якщо заявку не подати протягом трьох місяців, ім'я звільняється). MSIX обрано, а не «EXE or MSI app», бо пакет MSIX Store підписує сам і безкоштовно, а `setup.exe`/`.msi` для Store мусили б мати платний сертифікат підпису коду.

**Реліз у Store — окреме рішення власника, не кожна збірка туди йде.** Версія в Store — це «реліз»; решта збірок `pos-v*` (інсталятори з GitHub) — для своїх магазинів і для тих, у кого не Windows. Як ці два канали живуть поруч і що ще треба зробити — трек [`POS_RELEASE_CHANNELS.md`](POS_RELEASE_CHANNELS.md).

- **Збірка — окремою кнопкою.** `.github/workflows/pos-msix.yml` («POS MSIX»): Actions → Run workflow. З порожнім полем `ref` збирається останній випущений тег `pos-v*`, з тегом у полі — саме він; жоден тег сам її не запускає. Тег, випущений до появи пакета, не збирається: така каса пропонувала б оновитися з GitHub. Готовий пакет додається до GitHub Release цього тегу, а до назви релізу дописується «· Microsoft Store» — у списку релізів видно, які збірки пішли в Store. Позначку ставить збірка пакета, а не публікація: подає пакет власник, і сертифікація триває кілька днів. Ще вона йде на PR, що чіпає пакет або те, з чого він збирається (`pos/src-tauri/**`, іконка, `pos/package.json`), — щоб маніфест, який Store відхилить, упав там. `tauri build --no-bundle` → `liveshop-pos.exe` (фронтенд усередині), `tauri icon design/app-icon/app-icon.svg` → логотипи, `pos/scripts/build-msix.mjs` → тека пакета з маніфестом, `makeappx pack` (він же перевіряє маніфест) → артефакт `LiveShop.POS_<X.Y.Z.0>_x64.msix`. Пакет непідписаний (підписує Store), тож із GitHub він ніде не встановиться — у Store його завантажує власник у Partner Center → «Packages».
- **Маніфест** [`pos/msix/AppxManifest.xml`](../pos/msix/AppxManifest.xml): `Identity Name`, `Publisher` і `PublisherDisplayName` — рівно ті, що на сторінці «Product identity» продукту (інакше Store відхилить пакет), `DisplayName` — зарезервоване ім'я. Версія — з `tauri.conf.json` з четвертою цифрою `0` (Store лишає її собі); версію з суфіксом (`-beta`) скрипт відмовляється пакувати. Мова одна — `uk-UA`: Partner Center заводить сторінку товару на кожну мову з маніфесту, тож сторінка в Store лише українська. `runFullTrust` — звичайна десктопна програма (USB-принтери, системні принтери, термінал банку); `webcam` — сканер штрихкодів камерою. `node --test pos/scripts/build-msix.test.mjs` тримає ідентичність, мову й логотипи; теку `--out` скрипт стирає лише коли вона нова, порожня або попередня розкладка пакета.
- **Оновлення — лише Store.** Політика Store забороняє програмі міняти власний код, а тека пакета (`WindowsApps`) і так лише для читання. `update.rs` (`store_package`, `GetCurrentPackageFullName`) бачить, що процес запущено з пакета, і `check_for_update` не питає GitHub: відповідь несе `store_managed`, і «Обладнання» пише «Оновлення встановлює Microsoft Store» — без кнопки, без посилання на `setup.exe` і без «актуальна версія», бо каса не знає, що лежить у Store. Власна перевірка «чи є новіша в Store» — у треку каналів.
- **WebView2.** Пакет MSIX не може поставити його сам (`setup.exe` і `.msi` несуть свій завантажувач). На Windows 11 він є; на Windows 10, де його немає, каса перед першим вікном питає й ставить його Evergreen-завантажувачем Microsoft — для користувача, без адміністратора (`src-tauri/src/webview2.rs`), а якщо не вийшло — каже, що встановити вручну. Мінімум у маніфесті — Windows 10 1809. На Windows 10 без WebView2 ще не пробувано.
- **Дані — найімовірніше спільні з `setup.exe`.** Ідентифікатор в обох збірок один (`shop.the-live.pos`), а пакетна програма бачить файли, які вже лежать у справжніх `%APPDATA%`/`%LOCALAPPDATA%`, і лише нові пише у власну теку. Тож каса зі Store на комп'ютері, де стояв `setup.exe`, має відкритися з тим самим входом, офлайн-чергою й кешем модулів. Це бажано: з версії Store можна перейти на збірку з GitHub і назад. Дві каси одночасно на одному профілі не запускати. На Windows ще не перевірено — перевірка записана в треку каналів.
- **Що ще потрібно для подачі** (робить власник): ціна й ринки, категорія Business і посилання на політику конфіденційності, анкета вікового рейтингу, опис і хоча б один скриншот українською, текст ліцензії. У «Notes for certification» варто сказати, що каса завантажує підписані feature-модулі (JavaScript у WebView, `module_remotes.rs`), що на Windows 10 без WebView2 вона питає й ставить його завантажувачем Microsoft, і що для роботи потрібен обліковий запис магазину — дати тестовий.

## Файли оболонки

- [`pos/src-tauri/tauri.conf.json`](../pos/src-tauri/tauri.conf.json) — вікно «LiveShop POS» min 1024×700, CSP (`connect-src` на API, `media-src` для камери)
- [`pos/src-tauri/src/lib.rs`](../pos/src-tauri/src/lib.rs) — у release: fullscreen, без рамки; кнопки вікна на вході — [`window_controls.rs`](../pos/src-tauri/src/window_controls.rs)
- identifier: `shop.the-live.pos` (до 2.7.x — `shop.cloth.pos`; перенесення тек — нижче)
- [`pos/src-tauri/capabilities/default.json`](../pos/src-tauri/capabilities/default.json) — права вікна; що з них випливає для feature-модулів — [POS_MODULE_TAURI_CAPABILITIES.md](POS_MODULE_TAURI_CAPABILITIES.md)

## Перейменування 2.8.0: «Cloth POS» → «LiveShop POS»

До 2.7.x десктопна каса називалася «Cloth POS» (крейт `cloth-pos`, identifier `shop.cloth.pos`) — ім'я з перших версій, коли каса продавала лише одяг. З 2.8.0 файл програми називається так само, як сайт: **«LiveShop POS»**, крейт і бінар `liveshop-pos`, identifier **`shop.the-live.pos`**, файли релізу `LiveShop.POS_<версія>_…`. Що лишилося старим навмисно: ключ і endpoint апдейтера (вшиті в кожну встановлену копію), імена баз Dexie `cloth-pos-offline` / `cloth-pos-module-*` і ключі `localStorage` (користувач їх не бачить, а перейменування втратило б дані і на вебі), шлях до локального ключа підпису `~/.tauri/cloth-pos-updater.key`.

**Де лежать дані.** Tauri виводить кожну теку з identifier:

| ОС | `app_data_dir` (кеш модулів `modules/`) | профіль webview (IndexedDB, localStorage) |
|---|---|---|
| Windows | `%APPDATA%\shop.the-live.pos` | `%LOCALAPPDATA%\shop.the-live.pos\EBWebView` |
| macOS | `~/Library/Application Support/shop.the-live.pos` | `~/Library/WebKit/shop.the-live.pos` (стандартне сховище WKWebView за bundle id) |
| Linux | `~/.local/share/shop.the-live.pos` | там само (`app_local_data_dir`) |

У профілі webview живе все, без чого каса після перейменування стала б порожньою: черга невідправлених продаж, вхід, `deviceId`, резерв фіскальних кодів, вибір принтерів.

**Перенесення.** `src-tauri/src/legacy_profile.rs` викликається першим рядком `run()`, до `tauri::Builder` (Tauri створює теки нового identifier лише при побудові webview): для кожної базової теки, якщо `<base>/shop.the-live.pos` ще немає, а `<base>/shop.cloth.pos` є — копіює дерево у `<base>/shop.the-live.pos.migrating`, пише маркер `.migrated-from-shop.cloth.pos` (скільки файлів, що не вдалося) і перейменовує у `<base>/shop.the-live.pos`. Стару теку ніколи не видаляє. Кеші браузера (`CacheStorage` з фото товарів — 474 МБ на одному Mac — `Code Cache`, `GPUCache`, …) пропускає. Файл, який не читається (стара каса ще відкрита), записує в маркер і йде далі — бо наступний запуск уже побачить теку, яку створив Tauri, і не повторить спробу; тому в заметках релізу: **закрити «Cloth POS» перед першим запуском нової**. Базові теки резолвить крейт `dirs`, той самий, що й Tauri. Тести — `cargo test legacy_profile`.

**Оновлення на місці.** macOS-апдейтер 2.7.x замінює вміст бандла, тека лишається `Cloth POS.app`; після заміни `app.restart()` шукає кешований шлях `…/MacOS/cloth-pos`, якого вже немає, тому каса закривається і не перезапускається — один раз, власник відкриває її з Dock. `install-macos.sh` прибирає і `Cloth POS.app`, і `LiveShop POS.app` перед копіюванням. Windows-інсталятор NSIS ставить «LiveShop POS» поруч зі старою; «Cloth POS» видаляють через «Програми та компоненти» після першого запуску нової (`install-windows.ps1` так і підказує).

**«Про програму».** Картка на «Обладнанні» під «Версія програми» і внизу «Налаштувань» (`pos/src/components/AboutCard.tsx`, факти в `pos/src/lib/about.ts` — ті самі, що `site/src/lib/productFacts.ts` і шапка LICENSE); на macOS — меню «LiveShop POS → Про LiveShop POS» (`src-tauri/src/app_menu.rs`). Посилання з картки десктоп відкриває через `opener`, тому `capabilities/default.json` має три шаблони для `the-live.shop`, `technologies.llc`, `own-net.com` — [POS_MODULE_TAURI_CAPABILITIES.md](POS_MODULE_TAURI_CAPABILITIES.md) §4; `bundle` у `tauri.conf.json` несе publisher, copyright, homepage, ліцензію і опис для інсталяторів.
