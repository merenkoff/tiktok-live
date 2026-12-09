# LiveShop POS — Windows installer for the desktop cashier, until the
# installer is code-signed.
#
#   irm https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-windows.ps1 | iex
#
# Pasted into PowerShell (Start → «PowerShell», no need to run it as
# administrator). A `setup.exe` downloaded in a browser carries the
# «downloaded from the internet» mark, and SmartScreen stops an unsigned one
# with «Windows захистила ваш ПК». PowerShell's own download carries no mark
# (and Unblock-File below takes it off if it ever does), so the installer just
# runs. `irm | iex` runs the text in memory, so the execution policy, which
# governs script FILES, does not apply either.
#
# What it does: finds the newest pos-v* release (or the one in $env:POS_TAG),
# downloads its `LiveShop.POS_<version>_x64-setup.exe`, closes a running till,
# and runs the installer with `/P /R` — the same way the in-app updater runs
# it: a progress bar, no questions, the till started again at the end. The
# installer is per-user (`%LOCALAPPDATA%\LiveShop POS`, no administrator), puts
# a shortcut on the desktop and in Start, and keeps the till's data, which
# lives apart from the program (`%APPDATA%\shop.the-live.pos` and
# `%LOCALAPPDATA%\shop.the-live.pos`).
#
# A till installed from the `.msi` (for every user of the computer) is
# uninstalled by the same installer first — Windows asks permission for that
# once. Its data stays where it was, and the new till finds it.
#
# After this the till updates itself from «Обладнання» → «Встановити
# оновлення». Run it again any time: it installs over what is there.
# To install a particular version:
#
#   $env:POS_TAG = 'pos-v2.11.1'; irm https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-windows.ps1 | iex
#
# Everything sits inside one script block that returns on failure instead of
# calling `exit`, which would close the owner's PowerShell window.

& {
  $ErrorActionPreference = 'Stop'
  # Windows PowerShell 5.1 redraws its progress bar for every chunk and
  # downloads a 3 MB file in a minute with it on.
  $ProgressPreference = 'SilentlyContinue'

  $Repo = 'merenkoff/tiktok-live'
  $Product = 'LiveShop POS'
  # The till's binary since 2.8.0, and up to 2.7.x («Cloth POS»).
  $Binary = 'liveshop-pos'
  $LegacyBinary = 'cloth-pos'
  $LegacyProduct = 'Cloth POS'

  function Say([string]$Text) { Write-Host $Text -ForegroundColor Cyan }
  function Fail([string]$Text) { throw [System.Exception]::new($Text) }

  # A program's entry under «Програми й компоненти»: per-user first, then
  # per-machine (64- and 32-bit views), whichever carries that name.
  function Find-Installed([string]$Name) {
    $roots = @(
      'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
      'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
      'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
    )
    foreach ($root in $roots) {
      if (-not (Test-Path $root)) { continue }
      foreach ($key in Get-ChildItem $root -ErrorAction SilentlyContinue) {
        $entry = Get-ItemProperty $key.PSPath -ErrorAction SilentlyContinue
        if ($entry -and $entry.DisplayName -eq $Name) { $entry }
      }
    }
  }

  # Asks the window to close, then makes sure: the kiosk window may refuse
  # (lib.rs makes it unclosable), and the installer would stop it by force
  # anyway — what is written is written, the outbox survives either way.
  function Stop-Till([string]$Name) {
    $running = @(Get-Process -Name $Name -ErrorAction SilentlyContinue)
    if ($running.Count -eq 0) { return }
    Say "Закриваю запущену касу…"
    foreach ($process in $running) { [void]$process.CloseMainWindow() }
    for ($i = 0; $i -lt 20; $i++) {
      if (@(Get-Process -Name $Name -ErrorAction SilentlyContinue).Count -eq 0) { return }
      Start-Sleep -Milliseconds 500
    }
    try {
      Get-Process -Name $Name -ErrorAction SilentlyContinue | Stop-Process -Force
    } catch {
      Fail 'Не вдалося закрити касу — закрийте її самі й запустіть команду ще раз.'
    }
  }

  $tmp = $null
  try {
    if ($env:OS -ne 'Windows_NT') { Fail 'Цей скрипт — лише для Windows. Для macOS і Linux є свої команди в нотатках до релізу.' }
    if ([Environment]::OSVersion.Version.Major -lt 10) { Fail 'Каса працює на Windows 10 і 11.' }
    if (-not [Environment]::Is64BitOperatingSystem) { Fail 'Каса потребує 64-бітної Windows.' }

    # Smart App Control (a clean install of Windows 11) refuses every program
    # without a signature, and nothing a script does gets past it.
    $sac = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -ErrorAction SilentlyContinue).VerifiedAndReputablePolicyState
    if ($sac -eq 1) {
      Fail ("На цьому комп'ютері ввімкнено «Інтелектуальне керування програмами» (Smart App Control): " +
        'воно не дає запустити програму без цифрового підпису, а підпис для каси ще оформлюється. ' +
        'Або дочекайтеся підписаної версії, або вимкніть його: «Безпека Windows» → «Керування програмами та браузером» → ' +
        '«Інтелектуальне керування програмами» → «Вимкнуто» (увімкнути знову можна лише перевстановленням Windows).')
    }

    # Old Windows 10 builds still default to TLS 1.0, which GitHub refuses.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $tag = $env:POS_TAG
    if (-not $tag) {
      Say 'Шукаю останній реліз каси…'
      # Assigned before piping: Windows PowerShell 5.1 passes a JSON array
      # down a pipe as ONE object, so a filter straight after the call sees none.
      $releases = Invoke-RestMethod -UseBasicParsing -Uri "https://api.github.com/repos/$Repo/releases?per_page=30"
      $tag = ($releases | Where-Object { $_.tag_name -like 'pos-v*' } | Select-Object -First 1).tag_name
      if (-not $tag) { Fail 'Не знайшов жодного релізу pos-v* — перевірте інтернет.' }
    }
    $version = $tag -replace '^pos-v', ''
    # The installer's name since 2.8.0; up to 2.7.x it was Cloth.POS_…, so an
    # older tag fails to download — install a current one.
    $asset = "LiveShop.POS_${version}_x64-setup.exe"

    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("liveshop-pos-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    $setup = Join-Path $tmp $asset

    Say "Завантажую $tag…"
    try {
      Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$Repo/releases/download/$tag/$asset" -OutFile $setup
    } catch {
      Fail "Не вдалося завантажити $asset для $tag. Перевірте інтернет; версії до 2.8.0 цим скриптом не ставляться."
    }
    Unblock-File -Path $setup
    $head = [IO.File]::ReadAllBytes($setup)[0..1]
    if ((Get-Item $setup).Length -lt 1MB -or $head[0] -ne 0x4D -or $head[1] -ne 0x5A) {
      Fail "Завантажений файл не схожий на інсталятор — спробуйте ще раз за кілька хвилин."
    }

    $msi = @(Find-Installed $Product | Where-Object { "$($_.UninstallString)" -match 'msiexec' })
    if ($msi.Count -gt 0) {
      Say 'Знайшов касу, встановлену з .msi: інсталятор спершу видалить її. Windows спитає дозвіл — натисніть «Так». Дані каси залишаться.'
    }

    Stop-Till $Binary
    # «Cloth POS» shares no files with the new till, but its data is copied
    # under the new name on the new till's first start — let it close first.
    Stop-Till $LegacyBinary

    Say "Встановлюю $Product $version…"
    # WaitForExit, not -Wait: -Wait also waits for whatever the installer
    # starts, and with /R that is the till itself. Reading Handle first is what
    # makes Windows PowerShell 5.1 keep the exit code.
    $installer = Start-Process -FilePath $setup -ArgumentList '/P', '/R' -PassThru
    $null = $installer.Handle
    $installer.WaitForExit()
    if ($installer.ExitCode -ne 0) {
      Fail "Інсталятор завершився з кодом $($installer.ExitCode). Закрийте касу, якщо вона відкрита, і запустіть команду ще раз."
    }

    $installed = @(Find-Installed $Product | Where-Object { "$($_.UninstallString)" -notmatch 'msiexec' }) | Select-Object -First 1
    if (-not $installed) { Fail 'Інсталятор завершився, але каси не видно серед програм — запустіть команду ще раз.' }

    $where = "$($installed.InstallLocation)".Trim('"')
    Write-Host ''
    Write-Host "Готово: $Product $($installed.DisplayVersion) встановлено в $where." -ForegroundColor Green
    Write-Host 'Каса відкривається сама; ярлик — на робочому столі й у меню «Пуск».'
    Write-Host 'Далі вона оновлюється з програми: «Обладнання» → «Встановити оновлення».'

    if (@(Find-Installed $LegacyProduct).Count -gt 0) {
      Write-Host ''
      Write-Host ("Стара каса «$LegacyProduct» ще встановлена. Коли нова покаже ваші товари й продажі, видаліть стару: " +
        "«Параметри» → «Програми» → «$LegacyProduct» → «Видалити». Галочку «видалити дані» не ставте.") -ForegroundColor Yellow
    }
  } catch {
    Write-Host ''
    Write-Host $_.Exception.Message -ForegroundColor Red
  } finally {
    if ($tmp -and (Test-Path $tmp)) { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
  }
}
