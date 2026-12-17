# Global File Manager — Visual Design & Layout Specification

## 1. Visual Design System (Adapted from WiFi Link Reference)
**Global File Manager** (formerly *WiFi Studio*) carries forward the sleek, high-contrast dark navy aesthetic from the Android **WiFi Link** reference (`dashboard.html`) and elevates it for desktop widescreen displays.

### Color Tokens (Dark Mode)
| Token | Hex / Value | Usage |
| :--- | :--- | :--- |
| `--bg` | `#0f0f0f` | Main page canvas background |
| `--surface` | `#1a1a2e` | Toolbars, breadcrumbs, panels, and resting card surfaces |
| `--card` | `#16213e` | Hover states, active selections, and elevated modals |
| `--primary` | `#4fc3f7` | Vibrant cyan highlights, active links, storage text, focus rings |
| `--primary-dim` | `#0288d1` | Card hover borders, secondary button borders |
| `--accent-gradient` | `linear-gradient(135deg, #4fc3f7, #7c4dff)` | Brand title text, storage bar fill, upload progress bar |
| `--text` | `#e0e0e0` | Primary readable text |
| `--text-dim` | `#b0b8c8` | Subtitles, file sizes, paths, secondary labels (WCAG AA contrast) |
| `--success` | `#66bb6a` | Online status dot, LAN Peer accent, successful toast notifications |
| `--error` | `#ef5350` | Delete actions, error toasts, PIN error shake |
| `--border` | `rgba(255, 255, 255, 0.09)` | Subtle structural card & input dividers |

### Typography, Spacing & Elevation
- **Font Stack:** `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` (zero external font blocking; instant load).
- **Border Radius:** `12px` for cards/modals/panels; `8px` for buttons and inputs; `999px` for status pills and progress bars.
- **Shadows & Motion:** Soft ambient shadow (`0 8px 32px rgba(0, 0, 0, 0.4)`), smooth `0.2s` transitions, and `-2px` card hover lift.

---

## 2. Default Homepage & Workspace Architecture (Multi-Pane First)

### A. Top Header & Mode Switcher
- **Full-Width Layout:** Workspace mode uses `100%` of the desktop viewport width (no narrow `1400px` cap) so multi-pane grids have maximum room.
- **Brand & Live Status:** Gradient title **Global File Manager** with a green live status indicator (`Online • Hostname`).
- **Top Mode Switcher:**
  1. **Workspace (Default Homepage):** Opens directly into a **Dual-Pane** file manager (`Local PC` + `Mac / LAN Peer` or second local drive) so users can browse, compare, and transfer files immediately.
  2. **Tools (4×2 Dashboard Cards):** One-click access to the 8 utility cards + Storage Balance Banner (Drives, Image Explorer, Video Explorer, Audio Explorer, Duplicate Cleaner, App/Installer Vault, Universal Clipboard, System Monitor).
  3. **Lock / PIN:** Quick lock button when PIN protection is active.

### B. Flexible Multi-Pane Layouts (1, 2, 4, and 6 Panes)
Users can switch pane divisions in one click from the Unified Action Bar:
- **1 Pane:** Focused single explorer with full Folder Tree & Details columns.
- **2 Panes (Default):** Classic Left & Right Dual-Pane (FreeCommander XE / Total Commander style).
- **4 Panes (2×2 Grid):** Two panes on the left, two on the right (ideal for viewing `C:`, `D:`, `MacBook`, and `FTP/SFTP` simultaneously).
- **6 Panes (3×2 Grid — Max Division):** Three columns × two rows on widescreen desktops (maximizing vertical file visibility).
- **Unified Action Bar:** Instead of cramped middle columns between panes, clicking any pane marks it as the **Active Source Pane** (bright cyan border) and the previous pane as the **Target Pane** (emerald badge). One clean top bar provides **`Copy → Target`**, **`Move`**, **`Sync`**, **`New Folder`**, and **`Upload`** alongside direct drag-and-drop.

### C. Per-Pane Design (FreeCommander's Best Features, Modernized)
Every pane can independently point to **Local Drives**, a **LAN Peer (Windows/Mac/Linux)**, or an **FTP / SFTP Server (FileZilla style)**:
- **Color-Coded Top Accent (`3px`):** Blue = Local PC, Green = LAN Peer (e.g., MacBook), Purple = FTP / SFTP — preventing accidental edits on the wrong machine.
- **Slim 2-Row Header:**
  - *Row 1:* Source picker (PC / Peer / SFTP) + quick **Drive Bar** (`C:`, `D:`, `E:` / `/Volumes`) + per-pane view toggles (**Folder Tree**, **Details with File & Folder Sizes**, **Grid**).
  - *Row 2:* Clickable **Folder Tabs** (`D:\00_Projects`, `C:\Users`, `+`) + compact breadcrumb.
- **Bottom Status Bar:** Shows item count, selected size, free disk space, and a quick inline filter input.

### D. Smart Responsive Guardrails (`ui-reviewer.md` Standards)
- **Auto-Slim in 4 & 6 Pane Modes:** Automatically collapses Folder Trees (1-click toggleable) and hides secondary `Type` & `Modified` columns inside narrow panes so `Name` and `Size` (file + folder sizes) stay clean and readable.
- **Mobile (`< 768px`):** Shows 1 active pane at a time with instant top pane-switcher pills (`Pane 1` | `Pane 2` ...) and zero horizontal page overflow.
- **Stability & Accessibility:** Native `<button>` controls, explicit `aria-label`s, `:focus-visible` rings, `CLS = 0.000` (transparent default borders on selectable rows + fixed `aspect-ratio` on media thumbnails).

### E. Tools View (Storage Balance Bar + 4×2 Card Grid)
Clicking **Tools** displays the aggregate **Storage Balance Banner** and the responsive **4×2 card grid**:
1. **Drives & Volumes Explorer** — Opens drives in Workspace mode.
2. **Image Explorer** — Photo gallery with fast thumbnails and keyboard-navigable lightbox.
3. **Video Explorer** — Video library with instant in-browser streaming player.
4. **Audio Explorer** — Music & audio library with inline audio player.
5. **Duplicate Cleaner** — Smart duplicate scanner with "Auto-Select Extras" & one-click cleanup.
6. **App / Installer Vault** — Store and share `.exe`, `.msi`, `.dmg`, `.pkg`, `.AppImage` installers.
7. **Universal Clipboard** — Two-way live clipboard sync between browser and host desktop.
8. **System Monitor** — Live CPU %, RAM usage, Battery/Power status, and per-drive health.

---

## 3. Sub-View Layouts

### File Browser (Tree Sidebar, Details View & Grid View)
- **Top Navigation Bar:** Back button, **New Folder** button, **Folder Tree Toggle**, and clickable **Breadcrumb Trail** (`Home / D: / Projects`).
- **Collapsible Folder Tree Sidebar:** Expandable left-hand directory tree (like Windows File Explorer / FreeCommander XE) for instant navigation across drives and subfolders.
- **Drag-and-Drop Upload Zone / Modal:** Dashed cyan drop area supporting multi-file drag-and-drop with a real-time gradient progress bar and percentage indicator.
- **Toolbar:** Live search input, Sort dropdown (Name, Date, Size), **Details / Grid View toggle**, and **Multi-Select mode** toggle.
- **Details View (Columns):** Displays **Name, Size (showing both file sizes & background-calculated folder sizes), Type, and Date Modified** with clickable column sorting.
- **Contextual Selection Bar:** Appears when items are selected, offering **Select All**, **Download ZIP**, **Delete Selected**, and **Cancel**.

### Dual-Pane Commander & Optional 3rd FTP/SFTP Pane
- **Dual-Pane Layout (FreeCommander XE / Total Commander style):** Left Pane (**PC**) and Right Pane (**Mac**) side-by-side in one browser window, each with its own drive selector, breadcrumb bar, and Details/Grid view.
- **Center Transfer Strip:** Slim vertical action bar between panes with **Copy →**, **← Copy**, **Move**, **Sync Folder**, and **Compare**.
- **Optional 3rd Pane (`+ FTP / SFTP` Toggle — FileZilla style):** One-click toggle that reveals a 3rd column to connect to any FTP/SFTP server (Host, Port, Username, Password/Key) for direct **PC ↔ Mac ↔ FTP/SFTP** transfers.

### PIN Lock Screen (Remote LAN Access)
- Centered glass/dark-navy card on `#0f0f0f` canvas.
- **Global File Manager** logo, friendly subtitle (*"Enter the 4-digit PIN shown on your desktop"*), 4 clean numeric PIN boxes with auto-advance, and a primary **Unlock** button.

---

## 4. Smart Desktop Tray / Menu Bar Status Window (Tauri App)
Clicking the **Global File Manager** icon in the Windows/Linux System Tray or macOS Menu Bar opens a compact, polished popover window (`380px × 500px`) using the exact same dark navy theme:
- **Server Status Card:** Green pulsing dot + Server ON/OFF toggle switch.
- **Connection Address Card:** Displays `http://globalfm.local:8080` and local IP (`http://192.168.x.x:8080`) with one-click **Copy** and **Open in Browser** buttons.
- **Smart PIN Security Card:**
  - Large, clear display of the current **4-digit PIN** with a **Copy** button.
  - **Change PIN** inline editor & **Regenerate** button.
  - **Require PIN** toggle switch (ON by default) so the user can disable or re-enable PIN lock in one click.
  - **Disconnect All** link to log out any connected browsers.
- **Footer:** Launch at Startup toggle + **Quit Global File Manager** button.

---

## 5. UI/UX Quality & Final Review Checkpoint
- **Step 1 (Mockup First):** Before building the production frontend, we will create a standalone HTML visual mockup of the Dashboard, File Browser, PIN Screen, and Desktop Tray Popover for user approval.
- **Step 2 (`ui-reviewer.md` Final Audit):** Once the user confirms the UI is fixed/final and the production UI files have been created, the assistant **must ask the user** whether they would like to consult `ui-reviewer.md` (run the `ui-reviewer` audit for spacing, mobile/desktop responsiveness, Core Web Vitals / CLS stability, and WCAG AA accessibility) before locking the UI. The audit runs only when the user approves.

---

## 6. Production UI Refinements (`v1.0.4`–`v1.1.6`)
- **Sticky Bottom Status Bar (`#appFooter`):** Pinned at the bottom of both Workspace and Tools (8 Cards) views displaying `Global File Manager • v1.1.6` on the left and the live Wi-Fi URL (`Wi-Fi: http://<ip>:<port>`) on the right.
- **Pane Top-Bar Opened Folder Totals (`.pane-folder-totals`):** Whenever a folder (non-drive-root) is opened in any pane, displays its recursive total size and file count (e.g., `41.7 GB • 50,333 files`) right next to the folder tabs / `+` button and refreshes automatically after transfers.
- **Topbar Update Controls:** Includes a permanent **🔄 Updates** button next to `🔐 PIN & QR`, plus the contextual `⬆️ Update vX.Y.Z` badge when a newer GitHub release is detected.
- **In-App Auto-Update Modal (`#updateModal`):** Features a live gradient download progress bar (`%`, MB downloaded, and download speed) alongside **🌐 Download in Browser** and **⬇️ Download & Install** buttons.
- **Mirrored Dual-Bar Transfer Progress Toast (`#transferProgressToast`):** Appears in the bottom-right corner on **all participating computers** during Sync, Cross-Machine Copy/Move, and Local Copy/Move operations—showing machine names & direction (with an emerald remote accent on receiving machines), **Overall Progress** (overall `%`, `filesDone / totalFiles`, `bytesDone / totalBytes`, speed, and ETA), **Current File Progress**, and coarse screen-reader milestone announcements (`#transferSrAnnounce`).
- **Active Transfer Badge & `ui-reviewer` Audit Polish (`v1.1.5`):** Displays a `📡 Transferring` pill on active machines in `#machinesModal` with keyboard-accessible machine rows, modal focus trapping, WCAG AA button/error contrast, floating zero-CLS upload bar, and mobile `<768px` toast/pane polish verified by `ui-reviewer`.
- **Persistent Multi-Pane Workspace Restore:** Automatically saves and restores the user's chosen pane layout (`1`, `2`, `4`, or `6` panes), Active/Target panes, machines, open folder paths, folder tabs, view mode, tree toggle, and sort order across app and computer restarts.
- **Smart Open-Folder Sync Modal (`#syncModal`):** Triggered when clicking **🔄 Sync** with nothing selected, displaying Active Pane and Target Pane folder paths with **Active → Target Only** and **🔄 Two-Way Sync (Both)** actions.
- **Online Machines & Peer Pairing Modal (`#machinesModal`):** Includes **🔄 Scan Wi-Fi** (active `/24` subnet discovery) and a macOS-only **🛡️ Allow Local Network** button (`x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork`).
- **Full Remote Parity & Live Folder Sizes:** Automatically opens the first paired peer in Pane 2 on first startup, routes all remote pane actions (`+ Folder`, `Rename`, `Delete`, `Upload`, `Download`, `ZIP`, `Lightbox`) and Tools (8 Cards) through the peer proxy, and refreshes background folder sizes (up to 60 folders per pane) immediately after transfers.
