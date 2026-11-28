import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isHiddenSystemEntry, resolveSafePath } from './drives.js';

const MEDIA_EXTS = {
  image: new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg']),
  video: new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']),
  audio: new Set(['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac'])
};

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'windows', 'program files', 'program files (x86)',
  'appdata', '$recycle.bin', 'system volume information', 'library'
]);

const MAX_RESULTS = 600;
const MAX_DEPTH = 5;

function defaultMediaRoots(type) {
  const home = os.homedir();
  const map = {
    image: ['Pictures', 'Downloads', 'Desktop'],
    video: ['Videos', 'Movies', 'Downloads', 'Desktop'],
    audio: ['Music', 'Downloads', 'Desktop']
  };
  const candidates = (map[type] || ['Downloads']).map((f) => path.join(home, f));
  return candidates.filter((p) => {
    try { return fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch { return false; }
  });
}

async function scanMediaRoots(roots, extSet) {
  const results = [];
  const visited = new Set();

  async function walk(dir, depth) {
    if (depth > MAX_DEPTH || results.length >= MAX_RESULTS) return;
    const key = dir.toLowerCase();
    if (visited.has(key)) return;
    visited.add(key);

    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (results.length >= MAX_RESULTS) break;
      if (entry.isSymbolicLink() || isHiddenSystemEntry(entry.name)) continue;

      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name.toLowerCase())) continue;
        await walk(full, depth + 1);
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        if (!extSet.has(ext)) continue;
        try {
          const st = await fsp.stat(full);
          results.push({
            name: entry.name,
            path: full,
            folder: path.basename(dir),
            size: st.size,
            modifiedMs: st.mtimeMs,
            ext
          });
        } catch {
          // Skip unreadable file
        }
      }
    }
  }

  for (const r of roots) {
    await walk(r, 0);
  }

  results.sort((a, b) => b.modifiedMs - a.modifiedMs);
  return results;
}

export function registerMediaRoutes(app) {
  app.get('/api/media', async (req, res) => {
    try {
      const type = String(req.query.type || 'image').toLowerCase();
      const extSet = MEDIA_EXTS[type];
      if (!extSet) {
        return res.status(400).json({ error: 'Invalid media type (use image, video, or audio)' });
      }

      const roots = req.query.root
        ? [resolveSafePath(String(req.query.root))]
        : defaultMediaRoots(type);

      const files = await scanMediaRoots(roots, extSet);
      res.json({ type, roots, count: files.length, truncated: files.length >= MAX_RESULTS, files });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
}
