import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isLocalRequest } from './auth.js';

const DATA_DIR = process.env.GFM_DATA_DIR || path.join(os.homedir(), '.global-file-manager');
const WORKSPACE_PATH = path.join(DATA_DIR, 'workspace.json');

const VALID_LAYOUTS = new Set([1, 2, 4, 6]);
const VALID_VIEWS = new Set(['details', 'grid']);
const VALID_SORTS = new Set(['name', 'size', 'date']);
const VALID_SOURCES = new Set(['local', 'peer', 'ftp']);

function sanitizeWorkspace(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const layout = VALID_LAYOUTS.has(Number(raw.layout)) ? Number(raw.layout) : 2;
  if (!Array.isArray(raw.panes) || raw.panes.length === 0 || raw.panes.length > 6) {
    return null;
  }

  const panes = raw.panes.slice(0, 6).map((p, idx) => {
    const id = Number(p?.id);
    const paneId = Number.isInteger(id) && id >= 1 && id <= 6 ? id : idx + 1;
    const source = VALID_SOURCES.has(p?.source) ? p.source : 'local';
    const machineId = typeof p?.machineId === 'string' && p.machineId.trim() ? p.machineId.trim() : 'local';
    const machineHostname = typeof p?.machineHostname === 'string' ? p.machineHostname.trim() : '';
    const panePath = typeof p?.path === 'string' ? p.path : '';
    const rawTabs = Array.isArray(p?.tabs) ? p.tabs.filter((t) => typeof t === 'string' && t.length > 0) : [];
    const tabs = rawTabs.length > 0 ? rawTabs.slice(0, 20) : (panePath ? [panePath] : []);
    const activeTabIdx = Math.max(0, Math.min(Number(p?.activeTabIdx) || 0, Math.max(0, tabs.length - 1)));
    return {
      id: paneId,
      source,
      machineId,
      machineHostname,
      path: panePath,
      tabs,
      activeTabIdx,
      showTree: Boolean(p?.showTree),
      view: VALID_VIEWS.has(p?.view) ? p.view : 'details',
      sortBy: VALID_SORTS.has(p?.sortBy) ? p.sortBy : 'name',
      sortAsc: p?.sortAsc !== false
    };
  });

  const activePaneId = Math.max(1, Math.min(Number(raw.activePaneId) || 1, layout));
  let targetPaneId = Math.max(1, Math.min(Number(raw.targetPaneId) || (layout > 1 ? 2 : 1), layout));
  if (layout > 1 && targetPaneId === activePaneId) {
    targetPaneId = activePaneId === 1 ? 2 : 1;
  }

  return {
    version: 1,
    layout,
    activePaneId,
    targetPaneId,
    panes
  };
}

export function loadWorkspace() {
  try {
    if (!fs.existsSync(WORKSPACE_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(WORKSPACE_PATH, 'utf8'));
    return sanitizeWorkspace(parsed);
  } catch {
    return null;
  }
}

export function saveWorkspace(raw) {
  const clean = sanitizeWorkspace(raw);
  if (!clean) return null;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const json = JSON.stringify(clean, null, 2);
  const tmpPath = `${WORKSPACE_PATH}.tmp`;
  try {
    fs.writeFileSync(tmpPath, json, 'utf8');
    fs.renameSync(tmpPath, WORKSPACE_PATH);
  } catch {
    fs.writeFileSync(WORKSPACE_PATH, json, 'utf8');
  }
  return clean;
}

/**
 * Registers workspace layout & open-folder persistence routes.
 */
export function registerWorkspaceRoutes(app) {
  app.get('/api/workspace', (_req, res) => {
    res.json({ workspace: loadWorkspace() });
  });

  app.post('/api/workspace', (req, res) => {
    if (!isLocalRequest(req)) {
      return res.json({ status: 'ok', persisted: false });
    }
    const saved = saveWorkspace(req.body);
    if (!saved) {
      return res.status(400).json({ error: 'Invalid workspace payload' });
    }
    res.json({ status: 'ok', persisted: true, workspace: saved });
  });
}
