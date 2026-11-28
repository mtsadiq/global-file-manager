# Global File Manager — System Blueprint

## 1. Plain-English Overview
**Global File Manager** (repository slug: `global-file-manager`, formerly *WiFi Studio*) is an open-source, 100% desktop-native application for **Windows**, **macOS**, and **Linux / Chromebook** (zero Android dependencies).

When installed on a Windows PC, MacBook, or Linux/Chromebook machine, it sits quietly in the **System Tray** (Windows/Linux) or **Menu Bar** (macOS) and runs a fast, private local web server over your home or office Wi-Fi network. Any other computer on the same network can open a web browser, go to `http://globalfm.local:8080` (or the host's local IP address), enter a quick 4-digit PIN, and immediately:
- View total and per-drive storage space.
- Browse, upload, download (single or ZIP), rename, and organize files using **Dashboard Cards**, **Folder Tree**, **Details View (with file & folder sizes)**, or **Grid View**.
- Switch to **Dual-Pane Commander Mode** (like FreeCommander XE / Total Commander) when two computers run Global File Manager on the same Wi-Fi, plus an optional **3rd FTP / SFTP Pane** (like FileZilla) to transfer files directly between **PC ↔ Mac ↔ FTP/SFTP**.
- View photo, video, and music galleries with built-in streaming.
- Find and remove duplicate files to reclaim disk space.
- Store and share desktop app installers (`.exe`, `.msi`, `.dmg`, `.pkg`, `.AppImage`).
- Sync text seamlessly with the host computer's clipboard.
- Monitor live CPU, RAM, battery, and storage health.

Your files never leave your local Wi-Fi network—no cloud servers, no internet required, and no USB cables.

---

## 2. Cross-Platform Tech Stack (Path A — Universal Node.js Core + Desktop Wrapper)
| Layer | Technology | Why We Chose It |
| :--- | :--- | :--- |
| **Core Local Server & WebSocket** | **Node.js + Express + `ws`** | Works immediately on Windows, macOS, and Linux/Chromebook; powers fast file streaming, ZIP downloads, folder-size calculation, and live WebSocket sync. |
| **Network Discovery (mDNS)** | **`bonjour-service`** | Advertises `globalfm.local` on the LAN and auto-discovers peer Global File Manager machines (e.g., Windows PC ↔ MacBook) for Multi-Pane Commander mode. |
| **System & Drive Inspection** | **`systeminformation`** | Reads mounted drives, free/used space, CPU load, RAM, and battery level across Windows, macOS, and Linux. |
| **Clipboard Integration** | **`clipboardy`** | Cross-platform read/write access to the Windows, macOS, and Linux system clipboard. |
| **Frontend Multi-Pane UI** | **Modern HTML5, CSS3, Vanilla JS (PWA-ready)** | Approved dark-navy Multi-Pane (1 / 2 / 4 / 6 panes) interface with right-click Sync context menu, Folder Tree, Details (with folder sizes), QR code mobile access, and Tools (8 cards). |
| **Desktop Tray & Installers** | **Electron + `electron-builder` (GitHub Actions)** | Bundles everything into zero-setup **`.exe`** (Windows), **`.dmg`** (macOS), and **`.AppImage`** (Linux/Chromebook) installers with silent System Tray / Menu Bar + Smart PIN popover. |
| **One-Line Smart Launcher** | **PowerShell (`irm ... \| iex`) & Shell (`curl ... \| sh`)** | Chris Titus–style launcher that checks if core files are installed (shows *"Already installed — click OK to open"*) or auto-downloads required core files on first run. |

---

## 3. LAN Security & Smart PIN Pairing
Because WiFi Studio stays running in the background on desktop computers, security is enabled by default:
- **4-Digit PIN Lock (ON by default):** First-time connections from another device on the Wi-Fi see a clean PIN entry screen. Entering the correct PIN issues an `HttpOnly` session cookie/token.
- **Localhost Bypass:** Opening the dashboard directly on the host computer (`127.0.0.1` / `localhost`) bypasses the PIN automatically.
- **Smart Desktop PIN Control UI:** Inside the lightweight Tauri desktop popover/window (accessible from the Tray / Menu Bar icon), the user has instant, one-click controls to:
  1. **View the current 4-digit PIN** (with a one-click Copy button).
  2. **Change or Regenerate PIN** (pick a custom 4-digit PIN or click "Generate Random").
  3. **Toggle PIN Protection ON / OFF** (for trusted home networks vs. shared Wi-Fi).
  4. **Disconnect All Devices** (revokes all active browser sessions immediately).

---

## 4. Drive & Folder Permission Rules
All mounted drives are visible by default for convenience, with strict safety guardrails:
- **Windows (`C:\`, `D:\`, USB drives):**
  - Lists all fixed and removable drive letters with volume labels and storage bars.
  - **Protected System Paths (Hidden / Blocked from deletion):** `C:\Windows`, `C:\Program Files\WindowsApps`, `$Recycle.Bin`, `System Volume Information`, and system page/hibernation files.
- **macOS (`/` Macintosh HD, `/Volumes/*`, User Shortcuts):**
  - Lists the primary volume, all external drives under `/Volumes`, plus quick shortcuts to `Desktop`, `Documents`, and `Downloads`.
  - **Protected System Paths (Hidden / Read-only):** `/System`, `/private`, `/usr`, `/bin`, `/sbin`.
  - **macOS Permissions Helper:** If macOS blocks access to protected user folders (TCC), the desktop status window displays a clear plain-English guide to grant **Files & Folders** or **Full Disk Access** in System Settings.
- **Path Traversal Prevention:** Every file API request validates and canonicalizes paths on the backend so no remote request can escape allowed roots.

---

## 5. Local HTTP & WebSocket API Endpoints
All `/api/*` endpoints (except `/api/auth/*` and `/api/health`) require a valid session token when PIN protection is enabled.

| Method & Route | Purpose |
| :--- | :--- |
| `POST /api/auth/verify` | Verifies the 4-digit PIN and sets an authenticated session cookie. |
| `GET /api/auth/status` | Returns whether PIN auth is required and whether the current browser is authenticated. |
| `GET /api/drives` | Lists all accessible drives/volumes with total, used, and free space. |
| `GET /api/files?path=...` | Lists files and folders in a given directory (name, size, modified date, type). |
| `GET /api/folder-size?path=...` | Calculates and caches folder sizes asynchronously in the background for Details View. |
| `GET /api/peers` | Lists other Global File Manager computers discovered on the same Wi-Fi for Dual-Pane Commander mode. |
| `POST /api/transfer/peer` | Streams files or syncs folders directly between two discovered computers on the LAN. |
| `POST /api/ftp/*` | Connects to and browses/transfers files with remote FTP / SFTP servers (3rd FileZilla-style pane). |
| `GET /api/download?path=...` | Streams a single file download with proper `Content-Disposition` headers. |
| `POST /api/download-zip` | Streams multiple selected files/folders as a single on-the-fly `.zip` archive. |
| `POST /api/upload?path=...` | Multipart streaming upload supporting large files and drag-and-drop. |
| `POST /api/folder` | Creates a new folder at the specified path. |
| `POST /api/rename` | Renames a file or folder. |
| `DELETE /api/files` | Deletes one or more selected files/folders (rejecting protected system paths). |
| `GET /api/stream?path=...` | Supports HTTP Range requests (`206 Partial Content`) for smooth video/audio scrubbing and image lightbox previews. |
| `GET /api/thumbnail?path=...` | Returns a fast, cached resized thumbnail for images. |
| `GET /api/media?type=image\|video\|audio` | Returns indexed media files from user media directories. |
| `GET /api/duplicates/scan` | Scans chosen drives/folders using file-size grouping + partial/full SHA-256 hashing. |
| `GET /api/vault` / `POST /api/vault/upload` | Lists, downloads, or uploads desktop installers (`.exe`, `.msi`, `.dmg`, `.pkg`, `.zip`) in the dedicated App/Installer Vault folder. |
| `GET /api/clipboard` / `POST /api/clipboard` | Reads from or writes text to the host computer's native clipboard. |
| `GET /api/system` | Returns Hostname, OS version, CPU %, RAM used/total, Battery %, and aggregate storage stats. |
| `WS /ws/live` | Real-time WebSocket pushing live System Monitor metrics (every 2s) and instant Clipboard sync updates. |

---

## 6. UI/UX Review Policy
- **Visual Mockup First:** Before writing production UI code, a standalone HTML visual mockup will be created for user review and approval.
- **UI/UX Final Review Checkpoint (`ui-reviewer.md`):** Once the user confirms the UI design is fixed/final and the UI files have been created, the assistant **must ask the user** whether they would like to consult `ui-reviewer.md` (run the `ui-reviewer` audit) for final feedback before locking the UI. The audit is run only when the user says yes.

---

## 7. GitHub Actions CI/CD Release Pipeline
A GitHub Actions workflow (`.github/workflows/release.yml`) triggered on version tags (e.g., `v1.0.0`) or manual dispatch will automatically build and attach native installers to a GitHub Release:
- **Windows (`windows-latest`):** Compiles the Tauri 2.0 app and packages a ready-to-run **`.exe`** (NSIS installer) and `.msi`.
- **macOS (`macos-latest`):** Compiles universal or architecture-specific (`aarch64-apple-darwin` for Apple Silicon + `x86_64-apple-darwin` for Intel) **`.dmg`** disk images.
- **Linux / Chromebook (`ubuntu-latest`):** Packages **`.AppImage`** and **`.deb`** builds for Linux desktops and Chromebooks (Linux mode).
- Zero manual compiling required on the user's machine.
