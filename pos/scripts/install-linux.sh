#!/bin/bash
# LiveShop POS — Ubuntu / Debian installer for the desktop cashier (.deb).
#
#   wget -qO- https://raw.githubusercontent.com/merenkoff/tiktok-live/main/pos/scripts/install-linux.sh | bash
#
# (wget, not curl: a fresh Ubuntu desktop ships wget and no curl. `curl -fsSL … | bash`
# works the same wherever curl is installed.)
#
# Downloads the release's .deb and installs it with apt, which also brings the
# libraries it needs (WebKitGTK) — a bare `dpkg -i` would not. Only the first
# install needs this: afterwards the till updates itself from «Обладнання» →
# «Встановити оновлення», which asks for an administrator's password (the
# updater installs the new .deb with dpkg as root, through pkexec — so this
# script makes sure a password dialog exists). A till installed from a .deb up
# to 2.11.0 has no such button yet: run this once and it has. Pass a tag to pin
# a version:
#
#   ... | bash -s -- pos-v2.11.1
set -euo pipefail

REPO="merenkoff/tiktok-live"
# The package and its program since 2.8.0; up to 2.7.x they were `cloth-pos`
# (Cloth.POS_<version>_amd64.deb) — pass such a tag and the download fails.
PACKAGE="live-shop-pos"
BINARY="liveshop-pos"
# The till's package up to 2.7.x: removed after the new one is in, so one
# install replaces it. Its data stays and is copied under the new name on the
# new till's first start (pos/src-tauri/src/legacy_profile.rs).
LEGACY_PACKAGE="cloth-pos"

say()  { printf '\033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[33m%s\033[0m\n' "$*" >&2; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# curl where there is one, else wget. `fetch URL` prints the body; `fetch URL FILE`
# saves it with a progress bar.
fetch() {
  if command -v curl >/dev/null 2>&1; then
    if [ $# -eq 2 ]; then curl -fL --progress-bar -o "$2" "$1"; else curl -fsSL "$1"; fi
  elif command -v wget >/dev/null 2>&1; then
    if [ $# -eq 2 ]; then wget -q --show-progress -O "$2" "$1"; else wget -qO- "$1"; fi
  else
    fail "Немає ні curl, ні wget — встановіть один: sudo apt install wget"
  fi
}

installed() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q 'install ok installed'; }

[ "$(uname -s)" = "Linux" ] || fail "Скрипт лише для Linux (Ubuntu, Debian, Mint)."
if ! command -v apt-get >/dev/null 2>&1 || ! command -v dpkg >/dev/null 2>&1; then
  fail "Потрібні apt і dpkg (Ubuntu, Debian, Mint). На іншому Linux візьміть AppImage зі сторінки релізу."
fi
arch="$(dpkg --print-architecture)"
[ "${arch}" = "amd64" ] || fail "Каса збирається лише для 64-бітних Intel/AMD (amd64), а цей комп'ютер — ${arch}."

sudo=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || fail "Немає sudo — запустіть скрипт від root."
  sudo="sudo"
fi

tag="${1:-}"
if [ -z "${tag}" ]; then
  say "Шукаю останній реліз каси…"
  tag="$(fetch "https://api.github.com/repos/${REPO}/releases?per_page=30" \
         | grep -o '"tag_name"[[:space:]]*:[[:space:]]*"pos-v[^"]*"' \
         | head -1 | sed 's/.*"\(pos-v[^"]*\)"$/\1/')" || true
  [ -n "${tag}" ] || fail "Не знайшов жодного релізу pos-v* — перевірте мережу."
fi
version="${tag#pos-v}"
asset="LiveShop.POS_${version}_amd64.deb"

tmp="$(mktemp -d)"
trap 'rm -rf "${tmp}"' EXIT
# apt reads a local package as the unprivileged `_apt` user; without this it
# warns that the download "couldn't be accessed by user '_apt'".
chmod 755 "${tmp}"

say "Завантажую ${tag}…"
fetch "https://github.com/${REPO}/releases/download/${tag}/${asset}" "${tmp}/${asset}" \
  || fail "Не вдалося завантажити ${asset} для ${tag}."
chmod 644 "${tmp}/${asset}"
[ "$(dpkg-deb -f "${tmp}/${asset}" Package 2>/dev/null || true)" = "${PACKAGE}" ] \
  || fail "Завантажений файл — не пакет каси ${PACKAGE}. Збірка релізу зламана?"

# A running till keeps its old code until it is restarted — close it first, as
# the macOS installer does. Only this user's copy can be asked to quit.
if pgrep -x "${BINARY}" >/dev/null 2>&1 || pgrep -x "${LEGACY_PACKAGE}" >/dev/null 2>&1; then
  say "Закриваю запущену касу…"
  pkill -TERM -x "${BINARY}" 2>/dev/null || true
  pkill -TERM -x "${LEGACY_PACKAGE}" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    pgrep -x "${BINARY}" >/dev/null 2>&1 || pgrep -x "${LEGACY_PACKAGE}" >/dev/null 2>&1 || break
    sleep 1
  done
fi

[ -n "${sudo}" ] && say "Для встановлення потрібен пароль адміністратора."
say "Встановлюю ${PACKAGE} ${version}…"
# --allow-downgrades: a pinned older tag replaces a newer install, as on macOS.
${sudo} apt-get install -y --allow-downgrades "${tmp}/${asset}" \
  || fail "apt не встановив пакет. Якщо пише про блокування — система саме ставить свої оновлення: спробуйте за кілька хвилин."

# The in-app update installs the next .deb with `dpkg -i` as root and asks for
# the password through pkexec (else a zenity/kdialog box). Without any of them
# the till keeps only a download link (update.rs), so bring pkexec in.
if ! command -v pkexec >/dev/null 2>&1 && ! command -v zenity >/dev/null 2>&1 \
   && ! command -v kdialog >/dev/null 2>&1; then
  say "Ставлю pkexec — через нього каса питатиме пароль, коли оновлюється…"
  ${sudo} apt-get install -y pkexec >/dev/null 2>&1 \
    || ${sudo} apt-get install -y policykit-1 >/dev/null 2>&1 \
    || warn "Не вдалося поставити pkexec: каса оновлюватиметься цим скриптом, а не кнопкою."
fi

if installed "${LEGACY_PACKAGE}"; then
  say "Прибираю стару касу «Cloth POS» (її дані перейдуть у нову)…"
  ${sudo} apt-get remove -y "${LEGACY_PACKAGE}" >/dev/null \
    || warn "Не вдалося прибрати ${LEGACY_PACKAGE} — видаліть її самі: sudo apt remove ${LEGACY_PACKAGE}"
fi

say "Готово. Каса — «LiveShop POS» у меню програм."
say "Далі вона оновлюється сама: «Обладнання» → «Встановити оновлення» (спитає пароль адміністратора)."

# Start it for the person at the screen — never as root, and only in a desktop
# session (over SSH there is nowhere to show the window).
if [ "$(id -u)" -ne 0 ] && { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; }; then
  ( setsid "${BINARY}" >/dev/null 2>&1 < /dev/null & )
fi
