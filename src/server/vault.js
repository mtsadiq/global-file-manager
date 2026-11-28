import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';

const DATA_DIR = process.env.GFM_DATA_DIR || path.join(os.homedir(), '.global-file-manager');
const VAULT_DIR = path.join(DATA_DIR, 'vault');

const INSTALLER_EXTS = new Set(['.exe', '.msi', '.dmg', '.pkg', '.appimage', '.deb', '.rpm']);

function platformForExt(ext) {
  if (ext === '.exe' || ext === '.msi') return 'Windows';
  if (ext === '.dmg' || ext === '.pkg') return 'macOS';
  if (ext === '.appimage' || ext === '.deb' || ext === '.rpm') return 'Linux';
  return 'Archive';
}

async function scanFolderForInstallers(dir, sourceLabel, maxDepth = 2) {
  const found = [];
  async function walk(current, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else {
        const ext = path.extname(entry.name).toLowerCase();
        if (!INSTALLER_EXTS.has(ext) && !(sourceLabel === 'Vault' && ext === '.zip')) continue;
        try {
          const st = await fsp.stat(full);
          found.push({
            name: entry.name,
            path: full,
            size: st.size,
            modifiedMs: st.mtimeMs,
            ext,
            platformTag: platformForExt(ext),
            source: sourceLabel
          });
        } catch {}
      }
    }
  }
  await walk(dir, 0);
  return found;
}

export function registerVaultRoutes(app) {
  fs.mkdirSync(VAULT_DIR, { recursive: true });

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(VAULT_DIR, { recursive: true });
      cb(null, VAULT_DIR);
    },
    filename: (_req, file, cb) => cb(null, path.basename(file.originalname))
  });
  const upload = multer({ storage });

  app.get('/api/vault', async (_req, res) => {
    try {
      const vaultItems = await scanFolderForInstallers(VAULT_DIR, 'Vault', 1);
      const downloadsDir = path.join(os.homedir(), 'Downloads');
      const dlItems = fs.existsSync(downloadsDir)
        ? await scanFolderForInstallers(downloadsDir, 'Downloads', 2)
        : [];

      const items = [...vaultItems, ...dlItems].sort((a, b) => b.modifiedMs - a.modifiedMs);
      res.json({ vaultDir: VAULT_DIR, count: items.length, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/vault/upload', upload.array('files'), (req, res) => {
    const uploaded = (req.files || []).map((f) => ({ name: f.filename, path: f.path, size: f.size }));
    res.json({ status: 'ok', count: uploaded.length, files: uploaded });
  });
}
