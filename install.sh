#!/usr/bin/env bash
set -euo pipefail

# Installs Memory Monitor into the current user's home directory.
# No root privileges are required.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PREFIX="${PREFIX:-$HOME/.local}"
TARGET="$PREFIX/share/mem-monitor"
BIN_LINK="$PREFIX/bin/mem-monitor"
DESKTOP_DIR="$PREFIX/share/applications"

if [[ "$(uname -s)" != "Linux" ]]; then
  echo "Memory Monitor only supports Linux." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required. Install Node.js 18+ first." >&2
  exit 1
fi

if [[ "$ROOT" == "$TARGET" ]]; then
  echo "Run ./install.sh from the unpacked release, not from the install target." >&2
  exit 1
fi

echo "Installing to $TARGET ..."
mkdir -p "$TARGET" "$PREFIX/bin" "$DESKTOP_DIR"
tar -C "$ROOT" \
  --exclude=./node_modules \
  --exclude=./.git \
  --exclude=./dist \
  --exclude=./tmp \
  -cf - . | tar -C "$TARGET" -xf -

chmod +x "$TARGET/bin/mem-monitor"
(
  cd "$TARGET"
  if [[ -f package-lock.json ]]; then
    npm ci --no-audit --no-fund
  else
    npm install --no-audit --no-fund
  fi
)

# Electron 44 downloads its binary on first use; do it now so the first launch is fast.
if [[ -f "$TARGET/node_modules/electron/install.js" ]]; then
  node "$TARGET/node_modules/electron/install.js"
fi

ln -sfn "$TARGET/bin/mem-monitor" "$BIN_LINK"

cat >"$DESKTOP_DIR/mem-monitor.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Memory Monitor
Name[zh_CN]=内存监控
Name[zh_TW]=記憶體監控
Comment=Memory pressure monitor in the top-right corner
Comment[zh_CN]=右上角内存压力监控
Comment[zh_TW]=右上角記憶體壓力監控
Exec=$BIN_LINK
Icon=$TARGET/assets/icon.png
Terminal=false
Categories=System;Monitor;
StartupNotify=false
EOF

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DESKTOP_DIR" >/dev/null 2>&1 || true
fi

echo
echo "Installed. Start it with:"
echo "  $BIN_LINK"
echo
echo "Make sure $PREFIX/bin is on your PATH to run 'mem-monitor' directly."
