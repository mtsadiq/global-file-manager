// Global File Manager — Production Multi-Pane Client (Task 2.2)

const state = {
  auth: { pinEnabled: true, authenticated: false, isLocal: false, pin: '' },
  server: null,
  peers: [],
  ftpServers: [],
  toolsMachineId: 'local',
  drives: [],
  shortcuts: [],
  peerCache: new Map(), // peerId -> { drives, shortcuts, summary }
  layout: 2,
  activePaneId: 1,
  targetPaneId: 2,
  selectMode: false,
  panes: [],
  folderSizes: new Map(),
  openFolderTotals: new Map(),
  activeTransfer: null
};

function apiPrefix(machineId) {
  return (!machineId || machineId === 'local') ? '' : `/api/peer-proxy/${encodeURIComponent(machineId)}`;
}

const isMobile = () => window.innerWidth < 768;

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0) + ' ' + units[i];
}

function formatDate(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatEta(sec) {
  if (sec === null || sec === undefined || sec <= 0 || !Number.isFinite(sec)) return '';
  if (sec < 60) return `~${Math.round(sec)}s left`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m < 60) return `~${m}m ${s}s left`;
  const h = Math.floor(m / 60);
  return `~${h}h ${m % 60}m left`;
}

function fileIcon(entry) {
  if (entry.isDirectory) return '📁';
  const ext = (entry.ext || '').toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp'].includes(ext)) return '🖼️';
  if (['.mp4', '.mov', '.mkv', '.avi', '.webm'].includes(ext)) return '🎬';
  if (['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg'].includes(ext)) return '🎵';
  if (['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext)) return '🗜️';
  if (['.exe', '.msi', '.dmg', '.pkg', '.appimage', '.deb'].includes(ext)) return '📦';
  if (['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.md'].includes(ext)) return '📄';
  return '📃';
}

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str ?? '';
  return d.innerHTML;
}

let toastTimer;
function notify(msg, isError = false) {
  const t = document.getElementById('toast');
  const xferBox = document.getElementById('transferProgressToast');
  const xferVisible = xferBox && xferBox.style.display === 'block';
  t.textContent = msg;
  t.className = 'toast show' + (isError ? ' error' : '') + (xferVisible ? ' above-xfer' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

async function api(url, options = {}) {
  const res = await fetch(url, options);
  if (res.status === 401) {
    if (String(url).startsWith('/api/peer-proxy/')) {
      notify('Remote machine session expired — please unpair (✕) and pair again with its PIN.', true);
      openMachinesModal();
      throw new Error('Remote peer session expired — re-pair needed');
    }
    document.getElementById('pinLockModal').classList.add('open');
    throw new Error('PIN required');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let workspaceReady = false;
let saveWorkspaceTimer = null;
const WORKSPACE_STORAGE_KEY = 'gfm_workspace_v1';

function resolveMachineHostname(machineId, fallbackName = '') {
  if (!machineId || machineId === 'local') return state.server?.hostname || fallbackName || '';
  return state.peers.find((pr) => pr.id === machineId)?.hostname || fallbackName || '';
}

function buildWorkspaceSnapshot() {
  return {
    version: 1,
    layout: state.layout,
    activePaneId: state.activePaneId,
    targetPaneId: state.targetPaneId,
    panes: state.panes.slice(0, 6).map((p) => {
      const pending = p.pendingPeerRestore;
      if (pending) {
        return {
          id: p.id,
          source: 'peer',
          machineId: pending.machineId,
          machineHostname: pending.machineHostname || '',
          path: pending.path,
          tabs: Array.isArray(pending.tabs) && pending.tabs.length ? [...pending.tabs] : [pending.path],
          activeTabIdx: pending.activeTabIdx || 0,
          showTree: Boolean(p.showTree),
          view: p.view || 'details',
          sortBy: p.sortBy || 'name',
          sortAsc: p.sortAsc !== false
        };
      }
      return {
        id: p.id,
        source: p.source || 'local',
        machineId: p.machineId || 'local',
        machineHostname: resolveMachineHostname(p.machineId, p.machineHostname),
        path: p.path || '',
        tabs: Array.isArray(p.tabs) && p.tabs.length ? [...p.tabs] : (p.path ? [p.path] : []),
        activeTabIdx: p.activeTabIdx || 0,
        showTree: Boolean(p.showTree),
        view: p.view || 'details',
        sortBy: p.sortBy || 'name',
        sortAsc: p.sortAsc !== false
      };
    })
  };
}

function persistWorkspaceNow(useBeacon = false) {
  if (!workspaceReady || !state.panes.length) return;
  const snap = buildWorkspaceSnapshot();
  try {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(snap));
  } catch {}
  if (state.auth?.isLocal) {
    const body = JSON.stringify(snap);
    if (useBeacon && typeof navigator.sendBeacon === 'function') {
      try {
        navigator.sendBeacon('/api/workspace', new Blob([body], { type: 'application/json' }));
        return;
      } catch {}
    }
    fetch('/api/workspace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body
    }).catch(() => {});
  }
}

function scheduleSaveWorkspace() {
  if (!workspaceReady) return;
  clearTimeout(saveWorkspaceTimer);
  saveWorkspaceTimer = setTimeout(() => persistWorkspaceNow(false), 250);
}

// --- Initialization ---
async function init() {
  setupPinInputs();
  setupKeyboardShortcuts();
  setupGlobalClicks();
  window.addEventListener('pagehide', () => persistWorkspaceNow(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistWorkspaceNow(true);
  });

  try {
    state.server = await api('/api/health');
    document.getElementById('hostStatus').textContent = `Online • ${state.server.hostname}`;
    const verEl = document.getElementById('footerAppVersion');
    const urlEl = document.getElementById('footerLanUrl');
    if (verEl) verEl.textContent = `Global File Manager • v${state.server.version || '1.1.6'}`;
    if (urlEl) urlEl.textContent = state.server.url ? `Wi-Fi: ${state.server.url}` : '';
    const macNetBtn = document.getElementById('btnMacLocalNet');
    if (macNetBtn && state.server.platform === 'darwin') macNetBtn.style.display = 'inline-flex';
  } catch {}

  const authStatus = await fetch('/api/auth/status').then(r => r.json());
  state.auth = authStatus;

  if (authStatus.isLocal) {
    document.getElementById('btnPinSettings').style.display = 'inline-flex';
  } else if (authStatus.pinEnabled) {
    document.getElementById('btnLogout').style.display = 'inline-flex';
  }

  if (!authStatus.authenticated) {
    document.getElementById('pinLockModal').classList.add('open');
    document.getElementById('pin0').focus();
    return;
  }

  await loadDrivesAndInitPanes();
  connectLiveSocket();
  fetch('/api/transfer/progress')
    .then((r) => r.json())
    .then((p) => { if (p?.active) applyTransferProgressUpdate(p); })
    .catch(() => {});

  // First-run welcome: prompt host user to pick/confirm their 4-digit PIN
  if (authStatus.isLocal && authStatus.pinConfigured === false) {
    document.getElementById('firstRunPinInput').value = authStatus.pin || '1234';
    document.getElementById('firstRunPinToggle').checked = authStatus.pinEnabled !== false;
    openModalDialog('firstRunPinModal', 'firstRunPinInput');
    document.getElementById('firstRunPinInput').select();
  }

  // Background auto-update check on localhost
  if (authStatus.isLocal) {
    setTimeout(() => checkUpdatesSilent(), 4000);
  }
}

let latestUpdateInfo = null;

async function openMacLocalNetworkSettings() {
  try {
    const res = await api('/api/system/local-network', { method: 'POST' });
    notify(res.message || 'Opened Local Network settings');
  } catch (err) {
    notify(err.message, true);
  }
}

async function checkUpdatesSilent() {
  try {
    const info = await api('/api/update/check');
    latestUpdateInfo = info;
    if (info.updateAvailable) {
      const btn = document.getElementById('btnUpdateAvailable');
      if (btn) {
        btn.textContent = `⬆️ Update v${info.latestVersion}`;
        btn.style.display = 'inline-flex';
      }
      // Automatically download & launch the update on startup when an installer asset is ready
      const firstRunOpen = document.getElementById('firstRunPinModal')?.classList.contains('open');
      if (info.asset && !firstRunOpen) {
        openUpdateModal();
        installUpdateNow();
      }
    }
  } catch {}
}

async function checkUpdatesManual() {
  notify('Checking GitHub for updates...');
  try {
    const info = await api('/api/update/check');
    latestUpdateInfo = info;
    if (info.updateAvailable) {
      closeModal('pinSettingsModal');
      openUpdateModal();
    } else {
      notify(`You are up to date! (v${info.currentVersion})`);
    }
  } catch (err) {
    notify(err.message, true);
  }
}

function openUpdateModal() {
  if (!latestUpdateInfo) return;
  document.getElementById('updateModalTitle').textContent = `⬆️ Update to v${latestUpdateInfo.latestVersion}`;
  document.getElementById('updateModalInfo').textContent =
    `Current: v${latestUpdateInfo.currentVersion} → New: v${latestUpdateInfo.latestVersion}` +
    (latestUpdateInfo.asset ? ` (${latestUpdateInfo.asset.name}, ${formatBytes(latestUpdateInfo.asset.size)})` : '');
  const browserBtn = document.getElementById('btnDownloadUpdateBrowser');
  if (browserBtn) {
    browserBtn.href = latestUpdateInfo.asset?.downloadUrl || latestUpdateInfo.releaseUrl || 'https://github.com/mtsadiq/global-file-manager/releases';
  }
  const barWrap = document.getElementById('updateProgressBarWrap');
  const barFill = document.getElementById('updateProgressBarFill');
  if (barWrap) barWrap.style.display = 'none';
  if (barFill) barFill.style.width = '0%';
  document.getElementById('updateProgressNote').textContent = '';
  document.getElementById('btnInstallUpdateNow').disabled = false;
  openModalDialog('updateModal');
}

async function installUpdateNow() {
  const btn = document.getElementById('btnInstallUpdateNow');
  const note = document.getElementById('updateProgressNote');
  const barWrap = document.getElementById('updateProgressBarWrap');
  const barFill = document.getElementById('updateProgressBarFill');
  btn.disabled = true;
  if (barWrap) barWrap.style.display = 'block';
  if (barFill) barFill.style.width = '2%';
  note.textContent = 'Starting download from GitHub...';

  const pollTimer = setInterval(async () => {
    try {
      const p = await fetch('/api/update/progress').then((r) => r.json());
      if (p.total > 0) {
        const pct = Math.max(2, p.percent || 0);
        if (barFill) barFill.style.width = `${pct}%`;
        const speedStr = p.speedBps > 0 ? ` • ${formatBytes(p.speedBps)}/s` : '';
        note.textContent = `Downloading: ${p.percent}% (${formatBytes(p.downloaded)} / ${formatBytes(p.total)})${speedStr}`;
      }
    } catch {}
  }, 500);

  try {
    const res = await api('/api/update/install', { method: 'POST' });
    clearInterval(pollTimer);
    if (barFill) barFill.style.width = '100%';
    note.textContent = res.message || 'Installer launched!';
    notify(res.message || 'Update installer launched!');
  } catch (err) {
    clearInterval(pollTimer);
    btn.disabled = false;
    note.textContent = err.message;
    notify(err.message, true);
  }
}

async function saveFirstRunPin() {
  const pin = document.getElementById('firstRunPinInput').value.trim();
  const pinEnabled = document.getElementById('firstRunPinToggle').checked;
  if (pinEnabled && !/^\d{4}$/.test(pin)) {
    return notify('Please enter a 4-digit numeric PIN', true);
  }
  try {
    await api('/api/auth/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinEnabled, ...(pinEnabled ? { pin } : {}) })
    });
    closeModal('firstRunPinModal');
    notify(pinEnabled ? `PIN ${pin} saved! Ready for Wi-Fi connections.` : 'Started with PIN disabled.');
  } catch (err) {
    notify(err.message, true);
  }
}

function resolveSavedPeer(savedPane) {
  const paired = state.peers.filter((pr) => pr.paired);
  if (savedPane.machineId) {
    const byId = paired.find((pr) => pr.id === savedPane.machineId);
    if (byId) return byId;
  }
  if (savedPane.machineHostname) {
    const targetHost = savedPane.machineHostname.toLowerCase();
    const byHost = paired.find((pr) => pr.hostname && pr.hostname.toLowerCase() === targetHost);
    if (byHost) return byHost;
  }
  return null;
}

function getParentFallbackCandidates(targetPath) {
  const candidates = [];
  if (!targetPath) return candidates;
  const isWin = /^[a-zA-Z]:/.test(targetPath);
  const sep = isWin ? '\\' : '/';
  let curr = targetPath.replace(/[\\/]+$/, '');
  while (curr) {
    const idx = Math.max(curr.lastIndexOf('/'), curr.lastIndexOf('\\'));
    if (idx < 0) break;
    if (isWin && idx <= 2) {
      const rootDrive = curr.slice(0, 2) + '\\';
      if (!candidates.includes(rootDrive)) candidates.push(rootDrive);
      break;
    }
    const parent = idx === 0 ? '/' : curr.slice(0, idx);
    if (!candidates.includes(parent)) candidates.push(parent);
    if (parent === '/' || parent === curr) break;
    curr = parent;
  }
  return candidates;
}

async function loadPaneWithFallback(pane, fallbackMount) {
  if (!pane) return;
  if (pane.source === 'peer') {
    try {
      let driveData = state.peerCache.get(pane.machineId);
      if (!driveData) {
        driveData = await api(`${apiPrefix(pane.machineId)}/api/drives`);
        state.peerCache.set(pane.machineId, driveData);
      }
      const peerFallback = driveData.drives?.[0]?.mount || '/';
      const loaded = await loadPaneDirectory(pane.id, false, { silent: true, skipSave: true });
      if (loaded) {
        pane.pendingPeerRestore = null;
        return;
      }
      // Saved folder on peer no longer exists — fall back to parent or peer root drive
      for (const candidate of [...getParentFallbackCandidates(pane.path), peerFallback]) {
        pane.path = candidate;
        pane.tabs[pane.activeTabIdx] = candidate;
        if (await loadPaneDirectory(pane.id, false, { silent: true, skipSave: true })) {
          pane.pendingPeerRestore = null;
          return;
        }
      }
    } catch {
      // Peer offline/unreachable on startup: keep pendingPeerRestore so we don't forget it, show local fallback
    }
    pane.machineId = 'local';
    pane.source = 'local';
    pane.path = fallbackMount;
    pane.tabs = [fallbackMount];
    pane.activeTabIdx = 0;
    await loadPaneDirectory(pane.id, false, { silent: true, skipSave: true });
    return;
  }

  if (await loadPaneDirectory(pane.id, false, { silent: true, skipSave: true })) {
    return;
  }
  for (const candidate of [...getParentFallbackCandidates(pane.path), fallbackMount]) {
    if (!candidate) continue;
    pane.path = candidate;
    pane.tabs[pane.activeTabIdx] = candidate;
    if (await loadPaneDirectory(pane.id, false, { silent: true, skipSave: true })) {
      return;
    }
  }
}

async function loadDrivesAndInitPanes() {
  const [data, peerData, ftpData, wsData] = await Promise.all([
    api('/api/drives'),
    api('/api/peers').catch(() => ({ peers: [] })),
    api('/api/ftp/connections').catch(() => ({ connections: [] })),
    state.auth?.isLocal ? api('/api/workspace').catch(() => ({ workspace: null })) : Promise.resolve({ workspace: null })
  ]);
  state.drives = data.drives || [];
  state.shortcuts = data.shortcuts || [];
  state.peers = peerData.peers || [];
  state.ftpServers = ftpData.connections || [];
  state.peerCache.set('local', data);
  updateToolsStorageBanner(data);

  let savedWorkspace = wsData?.workspace || null;
  if (!savedWorkspace) {
    try {
      const rawLocal = localStorage.getItem(WORKSPACE_STORAGE_KEY);
      if (rawLocal) savedWorkspace = JSON.parse(rawLocal);
    } catch {}
  }

  const firstMount = state.drives[0]?.mount || '';
  const secondMount = state.drives[1]?.mount || firstMount;

  const fallbackForPane = (id) => (
    id === 1 ? firstMount : (id === 2 ? secondMount : (state.drives[(id - 1) % Math.max(1, state.drives.length)]?.mount || firstMount))
  );

  if (savedWorkspace && Array.isArray(savedWorkspace.panes) && savedWorkspace.panes.length > 0) {
    const validLayouts = [1, 2, 4, 6];
    state.layout = validLayouts.includes(Number(savedWorkspace.layout)) ? Number(savedWorkspace.layout) : 2;
    state.activePaneId = Math.max(1, Math.min(Number(savedWorkspace.activePaneId) || 1, state.layout));
    state.targetPaneId = Math.max(1, Math.min(Number(savedWorkspace.targetPaneId) || (state.layout > 1 ? 2 : 1), state.layout));
    if (state.layout > 1 && state.targetPaneId === state.activePaneId) {
      state.targetPaneId = state.activePaneId === 1 ? 2 : 1;
    }
  } else {
    state.layout = 2;
    state.activePaneId = 1;
    state.targetPaneId = 2;
  }

  [1, 2, 4, 6].forEach((n) => document.getElementById('btnL' + n)?.classList.toggle('active-btn', n === state.layout));

  state.panes = [1, 2, 3, 4, 5, 6].map((id) => {
    const fallbackMount = fallbackForPane(id);
    const saved = savedWorkspace?.panes?.find((sp) => Number(sp.id) === id);
    const base = {
      id,
      machineId: 'local',
      machineHostname: state.server?.hostname || '',
      source: 'local',
      path: fallbackMount,
      parent: null,
      tabs: [fallbackMount],
      activeTabIdx: 0,
      entries: [],
      selectedPaths: new Set(),
      showTree: id === 1 && !isMobile(),
      view: 'details',
      filter: '',
      sortBy: 'name',
      sortAsc: true,
      pendingPeerRestore: null
    };
    if (!saved) return base;

    base.view = saved.view === 'grid' ? 'grid' : 'details';
    base.showTree = isMobile() ? false : Boolean(saved.showTree);
    base.sortBy = ['name', 'size', 'date'].includes(saved.sortBy) ? saved.sortBy : 'name';
    base.sortAsc = saved.sortAsc !== false;

    if (saved.source === 'peer') {
      const peer = resolveSavedPeer(saved);
      const savedPath = saved.path || '/';
      const savedTabs = Array.isArray(saved.tabs) && saved.tabs.length ? [...saved.tabs] : [savedPath];
      const savedTabIdx = Math.max(0, Math.min(Number(saved.activeTabIdx) || 0, savedTabs.length - 1));
      if (peer) {
        base.machineId = peer.id;
        base.machineHostname = peer.hostname;
        base.source = 'peer';
        base.path = savedPath;
        base.tabs = savedTabs;
        base.activeTabIdx = savedTabIdx;
        base.pendingPeerRestore = {
          machineId: peer.id,
          machineHostname: peer.hostname,
          path: savedPath,
          tabs: [...savedTabs],
          activeTabIdx: savedTabIdx
        };
      }
      return base;
    }

    if (saved.source === 'local' && saved.path) {
      const savedTabs = Array.isArray(saved.tabs) && saved.tabs.length ? [...saved.tabs] : [saved.path];
      const savedTabIdx = Math.max(0, Math.min(Number(saved.activeTabIdx) || 0, savedTabs.length - 1));
      base.path = saved.path;
      base.tabs = savedTabs;
      base.activeTabIdx = savedTabIdx;
    }
    return base;
  });

  await Promise.all(
    state.panes.slice(0, state.layout).map((p) => loadPaneWithFallback(p, fallbackForPane(p.id)))
  );
  renderPanes();

  // On fresh startup with no saved workspace, auto-open first paired peer in Pane 2
  if (!savedWorkspace) {
    const firstPaired = state.peers.find((p) => p.paired);
    if (firstPaired && state.panes[0]?.machineId === 'local' && state.panes[1]?.machineId === 'local') {
      await switchPaneMachine(2, firstPaired.id, true).catch(() => {});
    }
  }

  workspaceReady = true;
  scheduleSaveWorkspace();
}

function updateToolsStorageBanner(data) {
  const sum = data.summary || { freeBytes: 0, totalBytes: 0, usePercent: 0, driveCount: 0 };
  const label = state.toolsMachineId === 'local'
    ? (state.server?.hostname || 'This PC')
    : (state.peers.find(p => p.id === state.toolsMachineId)?.hostname || 'Remote');
  document.getElementById('storageHeadline').textContent = `💾 ${label} — Connected Storage (${sum.driveCount} Drives)`;
  document.getElementById('storageStats').textContent = `${formatBytes(sum.freeBytes)} free of ${formatBytes(sum.totalBytes)} (${sum.usePercent}% used)`;
  document.getElementById('storageFill').style.width = `${sum.usePercent}%`;
  document.getElementById('cardDriveCount').textContent = `${sum.driveCount} Drives Ready`;
}

function clearPaneFolderSizes(machineId) {
  const keyPrefix = `${machineId}:`;
  for (const key of Array.from(state.folderSizes.keys())) {
    if (key.startsWith(keyPrefix)) state.folderSizes.delete(key);
  }
  for (const key of Array.from(state.openFolderTotals.keys())) {
    if (key.startsWith(keyPrefix)) state.openFolderTotals.delete(key);
  }
}

function formatOpenFolderTotals(info) {
  if (!info) {
    return { text: 'Calculating…', title: 'Calculating total folder size and file count...', loading: true };
  }
  const sizeStr = formatBytes(info.totalBytes) + (info.truncated ? '+' : '');
  const countStr = typeof info.fileCount === 'number'
    ? `${info.fileCount.toLocaleString()}${info.truncated ? '+' : ''} files`
    : `${(info.itemCount || 0).toLocaleString()}${info.truncated ? '+' : ''} items`;
  const folderNote = typeof info.folderCount === 'number'
    ? ` and ${info.folderCount.toLocaleString()} subfolders`
    : '';
  return {
    text: `${sizeStr} • ${countStr}`,
    title: `${sizeStr} across ${countStr}${folderNote}`,
    loading: false
  };
}

async function fetchOpenFolderTotals(paneId, forceFresh = false) {
  const pane = getPane(paneId);
  if (!pane || pane.source === 'ftp' || !pane.parent || !pane.path) return;
  const reqMachine = pane.machineId;
  const reqPath = pane.path;
  const cacheKey = `${reqMachine}:${reqPath}`;
  if (!forceFresh && state.openFolderTotals.has(cacheKey)) return;
  try {
    const prefix = apiPrefix(reqMachine);
    const res = await api(`${prefix}/api/folder-size?path=${encodeURIComponent(reqPath)}&deep=1${forceFresh ? '&fresh=1' : ''}`);
    state.openFolderTotals.set(cacheKey, res);
    const currentPane = getPane(paneId);
    if (!currentPane || currentPane.machineId !== reqMachine || currentPane.path !== reqPath) return;
    const badge = document.querySelector(`[data-pane-totals="${paneId}"]`);
    if (badge) {
      const fmt = formatOpenFolderTotals(res);
      badge.textContent = fmt.text;
      badge.title = fmt.title;
      badge.classList.toggle('loading', fmt.loading);
    }
  } catch {}
}

async function loadPaneDirectory(paneId, forceFreshSizes = false, opts = {}) {
  const pane = state.panes[paneId - 1];
  if (!pane || !pane.path) return false;
  try {
    let data;
    if (pane.source === 'ftp') {
      data = await api(`/api/ftp/${encodeURIComponent(pane.machineId)}/files?path=${encodeURIComponent(pane.path)}`);
    } else {
      const prefix = apiPrefix(pane.machineId);
      data = await api(`${prefix}/api/files?path=${encodeURIComponent(pane.path)}`);
    }
    pane.path = data.path;
    pane.parent = data.parent;
    pane.entries = data.entries || [];
    pane.tabs[pane.activeTabIdx] = data.path;
    pane.selectedPaths.clear();
    if (forceFreshSizes) clearPaneFolderSizes(pane.machineId);
    renderPanes();
    if (!opts.skipSave) scheduleSaveWorkspace();
    if (pane.source !== 'ftp') {
      fetchOpenFolderTotals(paneId, forceFreshSizes);
      fetchFolderSizesInBackground(paneId, pane.entries, forceFreshSizes);
    }
    return true;
  } catch (err) {
    if (!opts.silent) notify(`Pane ${paneId}: ${err.message}`, true);
    return false;
  }
}

async function fetchFolderSizesInBackground(paneId, entries, forceFresh = false) {
  const pane = getPane(paneId);
  const prefix = apiPrefix(pane?.machineId);
  const dirs = entries.filter(e => e.isDirectory && !e.isProtected).slice(0, 60);
  for (const dir of dirs) {
    const cacheKey = `${pane?.machineId}:${dir.path}`;
    if (!forceFresh && state.folderSizes.has(cacheKey)) continue;
    try {
      const res = await api(`${prefix}/api/folder-size?path=${encodeURIComponent(dir.path)}${forceFresh ? '&fresh=1' : ''}`);
      state.folderSizes.set(cacheKey, res);
      const badge = document.querySelector(`[data-fsize="${CSS.escape(cacheKey)}"]`);
      if (badge) badge.textContent = formatBytes(res.totalBytes) + (res.truncated ? '+' : '');
    } catch {}
  }
}

function getPane(id) {
  return state.panes[id - 1];
}

function buildBreadcrumbsHtml(paneId, fullPath) {
  if (!fullPath) return '';
  const isWin = /^[a-zA-Z]:/.test(fullPath);
  const sep = isWin ? '\\' : '/';
  const parts = fullPath.split(/[\\/]/).filter(Boolean);
  let acc = isWin ? '' : '/';
  return parts.map((part, idx) => {
    if (isWin) {
      acc = idx === 0 ? `${part}\\` : `${acc}${acc.endsWith('\\') ? '' : '\\'}${part}`;
    } else {
      acc = acc === '/' ? `/${part}` : `${acc}/${part}`;
    }
    const safeAcc = esc(acc.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
    const isLast = idx === parts.length - 1;
    const btn = isLast
      ? `<span style="color:var(--text);font-weight:600;">${esc(part)}</span>`
      : `<button class="crumb-btn" onclick="navigatePane(${paneId}, '${safeAcc}')">${esc(part)}</button>`;
    return (idx > 0 ? '<span class="crumb-sep">›</span>' : '') + btn;
  }).join('');
}

function goUpPane(paneId) {
  const pane = getPane(paneId);
  if (pane?.parent) navigatePane(paneId, pane.parent);
}

function getDriveFreeText(currentPath) {
  const match = state.drives.find(d => currentPath.toLowerCase().startsWith(d.mount.toLowerCase()));
  return match ? `${formatBytes(match.freeBytes)} free` : '';
}

function renderPanes() {
  const grid = document.getElementById('panesGrid');
  const mobileBar = document.getElementById('mobilePaneBar');

  // Preserve scroll positions AND active filter input focus/cursor
  const activeFilterEl = document.activeElement?.classList?.contains('pane-filter') ? document.activeElement : null;
  const savedFilterFocus = activeFilterEl ? {
    paneId: Number(activeFilterEl.closest('.pane')?.dataset.paneId),
    start: activeFilterEl.selectionStart,
    end: activeFilterEl.selectionEnd
  } : null;

  const savedScroll = new Map();
  grid.querySelectorAll('.pane[data-pane-id]').forEach((el) => {
    const id = Number(el.dataset.paneId);
    savedScroll.set(id, {
      content: el.querySelector('.pane-content')?.scrollTop || 0,
      tree: el.querySelector('.pane-tree')?.scrollTop || 0
    });
  });

  grid.className = `panes-grid layout-${state.layout}`;
  grid.innerHTML = '';
  mobileBar.innerHTML = '';

  if (state.activePaneId > state.layout) state.activePaneId = 1;
  if (state.targetPaneId > state.layout || state.targetPaneId === state.activePaneId) {
    state.targetPaneId = state.layout > 1 ? (state.activePaneId === 1 ? 2 : 1) : 1;
  }

  const activePane = getPane(state.activePaneId);
  const targetPane = getPane(state.targetPaneId);
  const isSingle = state.layout === 1;

  document.getElementById('btnCopyTarget').disabled = isSingle;
  document.getElementById('btnMoveTarget').disabled = isSingle;
  document.getElementById('btnSyncTarget').disabled = isSingle;

  document.getElementById('routeIndicator').innerHTML = isSingle
    ? `Active: <strong>Pane 1 (${esc(activePane?.path || '')})</strong>`
    : `Active: <strong>Pane ${activePane?.id}</strong> → Target: <em>Pane ${targetPane?.id}</em>`;

  // Update selection buttons right inside the permanent Action Bar (zero layout jump!)
  const activeSelCount = activePane?.selectedPaths.size || 0;
  const hasSel = activeSelCount > 0;
  const btnZip = document.getElementById('btnZipSelected');
  const btnDel = document.getElementById('btnDeleteSelected');
  if (btnZip) {
    btnZip.disabled = !hasSel;
    btnZip.textContent = hasSel ? `📦 ZIP (${activeSelCount})` : '📦 ZIP';
  }
  if (btnDel) btnDel.disabled = !hasSel;
  document.getElementById('btnSelectMode')?.classList.toggle('active-btn', state.selectMode);

  const visible = state.panes.slice(0, state.layout);

  for (const p of visible) {
    const isActive = p.id === state.activePaneId;
    const isTarget = !isSingle && p.id === state.targetPaneId;

    // Mobile switcher button
    const mBtn = document.createElement('button');
    mBtn.className = 'btn btn-xs' + (isActive ? ' active-btn' : '');
    mBtn.textContent = `Pane ${p.id}: ${p.path.split(/[\\/]/).filter(Boolean).pop() || p.path}`;
    mBtn.onclick = () => selectPane(p.id);
    mobileBar.appendChild(mBtn);

    const paneEl = document.createElement('article');
    paneEl.dataset.paneId = String(p.id);
    paneEl.className = `pane src-${p.source}` + (isActive ? ' is-active mobile-visible' : '') + (isTarget ? ' is-target' : '');
    paneEl.onclick = (e) => {
      if (e.target.closest('button, input, select')) return;
      selectPane(p.id);
    };

    // Drag-and-drop file upload directly onto any pane
    paneEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      paneEl.classList.add('drag-over');
    });
    paneEl.addEventListener('dragleave', (e) => {
      if (!paneEl.contains(e.relatedTarget)) paneEl.classList.remove('drag-over');
    });
    paneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      paneEl.classList.remove('drag-over');
      if (e.dataTransfer?.files?.length) {
        selectPane(p.id);
        uploadFilesToPane(p.id, e.dataTransfer.files);
      }
    });

    const badgeHtml = isActive
      ? `<span class="pane-badge active-tag">Active</span>`
      : (isTarget ? `<span class="pane-badge target-tag">Target</span>` : `<span class="pane-badge idle-tag">Pane ${p.id}</span>`);

    const paneDrives = state.peerCache.get(p.machineId)?.drives || state.drives;
    const paneShortcuts = state.peerCache.get(p.machineId)?.shortcuts || state.shortcuts;
    const pairedPeers = state.peers.filter(pr => pr.paired);
    const machineOptions = `<option value="local" ${p.machineId === 'local' ? 'selected' : ''}>💻 ${esc(state.server?.hostname || 'This PC')}</option>` +
      pairedPeers.map(pr => `<option value="${esc(pr.id)}" ${p.machineId === pr.id ? 'selected' : ''}>${pr.platform === 'darwin' ? '🍏' : '💻'} ${esc(pr.hostname)} (${esc(pr.ip)})</option>`).join('') +
      state.ftpServers.map(f => `<option value="ftp:${esc(f.id)}" ${p.source === 'ftp' && p.machineId === f.id ? 'selected' : ''}>🌐 ${esc(f.name)}</option>`).join('') +
      `<option value="__pair__">➕ Pair Mac / PC...</option>` +
      `<option value="__ftp__">🌐 + Connect FTP / SFTP...</option>`;

    const drivesHtml = paneDrives.map(d => {
      const label = d.mount.replace(/\\$/, '') || '/';
      const current = p.path.toLowerCase().startsWith(d.mount.toLowerCase());
      return `<button class="drive-pill ${current ? 'current' : ''}" onclick="navigatePane(${p.id}, '${esc(d.mount.replace(/\\/g, '\\\\'))}')">${esc(label)}</button>`;
    }).join('');

    const tabsHtml = p.tabs.map((t, idx) => {
      const short = t.split(/[\\/]/).filter(Boolean).pop() || t;
      const closeBtn = p.tabs.length > 1
        ? `<button type="button" class="ftab-close" aria-label="Close ${esc(short)} tab" title="Close tab" onclick="closePaneTab(${p.id}, ${idx})">✕</button>`
        : '';
      return `<div class="ftab-wrap ${idx === p.activeTabIdx ? 'active' : ''}"><button type="button" class="ftab" title="${esc(t)}" onclick="switchPaneTab(${p.id}, ${idx})">${esc(short)}</button>${closeBtn}</div>`;
    }).join('') + `<button type="button" class="ftab-add" aria-label="New tab in Pane ${p.id}" title="Open new folder tab" onclick="addPaneTab(${p.id})">+</button>`;

    let openTotalsHtml = '';
    if (p.source !== 'ftp' && p.parent) {
      const totalsFmt = formatOpenFolderTotals(state.openFolderTotals.get(`${p.machineId}:${p.path}`));
      openTotalsHtml = `<span class="pane-folder-totals ${totalsFmt.loading ? 'loading' : ''}" data-pane-totals="${p.id}" title="${esc(totalsFmt.title)}">${esc(totalsFmt.text)}</span>`;
    }

    // Filter + Sort entries
    const q = p.filter.trim().toLowerCase();
    const filtered = p.entries.filter(e => !q || e.name.toLowerCase().includes(q));
    filtered.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      let cmp = 0;
      if (p.sortBy === 'size') cmp = (a.size || 0) - (b.size || 0);
      else if (p.sortBy === 'date') cmp = (a.modifiedMs || 0) - (b.modifiedMs || 0);
      else cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      return p.sortAsc ? cmp : -cmp;
    });

    // Tree sidebar HTML
    const treeDrives = paneDrives.map(d =>
      `<button class="tree-btn ${p.path.toLowerCase() === d.mount.toLowerCase() ? 'active' : ''}" onclick="navigatePane(${p.id}, '${esc(d.mount.replace(/\\/g, '\\\\'))}')">💿 ${esc(d.name)}</button>`
    ).join('');
    const treeShortcuts = paneShortcuts.map(s =>
      `<button class="tree-btn ${p.path.toLowerCase() === s.path.toLowerCase() ? 'active' : ''}" onclick="navigatePane(${p.id}, '${esc(s.path.replace(/\\/g, '\\\\'))}')">⭐ ${esc(s.name)}</button>`
    ).join('');

    // Content HTML
    let contentHtml = '';
    const parentRowHtml = p.parent
      ? `<tr>
          <td>
            <button class="file-row-btn" onclick="goUpPane(${p.id})" title="Go up one folder (Backspace)">
              <span aria-hidden="true">⬆️</span>
              <strong style="color:var(--primary);">.. (Up one folder)</strong>
            </button>
          </td>
          <td class="dim-col">Parent</td>
          <td class="col-extra dim-col">Folder</td>
          <td class="col-extra dim-col"></td>
        </tr>`
      : '';
    if (p.view === 'details') {
      const rows = filtered.map(e => {
        const isSel = p.selectedPaths.has(e.path);
        const cacheKey = `${p.machineId}:${e.path}`;
        const fsizeInfo = state.folderSizes.get(cacheKey);
        const sizeCell = e.isDirectory
          ? `<span class="folder-pill" data-fsize="${esc(cacheKey)}">${fsizeInfo ? formatBytes(fsizeInfo.totalBytes) + (fsizeInfo.truncated ? '+' : '') : '…'}</span>`
          : `<span class="dim-col">${formatBytes(e.size)}</span>`;
        const escapedPath = esc(e.path.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
        const checkHtml = state.selectMode
          ? `<input type="checkbox" class="item-check" ${isSel ? 'checked' : ''} aria-label="Select ${esc(e.name)}" onclick="event.stopPropagation(); toggleItemSelect(${p.id}, '${escapedPath}')">`
          : '';
        return `
          <tr class="${isSel ? 'selected' : ''}" oncontextmenu="openContextMenu(event, ${p.id}, '${escapedPath}')">
            <td>
              <div style="display:flex;align-items:center;gap:6px;">
                ${checkHtml}
                <button class="file-row-btn" onclick="handleEntryClick(event, ${p.id}, '${escapedPath}')" ondblclick="handleEntryDblClick(${p.id}, '${escapedPath}')">
                  <span aria-hidden="true">${fileIcon(e)}</span>
                  <span>${esc(e.name)}</span>
                </button>
              </div>
            </td>
            <td>${sizeCell}</td>
            <td class="col-extra dim-col">${e.isDirectory ? 'Folder' : (e.ext.replace('.', '').toUpperCase() || 'File')}</td>
            <td class="col-extra dim-col">${formatDate(e.modifiedMs)}</td>
          </tr>
        `;
      }).join('');
      const sortAria = (field) => p.sortBy === field ? (p.sortAsc ? 'ascending' : 'descending') : 'none';
      const sortArrow = (field) => p.sortBy === field ? (p.sortAsc ? '▴' : '▾') : '';
      contentHtml = `
        <table class="file-table">
          <thead>
            <tr>
              <th aria-sort="${sortAria('name')}"><button type="button" class="th-sort-btn" onclick="toggleSort(${p.id}, 'name')">Name ${sortArrow('name')}</button></th>
              <th aria-sort="${sortAria('size')}"><button type="button" class="th-sort-btn" onclick="toggleSort(${p.id}, 'size')">Size ${sortArrow('size')}</button></th>
              <th class="col-extra">Type</th>
              <th class="col-extra" aria-sort="${sortAria('date')}"><button type="button" class="th-sort-btn" onclick="toggleSort(${p.id}, 'date')">Modified ${sortArrow('date')}</button></th>
            </tr>
          </thead>
          <tbody>${parentRowHtml}${rows || (!parentRowHtml ? '<tr><td colspan="4" class="dim-col" style="padding:20px;text-align:center;">Empty folder</td></tr>' : '')}</tbody>
        </table>`;
    } else {
      const parentTileHtml = p.parent
        ? `<button class="grid-item-btn" onclick="goUpPane(${p.id})"><span class="gi-icon" aria-hidden="true">⬆️</span><span class="gi-name" style="color:var(--primary);">.. (Up)</span><span class="gi-size">Parent</span></button>`
        : '';
      const tiles = filtered.map(e => {
        const isSel = p.selectedPaths.has(e.path);
        const cacheKey = `${p.machineId}:${e.path}`;
        const fsizeInfo = state.folderSizes.get(cacheKey);
        const sizeLabel = e.isDirectory ? (fsizeInfo ? formatBytes(fsizeInfo.totalBytes) + (fsizeInfo.truncated ? '+' : '') : 'Folder') : formatBytes(e.size);
        const escapedPath = esc(e.path.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
        return `
          <button class="grid-item-btn ${isSel ? 'selected' : ''}"
            onclick="handleEntryClick(event, ${p.id}, '${escapedPath}')"
            ondblclick="handleEntryDblClick(${p.id}, '${escapedPath}')"
            oncontextmenu="openContextMenu(event, ${p.id}, '${escapedPath}')">
            <span class="gi-icon" aria-hidden="true">${fileIcon(e)}</span>
            <span class="gi-name">${esc(e.name)}</span>
            <span class="gi-size">${sizeLabel}</span>
          </button>`;
      }).join('');
      contentHtml = `<div class="pane-grid-view">${parentTileHtml}${tiles || (!parentTileHtml ? '<p class="dim-col">Empty folder</p>' : '')}</div>`;
    }

    const freeText = getDriveFreeText(p.path);
    const selCount = p.selectedPaths.size;

    paneEl.innerHTML = `
      <div class="drop-overlay">
        <div style="font-size:2rem;">📤</div>
        <strong style="color:var(--primary);">Drop files to upload</strong>
        <span style="font-size:0.78rem; color:var(--text-dim);">${esc(p.path)}</span>
      </div>
      <div class="pane-row1">
        <div class="pane-left-controls">
          ${badgeHtml}
          <select class="btn btn-xs" style="max-width:170px;" aria-label="Select machine for Pane ${p.id}" title="Switch computer for Pane ${p.id}" onchange="switchPaneMachine(${p.id}, this.value)">${machineOptions}</select>
          <div class="drive-bar">${drivesHtml}</div>
          ${p.parent ? `<button class="btn btn-xs" aria-label="Go up one folder" title="Go up one folder (Backspace)" onclick="goUpPane(${p.id})">⬆ Up</button>` : ''}
        </div>
        <div style="display:flex; gap:4px;">
          <button class="btn btn-xs ${p.showTree ? 'active-btn' : ''}" aria-label="Toggle folder tree" title="Toggle Folder Tree" onclick="togglePaneTree(${p.id})">🌲</button>
          <button class="btn btn-xs ${p.view === 'details' ? 'active-btn' : ''}" aria-label="Details view" title="Details View (Files & Folder Sizes)" onclick="setPaneView(${p.id}, 'details')">☰</button>
          <button class="btn btn-xs ${p.view === 'grid' ? 'active-btn' : ''}" aria-label="Grid view" title="Grid View" onclick="setPaneView(${p.id}, 'grid')">⊞</button>
        </div>
      </div>
      <div class="pane-row2">
        <div class="folder-tabs">${tabsHtml}${openTotalsHtml}</div>
        <div class="pane-path" title="${esc(p.path)}">${buildBreadcrumbsHtml(p.id, p.path)}</div>
      </div>
      <div class="pane-body">
        <aside class="pane-tree ${p.showTree ? '' : 'hidden'}" aria-label="Folder tree for Pane ${p.id}">
          <div class="tree-heading">Drives</div>
          ${treeDrives}
          <div class="tree-heading">Quick Access</div>
          ${treeShortcuts}
        </aside>
        <div class="pane-content">${contentHtml}</div>
      </div>
      <div class="pane-footer">
        <span>${filtered.length} items${selCount ? ` • ${selCount} selected` : ''}${freeText ? ` • ${freeText}` : ''}</span>
        <input class="pane-filter" type="search" placeholder="Filter..." value="${esc(p.filter)}" aria-label="Filter files in Pane ${p.id}" oninput="setPaneFilter(${p.id}, this.value)">
      </div>
    `;
    grid.appendChild(paneEl);

    // Restore saved scroll positions so clicking a file never jumps back to top
    const prev = savedScroll.get(p.id);
    if (prev) {
      const contentEl = paneEl.querySelector('.pane-content');
      const treeEl = paneEl.querySelector('.pane-tree');
      if (contentEl) contentEl.scrollTop = prev.content;
      if (treeEl) treeEl.scrollTop = prev.tree;
    }

    // Restore filter input focus & cursor position while typing
    if (savedFilterFocus && savedFilterFocus.paneId === p.id) {
      const fInput = paneEl.querySelector('.pane-filter');
      if (fInput) {
        fInput.focus();
        try { fInput.setSelectionRange(savedFilterFocus.start, savedFilterFocus.end); } catch {}
      }
    }
  }
}

// --- Pane Navigation & Actions ---
function setLayout(count) {
  state.layout = count;
  [1, 2, 4, 6].forEach(n => document.getElementById('btnL' + n).classList.toggle('active-btn', n === count));
  if (count >= 4) state.panes.forEach(p => p.showTree = false);
  const loads = [];
  for (let i = 1; i <= count; i++) {
    if (state.panes[i - 1].entries.length === 0) loads.push(loadPaneDirectory(i));
  }
  Promise.all(loads).then(() => {
    renderPanes();
    scheduleSaveWorkspace();
  });
}

function selectPane(id) {
  if (id !== state.activePaneId) {
    state.targetPaneId = state.activePaneId;
    state.activePaneId = id;
    renderPanes();
    scheduleSaveWorkspace();
  }
}

function navigatePane(paneId, targetPath) {
  selectPane(paneId);
  const pane = getPane(paneId);
  pane.pendingPeerRestore = null;
  pane.path = targetPath;
  loadPaneDirectory(paneId);
}

function addPaneTab(paneId) {
  const pane = getPane(paneId);
  pane.pendingPeerRestore = null;
  pane.tabs.push(pane.path);
  pane.activeTabIdx = pane.tabs.length - 1;
  renderPanes();
  scheduleSaveWorkspace();
}

function switchPaneTab(paneId, idx) {
  const pane = getPane(paneId);
  pane.pendingPeerRestore = null;
  pane.activeTabIdx = idx;
  pane.path = pane.tabs[idx];
  loadPaneDirectory(paneId);
}

function closePaneTab(paneId, idx) {
  const pane = getPane(paneId);
  if (pane.tabs.length <= 1) return;
  pane.pendingPeerRestore = null;
  pane.tabs.splice(idx, 1);
  pane.activeTabIdx = Math.max(0, Math.min(pane.activeTabIdx, pane.tabs.length - 1));
  pane.path = pane.tabs[pane.activeTabIdx];
  loadPaneDirectory(paneId);
}

function togglePaneTree(paneId) {
  getPane(paneId).showTree = !getPane(paneId).showTree;
  renderPanes();
  scheduleSaveWorkspace();
}

function setPaneView(paneId, view) {
  getPane(paneId).view = view;
  renderPanes();
  scheduleSaveWorkspace();
}

function toggleSort(paneId, field) {
  const p = getPane(paneId);
  if (p.sortBy === field) p.sortAsc = !p.sortAsc;
  else { p.sortBy = field; p.sortAsc = true; }
  renderPanes();
  scheduleSaveWorkspace();
}

function setPaneFilter(paneId, val) {
  getPane(paneId).filter = val;
  renderPanes();
}

function handleEntryClick(e, paneId, entryPath) {
  selectPane(paneId);
  const pane = getPane(paneId);
  if (state.selectMode || e.ctrlKey || e.metaKey) {
    if (pane.selectedPaths.has(entryPath)) pane.selectedPaths.delete(entryPath);
    else pane.selectedPaths.add(entryPath);
  } else {
    pane.selectedPaths.clear();
    pane.selectedPaths.add(entryPath);
  }
  renderPanes();
}

function toggleSelectMode() {
  state.selectMode = !state.selectMode;
  renderPanes();
}

function toggleItemSelect(paneId, entryPath) {
  selectPane(paneId);
  const pane = getPane(paneId);
  if (pane.selectedPaths.has(entryPath)) pane.selectedPaths.delete(entryPath);
  else pane.selectedPaths.add(entryPath);
  renderPanes();
}

function selectAllInActivePane() {
  const pane = getPane(state.activePaneId);
  pane.entries.forEach(e => pane.selectedPaths.add(e.path));
  renderPanes();
}

function clearSelectionInActivePane() {
  getPane(state.activePaneId).selectedPaths.clear();
  state.selectMode = false;
  renderPanes();
}

function downloadSelectedZip() {
  const pane = getPane(state.activePaneId);
  const paths = Array.from(pane.selectedPaths);
  if (!paths.length) return notify('Select at least one item first', true);
  downloadZip(paths, pane.machineId);
}

function deleteSelectedInActivePane() {
  const pane = getPane(state.activePaneId);
  const paths = Array.from(pane.selectedPaths);
  if (!paths.length) return notify('Select at least one item first', true);
  deleteItems(pane.id, paths);
}

async function handleEntryDblClick(paneId, entryPath) {
  const pane = getPane(paneId);
  const entry = pane.entries.find(x => x.path === entryPath);
  if (!entry) return;
  if (entry.isDirectory) {
    navigatePane(paneId, entry.path);
  } else if (state.auth.isLocal && pane.machineId === 'local') {
    try {
      await api('/api/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: entry.path })
      });
      notify(`Opened ${entry.name}`);
    } catch (err) {
      notify(err.message, true);
    }
  } else {
    const ext = (entry.ext || '').toLowerCase();
    if (['.jpg','.jpeg','.png','.gif','.webp','.bmp','.svg','.mp4','.mov','.webm','.mkv','.mp3','.wav','.ogg','.m4a','.flac','.aac'].includes(ext)) {
      openSingleLightbox(entry, pane.machineId);
    } else {
      window.location.href = `${apiPrefix(pane.machineId)}/api/download?path=${encodeURIComponent(entry.path)}`;
    }
  }
}

async function refreshAllPanes() {
  state.folderSizes.clear();
  state.openFolderTotals.clear();
  await Promise.all(state.panes.slice(0, state.layout).map(p => loadPaneDirectory(p.id, true)));
  notify('Refreshed all panes');
}

// --- Copy, Move, Sync, Delete, New Folder, Rename, Upload ---
let transferHideTimer = null;
let lastFinishedTransferId = null;
let lastAnnouncedTransferId = null;
let lastAnnouncedMilestone = -1;

function announceTransferMilestone(msg) {
  const sr = document.getElementById('transferSrAnnounce');
  if (sr && msg) sr.textContent = msg;
}

function formatTransferTitle(p, fallbackTitle = '') {
  const myHost = (state.server?.hostname || '').toLowerCase();
  const hasHosts = p.sourceLabel && p.targetLabel && p.sourceLabel !== p.targetLabel;
  if (p.operation === 'sync') {
    if (hasHosts) {
      return p.direction === 'two-way'
        ? `🔄 Two-Way Sync • ${p.sourceLabel} ↔ ${p.targetLabel}`
        : `🔄 Sync • ${p.sourceLabel} → ${p.targetLabel}`;
    }
    return fallbackTitle || '🔄 Folder Sync';
  }
  if (hasHosts) {
    if (p.isRemote) {
      if (myHost && p.targetLabel.toLowerCase() === myHost) {
        return `📡 Receiving • ${p.sourceLabel} → ${p.targetLabel}`;
      }
      if (myHost && p.sourceLabel.toLowerCase() === myHost) {
        return `📡 Sending • ${p.sourceLabel} → ${p.targetLabel}`;
      }
      return `📡 Wi-Fi Transfer • ${p.sourceLabel} → ${p.targetLabel}`;
    }
    return `${p.operation === 'move' ? '📡 Wi-Fi Move' : '📡 Wi-Fi Copy'} • ${p.sourceLabel} → ${p.targetLabel}`;
  }
  return fallbackTitle || (p.operation === 'move' ? '📁 Moving Files' : '📁 Copying Files');
}

function defaultTransferVerb(p, fallbackVerb = '') {
  if (fallbackVerb) return fallbackVerb;
  if (p.operation === 'sync') return 'Syncing';
  if (p.operation === 'move') return 'Moving';
  if (p.isRemote) return 'Receiving';
  return 'Copying';
}

function applyTransferProgressUpdate(p, opts = {}) {
  if (!p) return;
  const box = document.getElementById('transferProgressToast');
  const titleEl = document.getElementById('transferProgressTitle');
  const pctEl = document.getElementById('transferOverallPct');
  const filesEl = document.getElementById('transferOverallFiles');
  const bytesEl = document.getElementById('transferOverallBytes');
  const overallFillEl = document.getElementById('transferOverallFill');
  const fileEl = document.getElementById('transferProgressFile');
  const fileStatsEl = document.getElementById('transferCurrentFileStats');
  const currentFillEl = document.getElementById('transferCurrentFill');
  if (!box) return;

  const refreshMachinesIfOpen = () => {
    if (document.getElementById('machinesModal')?.classList.contains('open')) {
      renderMachinesModal();
    }
  };

  if (p.active) {
    clearTimeout(transferHideTimer);
    state.activeTransfer = p;
    refreshMachinesIfOpen();

    box.classList.toggle('is-remote', Boolean(p.isRemote));
    const fullTitle = formatTransferTitle(p, opts.fallbackTitle);
    if (titleEl) {
      titleEl.textContent = fullTitle;
      titleEl.title = fullTitle;
    }
    box.style.display = 'block';

    const curId = p.transferId || 'active';
    if (curId !== lastAnnouncedTransferId) {
      lastAnnouncedTransferId = curId;
      lastAnnouncedMilestone = 0;
      announceTransferMilestone(`${fullTitle} started`);
    }

    if (p.phase === 'scanning') {
      if (pctEl) pctEl.textContent = 'Scanning...';
      if (filesEl) filesEl.textContent = 'Counting files & total size...';
      if (bytesEl) bytesEl.textContent = '';
      if (overallFillEl) {
        overallFillEl.classList.add('indeterminate');
        overallFillEl.style.width = '45%';
      }
      if (fileEl) {
        fileEl.textContent = p.currentFile || 'Preparing...';
        fileEl.title = p.currentFile || '';
      }
      if (fileStatsEl) fileStatsEl.textContent = '';
      if (currentFillEl) currentFillEl.style.width = '0%';
      return;
    }

    if (overallFillEl) overallFillEl.classList.remove('indeterminate');
    const pct = typeof p.overallPercent === 'number' ? p.overallPercent : 0;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (overallFillEl) overallFillEl.style.width = `${Math.max(2, pct)}%`;

    const milestone = pct >= 75 ? 75 : (pct >= 50 ? 50 : (pct >= 25 ? 25 : 0));
    if (milestone > lastAnnouncedMilestone) {
      lastAnnouncedMilestone = milestone;
      announceTransferMilestone(`${fullTitle}: ${milestone}% complete`);
    }

    const filesDoneStr = (p.filesDone || 0).toLocaleString();
    const totalFilesStr = (p.totalFiles || 0).toLocaleString();
    if (filesEl) {
      filesEl.textContent = p.totalFiles > 0 ? `${filesDoneStr} / ${totalFilesStr} files` : `${filesDoneStr} files`;
    }

    const bytesText = p.totalBytes > 0
      ? `${formatBytes(p.bytesDone)} / ${formatBytes(p.totalBytes)}`
      : formatBytes(p.bytesDone);
    const speedText = p.speedBps > 0 ? ` • ${formatBytes(p.speedBps)}/s` : '';
    const etaText = p.etaSec > 0 ? ` • ${formatEta(p.etaSec)}` : '';
    if (bytesEl) bytesEl.textContent = `${bytesText}${speedText}${etaText}`;

    const verb = defaultTransferVerb(p, opts.fallbackVerb);
    if (fileEl) {
      const fileLabel = p.currentFile ? `${verb}: ${p.currentFile}` : `${verb}...`;
      fileEl.textContent = fileLabel;
      fileEl.title = p.currentFile || '';
    }
    if (p.currentFileSize > 0) {
      const curBytes = Math.min(p.currentFileBytes || 0, p.currentFileSize);
      const curPct = typeof p.currentFilePercent === 'number' ? p.currentFilePercent : 0;
      if (fileStatsEl) fileStatsEl.textContent = `${formatBytes(curBytes)} / ${formatBytes(p.currentFileSize)} (${curPct}%)`;
      if (currentFillEl) currentFillEl.style.width = `${curPct}%`;
    } else {
      if (fileStatsEl) fileStatsEl.textContent = '';
      if (currentFillEl) currentFillEl.style.width = '100%';
    }
    return;
  }

  state.activeTransfer = null;
  refreshMachinesIfOpen();

    if (p.phase === 'done') {
    const idKey = p.transferId || `done-${p.updatedAt || Date.now()}`;
    const isNewFinish = idKey !== lastFinishedTransferId;
    if (isNewFinish) {
      lastFinishedTransferId = idKey;
      announceTransferMilestone(`Transfer completed: ${(p.filesDone || 0).toLocaleString()} files, ${formatBytes(p.bytesDone || 0)}`);
    }

    if (box.style.display === 'block' || (p.isRemote && isNewFinish)) {
      box.classList.toggle('is-remote', Boolean(p.isRemote));
      if (titleEl) titleEl.textContent = formatTransferTitle(p, opts.fallbackTitle);
      box.style.display = 'block';
      if (overallFillEl) {
        overallFillEl.classList.remove('indeterminate');
        overallFillEl.style.width = '100%';
      }
      if (pctEl) pctEl.textContent = '100%';
      if (currentFillEl) currentFillEl.style.width = '100%';
      const filesDoneStr = (p.filesDone || 0).toLocaleString();
      const totalFilesStr = (p.totalFiles || 0).toLocaleString();
      if (filesEl) {
        filesEl.textContent = p.totalFiles > 0 ? `${filesDoneStr} / ${totalFilesStr} files` : `${filesDoneStr} files`;
      }
      if (bytesEl) {
        bytesEl.textContent = p.totalBytes > 0
          ? `${formatBytes(p.bytesDone)} / ${formatBytes(p.totalBytes)}`
          : formatBytes(p.bytesDone);
      }
      clearTimeout(transferHideTimer);
      transferHideTimer = setTimeout(() => { box.style.display = 'none'; }, 1400);
    }

    if (p.isRemote && isNewFinish) {
      state.folderSizes.clear();
      state.openFolderTotals.clear();
      Promise.all(
        state.panes.slice(0, state.layout)
          .filter((pn) => pn.source === 'local')
          .map((pn) => loadPaneDirectory(pn.id, true, { silent: true, skipSave: true }))
      ).catch(() => {});
      const peerName = p.initiatorHost || p.sourceLabel || 'connected computer';
      notify(`Transfer with ${peerName} completed (${(p.filesDone || 0).toLocaleString()} files • ${formatBytes(p.bytesDone || 0)})`);
    }
    return;
  }

  // phase === 'idle' (error or stale timeout)
  clearTimeout(transferHideTimer);
  if (overallFillEl) overallFillEl.classList.remove('indeterminate');
  box.style.display = 'none';
}

function startTransferProgressMonitor({ title, actionVerb, prefix = '', delayShowMs = 0 }) {
  const box = document.getElementById('transferProgressToast');
  const titleEl = document.getElementById('transferProgressTitle');
  const pctEl = document.getElementById('transferOverallPct');
  const filesEl = document.getElementById('transferOverallFiles');
  const bytesEl = document.getElementById('transferOverallBytes');
  const overallFillEl = document.getElementById('transferOverallFill');
  const fileEl = document.getElementById('transferProgressFile');
  const fileStatsEl = document.getElementById('transferCurrentFileStats');
  const currentFillEl = document.getElementById('transferCurrentFill');

  let shown = false;
  let stopped = false;

  const reveal = () => {
    if (stopped || shown || !box) return;
    shown = true;
    clearTimeout(transferHideTimer);
    box.classList.remove('is-remote');
    if (titleEl) titleEl.textContent = title || '📡 Wi-Fi Transfer';
    if (pctEl) pctEl.textContent = 'Scanning...';
    if (filesEl) filesEl.textContent = 'Counting files & total size...';
    if (bytesEl) bytesEl.textContent = '';
    if (overallFillEl) {
      overallFillEl.classList.add('indeterminate');
      overallFillEl.style.width = '45%';
    }
    if (fileEl) fileEl.textContent = 'Calculating total size...';
    if (fileStatsEl) fileStatsEl.textContent = '';
    if (currentFillEl) currentFillEl.style.width = '0%';
    box.style.display = 'block';
  };

  const showTimer = delayShowMs > 0 ? setTimeout(reveal, delayShowMs) : null;
  if (delayShowMs === 0) reveal();

  const pollTimer = setInterval(async () => {
    if (stopped) return;
    try {
      const p = await fetch(`${prefix}/api/transfer/progress`).then((r) => r.json());
      if (!p.active) return;
      if (!shown) shown = true;
      applyTransferProgressUpdate(p, { fallbackTitle: title, fallbackVerb: actionVerb });
    } catch {}
  }, 450);

  return {
    finish: () => {
      stopped = true;
      if (showTimer) clearTimeout(showTimer);
      clearInterval(pollTimer);
      if (!shown || !box) return;
      if (overallFillEl) {
        overallFillEl.classList.remove('indeterminate');
        overallFillEl.style.width = '100%';
      }
      if (pctEl) pctEl.textContent = '100%';
      if (currentFillEl) currentFillEl.style.width = '100%';
      clearTimeout(transferHideTimer);
      transferHideTimer = setTimeout(() => { box.style.display = 'none'; }, 1400);
    },
    stop: () => {
      stopped = true;
      if (showTimer) clearTimeout(showTimer);
      clearInterval(pollTimer);
      state.activeTransfer = null;
      if (overallFillEl) overallFillEl.classList.remove('indeterminate');
      if (box) box.style.display = 'none';
    }
  };
}

async function transferSelected(mode, explicitPaths = null, overwrite = false) {
  if (state.layout === 1) return notify('Switch to 2 or more panes to transfer between panes', true);
  const srcPane = getPane(state.activePaneId);
  const dstPane = getPane(state.targetPaneId);
  const paths = explicitPaths || Array.from(srcPane.selectedPaths);
  if (paths.length === 0) return notify('Select at least one file or folder first', true);

  try {
    if (srcPane.source === 'ftp' && dstPane.machineId === 'local') {
      notify(`Downloading ${paths.length} file(s) from FTP/SFTP...`);
      await api(`/api/ftp/${encodeURIComponent(srcPane.machineId)}/download-to-local`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sources: paths, destinationDir: dstPane.path })
      });
      notify(`Downloaded ${paths.length} file(s) from FTP/SFTP → Pane ${dstPane.id}!`);
    } else if (srcPane.machineId === 'local' && dstPane.source === 'ftp') {
      notify(`Uploading ${paths.length} file(s) to FTP/SFTP...`);
      await api(`/api/ftp/${encodeURIComponent(dstPane.machineId)}/upload-from-local`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sources: paths, destinationDir: dstPane.path })
      });
      notify(`Uploaded ${paths.length} file(s) → FTP/SFTP Pane ${dstPane.id}!`);
    } else if (srcPane.machineId !== dstPane.machineId) {
      const monitor = startTransferProgressMonitor({
        title: mode === 'move' ? '📡 Wi-Fi Move' : '📡 Wi-Fi Copy',
        actionVerb: mode === 'move' ? 'Moving' : 'Copying',
        delayShowMs: 0
      });

      try {
        const result = await api('/api/transfer/peer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fromPeerId: srcPane.machineId,
            toPeerId: dstPane.machineId,
            sources: paths,
            destinationDir: dstPane.path,
            mode: mode === 'move' ? 'move' : 'copy'
          })
        });
        monitor.finish();
        const skippedNote = result.skipped ? ` (${result.skipped} skipped)` : '';
        const verb = mode === 'move' ? 'Moved' : 'Transferred';
        notify(`${verb} ${result.count || paths.length} item(s) (${formatBytes(result.bytes || 0)})${skippedNote} → Pane ${dstPane.id}!`);
      } catch (xferErr) {
        monitor.stop();
        throw xferErr;
      }
    } else {
      const prefix = apiPrefix(srcPane.machineId);
      const endpoint = mode === 'move' ? `${prefix}/api/move` : `${prefix}/api/copy`;
      const monitor = startTransferProgressMonitor({
        title: mode === 'move' ? '📁 Moving Files' : '📁 Copying Files',
        actionVerb: mode === 'move' ? 'Moving' : 'Copying',
        prefix,
        delayShowMs: 200
      });
      try {
        await api(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sources: paths, destinationDir: dstPane.path, overwrite })
        });
        monitor.finish();
        notify(`${mode === 'move' ? 'Moved' : (overwrite ? 'Synced' : 'Copied')} ${paths.length} item(s) → Pane ${dstPane.id}`);
      } catch (localErr) {
        monitor.stop();
        throw localErr;
      }
    }
    await Promise.all([loadPaneDirectory(srcPane.id, true), loadPaneDirectory(dstPane.id, true)]);
  } catch (err) {
    notify(err.message, true);
  }
}

function paneMachineLabel(pane) {
  if (!pane || pane.machineId === 'local') return state.server?.hostname || 'This Computer';
  return state.peers.find((p) => p.id === pane.machineId)?.hostname || 'Remote Computer';
}

function syncSelectedToTarget(explicitPaths = null) {
  if (state.layout === 1) return notify('Switch to 2 or more panes to sync folders', true);
  const srcPane = getPane(state.activePaneId);
  const dstPane = getPane(state.targetPaneId);
  const paths = explicitPaths || Array.from(srcPane.selectedPaths);
  if (paths.length > 0) {
    return transferSelected('copy', paths, true);
  }
  openSyncFoldersModal();
}

function openSyncFoldersModal() {
  const srcPane = getPane(state.activePaneId);
  const dstPane = getPane(state.targetPaneId);
  if (!srcPane || !dstPane) return;
  if (srcPane.source === 'ftp' || dstPane.source === 'ftp') {
    return notify('Folder sync works between local and paired computers (select specific files for FTP/SFTP)', true);
  }
  if (srcPane.machineId === dstPane.machineId && srcPane.path === dstPane.path) {
    return notify('Both panes are showing the exact same folder', true);
  }
  document.getElementById('syncLeftLabel').textContent = `Active Pane ${srcPane.id} (${paneMachineLabel(srcPane)})`;
  document.getElementById('syncLeftPath').textContent = srcPane.path;
  document.getElementById('syncRightLabel').textContent = `Target Pane ${dstPane.id} (${paneMachineLabel(dstPane)})`;
  document.getElementById('syncRightPath').textContent = dstPane.path;
  openModalDialog('syncModal');
}

async function runOpenFolderSync(direction = 'two-way') {
  closeModal('syncModal');
  const srcPane = getPane(state.activePaneId);
  const dstPane = getPane(state.targetPaneId);
  if (!srcPane || !dstPane) return;

  const monitor = startTransferProgressMonitor({
    title: direction === 'two-way' ? '🔄 Two-Way Sync' : '🔄 Folder Sync',
    actionVerb: 'Syncing',
    delayShowMs: 0
  });

  try {
    const res = await api('/api/sync/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        leftPeerId: srcPane.machineId,
        leftPath: srcPane.path,
        rightPeerId: dstPane.machineId,
        rightPath: dstPane.path,
        direction
      })
    });
    monitor.finish();

    const skippedNote = res.skipped ? ` (${res.skipped} skipped)` : '';
    if (res.copiedToRight === 0 && res.copiedToLeft === 0) {
      notify(`Both folders are already in sync! (${res.unchanged} files checked)`);
    } else if (direction === 'two-way') {
      notify(`Synced! ${res.copiedToRight} → Pane ${dstPane.id}, ${res.copiedToLeft} ← Pane ${dstPane.id} (${formatBytes(res.bytes || 0)})${skippedNote}`);
    } else {
      notify(`Synced ${res.copiedToRight} updated/missing file(s) → Pane ${dstPane.id} (${formatBytes(res.bytes || 0)})${skippedNote}`);
    }
    await Promise.all([loadPaneDirectory(srcPane.id, true), loadPaneDirectory(dstPane.id, true)]);
  } catch (err) {
    monitor.stop();
    notify(err.message, true);
  }
}

function promptNewFolder() {
  const pane = getPane(state.activePaneId);
  if (pane.source === 'ftp') return notify('New folder on FTP/SFTP is not supported yet', true);
  const prefix = apiPrefix(pane.machineId);
  openInputModal('New Folder', `Create folder inside ${pane.path}`, '', async (name) => {
    if (!name.trim()) return;
    await api(`${prefix}/api/folder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentPath: pane.path, name: name.trim() })
    });
    notify(`Created folder "${name.trim()}"`);
    await loadPaneDirectory(pane.id, true);
  });
}

function promptRename(paneId, entryPath) {
  const pane = getPane(paneId);
  if (pane.source === 'ftp') return notify('Rename on FTP/SFTP is not supported yet', true);
  const prefix = apiPrefix(pane.machineId);
  const currentName = entryPath.split(/[\\/]/).pop();
  openInputModal('Rename Item', `Rename "${currentName}"`, currentName, async (newName) => {
    if (!newName.trim() || newName.trim() === currentName) return;
    await api(`${prefix}/api/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath: entryPath, newName: newName.trim() })
    });
    notify(`Renamed to "${newName.trim()}"`);
    await loadPaneDirectory(paneId, true);
  });
}

function openConfirmModal(title, message, onConfirm) {
  document.getElementById('confirmModalTitle').textContent = title;
  document.getElementById('confirmModalMsg').textContent = message;
  const btn = document.getElementById('confirmModalBtn');
  btn.onclick = async () => {
    closeModal('confirmModal');
    await onConfirm();
  };
  openModalDialog('confirmModal', 'confirmModalBtn');
}

function deleteItems(paneId, paths) {
  if (!paths.length) return;
  const pane = getPane(paneId);
  if (pane.source === 'ftp') return notify('Delete on FTP/SFTP is not supported yet', true);
  const prefix = apiPrefix(pane.machineId);
  openConfirmModal(
    'Delete Selected Items',
    `Permanently delete ${paths.length} item(s)? This cannot be undone.`,
    async () => {
      try {
        await api(`${prefix}/api/files`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paths })
        });
        notify(`Deleted ${paths.length} item(s)`);
        await loadPaneDirectory(paneId, true);
      } catch (err) {
        notify(err.message, true);
      }
    }
  );
}

function uploadFilesToPane(paneId, fileList) {
  const pane = getPane(paneId);
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const bar = document.getElementById('uploadProgressBar');
  const label = document.getElementById('uploadProgressLabel');
  const pctEl = document.getElementById('uploadProgressPct');
  const fill = document.getElementById('uploadProgressFill');

  const fd = new FormData();
  files.forEach(f => fd.append('files', f));

  bar.classList.add('active');
  label.textContent = `Uploading ${files.length} file(s) → ${pane.path}`;
  pctEl.textContent = '0%';
  fill.style.width = '0%';

  const xhr = new XMLHttpRequest();
  xhr.open('POST', `${apiPrefix(pane.machineId)}/api/upload?path=${encodeURIComponent(pane.path)}`);
  xhr.upload.onprogress = (ev) => {
    if (ev.lengthComputable) {
      const pct = Math.round((ev.loaded / ev.total) * 100);
      pctEl.textContent = `${pct}% (${formatBytes(ev.loaded)} / ${formatBytes(ev.total)})`;
      fill.style.width = `${pct}%`;
    }
  };
  xhr.onload = async () => {
    bar.classList.remove('active');
    if (xhr.status >= 200 && xhr.status < 300) {
      notify(`Uploaded ${files.length} file(s) to Pane ${paneId}!`);
      await loadPaneDirectory(paneId, true);
    } else {
      notify('Upload failed', true);
    }
  };
  xhr.onerror = () => {
    bar.classList.remove('active');
    notify('Network error during upload', true);
  };
  xhr.send(fd);
}

function triggerUpload() {
  const inp = document.getElementById('hiddenUploadInput');
  inp.value = '';
  inp.onchange = () => {
    if (inp.files.length) uploadFilesToPane(state.activePaneId, inp.files);
  };
  inp.click();
}

async function downloadZip(paths, machineId = 'local') {
  const res = await fetch(`${apiPrefix(machineId)}/api/download-zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths })
  });
  if (!res.ok) return notify('ZIP download failed', true);
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'GlobalFileManager.zip';
  a.click();
  URL.revokeObjectURL(a.href);
}

// --- Right-Click Context Menu ---
function openContextMenu(e, paneId, entryPath) {
  e.preventDefault();
  selectPane(paneId);
  const pane = getPane(paneId);
  if (!pane.selectedPaths.has(entryPath)) {
    pane.selectedPaths.clear();
    pane.selectedPaths.add(entryPath);
    renderPanes();
  }
  const entry = pane.entries.find(x => x.path === entryPath);
  const selected = Array.from(pane.selectedPaths);
  const menu = document.getElementById('contextMenu');
  const canTransfer = state.layout > 1;

  menu.innerHTML = '';
  const addItem = (label, fn, danger = false) => {
    const b = document.createElement('button');
    b.className = 'ctx-item' + (danger ? ' danger' : '');
    b.textContent = label;
    b.onclick = () => { menu.classList.remove('open'); fn(); };
    menu.appendChild(b);
  };
  const addSep = () => {
    const d = document.createElement('div');
    d.className = 'ctx-sep';
    menu.appendChild(d);
  };

  if (canTransfer) {
    addItem(`🔄 Sync to Pane ${state.targetPaneId}`, () => syncSelectedToTarget(selected));
    addItem(`📋 Copy → Pane ${state.targetPaneId}`, () => transferSelected('copy', selected, false));
    addItem(`✂️ Move → Pane ${state.targetPaneId}`, () => transferSelected('move', selected, false));
    addSep();
  }
  if (state.auth.isLocal && pane.machineId === 'local' && entry) {
    addItem('🚀 Open in Native App', () => handleEntryDblClick(paneId, entryPath));
  }
  if (entry && !entry.isDirectory) {
    const ext = (entry.ext || '').toLowerCase();
    if (['.jpg','.jpeg','.png','.gif','.webp','.bmp','.svg','.mp4','.mov','.webm','.mkv','.mp3','.wav','.ogg','.m4a','.flac','.aac'].includes(ext)) {
      addItem('👁️ Preview in Lightbox', () => openSingleLightbox(entry, pane.machineId));
    }
    addItem('⬇️ Download File', () => { window.location.href = `${apiPrefix(pane.machineId)}/api/download?path=${encodeURIComponent(entryPath)}`; });
  }
  addItem('📦 Download as ZIP', () => downloadZip(selected, pane.machineId));
  addSep();
  if (selected.length === 1) {
    addItem('✏️ Rename', () => promptRename(paneId, entryPath));
  }
  addItem('🗑️ Delete', () => deleteItems(paneId, selected), true);

  menu.style.left = Math.min(e.clientX, window.innerWidth - 230) + 'px';
  menu.style.top = Math.min(e.clientY, window.innerHeight - 280) + 'px';
  menu.classList.add('open');
}

function setupGlobalClicks() {
  document.addEventListener('click', () => {
    document.getElementById('contextMenu').classList.remove('open');
  });
}

// --- Commander Keyboard Shortcuts & Modal Focus Management ---
function setupKeyboardShortcuts() {
  document.addEventListener('keydown', (e) => {
    const openModal = document.querySelector('.modal-overlay.open');
    if (openModal) {
      if (e.key === 'Escape' && openModal.id !== 'pinLockModal') {
        closeModal(openModal.id);
        return;
      }
      if (e.key === 'Tab') {
        const focusables = Array.from(
          openModal.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
      return;
    }
    if (e.target.matches('input, textarea, select')) return;
    const inWorkspace = document.getElementById('sec-workspace')?.classList.contains('active');
    if (!inWorkspace) return;

    if ((e.key === '\\' || (e.altKey && e.key === 'ArrowRight')) && state.layout > 1) {
      e.preventDefault();
      selectPane((state.activePaneId % state.layout) + 1);
    } else if (e.key === 'F5') {
      e.preventDefault(); transferSelected('copy');
    } else if (e.key === 'F6') {
      e.preventDefault(); transferSelected('move');
    } else if (e.key === 'F7') {
      e.preventDefault(); promptNewFolder();
    } else if (e.key === 'F2') {
      const p = getPane(state.activePaneId);
      const first = Array.from(p.selectedPaths)[0];
      if (first) { e.preventDefault(); promptRename(p.id, first); }
    } else if (e.key === 'Backspace') {
      e.preventDefault(); goUpPane(state.activePaneId);
    } else if (e.key === 'Delete') {
      const p = getPane(state.activePaneId);
      if (p.selectedPaths.size) deleteItems(p.id, Array.from(p.selectedPaths));
    }
  });
}

// --- PIN Lock & Smart PIN Settings ---
function setupPinInputs() {
  const boxes = [0, 1, 2, 3].map(i => document.getElementById('pin' + i));
  boxes.forEach((box, idx) => {
    box.addEventListener('input', () => {
      if (box.value.length === 1 && idx < 3) boxes[idx + 1].focus();
      if (idx === 3 && box.value.length === 1) submitPinUnlock();
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && idx > 0) boxes[idx - 1].focus();
    });
  });
}

async function submitPinUnlock() {
  const pin = [0, 1, 2, 3].map(i => document.getElementById('pin' + i).value).join('');
  if (pin.length < 4) return notify('Enter all 4 digits', true);
  try {
    await api('/api/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });
    document.getElementById('pinLockModal').classList.remove('open');
    notify('Unlocked!');
    await loadDrivesAndInitPanes();
  connectLiveSocket();
  fetch('/api/transfer/progress')
    .then((r) => r.json())
    .then((p) => { if (p?.active) applyTransferProgressUpdate(p); })
    .catch(() => {});
  } catch (err) {
    notify(err.message, true);
    [0, 1, 2, 3].forEach(i => document.getElementById('pin' + i).value = '');
    document.getElementById('pin0').focus();
  }
}

async function logoutSession() {
  await fetch('/api/auth/logout', { method: 'POST' });
  location.reload();
}

async function openPinSettingsModal() {
  try {
    const [auth, qr] = await Promise.all([api('/api/auth/status'), api('/api/qr')]);
    document.getElementById('togglePinEnabled').checked = auth.pinEnabled;
    document.getElementById('currentPinDisplay').textContent = auth.pinEnabled ? auth.pin.split('').join(' ') : 'OFF';
    document.getElementById('lanUrlText').innerHTML = `LAN: <code style="color:var(--primary)">${esc(qr.url)}</code> &nbsp;|&nbsp; mDNS: <code style="color:var(--primary)">${esc(qr.mdnsUrl)}</code>`;
    document.getElementById('qrImage').src = qr.qrDataUrl;
    const fwBtn = document.getElementById('btnWinFirewall');
    if (fwBtn) fwBtn.style.display = state.server?.platform === 'win32' ? 'inline-flex' : 'none';
    openModalDialog('pinSettingsModal');
  } catch (err) {
    notify(err.message, true);
  }
}

async function updatePinSettings(payload) {
  try {
    const res = await api('/api/auth/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    document.getElementById('togglePinEnabled').checked = res.pinEnabled;
    document.getElementById('currentPinDisplay').textContent = res.pinEnabled ? res.pin.split('').join(' ') : 'OFF';
    notify(payload.kickAll ? 'Disconnected all remote browsers' : 'PIN settings updated');
  } catch (err) {
    notify(err.message, true);
  }
}

async function grantWindowsFirewall() {
  try {
    notify('Click "Yes" on the Windows permission popup...');
    await api('/api/system/firewall', { method: 'POST' });
    notify('Windows Firewall rule added! Other devices can connect now.');
  } catch (err) {
    notify(err.message, true);
  }
}

function promptCustomPin() {
  openInputModal('Set Custom 4-Digit PIN', 'Enter any 4 numbers (e.g. 2580):', '', async (val) => {
    await updatePinSettings({ pin: val.trim(), pinEnabled: true });
  });
}

// --- Modal & Section Helpers ---
const modalLastFocus = new Map();

function openModalDialog(id, focusElId = null) {
  const modal = document.getElementById(id);
  if (!modal) return;
  if (document.activeElement && document.activeElement !== document.body) {
    modalLastFocus.set(id, document.activeElement);
  }
  modal.classList.add('open');
  const target = (focusElId && document.getElementById(focusElId)) ||
    modal.querySelector('input:not(:disabled), button:not(:disabled), select:not(:disabled), [href]');
  if (target) setTimeout(() => target.focus(), 10);
}

function openInputModal(title, hint, defaultVal, onConfirm) {
  document.getElementById('inputModalTitle').textContent = title;
  document.getElementById('inputModalHint').textContent = hint;
  const field = document.getElementById('inputModalField');
  field.value = defaultVal;
  const confirmBtn = document.getElementById('inputModalConfirm');
  const submit = async () => {
    try {
      await onConfirm(field.value);
      closeModal('inputModal');
    } catch (err) {
      notify(err.message, true);
    }
  };
  confirmBtn.onclick = submit;
  field.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } };
  openModalDialog('inputModal', 'inputModalField');
  field.select();
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.remove('open');
  const opener = modalLastFocus.get(id);
  modalLastFocus.delete(id);
  if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
    opener.focus();
  }
}

function switchSection(name) {
  document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
  document.getElementById('sec-' + name).classList.add('active');
  document.getElementById('tabWorkspace').classList.toggle('active', name === 'workspace');
  document.getElementById('tabTools').classList.toggle('active', ['tools', 'media', 'duplicates', 'vault', 'clipboard', 'monitor'].includes(name));
}

// --- Media Explorer & Lightbox (Task 2.4) ---
const mediaState = { type: 'image', files: [], filtered: [], lbIndex: -1, machineId: 'local' };

function openMediaExplorer(type) {
  mediaState.type = type;
  mediaState.machineId = state.toolsMachineId || 'local';
  const titles = { image: '🖼️ Image Explorer', video: '🎬 Video Explorer', audio: '🎵 Audio Explorer' };
  document.getElementById('mediaTitle').textContent = titles[type] || 'Media Explorer';
  document.getElementById('mediaSearchInput').value = '';

  const toolDrives = state.peerCache.get(mediaState.machineId)?.drives || state.drives;
  const sel = document.getElementById('mediaRootSelect');
  sel.innerHTML = `<option value="">Default User Folders</option>` +
    toolDrives.map(d => `<option value="${esc(d.mount)}">Scan ${esc(d.name)}</option>`).join('');

  switchSection('media');
  reloadMediaExplorer();
}

async function reloadMediaExplorer() {
  const grid = document.getElementById('mediaGrid');
  grid.innerHTML = '<p style="color:var(--text-dim);padding:20px;">Scanning media files...</p>';
  document.getElementById('mediaCount').textContent = '';

  const prefix = apiPrefix(mediaState.machineId);
  const root = document.getElementById('mediaRootSelect').value;
  const qs = `?type=${encodeURIComponent(mediaState.type)}` + (root ? `&root=${encodeURIComponent(root)}` : '');
  try {
    const data = await api(`${prefix}/api/media${qs}`);
    mediaState.files = data.files || [];
    renderMediaGrid();
  } catch (err) {
    grid.innerHTML = `<p style="color:var(--error);padding:20px;">${esc(err.message)}</p>`;
  }
}

function renderMediaGrid() {
  const q = document.getElementById('mediaSearchInput').value.trim().toLowerCase();
  mediaState.filtered = mediaState.files.filter(f => !q || f.name.toLowerCase().includes(q) || f.folder.toLowerCase().includes(q));
  document.getElementById('mediaCount').textContent = `${mediaState.filtered.length} files`;

  const grid = document.getElementById('mediaGrid');
  if (!mediaState.filtered.length) {
    grid.innerHTML = '<p style="color:var(--text-dim);padding:20px;">No media files found in this location. Try choosing a Drive from the dropdown above.</p>';
    return;
  }

  const prefix = apiPrefix(mediaState.machineId);
  grid.innerHTML = mediaState.filtered.map((f, idx) => {
    const thumb = mediaState.type === 'image'
      ? `<img src="${prefix}/api/stream?path=${encodeURIComponent(f.path)}" loading="lazy" alt="${esc(f.name)}">`
      : `<span style="font-size:2.6rem;" aria-hidden="true">${mediaState.type === 'video' ? '🎬' : '🎵'}</span>`;
    return `
      <button class="media-card" onclick="openLightboxAt(${idx})">
        <div class="media-thumb-box">${thumb}</div>
        <div class="media-meta">
          <div class="media-name" title="${esc(f.name)}">${esc(f.name)}</div>
          <div class="media-sub">${formatBytes(f.size)} • ${esc(f.folder)}</div>
        </div>
      </button>`;
  }).join('');
}

function openSingleLightbox(entry, machineId = 'local') {
  mediaState.machineId = machineId || 'local';
  mediaState.filtered = [entry];
  openLightboxAt(0);
}

function openLightboxAt(idx) {
  mediaState.lbIndex = idx;
  renderLightbox();
  document.getElementById('lightboxModal').classList.add('open');
}

function closeLightbox() {
  document.getElementById('lightboxModal').classList.remove('open');
  document.getElementById('lightboxStage').innerHTML = '';
}

function stepLightbox(delta) {
  const next = mediaState.lbIndex + delta;
  if (next >= 0 && next < mediaState.filtered.length) {
    mediaState.lbIndex = next;
    renderLightbox();
  }
}

function renderLightbox() {
  const f = mediaState.filtered[mediaState.lbIndex];
  if (!f) return;
  const ext = (f.ext || '').toLowerCase();
  const prefix = apiPrefix(mediaState.machineId);
  const streamUrl = `${prefix}/api/stream?path=${encodeURIComponent(f.path)}`;

  document.getElementById('lightboxTitle').textContent = `${f.name} (${formatBytes(f.size)})`;
  document.getElementById('lightboxDownload').href = `${prefix}/api/download?path=${encodeURIComponent(f.path)}`;
  document.getElementById('lbPrev').style.display = mediaState.lbIndex > 0 ? 'block' : 'none';
  document.getElementById('lbNext').style.display = mediaState.lbIndex < mediaState.filtered.length - 1 ? 'block' : 'none';

  const stage = document.getElementById('lightboxStage');
  if (['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v'].includes(ext)) {
    stage.innerHTML = `<video src="${streamUrl}" controls autoplay></video>`;
  } else if (['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac'].includes(ext)) {
    stage.innerHTML = `<div style="background:var(--surface);padding:32px;border-radius:14px;text-align:center;border:1px solid var(--border);"><div style="font-size:4rem;margin-bottom:14px;">🎵</div><audio src="${streamUrl}" controls autoplay style="width:320px;max-width:80vw;"></audio></div>`;
  } else {
    stage.innerHTML = `<img src="${streamUrl}" alt="${esc(f.name)}">`;
  }
}

document.addEventListener('keydown', (e) => {
  if (!document.getElementById('lightboxModal').classList.contains('open')) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowRight') stepLightbox(1);
  else if (e.key === 'ArrowLeft') stepLightbox(-1);
});

// --- Smart Duplicate Cleaner (Task 3.1) ---
const dupState = { groups: [], selected: new Set() };

function openDuplicateCleaner() {
  const toolDrives = state.peerCache.get(state.toolsMachineId)?.drives || state.drives;
  const sel = document.getElementById('dupRootSelect');
  sel.innerHTML = `<option value="">Default User Folders (Fast)</option>` +
    toolDrives.map(d => `<option value="${esc(d.mount)}">Scan ${esc(d.name)}</option>`).join('');
  document.getElementById('dupSummary').textContent = 'Pick a folder or click Scan Now';
  document.getElementById('dupContainer').innerHTML = '<p style="color:var(--text-dim);padding:24px;text-align:center;">Click <strong>🔍 Scan Now</strong> to find 100% identical duplicate files using SHA-256 verification.</p>';
  dupState.groups = [];
  dupState.selected.clear();
  updateDupButtons();
  switchSection('duplicates');
}

async function runDuplicateScan() {
  const container = document.getElementById('dupContainer');
  container.innerHTML = '<p style="color:var(--primary);padding:24px;text-align:center;">Scanning & verifying files with SHA-256... Please wait a moment.</p>';
  document.getElementById('dupSummary').textContent = 'Scanning...';
  dupState.selected.clear();
  updateDupButtons();

  const prefix = apiPrefix(state.toolsMachineId);
  const root = document.getElementById('dupRootSelect').value;
  const qs = root ? `?root=${encodeURIComponent(root)}` : '';
  try {
    const data = await api(`${prefix}/api/duplicates/scan${qs}`);
    dupState.groups = data.groups || [];
    document.getElementById('dupSummary').textContent =
      `Scanned ${data.scannedFiles} files • ${data.groupCount} duplicate groups • ${formatBytes(data.reclaimableBytes)} reclaimable`;
    renderDuplicates();
  } catch (err) {
    container.innerHTML = `<p style="color:var(--error);padding:20px;">${esc(err.message)}</p>`;
  }
}

function renderDuplicates() {
  const container = document.getElementById('dupContainer');
  updateDupButtons();
  if (!dupState.groups.length) {
    container.innerHTML = '<p style="color:var(--success);padding:30px;text-align:center;font-weight:600;">✨ No duplicate files found! Your storage is clean.</p>';
    return;
  }

  const prefix = apiPrefix(state.toolsMachineId);
  const imgExts = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);
  container.innerHTML = dupState.groups.map((g, gIdx) => {
    const rows = g.files.map((f, fIdx) => {
      const isSel = dupState.selected.has(f.path);
      const safePath = esc(f.path.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
      const thumb = imgExts.has(f.ext)
        ? `<img class="dup-thumb" src="${prefix}/api/stream?path=${encodeURIComponent(f.path)}" loading="lazy" alt="">`
        : `<span style="font-size:1.5rem;width:38px;text-align:center;" aria-hidden="true">${fileIcon(f)}</span>`;
      const tag = fIdx === 0 ? `<span class="pane-badge target-tag">Original</span>` : `<span class="pane-badge idle-tag">Duplicate</span>`;
      return `
        <div class="dup-row ${isSel ? 'selected' : ''}" onclick="toggleDupItem('${safePath}')">
          <input type="checkbox" class="item-check" ${isSel ? 'checked' : ''} aria-label="Select duplicate ${esc(f.name)}" onclick="event.stopPropagation(); toggleDupItem('${safePath}')">
          ${thumb}
          <div class="dup-info">
            <div class="dup-name">${esc(f.name)} ${tag}</div>
            <div class="dup-path" title="${esc(f.path)}">${esc(f.folder)} • ${formatDate(f.modifiedMs)}</div>
          </div>
        </div>`;
    }).join('');

    return `
      <div class="dup-group">
        <div class="dup-group-head">
          <strong>Group #${gIdx + 1} • ${g.files.length} identical copies (${formatBytes(g.size)} each)</strong>
          <span style="color:var(--primary);font-weight:600;">Reclaimable: ${formatBytes(g.wastedBytes)}</span>
        </div>
        <div class="dup-list">${rows}</div>
      </div>`;
  }).join('');
}

function toggleDupItem(filePath) {
  if (dupState.selected.has(filePath)) dupState.selected.delete(filePath);
  else dupState.selected.add(filePath);
  renderDuplicates();
}

function autoSelectDuplicateExtras() {
  dupState.selected.clear();
  for (const g of dupState.groups) {
    // Keep index 0 (oldest original), mark all extra copies for cleanup
    for (let i = 1; i < g.files.length; i++) {
      dupState.selected.add(g.files[i].path);
    }
  }
  renderDuplicates();
  notify(`Auto-selected ${dupState.selected.size} extra duplicate(s) — originals kept safe!`);
}

function updateDupButtons() {
  document.getElementById('btnDupAuto').disabled = dupState.groups.length === 0;
  const delBtn = document.getElementById('btnDupDelete');
  delBtn.disabled = dupState.selected.size === 0;
  delBtn.textContent = dupState.selected.size ? `🗑️ Delete Selected (${dupState.selected.size})` : '🗑️ Delete Selected';
}

function deleteSelectedDuplicates() {
  const paths = Array.from(dupState.selected);
  if (!paths.length) return;
  openConfirmModal(
    'Delete Duplicate Files',
    `Permanently delete ${paths.length} selected duplicate file(s)? Originals will remain untouched.`,
    async () => {
      try {
        await api(`${apiPrefix(state.toolsMachineId)}/api/files`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paths })
        });
        notify(`Cleaned up ${paths.length} duplicate file(s)!`);
        await runDuplicateScan();
      } catch (err) {
        notify(err.message, true);
      }
    }
  );
}

// --- App / Installer Vault (Task 3.2) ---
const vaultState = { items: [] };

async function openVault() {
  switchSection('vault');
  document.getElementById('vaultSearchInput').value = '';
  document.getElementById('vaultPlatformFilter').value = 'all';
  await reloadVault();
}

async function reloadVault() {
  const grid = document.getElementById('vaultGrid');
  grid.innerHTML = '<p style="color:var(--text-dim);padding:20px;">Loading installers...</p>';
  try {
    const data = await api(`${apiPrefix(state.toolsMachineId)}/api/vault`);
    vaultState.items = data.items || [];
    renderVault();
  } catch (err) {
    grid.innerHTML = `<p style="color:var(--error);padding:20px;">${esc(err.message)}</p>`;
  }
}

function renderVault() {
  const plat = document.getElementById('vaultPlatformFilter').value;
  const q = document.getElementById('vaultSearchInput').value.trim().toLowerCase();
  const filtered = vaultState.items.filter(it =>
    (plat === 'all' || it.platformTag === plat) &&
    (!q || it.name.toLowerCase().includes(q))
  );
  document.getElementById('vaultCount').textContent = `${filtered.length} installer(s)`;
  const grid = document.getElementById('vaultGrid');
  if (!filtered.length) {
    grid.innerHTML = '<p style="color:var(--text-dim);padding:24px;">No installers found. Click <strong>📤 Upload Installer</strong> to add .exe, .dmg, or .AppImage files.</p>';
    return;
  }

  const prefix = apiPrefix(state.toolsMachineId);
  grid.innerHTML = filtered.map(it => {
    const safePath = esc(it.path.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
    const tagClass = it.platformTag === 'macOS' ? 'target-tag' : (it.platformTag === 'Windows' ? 'active-tag' : 'idle-tag');
    return `
      <div class="media-card" style="cursor:default; padding:14px; gap:8px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span style="font-size:1.8rem;" aria-hidden="true">📦</span>
          <span class="pane-badge ${tagClass}">${esc(it.platformTag)}</span>
        </div>
        <div class="media-name" title="${esc(it.name)}">${esc(it.name)}</div>
        <div class="media-sub">${formatBytes(it.size)} • ${esc(it.source)}</div>
        <div style="display:flex; gap:6px; margin-top:6px;">
          <a class="btn btn-xs btn-primary" style="flex:1;justify-content:center;text-decoration:none;" href="${prefix}/api/download?path=${encodeURIComponent(it.path)}">⬇ Download</a>
          <button class="btn btn-xs btn-danger" aria-label="Delete installer" title="Delete installer" onclick="deleteVaultItem('${safePath}')">🗑️</button>
        </div>
      </div>`;
  }).join('');
}

function triggerVaultUpload() {
  const inp = document.getElementById('hiddenVaultUpload');
  inp.value = '';
  inp.onchange = async () => {
    if (!inp.files.length) return;
    const fd = new FormData();
    for (const f of inp.files) fd.append('files', f);
    try {
      notify(`Uploading ${inp.files.length} installer(s) to Vault...`);
      await api(`${apiPrefix(state.toolsMachineId)}/api/vault/upload`, { method: 'POST', body: fd });
      notify('Installer(s) added to Vault!');
      await reloadVault();
    } catch (err) {
      notify(err.message, true);
    }
  };
  inp.click();
}

function deleteVaultItem(filePath) {
  openConfirmModal('Delete Installer', 'Permanently delete this installer file?', async () => {
    await api(`${apiPrefix(state.toolsMachineId)}/api/files`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: [filePath] })
    });
    notify('Installer deleted');
    await reloadVault();
  });
}

// --- Universal Clipboard & Live WebSocket (Task 3.3) ---
let liveWs = null;

function connectLiveSocket() {
  if (liveWs && liveWs.readyState <= 1) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  liveWs = new WebSocket(`${proto}//${location.host}/ws/live`);
  liveWs.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'clipboard') {
        const area = document.getElementById('clipboardTextarea');
        if (area && document.activeElement !== area) area.value = msg.text || '';
        renderClipboardHistory(msg.history || []);
      } else if (msg.type === 'system') {
        updateMonitorUI(msg.data);
      } else if (msg.type === 'network' && msg.data) {
        state.server = msg.data;
        const urlEl = document.getElementById('footerLanUrl');
        if (urlEl) urlEl.textContent = msg.data.url ? `Wi-Fi: ${msg.data.url}` : '';
        notify(`Wi-Fi IP updated: ${msg.data.url}`);
        const qrModal = document.getElementById('qrModal');
        if (qrModal && qrModal.classList.contains('open')) {
          openQrModal();
        }
      } else if (msg.type === 'peers-updated') {
        refreshPeers(false, true);
      } else if (msg.type === 'transfer-progress' && msg.data) {
        applyTransferProgressUpdate(msg.data);
      }
    } catch {}
  };
  liveWs.onclose = () => {
    setTimeout(connectLiveSocket, 4000);
  };
}

async function openClipboard() {
  switchSection('clipboard');
  connectLiveSocket();
  await pullHostClipboard();
}

async function pullHostClipboard() {
  try {
    const data = await api(`${apiPrefix(state.toolsMachineId)}/api/clipboard`);
    document.getElementById('clipboardTextarea').value = data.text || '';
    renderClipboardHistory(data.history || []);
  } catch (err) {
    notify(err.message, true);
  }
}

async function pushToHostClipboard() {
  const text = document.getElementById('clipboardTextarea').value;
  if (!text.trim()) return notify('Enter or paste some text first', true);
  try {
    const data = await api(`${apiPrefix(state.toolsMachineId)}/api/clipboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    renderClipboardHistory(data.history || []);
    notify('Sent straight to host clipboard!');
  } catch (err) {
    notify(err.message, true);
  }
}

async function copyBoxToBrowser(explicitText = null) {
  const text = explicitText ?? document.getElementById('clipboardTextarea').value;
  if (!text) return notify('Nothing to copy', true);
  try {
    await navigator.clipboard.writeText(text);
    notify('Copied to this device!');
  } catch {
    notify('Select the text and press Ctrl+C / Cmd+C', true);
  }
}

function renderClipboardHistory(items) {
  const el = document.getElementById('clipboardHistory');
  if (!el) return;
  if (!items.length) {
    el.innerHTML = '<p style="color:var(--text-dim);font-size:0.82rem;">No clipboard history yet.</p>';
    return;
  }
  el.innerHTML = items.map((h) => `
    <button class="dup-row" style="width:100%;text-align:left;" onclick="document.getElementById('clipboardTextarea').value = this.dataset.txt; copyBoxToBrowser(this.dataset.txt);" data-txt="${esc(h.text)}">
      <span aria-hidden="true">📋</span>
      <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:0.84rem;">${esc(h.text)}</span>
      <span class="dim-col">${new Date(h.timestamp).toLocaleTimeString()}</span>
    </button>
  `).join('');
}

// --- Live System Monitor (Task 3.4) ---
async function openSystemMonitor() {
  switchSection('monitor');
  connectLiveSocket();
  try {
    const data = await api(`${apiPrefix(state.toolsMachineId)}/api/system`);
    updateMonitorUI(data);
    renderMonitorDrives(data.drives || []);
  } catch (err) {
    notify(err.message, true);
  }
}

function formatUptime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `Uptime: ${h}h ${m}m`;
}

function updateMonitorUI(d) {
  if (!d) return;
  const badge = document.getElementById('cardMonitorBadge');
  if (badge) badge.textContent = `CPU ${d.cpuLoadPercent}% • RAM ${d.ramPercent}%`;

  const up = document.getElementById('monUptime');
  if (up) up.textContent = `${d.hostname} • ${d.osName} • ${formatUptime(d.uptimeSec)}`;

  const cards = document.getElementById('monitorCards');
  if (!cards) return;
  const batText = d.battery?.hasBattery
    ? `${d.battery.percent}% ${d.battery.isCharging ? '⚡ Charging' : '🔋 Battery'}`
    : '🔌 AC Power (Desktop)';

  cards.innerHTML = `
    <div class="storage-banner" style="margin:0;">
      <div class="storage-top"><strong>⚙️ CPU Load</strong><span style="color:var(--primary);font-weight:700;">${d.cpuLoadPercent}%</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${d.cpuLoadPercent}%"></div></div>
      <div style="font-size:0.76rem;color:var(--text-dim);margin-top:8px;">${esc(d.cpuBrand)} (${d.cpuCores} cores)</div>
    </div>
    <div class="storage-banner" style="margin:0;">
      <div class="storage-top"><strong>🧠 Memory (RAM)</strong><span style="color:var(--primary);font-weight:700;">${d.ramPercent}%</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${d.ramPercent}%"></div></div>
      <div style="font-size:0.76rem;color:var(--text-dim);margin-top:8px;">${formatBytes(d.ramUsed)} used of ${formatBytes(d.ramTotal)}</div>
    </div>
    <div class="storage-banner" style="margin:0;">
      <div class="storage-top"><strong>🔋 Power / Battery</strong><span style="color:var(--success);font-weight:700;">${batText}</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${d.battery?.hasBattery ? d.battery.percent : 100}%"></div></div>
      <div style="font-size:0.76rem;color:var(--text-dim);margin-top:8px;">${esc(d.osName)} (${esc(d.arch)})</div>
    </div>
  `;
}

function renderMonitorDrives(drives) {
  const el = document.getElementById('monitorDrives');
  if (!el) return;
  el.innerHTML = `<strong style="display:block;margin-bottom:12px;">💾 Per-Drive Storage Health</strong>` +
    drives.map(dr => `
      <div style="margin-bottom:12px;">
        <div class="storage-top" style="margin-bottom:5px;font-size:0.84rem;">
          <span>${esc(dr.name)} (${esc(dr.mount)})</span>
          <span style="color:var(--primary);">${formatBytes(dr.freeBytes)} free of ${formatBytes(dr.totalBytes)} (${dr.usePercent}%)</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${dr.usePercent}%"></div></div>
      </div>
    `).join('');
}

// --- Online Machines & Peer Pairing (Milestone 5.1 & 5.2) ---
async function openMachinesModal() {
  openModalDialog('machinesModal');
  await refreshPeers();
}

async function refreshPeers(activeScan = false, autoOpenInPane2 = false) {
  try {
    if (activeScan) notify('Scanning Wi-Fi for Global File Manager computers...');
    const data = await api(activeScan ? '/api/peers?scan=1' : '/api/peers');
    state.peers = data.peers || [];
    renderMachinesModal();
    renderPanes();
    if (activeScan) {
      notify(state.peers.length ? `Found ${state.peers.length} computer(s) on Wi-Fi!` : 'No other Global File Manager computers found on this Wi-Fi.');
    }

    // Try reconnecting any panes whose saved peer was offline at startup
    for (const p of state.panes.slice(0, state.layout)) {
      if (!p.pendingPeerRestore) continue;
      const peer = resolveSavedPeer(p.pendingPeerRestore);
      if (peer) {
        const saved = p.pendingPeerRestore;
        p.machineId = peer.id;
        p.machineHostname = peer.hostname;
        p.source = 'peer';
        p.path = saved.path || '/';
        p.tabs = Array.isArray(saved.tabs) && saved.tabs.length ? [...saved.tabs] : [p.path];
        p.activeTabIdx = Math.max(0, Math.min(saved.activeTabIdx || 0, p.tabs.length - 1));
        await loadPaneWithFallback(p, state.drives[0]?.mount || '');
        if (!p.pendingPeerRestore) scheduleSaveWorkspace();
      }
    }

    if (autoOpenInPane2 && state.panes[0]?.machineId === 'local' && state.panes[1]?.machineId === 'local' && !state.panes[1]?.pendingPeerRestore) {
      const firstPaired = state.peers.find((p) => p.paired);
      if (firstPaired) {
        switchPaneMachine(2, firstPaired.id, true).catch(() => {});
      }
    }
  } catch (err) {
    notify(err.message, true);
  }
}

function isMachineInActiveTransfer(hostname) {
  const xfer = state.activeTransfer;
  if (!xfer?.active || !hostname) return false;
  const h = hostname.toLowerCase();
  return [xfer.sourceLabel, xfer.targetLabel, xfer.initiatorHost].some((v) => v && v.toLowerCase() === h);
}

function renderMachinesModal() {
  const list = document.getElementById('machinesList');
  if (!list) return;
  const localActiveBadge = state.activeTransfer?.active ? '<span class="pane-badge xfer-tag">📡 Transferring</span>' : '';
  const rows = [
    `<div class="machine-row ${state.toolsMachineId === 'local' ? 'is-selected' : ''}">
      <button type="button" class="machine-select-btn" onclick="selectToolsMachine('local')">
        <span aria-hidden="true">💻</span>
        <span class="dup-info">
          <span class="dup-name"><span class="dup-name-txt">${esc(state.server?.hostname || 'This Computer')}</span><span class="pane-badge active-tag">This PC</span>${localActiveBadge}</span>
          <span class="dup-path">${esc(state.server?.url || 'localhost')}</span>
        </span>
      </button>
    </div>`
  ];

  for (const pr of state.peers) {
    const icon = pr.platform === 'darwin' ? '🍏' : '💻';
    const isSel = state.toolsMachineId === pr.id;
    const peerActiveBadge = isMachineInActiveTransfer(pr.hostname) ? '<span class="pane-badge xfer-tag">📡 Transferring</span>' : '';
    const actionCall = pr.paired ? `selectToolsMachine('${esc(pr.id)}')` : `prefillPair('${esc(pr.ip)}', ${pr.port})`;
    rows.push(`
      <div class="machine-row ${isSel ? 'is-selected-peer' : ''}">
        <button type="button" class="machine-select-btn" onclick="${actionCall}">
          <span aria-hidden="true">${icon}</span>
          <span class="dup-info">
            <span class="dup-name"><span class="dup-name-txt">${esc(pr.hostname)}</span>${pr.paired ? '<span class="pane-badge target-tag">Paired</span>' : '<span class="pane-badge idle-tag">Found on Wi-Fi</span>'}${peerActiveBadge}</span>
            <span class="dup-path">${esc(pr.ip)}:${pr.port} (${esc(pr.platform)})</span>
          </span>
        </button>
        ${pr.paired
          ? `<button type="button" class="btn btn-xs btn-danger" aria-label="Unpair ${esc(pr.hostname)}" title="Unpair machine" onclick="unpairPeer('${esc(pr.id)}')">✕</button>`
          : `<button type="button" class="btn btn-xs btn-primary" onclick="prefillPair('${esc(pr.ip)}', ${pr.port})">Pair</button>`}
      </div>
    `);
  }
  list.innerHTML = rows.join('');
}

function prefillPair(ip, port) {
  document.getElementById('pairIpInput').value = ip;
  document.getElementById('pairPortInput').value = port || 8080;
  document.getElementById('pairPinInput').focus();
}

async function pairRemoteMachine() {
  const ip = document.getElementById('pairIpInput').value.trim();
  const port = Number(document.getElementById('pairPortInput').value) || 8080;
  const pin = document.getElementById('pairPinInput').value.trim();
  if (!ip) return notify('Enter the remote computer IP address (e.g. 192.168.18.243)', true);
  try {
    notify(`Connecting to ${ip}:${port}...`);
    const res = await api('/api/peers/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip, port, pin })
    });
    notify(`Paired with ${res.peer.hostname}! Select it in any pane dropdown.`);
    document.getElementById('pairPinInput').value = '';
    await refreshPeers(false, true);
  } catch (err) {
    notify(err.message, true);
  }
}

async function unpairPeer(id) {
  await api(`/api/peers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (state.toolsMachineId === id) state.toolsMachineId = 'local';
  state.panes.forEach(p => {
    if (p.machineId === id) {
      p.machineId = 'local';
      p.machineHostname = state.server?.hostname || '';
      p.source = 'local';
      p.pendingPeerRestore = null;
    }
  });
  await refreshPeers();
  renderPanes();
  scheduleSaveWorkspace();
  notify('Machine unpaired');
}

async function selectToolsMachine(machineId) {
  state.toolsMachineId = machineId;
  const prefix = apiPrefix(machineId);
  try {
    const data = await api(`${prefix}/api/drives`);
    state.peerCache.set(machineId, data);
    updateToolsStorageBanner(data);
    const label = machineId === 'local'
      ? `Online • ${state.server?.hostname}`
      : `Online • ${state.peers.find(p => p.id === machineId)?.hostname || 'Peer'}`;
    document.getElementById('hostStatus').textContent = label;
    renderMachinesModal();
    notify(`Tools switched to ${label.replace('Online • ', '')}`);
  } catch (err) {
    notify(err.message, true);
  }
}

let pendingFtpPaneId = 2;

async function switchPaneMachine(paneId, machineId, silentFallback = false) {
  if (machineId === '__pair__') {
    renderPanes();
    return openMachinesModal();
  }
  if (machineId === '__ftp__') {
    pendingFtpPaneId = paneId;
    renderPanes();
    openModalDialog('ftpModal', 'ftpHost');
    return;
  }
  const pane = getPane(paneId);
  pane.pendingPeerRestore = null;
  if (machineId.startsWith('ftp:')) {
    pane.machineId = machineId.slice(4);
    pane.machineHostname = '';
    pane.source = 'ftp';
    pane.path = '/';
    pane.tabs = ['/'];
    pane.activeTabIdx = 0;
    return loadPaneDirectory(paneId);
  }
  const prevMachineId = pane.machineId;
  const prevSource = pane.source;
  const prevHostname = pane.machineHostname;
  pane.machineId = machineId;
  pane.machineHostname = resolveMachineHostname(machineId);
  pane.source = machineId === 'local' ? 'local' : 'peer';
  try {
    let driveData = state.peerCache.get(machineId);
    if (!driveData) {
      driveData = await api(`${apiPrefix(machineId)}/api/drives`);
      state.peerCache.set(machineId, driveData);
    }
    const firstMount = driveData.drives?.[0]?.mount || '/';
    pane.path = firstMount;
    pane.tabs = [firstMount];
    pane.activeTabIdx = 0;
    await loadPaneDirectory(paneId);
  } catch (err) {
    pane.machineId = prevMachineId || 'local';
    pane.machineHostname = prevHostname || '';
    pane.source = prevSource || 'local';
    renderPanes();
    if (!silentFallback) notify(err.message, true);
  }
}

async function connectFtpServer() {
  const protocol = document.getElementById('ftpProto').value;
  const host = document.getElementById('ftpHost').value.trim();
  const port = Number(document.getElementById('ftpPort').value) || (protocol === 'sftp' ? 22 : 21);
  const username = document.getElementById('ftpUser').value.trim();
  const password = document.getElementById('ftpPass').value;
  const name = document.getElementById('ftpName').value.trim();
  if (!host) return notify('Enter an FTP / SFTP host', true);
  try {
    notify(`Connecting to ${protocol.toUpperCase()}://${host}...`);
    const res = await api('/api/ftp/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ protocol, host, port, username, password, name })
    });
    const list = await api('/api/ftp/connections');
    state.ftpServers = list.connections || [];
    closeModal('ftpModal');
    notify(`Connected to ${res.connection.name}!`);
    await switchPaneMachine(pendingFtpPaneId, `ftp:${res.connection.id}`);
  } catch (err) {
    notify(err.message, true);
  }
}

init();
