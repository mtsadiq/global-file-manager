#!/usr/bin/env bash
# Global File Manager — Smart First-Run Launcher (macOS & Linux / Chromebook)
# Usage: curl -fsSL https://raw.githubusercontent.com/mtsadiq/global-file-manager/main/scripts/launch.sh | bash
set -e

INSTALL_DIR="$HOME/.global-file-manager"
REPO_TAR="https://github.com/mtsadiq/global-file-manager/archive/refs/heads/main.tar.gz"

echo ""
echo "============================================"
echo "   Global File Manager — Smart Launcher"
echo "============================================"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed yet."
  if command -v brew >/dev/null 2>&1; then
    read -r -p "Press [y] to install Node.js via Homebrew: " ans
    [[ "$ans" =~ ^[Yy]$ ]] && brew install node || exit 1
  else
    echo "Please install Node.js LTS from https://nodejs.org and re-run."
    exit 1
  fi
fi

if [ -f "$INSTALL_DIR/package.json" ] && [ -d "$INSTALL_DIR/node_modules" ]; then
  echo "[OK] Core files are already installed at: $INSTALL_DIR"
  read -r -p "Press ENTER (OK) to open Global File Manager..."
else
  echo "[First Run] Core files are not installed yet."
  read -r -p "Press [y] to auto-download and install Global File Manager now: " ans
  [[ "$ans" =~ ^[Yy]$ ]] || exit 0

  mkdir -p "$INSTALL_DIR"
  echo "Downloading Global File Manager..."
  curl -fsSL "$REPO_TAR" | tar -xz --strip-components=1 -C "$INSTALL_DIR"
  echo "Installing dependencies..."
  (cd "$INSTALL_DIR" && npm install --omit=dev)
  echo "[OK] Installation complete!"
fi

cd "$INSTALL_DIR"
if command -v open >/dev/null 2>&1; then
  (sleep 2 && open "http://localhost:8080") &
elif command -v xdg-open >/dev/null 2>&1; then
  (sleep 2 && xdg-open "http://localhost:8080") &
fi

node src/server/index.js
