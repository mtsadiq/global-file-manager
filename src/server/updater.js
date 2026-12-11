import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { isLocalRequest } from './auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PKG_PATH = path.resolve(__dirname, '../../package.json');
const REPO_SLUG = 'mtsadiq/global-file-manager';

function getCurrentVersion() {
  try {
    return JSON.parse(fs.readFileSync(PKG_PATH, 'utf8')).version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function compareSemver(a, b) {
  const pa = String(a).replace(/^v/i, '').split('.').map(Number);
  const pb = String(b).replace(/^v/i, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function pickAssetForPlatform(assets = []) {
  const plat = process.platform;
  const arch = process.arch;

  if (plat === 'win32') {
    return assets.find((a) => a.name.toLowerCase().endsWith('.exe'));
  }
  if (plat === 'darwin') {
    if (arch === 'arm64') {
      return assets.find((a) => /arm64\.dmg$/i.test(a.name));
    }
    return assets.find((a) => /\.dmg$/i.test(a.name) && !/arm64/i.test(a.name));
  }
  return assets.find((a) => /\.appimage$/i.test(a.name)) || assets.find((a) => /\.deb$/i.test(a.name));
}

export async function checkForUpdate() {
  const currentVersion = getCurrentVersion();
  const res = await fetch(`https://api.github.com/repos/${REPO_SLUG}/releases/latest`, {
    headers: { 'User-Agent': 'Global-File-Manager' },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error(`GitHub check failed (${res.status})`);
  const release = await res.json();
  const latestVersion = String(release.tag_name || '').replace(/^v/i, '');
  const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
  const asset = pickAssetForPlatform(release.assets || []);

  return {
    currentVersion,
    latestVersion,
    updateAvailable,
    releaseUrl: release.html_url,
    notes: release.body || '',
    asset: asset ? { name: asset.name, size: asset.size, downloadUrl: asset.browser_download_url } : null
  };
}

let downloadState = { active: false, downloaded: 0, total: 0, percent: 0, speedBps: 0 };

export function registerUpdateRoutes(app) {
  app.get('/api/update/check', async (_req, res) => {
    try {
      const info = await checkForUpdate();
      res.json(info);
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  app.get('/api/update/progress', (_req, res) => {
    res.json(downloadState);
  });

  app.post('/api/update/install', async (req, res) => {
    if (!isLocalRequest(req)) {
      return res.status(403).json({ error: 'Updates can only be installed from the host computer' });
    }
    try {
      const info = await checkForUpdate();
      if (!info.asset?.downloadUrl) {
        return res.status(404).json({ error: 'No matching installer found for this OS' });
      }

      const targetDir = process.platform === 'linux' ? path.join(os.homedir(), 'Downloads') : os.tmpdir();
      const outPath = path.join(targetDir, info.asset.name);

      const dl = await fetch(info.asset.downloadUrl, {
        headers: { 'User-Agent': 'Global-File-Manager' },
        redirect: 'follow'
      });
      if (!dl.ok || !dl.body) throw new Error(`Download failed (${dl.status})`);

      const total = Number(dl.headers.get('content-length')) || info.asset.size || 0;
      const startedAt = Date.now();
      let downloaded = 0;
      downloadState = { active: true, downloaded: 0, total, percent: 0, speedBps: 0 };

      const outStream = fs.createWriteStream(outPath);
      const reader = dl.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          downloaded += value.byteLength;
          const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
          downloadState = {
            active: true,
            downloaded,
            total,
            percent: total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0,
            speedBps: Math.round(downloaded / elapsedSec)
          };
          if (!outStream.write(Buffer.from(value))) {
            await new Promise((resolve) => outStream.once('drain', resolve));
          }
        }
        await new Promise((resolve, reject) => {
          outStream.on('finish', resolve);
          outStream.on('error', reject);
          outStream.end();
        });
      } catch (dlErr) {
        outStream.destroy();
        downloadState.active = false;
        throw dlErr;
      }
      downloadState = { active: false, downloaded, total: total || downloaded, percent: 100, speedBps: downloadState.speedBps };

      if (process.platform === 'win32') {
        // Launch NSIS installer detached and quit current app so it replaces cleanly & reopens
        spawn(outPath, [], { detached: true, stdio: 'ignore' }).unref();
        res.json({ status: 'ok', message: 'Installer launched! Updating Global File Manager...', file: outPath });
        setTimeout(() => process.exit(0), 1200);
      } else if (process.platform === 'darwin') {
        const mountPoint = path.join(os.tmpdir(), `gfm_update_${Date.now()}`);
        const script = [
          `sleep 2`,
          `hdiutil attach "${outPath}" -mountpoint "${mountPoint}" -nobrowse -quiet`,
          `if [ -d "${mountPoint}/Global File Manager.app" ]; then`,
          `  rm -rf "/Applications/Global File Manager.app"`,
          `  ditto "${mountPoint}/Global File Manager.app" "/Applications/Global File Manager.app"`,
          `  xattr -cr "/Applications/Global File Manager.app" || true`,
          `  hdiutil detach "${mountPoint}" -quiet || true`,
          `  sleep 1`,
          `  open -n "/Applications/Global File Manager.app"`,
          `else`,
          `  hdiutil detach "${mountPoint}" -quiet || true`,
          `  open "${outPath}"`,
          `fi`
        ].join('\n');
        spawn('sh', ['-c', script], { detached: true, stdio: 'ignore' }).unref();
        res.json({ status: 'ok', message: 'Installing update to Applications & restarting...', file: outPath });
        setTimeout(() => process.exit(0), 1000);
      } else {
        try { fs.chmodSync(outPath, 0o755); } catch {}
        spawn(outPath, [], { detached: true, stdio: 'ignore' }).unref();
        res.json({ status: 'ok', message: `Downloaded and launched ${info.asset.name}!`, file: outPath });
        setTimeout(() => process.exit(0), 1200);
      }
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}
