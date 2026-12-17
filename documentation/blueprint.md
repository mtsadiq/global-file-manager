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
| `GET /api/files/tree?path=...` | Recursively walks a folder and returns normalized relative paths, sizes, and mtimes for smart folder sync. |
| `POST /api/peers/pair` & `POST /api/peers/register-reverse` | Pairs with a remote machine via PIN and automatically reverse-pairs back in a two-way handshake. |
| `ALL /api/peer-proxy/:id/*` | Transparently proxies file, media, duplicate, vault, clipboard, and system requests to a paired peer. |
| `GET /api/transfer/progress` & `POST /api/transfer/remote-progress` | Reports live overall + current-file progress and mirrors live transfer status across involved paired computers (and `WS /ws/live` `transfer-progress` events). |
| `POST /api/sync/folders` | Non-destructive Two-Way or One-Way smart folder sync comparing open panes and preserving `mtime`. |
| `GET /api/workspace` & `POST /api/workspace` | Persists and restores pane layout (`1`/`2`/`4`/`6`), Active/Target panes, machines, open folder paths, tabs, view mode, tree toggle, and sort order across restarts. |
| `GET /api/update/check`, `GET /api/update/progress`, `POST /api/update/install` | Checks GitHub Releases, streams installer download progress, and launches OS-native updates. |
| `POST /api/system/firewall` & `POST /api/system/local-network` | One-click Windows UAC Firewall rule (`8080,18880` TCP + `5353` UDP) and macOS Local Network settings shortcut. |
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

## 7. GitHub Actions CI/CD Release Pipeline & Auto-Updater (`v1.0.3`)
- **Repository:** `https://github.com/mtsadiq/global-file-manager` (local workspace: `d:\00_Projects\GlobalFM`).
- A GitHub Actions workflow (`.github/workflows/release.yml`) triggered on version tags (e.g., `v1.0.3`) or manual dispatch automatically builds and attaches native installers to a GitHub Release:
  - **Windows (`windows-latest`):** Compiles the Electron app (`src/desktop/main.js`, `512×512` PNG icon `src/desktop/icon.png`) and packages an NSIS **`.exe`** installer that automatically registers the Private Wi-Fi Firewall rule via `scripts/installer.nsh`. Also includes a 1-click **🛡️ Allow Wi-Fi Access** UAC button inside the app.
  - **macOS (`macos-latest`):** Compiles **`.dmg`** disk images for both Apple Silicon (`arm64`) and Intel (`x64`).
  - **Linux / Chromebook (`ubuntu-latest`):** Packages **`.AppImage`** and **`.deb`** builds.
- **First-Run PIN Setup:** On first launch on any host PC/Mac, a welcome modal prompts the user to pick their own 4-digit PIN (or disable PIN protection).
- **Built-in Auto-Updater (`src/server/updater.js`):** Checks GitHub Releases (`/api/update/check`) on startup and manually via **🔄 Check Updates**, detects the matching OS/architecture installer, and downloads/launches it in one click (`/api/update/install`).

---

## 8. Current Production State & Cross-Platform Architecture (`v1.1.6`)
- **Active Release Version:** `v1.1.6` (synced across `package.json`, `src/server/index.js`, `src/server/network.js`, and `src/public/app.js`).
- **Automatic Wi-Fi IP Refresh:** A 3-second background network watcher in `src/server/index.js` detects Wi-Fi/subnet changes and automatically refreshes mDNS, the System Tray / Menu Bar menu, and connected WebSocket UI clients without restarting.
- **Hybrid Auto-Discovery (mDNS + Unicast Wi-Fi Scan):** `bonjour-service` binds `0.0.0.0:5353` with `reuseAddr: true`, `probe: false`, error handling, and a unique `globalfm-<host>.local` hostname; alongside this, `scanSubnet()` probes the active `/24` Wi-Fi subnet on ports `8080` and `18880` so Windows, macOS, and Linux find each other even on routers that block multicast mDNS.
- **Persistent Two-Way Pairing & Workspace Restore:** Active PIN session tokens persist in `~/.global-file-manager/sessions.json`, paired peers persist in `peers.json`, and workspace state (layout `1`/`2`/`4`/`6`, Active/Target panes, paired machines matched by ID or hostname, open folders, tabs, view, tree toggle, and sort order) persists in `workspace.json` + `localStorage` so restarts reopen your previous folders automatically. Pairing from one computer automatically reverse-pairs the other (`POST /api/peers/register-reverse`), broadcasts `peers-updated` over WebSocket, auto-updates peer IPs by hostname, and automatically opens the paired peer in Pane 2 when no workspace was saved yet.
- **Mirrored Live Progress Across Connected Computers & Reliable Folder Sync (`src/server/transferState.js`):**
  - `res.download` allows dotfiles (`{ dotfiles: 'allow' }`) and `POST /api/folder` supports idempotent `recursive: true` creation (`parentPath` / `path`) so dot-folders like `.git` and `.idea` transfer cleanly.
  - Pre-transfer sizing (`measureLocalSources` / `measureRemoteSources`) + chunk-metered zero-RAM `uploadFileStream` uploads, metered downloads, and metered local copies report both **Overall Progress** (`overallPercent`, `filesDone / totalFiles`, `bytesDone / totalBytes`, speed, ETA) and **Current File Progress** (`currentFileBytes / currentFileSize`, `currentFilePercent`) via `/api/transfer/progress` and `WS /ws/live`.
  - During cross-machine Copy, Move, and Sync, `attachRemoteProgressMirror` sends ordered, throttled progress updates (`POST /api/transfer/remote-progress`) to all participating paired peers so every involved computer displays the same live progress toast with machine names and direction, auto-refreshes its open panes & folder sizes on completion, and auto-clears after 12s if a peer disconnects mid-transfer.
  - Clicking **🔄 Sync** with no selection opens `#syncModal` to run `POST /api/sync/folders` (Two-Way Sync or One-Way Active → Target), comparing `GET /api/files/tree` manifests, copying only missing or newer files, preserving `mtime` on disk and uploads (`?mtime=`), and blocking drive/system roots.
  - After Copy, Move, Sync, Upload, Delete, Rename, or New Folder, `clearFolderSizeCache()` + `?fresh=1` immediately recalculate accurate folder sizes (up to 60 folders per pane), and `GET /api/folder-size?deep=1` reports total recursive size, `fileCount`, and `folderCount` for the currently opened folder in each pane header.
- **OS-Specific Guardrails:**
  - **macOS (Sequoia+):** `scripts/afterPack.cjs` stamps a unique Mach-O `LC_UUID` per build/arch and ad-hoc signs with `scripts/entitlements.mac.plist` (`network.client`, `network.server`); `package.json` includes `NSLocalNetworkUsageDescription` and `NSBonjourServices: ["_globalfm._tcp"]`; `peers.js` routes through Electron `net.fetch`; and `updater.js` auto-mounts `.dmg`, runs `ditto` + `xattr -cr` to `/Applications`, and relaunches.
  - **Windows:** NSIS installer (`scripts/installer.nsh`) and in-app UAC button (`src/server/monitor.js`) allow both **Private and Public** Wi-Fi profiles on TCP `8080,18880` and UDP `5353`. Electron opens `http://127.0.0.1:<port>` and automatically falls back to dedicated port `18880` if another server occupies `8080`.
  - **Linux / Chromebook:** Filters virtual interfaces (`br-`, `virbr`, `veth`, `tun`, `tap`, `wg`) and displays clean `/media/*` and `/mnt/*` mount labels.
