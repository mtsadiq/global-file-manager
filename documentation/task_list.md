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
- [x] **4.4 End-to-End Verification, Windows Firewall Auto-Permission & Built-in Auto-Updater (`v1.0.3`):** Verified live PC ↔ Mac pairing, added First-Run 4-digit PIN picker, crisp `512×512` PNG System Tray & app icon (`src/desktop/icon.png`), automatic NSIS Windows Firewall setup (`scripts/installer.nsh`) + 1-click `🛡️ Allow Wi-Fi Access` UAC button, and cross-platform In-App Auto-Updater (`src/server/updater.js`). Published `v1.0.3` at `https://github.com/mtsadiq/global-file-manager/releases`.

---

## Milestone 5: Dual-Pane Commander, Folder Sync & 3rd FTP/SFTP Pane
- [x] **5.1 Peer Auto-Discovery (LAN) & Machine Switcher:** Discover other Global File Manager instances on the same Wi-Fi via mDNS (`/api/peers`), turn the top `Online • Hostname` pill into a Machine Switcher dropdown (switching Tools cards to the chosen machine), and support one-click PIN pairing between peers.
- [x] **5.2 Dual-Pane Commander UI & Direct Transfer:** Build the FreeCommander XE / Total Commander style side-by-side view (PC ↔ Mac) with per-pane Machine Selector and direct LAN streaming transfer (`/api/transfer/peer`).
- [x] **5.3 Folder Sync Utility:** Add one-click folder/file sync (`Sync` toolbar & right-click menu) across panes.
- [x] **5.4 Optional 3rd FTP / SFTP Pane (FileZilla Style):** Implement FTP/FTPS/SFTP backend client (`src/server/ftp.js`) and per-pane FTP/SFTP selector for direct **PC ↔ Mac ↔ FTP/SFTP** file transfers.

---

## Milestone 6: Reliable Cross-Machine Networking, Persistent Pairing & Auto-Update (`v1.0.4`)
- [x] **6.1 Automatic Wi-Fi & IP Refresh:** Watch for Wi-Fi/network IP changes in the background, automatically updating the live IP in the server, System Tray / Menu Bar, WebSocket clients, and mDNS broadcaster without restarting.
- [x] **6.2 Fix Mac ↔ Windows Auto-Discovery:** Give each machine a unique mDNS host/service name (eliminating the `globalfm.local` collision) and include the real LAN IP in the mDNS TXT record so Mac and Windows reliably discover each other.
- [x] **6.3 Persistent Pairing Tokens & Peer IP Sync:** Save active session tokens to disk so pairing survives app restarts without repeatedly asking for the PIN, and automatically update a paired peer's IP when discovered on a new address.
- [x] **6.4 Windows Firewall (Private + Public) & Cross-Machine Folder Browsing:** Allow Global File Manager on both Private and Public Wi-Fi profiles in Windows Firewall and verify smooth cross-machine drive and folder browsing.
- [x] **6.5 Startup Auto-Update, Version Bump (`v1.0.4`) & GitHub Release:** Ensure the app automatically checks for and prompts/installs updates on startup, bump the version to `1.0.4`, and push/tag `v1.0.4` to GitHub to publish the new installers.

---

## Milestone 7: Two-Way Auto-Pairing, Update Progress Bar & Re-Pair UX (`v1.0.5`)
- [x] **7.1 Automatic Two-Way Pairing:** When Computer A pairs with Computer B, automatically register Computer A on Computer B with a saved token so both machines are paired in one step.
- [x] **7.2 Update Download Progress Bar & Direct Browser Download:** Stream live download progress (percentage & MB downloaded) into the update popup and add a "Download in Browser" button.
- [x] **7.3 Clear "Re-Pair Needed" Prompt:** Detect expired `401` peer sessions in the UI and show a clear notification + quick re-pair action instead of a blank folder list.
- [x] **7.4 Version Bump (`v1.0.5`) & GitHub Release:** Bump version to `1.0.5`, verify syntax, and push/tag `v1.0.5` to GitHub.

---

## Milestone 8: Two-Way Pairing Reliability, Cross-Machine Folder Copy & Footer Version (`v1.0.6`)
- [x] **8.1 Two-Way Pairing & Live UI Refresh:** Ensure reverse-pairing broadcasts a WebSocket update so the other machine's UI shows the new paired peer immediately.
- [x] **8.2 Cross-Machine Folder & File Copy:** Support copying both files and folders recursively in `/api/transfer/peer` between Windows and Mac.
- [x] **8.3 Bottom Status Bar Version:** Display the current app version (e.g. `v1.0.6`) and LAN address in a clean bottom bar.
- [x] **8.4 Version Bump (`v1.0.6`) & GitHub Release:** Bump version to `1.0.6`, verify syntax, and push/tag `v1.0.6` to GitHub.

---

## Milestone 9: Remote Folder Download & macOS Local Network Permission (`v1.0.7`)
- [x] **9.1 Recursive Folder Download (`Mac → Windows`):** Support downloading entire folders recursively from a paired remote peer in `/api/transfer/peer`.
- [x] **9.2 macOS Local Network Permission:** Add `NSLocalNetworkUsageDescription` to `package.json` so macOS prompts and allows Global File Manager to connect to other Macs/PCs on Wi-Fi.
- [x] **9.3 Version Bump (`v1.0.7`) & GitHub Release:** Bump version to `1.0.7`, verify syntax, and push/tag `v1.0.7` to GitHub.

---

## Milestone 10: Pinned Footer Version, Check Updates Button, Mac Local Network & Auto-Install (`v1.0.8`)
- [x] **10.1 Pinned Bottom Status Bar:** Ensure `#appFooter` with `v1.0.8` and LAN URL is always visible at the bottom of the Workspace and Tools screens.
- [x] **10.2 Topbar Check Updates & Mac Local Network Button:** Add a `🔄 Check Updates` button in the top bar and a `🛡️ Allow Local Network` button for macOS in the Pairing modal.
- [x] **10.3 macOS Auto-Install & Relaunch:** Automatically mount the downloaded `.dmg`, copy `Global File Manager.app` to `/Applications`, relaunch, and quit the old instance.
- [x] **10.4 Version Bump (`v1.0.8`) & GitHub Release:** Bump version to `1.0.8`, verify syntax, and push/tag `v1.0.8` to GitHub.

---

## Milestone 11: macOS Bonjour Service Permission & Detailed Network Diagnostics (`v1.0.9`)
- [x] **11.1 Add `NSBonjourServices` (`_globalfm._tcp`):** Register `_globalfm._tcp` in `package.json` `mac.extendInfo` so macOS triggers the Local Network permission prompt.
- [x] **11.2 Detailed Peer Error Reporting:** Surface underlying `err.cause.code` and macOS Local Network guidance when a peer connection fails.
- [x] **11.3 Version Bump (`v1.0.9`) & GitHub Release:** Bump version to `1.0.9`, verify syntax, and push/tag `v1.0.9` to GitHub.

---

## Milestone 12: Live Cross-Machine Transfer Progress & Reliable Large Folder Copy (`v1.0.10`)
- [x] **12.1 Reliable Folder & Streaming Transfer Backend:** Skip `/api/download` 404 probes on folders by checking `item.type === 'folder'`, stream large files without loading into RAM, skip unreadable/broken symlinks gracefully, and expose `/api/transfer/progress`.
- [x] **12.2 Live Transfer Progress Bar UI:** Display a real-time progress bar showing current file name, files copied, MB transferred, and transfer speed during cross-machine Copy/Sync.
- [x] **12.3 Version Bump (`v1.0.10`) & GitHub Release:** Bump version to `1.0.10`, verify syntax, and push/tag `v1.0.10` to GitHub.

---

## Milestone 13: Fix macOS Auto-Updater Script (`v1.0.11`)
- [x] **13.1 Fix macOS `.dmg` Auto-Install Shell Script:** Replace invalid `&&` join with newline-separated commands and wait for app exit before replacing `/Applications/Global File Manager.app`.
- [x] **13.2 Version Bump (`v1.0.11`) & GitHub Release:** Bump version to `1.0.11`, verify syntax, and push/tag `v1.0.11` to GitHub.

---

## Milestone 14: Fix Folder Copy (`entries`) & macOS Native Networking (`v1.0.12`)
- [x] **14.1 Fix Recursive Folder Download (`entries`):** Read `listData.entries || listData.items` in `peers.js` so all subfolders and dot-folders (`.git`, `.idea`, `app`, etc.) copy completely.
- [x] **14.2 Use Electron Native `net.fetch` on Desktop:** Route peer HTTP calls through `electron.net.fetch` when running inside the desktop app so macOS Local Network permission works reliably.
- [x] **14.3 Version Bump (`v1.0.12`) & GitHub Release:** Bump version to `1.0.12`, verify syntax, and push/tag `v1.0.12` to GitHub.

---

## Milestone 15: Comprehensive Cross-Platform Audit & End-to-End Fix (`v1.1.0`)
- [x] **15.1 macOS Sequoia `LC_UUID` Patch & Entitlements Signing:** Added `scripts/afterPack.cjs` and `scripts/entitlements.mac.plist` to patch stock Electron Mach-O `LC_UUID` collisions and ad-hoc sign with Local Network entitlements (`network.client` / `network.server`), plus `xattr -cr` quarantine cleanup in `updater.js`.
- [x] **15.2 Unicast Wi-Fi `/24` Subnet Discovery & Linux Polish:** Bound mDNS to the active LAN IP and added a fast unicast `/24` HTTP subnet scanner in `network.js` so Windows, macOS, and Linux discover each other even on routers that block multicast mDNS, plus Linux virtual interface/mount filtering.
- [x] **15.3 Two-Way Folder Copy (`parentPath`), Zero-RAM Upload & Live Byte Progress:** Fixed `POST /api/folder` (`parentPath` + `recursive: true`), added `fs.openAsBlob` zero-RAM file uploads, chunk-level download progress, cross-machine `Move`, `Peer A → Peer B` relay, and `Readable.toWeb(req)` proxy streaming.
- [x] **15.4 Remote Pane Actions, Tools Machine Switcher & Live Pane Sync:** Fixed `peers-updated` (`refreshPeers`), `401` (`openMachinesModal`), automatic Pane 2 peer activation, and routed all remote pane actions (`+ Folder`, `Rename`, `Delete`, `Upload`, `Download`, `ZIP`, `Preview`) and Tools (8 Cards) through `apiPrefix`.
- [x] **15.5 End-to-End Two-Server Verification & GitHub Release (`v1.1.0`):** Verified syntax, Mach-O `LC_UUID` binary patcher, two-way pairing, recursive dot-folder transfers in both directions, and remote proxy operations; tagged and pushed `v1.1.0`.

---

## Milestone 16: macOS UDP 5353 `reuseAddr` Fix & Port 8080 Dev-Server Collision Guard (`v1.1.1`)
- [x] **16.1 Fix macOS `bind EADDRINUSE :5353`:** Bind Bonjour mDNS on `0.0.0.0:5353` with `reuseAddr: true` + socket error callback instead of a specific IP interface so it shares port 5353 cleanly with macOS `mDNSResponder`.
- [x] **16.2 Port `8080` Foreign Server Guard & `127.0.0.1` Desktop Window:** Open `http://127.0.0.1:<port>` in Electron (preventing IPv6 `localhost` Python server hijacking) and automatically step to dedicated fallback port `18880` (with Firewall + Wi-Fi scanner support) if another dev server is already occupying port `8080`.
- [x] **16.3 Version Bump (`v1.1.1`) & GitHub Release:** Verified syntax and pushed/tagged `v1.1.1` to GitHub.

---

## Milestone 17: Live Folder Size Auto-Refresh After Transfers (`v1.1.2`)
- [x] **17.1 Backend Folder Size Cache Reset & Fresh Flag:** Exported `clearFolderSizeCache()` in `files.js`, cleared it after `POST /api/transfer/peer` in `peers.js`, and added `?fresh=1` bypass to `GET /api/folder-size`.
- [x] **17.2 Frontend Live Size Invalidation & Expanded Folder Limit:** Added `clearPaneFolderSizes(machineId)` and `forceFreshSizes` reloads after Copy/Move/Sync/Upload/Delete/New Folder/Rename, plus expanded folder size calculation from 12 to 60 folders per pane.
- [x] **17.3 Version Bump (`v1.1.2`) & GitHub Release:** Verified syntax across modified files and pushed/tagged `v1.1.2` to GitHub.

---

## Milestone 18: Smart Open-Folder Sync (`v1.1.3`)
- [x] **18.1 Folder Tree Manifest & Mtime Preservation:** Added `scanDirectoryTree` and `GET /api/files/tree` in `files.js`, plus `?mtime=` preservation on `POST /api/upload`.
- [x] **18.2 Smart Open-Folder Sync Endpoint:** Added `POST /api/sync/folders` in `peers.js` comparing both open panes (supporting Two-Way Sync and One-Way Active → Target, dot-folders, root-path protection, and older-peer fallback).
- [x] **18.3 Sync Open Folders Modal & UI Flow:** Clicking **🔄 Sync** with no selection opens `#syncModal` showing both open folders so users can sync them in one click with live progress.
- [x] **18.4 Live Two-Server Verification & GitHub Release (`v1.1.3`):** Verified syntax and live two-way sync + repeat-sync idempotency + root guard; tagged and pushed `v1.1.3`.

---

## Milestone 19: Overall Transfer & Sync Progress + Persistent Workspace Restore (`v1.1.4`)
- [x] **19.1 Shared Transfer Progress Tracker & Metered Streaming Backend:** Create `src/server/transferState.js`, add pre-transfer total file/byte measurement, chunk-metered multipart uploads and local copies, single-file `/api/files/tree` support, and overall + per-file progress snapshots in `/api/transfer/progress`.
- [x] **19.2 Dual-Bar Overall & Current-File Progress UI:** Upgrade `#transferProgressToast` in `index.html`, `styles.css`, and `app.js` with Overall Progress (percentage, files done/total, bytes done/total, speed, ETA) and Current File Progress across Sync, Cross-Machine Copy/Move, and Local Copy/Move.
- [x] **19.3 Persistent Workspace Layout & Open-Folder Restore Across Restarts:** Add `src/server/workspace.js` (`/api/workspace`) + `localStorage` persistence so pane layout (`1`/`2`/`4`/`6`), Active/Target panes, machines (matched by ID or hostname), open folders, tabs, view, tree toggle, and sort restore automatically on restart.
- [x] **19.4 Documentation Update, End-to-End Verification & GitHub Release (`v1.1.4`):** Update `blueprint.md` and `layout.md`, bump version to `1.1.4`, run automated syntax + two-server end-to-end tests, and push/tag `v1.1.4` on GitHub.

---

## Milestone 20: Live Mirrored Transfer Progress Across Connected Computers & UI Audit (`v1.1.5`)
- [x] **20.1 Shared Local & Remote Transfer Progress State + WebSocket Broadcast:** Upgrade `src/server/transferState.js` with transfer metadata (`transferId`, `direction`, `sourceLabel`, `targetLabel`, `initiatorHost`), throttled WebSocket broadcasts (`transfer-progress`), remote mirrored progress state, and stale-transfer watchdog cleanup; wire into `src/server/index.js`.
- [x] **20.2 Peer-to-Peer Progress Mirroring & Auto-Refresh on Completion:** Add `POST /api/transfer/remote-progress` and `attachRemoteProgressMirror` in `src/server/peers.js` so involved paired computers mirror live progress during Copy, Move, and Sync and clear folder size caches on completion.
- [x] **20.3 Unified Live Progress UI, Machine Names & Active Transfer Badge:** Update `src/public/app.js` and `src/public/styles.css` to render WebSocket mirrored progress with clear machine direction titles, emerald remote border accent, auto-refresh on remote completion, and `📡 Transferring` badge in `#machinesModal`.
- [x] **20.4 UI/UX Audit via `ui-reviewer` & Polish Fixes:** Consult `ui-reviewer` on `index.html`, `styles.css`, and `app.js`, apply recommended accessibility/responsive/layout fixes, and verify syntax.
- [x] **20.5 Documentation Update, Two-Server Verification & GitHub Release (`v1.1.5`):** Update `blueprint.md` and `layout.md`, bump version to `1.1.5`, run two-server WebSocket + stale-watchdog verification tests, and push/tag `v1.1.5` on GitHub.

---

## Milestone 21: Opened-Folder Total Size & File Count in Pane Header (`v1.1.6`)
- [x] **21.1 Deep Folder Totals API (`fileCount`, `folderCount` & `?deep=1`):** Extend `computeFolderSize` and `GET /api/folder-size` in `src/server/files.js` with `fileCount`, `folderCount`, and a 250k-entry `?deep=1` mode cached separately from row scans.
- [x] **21.2 Pane Top-Bar Folder Totals Badge & Live Refresh:** Display the opened folder's total size and file count next to the folder tabs/`+` button in `.pane-row2` (`styles.css` & `app.js`), refreshing automatically after transfers and refreshes.
- [x] **21.3 Docs, Automated Verification & GitHub Release (`v1.1.6`):** Bump version to `1.1.6`, update `blueprint.md` and `layout.md`, verify `GET /api/folder-size?deep=1` live, and push/tag `v1.1.6` on GitHub.
