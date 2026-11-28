import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isHiddenSystemEntry, isProtectedPath, resolveSafePath } from './drives.js';

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'windows', 'program files', 'program files (x86)',
  'appdata', '$recycle.bin', 'system volume information', 'library', 'steamapps'
]);

const MAX_FILES = 15_000;
const MAX_DEPTH = 6;
const MIN_FILE_SIZE = 1024; // Ignore tiny <1KB files

function defaultScanRoots() {
  const home = os.homedir();
  return ['Downloads', 'Pictures', 'Documents', 'Desktop']
    .map((f) => path.join(home, f))
    .filter((p) => {
      try { return fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch { return false; }
    });
}

async function partialHash(filePath, size) {
  const chunk = Math.min(16384, size);
  const fh = await fsp.open(filePath, 'r');
  try {
    const bufStart = Buffer.alloc(chunk);
    await fh.read(bufStart, 0, chunk, 0);
    const hash = crypto.createHash('sha256').update(bufStart);
    if (size > chunk) {
      const bufEnd = Buffer.alloc(chunk);
      await fh.read(bufEnd, 0, chunk, Math.max(0, size - chunk));
      hash.update(bufEnd);
    }
    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

function fullHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (d) => hash.update(d));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function scanDuplicates(roots) {
  const bySize = new Map();
  let scannedFiles = 0;

  async function walk(dir, depth) {
    if (depth > MAX_DEPTH || scannedFiles >= MAX_FILES) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (scannedFiles >= MAX_FILES) break;
      if (entry.isSymbolicLink() || isHiddenSystemEntry(entry.name)) continue;
      const full = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name.toLowerCase()) || isProtectedPath(full)) continue;
        await walk(full, depth + 1);
      } else {
        try {
          const st = await fsp.stat(full);
          if (st.size < MIN_FILE_SIZE) continue;
          scannedFiles++;
          const list = bySize.get(st.size) || [];
          list.push({
            name: entry.name,
            path: full,
            folder: path.dirname(full),
            size: st.size,
            modifiedMs: st.mtimeMs,
            ext: path.extname(entry.name).toLowerCase()
          });
          bySize.set(st.size, list);
        } catch {
          // Skip unreadable file
        }
      }
    }
  }

  for (const r of roots) await walk(r, 0);

  // Stage 2: Partial hash only for matching file sizes
  const byPartial = new Map();
  for (const [size, files] of bySize.entries()) {
    if (files.length < 2) continue;
    for (const f of files) {
      try {
        const key = `${size}:${await partialHash(f.path, size)}`;
        const arr = byPartial.get(key) || [];
        arr.push(f);
        byPartial.set(key, arr);
      } catch {}
    }
  }

  // Stage 3: Full SHA-256 verification for matching partial hashes
  const byFull = new Map();
  for (const files of byPartial.values()) {
    if (files.length < 2) continue;
    for (const f of files) {
      try {
        const h = await fullHash(f.path);
        const arr = byFull.get(h) || [];
        arr.push(f);
        byFull.set(h, arr);
      } catch {}
    }
  }

  const groups = [];
  let extraFilesCount = 0;
  let reclaimableBytes = 0;

  for (const [hash, files] of byFull.entries()) {
    if (files.length < 2) continue;
    files.sort((a, b) => a.modifiedMs - b.modifiedMs); // Oldest (original) first
    const extras = files.length - 1;
    const wasted = extras * files[0].size;
    extraFilesCount += extras;
    reclaimableBytes += wasted;
    groups.push({ hash, size: files[0].size, wastedBytes: wasted, files });
  }

  groups.sort((a, b) => b.wastedBytes - a.wastedBytes);
  return {
    scannedFiles,
    groupCount: groups.length,
    extraFilesCount,
    reclaimableBytes,
    groups: groups.slice(0, 150)
  };
}

export function registerDuplicateRoutes(app) {
  app.get('/api/duplicates/scan', async (req, res) => {
    try {
      const roots = req.query.root
        ? [resolveSafePath(String(req.query.root))]
        : defaultScanRoots();
      const result = await scanDuplicates(roots);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
}
