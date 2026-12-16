import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isProtectedPath, resolveSafePath } from './drives.js';
import { clearFolderSizeCache } from './files.js';
import { createSessionToken } from './auth.js';
import { getLanIp } from './network.js';

let electronNetFetch = null;
if (process.versions?.electron) {
  import('electron').then((m) => {
    if (m?.net?.fetch) electronNetFetch = m.net.fetch.bind(m.net);
  }).catch(() => {});
}

function peerFetch(url, options = {}) {
  // Use standard Node fetch when streaming duplex request bodies; otherwise prefer Electron native net.fetch
  if (options.duplex) return fetch(url, options);
  return (electronNetFetch || fetch)(url, options);
}

const DATA_DIR = process.env.GFM_DATA_DIR || path.join(os.homedir(), '.global-file-manager');
const PEERS_PATH = path.join(DATA_DIR, 'peers.json');

function loadPairedPeers() {
  try {
    if (fs.existsSync(PEERS_PATH)) {
      const list = JSON.parse(fs.readFileSync(PEERS_PATH, 'utf8'));
      if (Array.isArray(list)) return list;
    }
  } catch {}
  return [];
}

function savePairedPeers(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(PEERS_PATH, JSON.stringify(list, null, 2), 'utf8');
}

let pairedPeers = loadPairedPeers();

function peerIdFor(ip, port) {
  return `${ip.replace(/[^a-zA-Z0-9.-]/g, '_')}_${port}`;
}

function getPeerById(id) {
  return pairedPeers.find((p) => p.id === id) || null;
}

function joinRemotePath(remoteDir, name) {
  if (/^[a-z]:\\/i.test(remoteDir) || remoteDir.includes('\\')) {
    return remoteDir.endsWith('\\') ? `${remoteDir}${name}` : `${remoteDir}\\${name}`;
  }
  return remoteDir.endsWith('/') ? `${remoteDir}${name}` : `${remoteDir}/${name}`;
}

let transferState = {
  active: false,
  currentFile: '',
  filesDone: 0,
  bytesDone: 0,
  speedBps: 0,
  skipped: 0,
  error: null
};

export function registerPeerRoutes(app, { getMdnsPeers, scanSubnet, port: localPort = 8080, hostname: localHostname = os.hostname(), broadcastWs }) {
  // 1. List paired + auto-discovered peers (optionally running an active Wi-Fi subnet scan when ?scan=1)
  app.get('/api/peers', async (req, res) => {
    if (req.query.scan === '1' && typeof scanSubnet === 'function') {
      try { await scanSubnet(); } catch {}
    }

    const mdnsList = getMdnsPeers();
    let peersUpdated = false;

    for (const d of mdnsList) {
      const existing = pairedPeers.find(
        (p) => p.hostname && d.hostname && p.hostname.toLowerCase() === d.hostname.toLowerCase()
      );
      if (existing && d.ip && (existing.ip !== d.ip || existing.port !== d.port)) {
        existing.ip = d.ip;
        existing.port = d.port;
        existing.url = `http://${d.ip}:${d.port}`;
        peersUpdated = true;
      }
    }
    if (peersUpdated) savePairedPeers(pairedPeers);

    const map = new Map();
    const pairedHostnames = new Set();

    for (const p of pairedPeers) {
      if (p.hostname) pairedHostnames.add(p.hostname.toLowerCase());
      map.set(p.id, {
        id: p.id,
        hostname: p.hostname,
        ip: p.ip,
        port: p.port,
        platform: p.platform,
        url: p.url,
        paired: true
      });
    }

    for (const d of mdnsList) {
      if (d.hostname && pairedHostnames.has(d.hostname.toLowerCase())) continue;
      const id = peerIdFor(d.ip, d.port);
      if (!map.has(id)) {
        map.set(id, {
          id,
          hostname: d.hostname,
          ip: d.ip,
          port: d.port,
          platform: d.platform,
          url: d.url,
          paired: false
        });
      }
    }

    res.json({ peers: Array.from(map.values()) });
  });

  // 2. Pair with another Global File Manager machine via IP + Port + 4-digit PIN
  app.post('/api/peers/pair', async (req, res) => {
    try {
      const ip = String(req.body?.ip || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      const port = Number(req.body?.port) || 8080;
      const pin = String(req.body?.pin || '').trim();
      if (!ip) return res.status(400).json({ error: 'IP address is required' });

      const baseUrl = `http://${ip}:${port}`;
      const healthRes = await peerFetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(5000) });
      if (!healthRes.ok) {
        return res.status(502).json({ error: `Could not reach Global File Manager at ${baseUrl}` });
      }
      const health = await healthRes.json();

      const authRes = await peerFetch(`${baseUrl}/api/auth/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
        signal: AbortSignal.timeout(5000)
      });
      const authData = await authRes.json().catch(() => ({}));
      if (!authRes.ok) {
        return res.status(401).json({ error: authData.error || 'Incorrect PIN on remote machine' });
      }

      const id = peerIdFor(ip, port);
      const record = {
        id,
        hostname: health.hostname || ip,
        ip,
        port,
        platform: health.platform || 'unknown',
        url: baseUrl,
        token: authData.token
      };

      pairedPeers = pairedPeers.filter(
        (p) => p.id !== id && (!record.hostname || p.hostname?.toLowerCase() !== record.hostname.toLowerCase())
      );
      pairedPeers.push(record);
      savePairedPeers(pairedPeers);

      // Two-way automatic pairing: register this machine back on the remote peer
      try {
        const reverseToken = createSessionToken();
        const myIp = getLanIp();
        if (myIp && myIp !== '127.0.0.1') {
          await peerFetch(`${baseUrl}/api/peers/register-reverse`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-gfm-token': authData.token
            },
            body: JSON.stringify({
              hostname: localHostname,
              ip: myIp,
              port: localPort,
              platform: process.platform,
              token: reverseToken
            }),
            signal: AbortSignal.timeout(4000)
          }).catch(() => {});
        }
      } catch {}

      if (typeof broadcastWs === 'function') {
        try { broadcastWs({ type: 'peers-updated' }); } catch {}
      }

      res.json({
        status: 'ok',
        peer: { id: record.id, hostname: record.hostname, ip: record.ip, port: record.port, platform: record.platform, url: record.url, paired: true }
      });
    } catch (err) {
      const detail = err.cause?.code || err.cause?.message || err.message;
      const hint = (process.platform === 'darwin' && /EPERM|EACCES|EHOSTUNREACH|fetch failed/i.test(String(detail)))
        ? ' (Check macOS System Settings → Privacy & Security → Local Network)'
        : '';
      res.status(502).json({ error: `Connection failed: ${detail}${hint}` });
    }
  });

  // 2b. Accept automatic reverse-pairing from a peer that just authenticated with our PIN
  app.post('/api/peers/register-reverse', (req, res) => {
    const ip = String(req.body?.ip || '').trim();
    const port = Number(req.body?.port) || 8080;
    const hostname = String(req.body?.hostname || ip).trim();
    const platform = String(req.body?.platform || 'unknown').trim();
    const token = String(req.body?.token || '').trim();
    if (!ip || !token) return res.status(400).json({ error: 'Invalid reverse-pair payload' });

    const id = peerIdFor(ip, port);
    const record = { id, hostname, ip, port, platform, url: `http://${ip}:${port}`, token };
    pairedPeers = pairedPeers.filter(
      (p) => p.id !== id && (!hostname || p.hostname?.toLowerCase() !== hostname.toLowerCase())
    );
    pairedPeers.push(record);
    savePairedPeers(pairedPeers);
    if (typeof broadcastWs === 'function') {
      try { broadcastWs({ type: 'peers-updated' }); } catch {}
    }
    res.json({ status: 'ok', peer: { id, hostname, ip, port, platform, url: record.url, paired: true } });
  });

  // 3. Remove a paired peer
  app.delete('/api/peers/:id', (req, res) => {
    pairedPeers = pairedPeers.filter((p) => p.id !== req.params.id);
    savePairedPeers(pairedPeers);
    res.json({ status: 'ok' });
  });

  // 4. Transparent Peer Proxy (/api/peer-proxy/:id/api/...)
  app.all('/api/peer-proxy/:id/{*rest}', async (req, res) => {
    const peer = getPeerById(req.params.id);
    if (!peer) return res.status(404).json({ error: 'Peer machine not paired' });

    try {
      const subPath = req.originalUrl.replace(`/api/peer-proxy/${encodeURIComponent(req.params.id)}`, '');
      const targetUrl = `${peer.url}${subPath}`;
      const headers = { 'x-gfm-token': peer.token };
      if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
      if (req.headers['range']) headers['range'] = req.headers['range'];

      const fetchOpts = { method: req.method, headers, signal: AbortSignal.timeout(10 * 60_000) };
      if (!['GET', 'HEAD'].includes(req.method)) {
        if (req.headers['content-type']?.includes('application/json')) {
          fetchOpts.body = JSON.stringify(req.body || {});
        } else {
          fetchOpts.body = Readable.toWeb(req);
          fetchOpts.duplex = 'half';
        }
      }

      const upstream = await peerFetch(targetUrl, fetchOpts);
      res.status(upstream.status);
      upstream.headers.forEach((val, key) => {
        if (!['transfer-encoding', 'connection', 'content-encoding'].includes(key.toLowerCase())) {
          res.setHeader(key, val);
        }
      });

      if (upstream.body) {
        await pipeline(Readable.fromWeb(upstream.body), res);
      } else {
        res.end();
      }
    } catch (err) {
      if (!res.headersSent) {
        const detail = err.cause?.code || err.cause?.message || err.message;
        res.status(502).json({ error: `Peer unreachable: ${detail}` });
      }
    }
  });

  // 5. Direct Cross-Machine File & Folder Transfer (Local <-> Peer & Peer <-> Peer)
  app.get('/api/transfer/progress', (_req, res) => {
    res.json(transferState);
  });

  app.post('/api/transfer/peer', async (req, res) => {
    try {
      const { fromPeerId = 'local', toPeerId = 'local', sources = [], destinationDir, mode = 'copy' } = req.body || {};
      if (!Array.isArray(sources) || !sources.length) {
        return res.status(400).json({ error: 'No source files selected' });
      }
      if (fromPeerId === 'local' && toPeerId === 'local') {
        return res.status(400).json({ error: 'Use /api/copy for local-to-local transfers' });
      }

      const transferred = [];
      const skipped = [];
      const startedAt = Date.now();
      transferState = { active: true, currentFile: 'Preparing...', filesDone: 0, bytesDone: 0, speedBps: 0, skipped: 0, error: null };

      const updateProgress = (fileName, addedBytes = 0) => {
        transferState.currentFile = fileName;
        if (addedBytes > 0) transferState.bytesDone += addedBytes;
        const elapsed = Math.max(0.1, (Date.now() - startedAt) / 1000);
        transferState.speedBps = Math.round(transferState.bytesDone / elapsed);
      };

      // Helper: upload a local file or folder tree to a remote peer using zero-RAM disk Blobs
      async function uploadLocalItemToPeer(peer, localPath, remoteDir) {
        let st;
        try {
          st = await fsp.lstat(localPath);
          if (st.isSymbolicLink()) return;
        } catch {
          skipped.push(path.basename(localPath));
          transferState.skipped = skipped.length;
          return;
        }
        const name = path.basename(localPath);
        if (st.isDirectory()) {
          updateProgress(name);
          const folderRes = await peerFetch(`${peer.url}/api/folder`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-gfm-token': peer.token },
            body: JSON.stringify({ parentPath: remoteDir, name })
          });
          let subRemoteDir = joinRemotePath(remoteDir, name);
          if (folderRes.ok) {
            const folderData = await folderRes.json().catch(() => null);
            if (folderData?.path) subRemoteDir = folderData.path;
          } else {
            skipped.push(name);
            transferState.skipped = skipped.length;
            return;
          }

          const entries = await fsp.readdir(localPath);
          for (const entry of entries) {
            await uploadLocalItemToPeer(peer, path.join(localPath, entry), subRemoteDir);
          }
          transferred.push(name);
        } else {
          updateProgress(name);
          try {
            const blob = typeof fs.openAsBlob === 'function'
              ? await fs.openAsBlob(localPath)
              : new Blob([await fsp.readFile(localPath)]);
            const fd = new FormData();
            fd.append('files', blob, name);
            const upRes = await fetch(`${peer.url}/api/upload?path=${encodeURIComponent(remoteDir)}`, {
              method: 'POST',
              headers: { 'x-gfm-token': peer.token },
              body: fd
            });
            if (!upRes.ok) throw new Error(`Remote upload failed (${upRes.status})`);
            transferState.filesDone += 1;
            updateProgress(name, st.size);
            transferred.push(name);
          } catch {
            skipped.push(name);
            transferState.skipped = skipped.length;
          }
        }
      }

      // Helper: download a remote file or folder tree from a peer into a local directory with live chunk progress
      async function downloadPeerItemToLocal(peer, remotePath, localParentDir) {
        async function downloadFileDirect(rPath, parentDir, fileName) {
          updateProgress(fileName);
          try {
            const dlRes = await peerFetch(`${peer.url}/api/download?path=${encodeURIComponent(rPath)}`, {
              headers: { 'x-gfm-token': peer.token }
            });
            if (!dlRes.ok || !dlRes.body) {
              skipped.push(fileName);
              transferState.skipped = skipped.length;
              return false;
            }
            const outPath = path.join(parentDir, fileName);
            const meter = new Transform({
              transform(chunk, _enc, cb) {
                updateProgress(fileName, chunk.length);
                cb(null, chunk);
              }
            });
            await pipeline(Readable.fromWeb(dlRes.body), meter, fs.createWriteStream(outPath));
            transferState.filesDone += 1;
            transferred.push(fileName);
            return true;
          } catch {
            skipped.push(fileName);
            transferState.skipped = skipped.length;
            return false;
          }
        }

        async function downloadFolderFromPeer(rPath, parentDir, folderName) {
          updateProgress(folderName);
          const listRes = await peerFetch(`${peer.url}/api/files?path=${encodeURIComponent(rPath)}`, {
            headers: { 'x-gfm-token': peer.token }
          });
          if (!listRes.ok) return false;
          const listData = await listRes.json();
          const localSubDir = path.join(parentDir, folderName);
          await fsp.mkdir(localSubDir, { recursive: true });
          const children = listData.entries || listData.items || [];
          for (const item of children) {
            if (item.isDirectory || item.type === 'folder' || item.type === 'directory') {
              await downloadFolderFromPeer(item.path, localSubDir, item.name);
            } else {
              await downloadFileDirect(item.path, localSubDir, item.name);
            }
          }
          transferred.push(folderName);
          return true;
        }

        const itemName = remotePath.split(/[\\/]/).filter(Boolean).pop() || 'transferred_item';
        const isFolder = await downloadFolderFromPeer(remotePath, localParentDir, itemName);
        if (!isFolder) {
          await downloadFileDirect(remotePath, localParentDir, itemName);
        }
      }

      if (fromPeerId === 'local' && toPeerId !== 'local') {
        const peer = getPeerById(toPeerId);
        if (!peer) {
          transferState.active = false;
          return res.status(404).json({ error: 'Target peer not paired' });
        }
        for (const rawSrc of sources) {
          const src = resolveSafePath(rawSrc);
          await uploadLocalItemToPeer(peer, src, destinationDir);
        }
        if (mode === 'move' && skipped.length === 0) {
          for (const rawSrc of sources) {
            const src = resolveSafePath(rawSrc);
            if (!isProtectedPath(src)) await fsp.rm(src, { recursive: true, force: true });
          }
        }
      } else if (fromPeerId !== 'local' && toPeerId === 'local') {
        const peer = getPeerById(fromPeerId);
        if (!peer) {
          transferState.active = false;
          return res.status(404).json({ error: 'Source peer not paired' });
        }
        const destDir = resolveSafePath(destinationDir);
        for (const remoteSrc of sources) {
          await downloadPeerItemToLocal(peer, remoteSrc, destDir);
        }
        if (mode === 'move' && skipped.length === 0) {
          await peerFetch(`${peer.url}/api/files`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json', 'x-gfm-token': peer.token },
            body: JSON.stringify({ paths: sources })
          }).catch(() => {});
        }
      } else {
        // Peer A -> Peer B via temporary local staging folder
        const fromPeer = getPeerById(fromPeerId);
        const toPeer = getPeerById(toPeerId);
        if (!fromPeer || !toPeer) {
          transferState.active = false;
          return res.status(404).json({ error: 'Both source and target peers must be paired' });
        }
        const stageDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'gfm-relay-'));
        try {
          for (const remoteSrc of sources) {
            await downloadPeerItemToLocal(fromPeer, remoteSrc, stageDir);
          }
          const stagedItems = await fsp.readdir(stageDir);
          for (const item of stagedItems) {
            await uploadLocalItemToPeer(toPeer, path.join(stageDir, item), destinationDir);
          }
          if (mode === 'move' && skipped.length === 0) {
            await peerFetch(`${fromPeer.url}/api/files`, {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json', 'x-gfm-token': fromPeer.token },
              body: JSON.stringify({ paths: sources })
            }).catch(() => {});
          }
        } finally {
          await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
        }
      }

      transferState.active = false;
      clearFolderSizeCache();
      res.json({ status: 'ok', count: transferred.length, skipped: skipped.length, bytes: transferState.bytesDone, transferred });
    } catch (err) {
      transferState.active = false;
      transferState.error = err.message;
      res.status(500).json({ error: err.message });
    }
  });
}
