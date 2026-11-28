# Global File Manager — Phased Implementation Checklist

> **Workflow Rule:** Execute one task at a time, update this checklist dynamically after completing each step, and pause to confirm with the user before moving to the next item.

---

## Milestone 1: Core Server & Drive Scanner
- [x] **1.1 Project Scaffolding (Node.js Core):** Initialize `global-file-manager` (`package.json`, `.gitignore`, `src/server/`, `src/public/`, `scripts/`) and install core cross-platform dependencies.
- [x] **1.2 Local HTTP Server, WebSocket & mDNS Discovery:** Build the local Express + WebSocket server on port `8080`, advertise `globalfm.local` via mDNS, and show a scannable QR code for phones/tablets.
- [x] **1.3 Cross-Platform Drive & Storage Scanner:** Implement `/api/drives` to detect Windows drives (`C:\`, `D:\`, removable drives), macOS volumes (`/`, `/Volumes/*`, user folders), and Linux/Chromebook mounts with total/used/free storage balances and system-folder safety rules.
- [x] **1.4 File Operations & Folder Size API:** Implement `/api/files`, `/api/folder-size` (background folder size calculation), `/api/download`, `/api/download-zip`, `/api/upload` (streaming multipart), `/api/folder`, `/api/rename`, `/api/files` (DELETE), and `/api/stream` (HTTP Range support) with strict path-traversal protection.
- [x] **1.5 LAN PIN Authentication Backend:** Implement 4-digit PIN verification (`/api/auth/verify`, `/api/auth/status`), `HttpOnly` session tokens, localhost bypass, PIN change/toggle persistence, and session revocation.

---

## Milestone 2: Multi-Pane Workspace UI & Tools
- [x] **2.1 Standalone HTML Visual Mockup & `ui-reviewer` Sign-Off:** Built and verified interactive `mockup.html` (Dual-Pane default, 1 / 2 / 4 / 6 panes, Folder Tree, Details with folder sizes, Tools 8-card view, PIN screen, and Smart Desktop Tray UI) — approved by `ui-reviewer`.
- [x] **2.2 Production Multi-Pane Workspace & Right-Click Menu:** Build the real dark-navy Multi-Pane UI (1 / 2 / 4 / 6 panes, Drive Bars, Folder Tabs, Collapsible Tree, Details with live folder sizes, Grid view, right-click context menu with Sync/Copy/Move/Download/Rename/Delete, and PIN unlock screen).
- [x] **2.3 Drag-and-Drop Upload, Multi-Select & ZIP Download:** Wire up live file transfers, upload progress bar, new folder/rename/delete modals, and multi-select ZIP downloads.
- [x] **2.4 Media Explorers (Image, Video, Audio):** Implement `/api/media` and `/api/thumbnail` on the backend, plus the Image gallery with keyboard lightbox, Video streaming viewer, and Audio player UI.
- [x] **2.5 UI/UX Final Review Checkpoint:** Consulted `ui-reviewer.md` on all production UI files (`index.html`, `styles.css`, `app.js`) and fixed every finding (filter focus preservation, scoped `Tab` shortcut, Grid View folder sizes, WCAG AA labels & keyboard modals, mobile toolbar polish).

---

## Milestone 3: Utilities — Duplicate Cleaner, Vault, Clipboard & System Monitor
- [x] **3.1 Smart Duplicate Cleaner:** Implement size + SHA-256 duplicate scanning backend and UI with grouped results, "Auto-Select Extras", and safe confirmation before deletion.
- [x] **3.2 App / Installer Vault:** Implement the dedicated desktop installer vault (`.exe`, `.msi`, `.dmg`, `.pkg`, `.zip`) with drag-and-drop upload, search, and one-click download across computers.
- [x] **3.3 Universal Clipboard (Real-Time Sync):** Integrate native Windows/macOS clipboard read/write (`clipboardy`) with WebSocket live sync so text flows effortlessly between the browser and host PC/Mac.
- [x] **3.4 Live System Monitor:** Stream real-time CPU %, RAM usage, OS/Hostname, Battery/Power level, and storage metrics over WebSocket (`/ws/live`) into the System Monitor view.

---

## Milestone 4: Desktop Tray Wrapper, Smart One-Line Launcher & GitHub Actions `.exe` / `.dmg` / `.AppImage` Release Pipeline
- [x] **4.1 System Tray / Menu Bar & Smart PIN Control Window:** Build the silent background Tray/Menu Bar icon and standalone Electron desktop window (`src/desktop/main.js`) with minimize-to-tray, Copy Wi-Fi Address, PIN display, and Quit.
- [x] **4.2 Smart First-Run Auto-Downloader Launcher (Chris Titus Style):** Create Windows PowerShell (`scripts/launch.ps1`) and Mac/Linux (`scripts/launch.sh`) launchers that detect if core files are already installed (*"Click OK to open"*) or auto-download required core files on first run.
- [x] **4.3 GitHub Actions Release Pipeline:** Create `.github/workflows/release.yml` to automatically compile and publish Windows (`.exe`), macOS (`.dmg` for Apple Silicon & Intel), and Linux/Chromebook (`.AppImage`) installers on release tags.
- [x] **4.4 End-to-End Verification & Windows Firewall Auto-Permission:** Verified live PC ↔ Mac pairing, added automatic NSIS Windows Firewall setup (`build/installer.nsh`) + 1-click `🛡️ Allow Wi-Fi Access` UAC permission button in the app, and published `v1.0.1` releases.

---

## Milestone 5: Dual-Pane Commander, Folder Sync & 3rd FTP/SFTP Pane
- [x] **5.1 Peer Auto-Discovery (LAN) & Machine Switcher:** Discover other Global File Manager instances on the same Wi-Fi via mDNS (`/api/peers`), turn the top `Online • Hostname` pill into a Machine Switcher dropdown (switching Tools cards to the chosen machine), and support one-click PIN pairing between peers.
- [x] **5.2 Dual-Pane Commander UI & Direct Transfer:** Build the FreeCommander XE / Total Commander style side-by-side view (PC ↔ Mac) with per-pane Machine Selector and direct LAN streaming transfer (`/api/transfer/peer`).
- [x] **5.3 Folder Sync Utility:** Add one-click folder/file sync (`Sync` toolbar & right-click menu) across panes.
- [x] **5.4 Optional 3rd FTP / SFTP Pane (FileZilla Style):** Implement FTP/FTPS/SFTP backend client (`src/server/ftp.js`) and per-pane FTP/SFTP selector for direct **PC ↔ Mac ↔ FTP/SFTP** file transfers.
