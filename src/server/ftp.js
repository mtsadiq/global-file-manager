import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client as FtpClient } from 'basic-ftp';
import SftpClient from 'ssh2-sftp-client';
import { resolveSafePath } from './drives.js';

const DATA_DIR = process.env.GFM_DATA_DIR || path.join(os.homedir(), '.global-file-manager');
const FTP_CONFIG_PATH = path.join(DATA_DIR, 'ftp.json');

function loadConnections() {
  try {
    if (fs.existsSync(FTP_CONFIG_PATH)) {
      const list = JSON.parse(fs.readFileSync(FTP_CONFIG_PATH, 'utf8'));
      if (Array.isArray(list)) return list;
    }
  } catch {}
  return [];
}

function saveConnections(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FTP_CONFIG_PATH, JSON.stringify(list, null, 2), 'utf8');
}

let connections = loadConnections();

function getConn(id) {
  return connections.find((c) => c.id === id) || null;
}

function sanitizeConn(c) {
  return { id: c.id, name: c.name, protocol: c.protocol, host: c.host, port: c.port, username: c.username };
}

function posixParent(p) {
  const norm = path.posix.normalize(p || '/');
  if (norm === '/' || norm === '.') return null;
  const dir = path.posix.dirname(norm);
  return dir === norm ? null : dir;
}

async function withClient(conn, fn) {
  if (conn.protocol === 'sftp') {
    const sftp = new SftpClient();
    try {
      await sftp.connect({
        host: conn.host,
        port: conn.port || 22,
        username: conn.username,
        password: conn.password,
        readyTimeout: 10_000
      });
      return await fn({ type: 'sftp', client: sftp });
    } finally {
      try { await sftp.end(); } catch {}
    }
  } else {
    const ftp = new FtpClient(10_000);
    try {
      await ftp.access({
        host: conn.host,
        port: conn.port || 21,
        user: conn.username,
        password: conn.password,
        secure: conn.protocol === 'ftps'
      });
      return await fn({ type: 'ftp', client: ftp });
    } finally {
      try { ftp.close(); } catch {}
    }
  }
}

export function registerFtpRoutes(app) {
  app.get('/api/ftp/connections', (_req, res) => {
    res.json({ connections: connections.map(sanitizeConn) });
  });

  app.post('/api/ftp/connect', async (req, res) => {
    try {
      const protocol = ['ftp', 'ftps', 'sftp'].includes(req.body?.protocol) ? req.body.protocol : 'sftp';
      const host = String(req.body?.host || '').trim();
      const port = Number(req.body?.port) || (protocol === 'sftp' ? 22 : 21);
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      const name = String(req.body?.name || `${protocol.toUpperCase()} • ${host}`).trim();
      if (!host) return res.status(400).json({ error: 'Host is required' });

      const id = `ftp_${protocol}_${host.replace(/[^a-zA-Z0-9.-]/g, '_')}_${port}`;
      const record = { id, name, protocol, host, port, username, password };

      // Verify connection works before saving
      await withClient(record, async ({ type, client }) => {
        if (type === 'sftp') await client.cwd();
        else await client.pwd();
      });

      connections = connections.filter((c) => c.id !== id);
      connections.push(record);
      saveConnections(connections);
      res.json({ status: 'ok', connection: sanitizeConn(record) });
    } catch (err) {
      res.status(502).json({ error: `FTP/SFTP connection failed: ${err.message}` });
    }
  });

  app.delete('/api/ftp/connections/:id', (req, res) => {
    connections = connections.filter((c) => c.id !== req.params.id);
    saveConnections(connections);
    res.json({ status: 'ok' });
  });

  // List remote FTP/SFTP directory
  app.get('/api/ftp/:id/files', async (req, res) => {
    const conn = getConn(req.params.id);
    if (!conn) return res.status(404).json({ error: 'FTP/SFTP server not found' });
    const remotePath = path.posix.normalize(String(req.query.path || '/'));

    try {
      const entries = await withClient(conn, async ({ type, client }) => {
        if (type === 'sftp') {
          const list = await client.list(remotePath);
          return list.map((it) => ({
            name: it.name,
            path: path.posix.join(remotePath, it.name),
            isDirectory: it.type === 'd',
            size: it.size || 0,
            modifiedMs: it.modifyTime || 0,
            ext: it.type === 'd' ? '' : path.posix.extname(it.name).toLowerCase(),
            isProtected: false
          }));
        } else {
          const list = await client.list(remotePath);
          return list.map((it) => ({
            name: it.name,
            path: path.posix.join(remotePath, it.name),
            isDirectory: it.isDirectory,
            size: it.size || 0,
            modifiedMs: it.modifiedAt ? new Date(it.modifiedAt).getTime() : 0,
            ext: it.isDirectory ? '' : path.posix.extname(it.name).toLowerCase(),
            isProtected: false
          }));
        }
      });

      entries.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      });

      res.json({ path: remotePath, parent: posixParent(remotePath), count: entries.length, entries });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  // Create remote folder
  app.post('/api/ftp/:id/folder', async (req, res) => {
    const conn = getConn(req.params.id);
    if (!conn) return res.status(404).json({ error: 'FTP/SFTP server not found' });
    try {
      const parentPath = String(req.body?.parentPath || '/');
      const name = String(req.body?.name || '').trim();
      const target = path.posix.join(parentPath, name);
      await withClient(conn, async ({ type, client }) => {
        if (type === 'sftp') await client.mkdir(target, true);
        else await client.ensureDir(target);
      });
      res.json({ status: 'ok', path: target });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  // Delete remote files/folders
  app.delete('/api/ftp/:id/files', async (req, res) => {
    const conn = getConn(req.params.id);
    if (!conn) return res.status(404).json({ error: 'FTP/SFTP server not found' });
    try {
      const paths = Array.isArray(req.body?.paths) ? req.body.paths : [];
      await withClient(conn, async ({ type, client }) => {
        for (const p of paths) {
          if (type === 'sftp') {
            const st = await client.stat(p);
            if (st.isDirectory) await client.rmdir(p, true);
            else await client.delete(p);
          } else {
            try { await client.remove(p); } catch { await client.removeDir(p); }
          }
        }
      });
      res.json({ status: 'ok', deleted: paths });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  // Transfer Local PC -> FTP/SFTP
  app.post('/api/ftp/:id/upload-from-local', async (req, res) => {
    const conn = getConn(req.params.id);
    if (!conn) return res.status(404).json({ error: 'FTP/SFTP server not found' });
    try {
      const { sources = [], destinationDir = '/' } = req.body || {};
      const uploaded = [];
      await withClient(conn, async ({ type, client }) => {
        for (const rawSrc of sources) {
          const localPath = resolveSafePath(rawSrc);
          const remoteTarget = path.posix.join(destinationDir, path.basename(localPath));
          if (type === 'sftp') await client.fastPut(localPath, remoteTarget);
          else await client.uploadFrom(localPath, remoteTarget);
          uploaded.push(path.basename(localPath));
        }
      });
      res.json({ status: 'ok', uploaded });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  // Transfer FTP/SFTP -> Local PC
  app.post('/api/ftp/:id/download-to-local', async (req, res) => {
    const conn = getConn(req.params.id);
    if (!conn) return res.status(404).json({ error: 'FTP/SFTP server not found' });
    try {
      const { sources = [], destinationDir } = req.body || {};
      const localDir = resolveSafePath(destinationDir);
      const downloaded = [];
      await withClient(conn, async ({ type, client }) => {
        for (const remoteSrc of sources) {
          const outPath = path.join(localDir, path.posix.basename(remoteSrc));
          if (type === 'sftp') await client.fastGet(remoteSrc, outPath);
          else await client.downloadTo(outPath, remoteSrc);
          downloaded.push(path.posix.basename(remoteSrc));
        }
      });
      res.json({ status: 'ok', downloaded });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });
}
