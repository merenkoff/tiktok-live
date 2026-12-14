Касу для Windows тепер можна поставити й з Microsoft Store. Для каси, встановленої з сайту, нічого не змінилося — оновлюватися необов'язково.

## Каса з Microsoft Store

- Касу, встановлену з Microsoft Store, оновлює сам Store. На «Обладнанні» вона пише «Оновлення встановлює Microsoft Store» замість «актуальна версія», а нову версію видно в застосунку Microsoft Store, розділ «Бібліотека».
- На Windows 10 без компонента Microsoft Edge WebView2 каса зі Store на першому запуску спитає, чи встановити його, і поставить сама: потрібен інтернет, пароль адміністратора — ні. На Windows 11 цей компонент уже є.
- Каса зі Store і каса з сайту (`setup.exe` чи `.msi`) можуть зберігати дані окремо: вхід, офлайн-чергу й завантажені модулі — це ще перевіряємо. Тому на одному комп'ютері поки краще тримати одну з них, щоб не розділити продажі між двома.

Каса з сайту, як і раніше, оновлюється з «Обладнання» → «Встановити оновлення».

## Як встановити

**macOS** — відкрийте «Термінал» і вставте:

```bash
curl -fsSL https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-macos.sh | bash
```

**Ubuntu / Debian** — відкрийте «Термінал» і вставте:

```bash
wget -qO- https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-linux.sh | bash
```

**Windows** — відкрийте PowerShell (меню «Пуск» → «PowerShell») і вставте:

```powershell
irm https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-windows.ps1 | iex
```

Уже встановлена каса оновлюється з програми: «Обладнання» → «Встановити оновлення» (на Linux система спитає пароль адміністратора). Немає такої кнопки — запустіть команду ще раз: вона поставить нову версію поверх старої.
