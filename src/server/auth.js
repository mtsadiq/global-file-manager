import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA_DIR = process.env.GFM_DATA_DIR || path.join(os.homedir(), '.global-file-manager');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const SESSIONS_PATH = path.join(DATA_DIR, 'sessions.json');
const COOKIE_NAME = 'gfm_session';

function loadSessions() {
  try {
    if (fs.existsSync(SESSIONS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SESSIONS_PATH, 'utf8'));
      if (Array.isArray(parsed)) return new Set(parsed.filter((t) => typeof t === 'string' && t.length > 0));
    }
  } catch {}
  return new Set();
}

function saveSessions(set) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SESSIONS_PATH, JSON.stringify(Array.from(set), null, 2), 'utf8');
  } catch {}
}

const activeSessions = loadSessions();

function randomPin() {
  return String(crypto.randomInt(1000, 10000));
}

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
      if (typeof parsed.pinEnabled === 'boolean' && /^\d{4}$/.test(parsed.pin)) {
        if (typeof parsed.pinConfigured !== 'boolean') parsed.pinConfigured = true;
        return parsed;
      }
    }
  } catch {
    // Fall through to create default settings
  }
  const defaults = {
    pinEnabled: true,
    pinConfigured: false,
    pin: randomPin()
  };
  saveSettings(defaults);
  return defaults;
}

function saveSettings(settings) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
}

const settings = loadSettings();

export function isLocalRequest(req) {
  const ip = req.socket?.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map[key] = decodeURIComponent(val);
  }
  return map;
}

function getSessionToken(req) {
  const headerToken = req.headers?.['x-gfm-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const cookies = parseCookies(req);
  return cookies[COOKIE_NAME] || null;
}

export function isAuthenticated(req) {
  if (!settings.pinEnabled) return true;
  if (isLocalRequest(req)) return true;
  const token = getSessionToken(req);
  return Boolean(token && activeSessions.has(token));
}

export function createSessionToken() {
  const token = crypto.randomBytes(24).toString('hex');
  activeSessions.add(token);
  saveSessions(activeSessions);
  return token;
}

export function getAuthSummary() {
  return {
    pinEnabled: settings.pinEnabled,
    pin: settings.pin,
    activeSessions: activeSessions.size
  };
}

/**
 * Express middleware protecting all /api/* routes except /api/health and /api/auth/*.
 */
export function requireAuth(req, res, next) {
  if (!req.path.startsWith('/api/')) return next();
  if (req.path === '/api/health' || req.path.startsWith('/api/auth/')) return next();
  if (isAuthenticated(req)) return next();
  return res.status(401).json({ error: 'PIN authentication required', pinRequired: true });
}

/**
 * Registers PIN verification, session status, logout, and localhost-only PIN management endpoints.
 */
export function registerAuthRoutes(app) {
  app.get('/api/auth/status', (req, res) => {
    const local = isLocalRequest(req);
    const authed = isAuthenticated(req);
    res.json({
      pinEnabled: settings.pinEnabled,
      pinConfigured: settings.pinConfigured,
      authenticated: authed,
      isLocal: local,
      ...(local ? { pin: settings.pin, activeSessions: activeSessions.size } : {})
    });
  });

  app.post('/api/auth/verify', (req, res) => {
    const submitted = String(req.body?.pin || '').trim();
    if (!settings.pinEnabled || submitted === settings.pin) {
      const token = crypto.randomBytes(24).toString('hex');
      activeSessions.add(token);
      saveSessions(activeSessions);
      res.setHeader(
        'Set-Cookie',
        `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`
      );
      return res.json({ status: 'ok', token });
    }
    return res.status(401).json({ error: 'Incorrect 4-digit PIN' });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = getSessionToken(req);
    if (token) {
      activeSessions.delete(token);
      saveSessions(activeSessions);
    }
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    res.json({ status: 'ok' });
  });

  // Smart PIN controls (localhost / desktop tray only)
  app.post('/api/auth/settings', (req, res) => {
    if (!isLocalRequest(req)) {
      return res.status(403).json({ error: 'PIN settings can only be changed on the host computer' });
    }
    const { pinEnabled, pin, regenerate, kickAll } = req.body || {};

    if (typeof pinEnabled === 'boolean') {
      settings.pinEnabled = pinEnabled;
    }
    if (regenerate === true) {
      settings.pin = randomPin();
    } else if (typeof pin === 'string') {
      if (!/^\d{4}$/.test(pin.trim())) {
        return res.status(400).json({ error: 'PIN must be exactly 4 digits' });
      }
      settings.pin = pin.trim();
    }
    if (kickAll === true) {
      activeSessions.clear();
      saveSessions(activeSessions);
    }
    settings.pinConfigured = true;

    saveSettings(settings);
    res.json({
      status: 'ok',
      pinEnabled: settings.pinEnabled,
      pinConfigured: settings.pinConfigured,
      pin: settings.pin,
      activeSessions: activeSessions.size
    });
  });
}
