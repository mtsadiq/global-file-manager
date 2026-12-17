import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { getLanIp, generateQrDataUrl, startMdns } from './network.js';
import { scanDrives } from './drives.js';
import { registerFileRoutes } from './files.js';
import { registerMediaRoutes } from './media.js';
import { registerDuplicateRoutes } from './duplicates.js';
import { registerVaultRoutes } from './vault.js';
import { registerClipboardRoutes } from './clipboard.js';
import { registerMonitorRoutes } from './monitor.js';
import { registerPeerRoutes } from './peers.js';
import { registerFtpRoutes } from './ftp.js';
import { registerUpdateRoutes } from './updater.js';
import { registerWorkspaceRoutes } from './workspace.js';
import { setTransferBroadcast, getTransferProgress, clearRemoteTransferTimer } from './transferState.js';
import { requireAuth, registerAuthRoutes, getAuthSummary, isAuthenticated } from './auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '../public');

async function isPortOccupiedByForeignProcess(port) {
  for (const host of ['127.0.0.1', 'localhost']) {
    try {
      const res = await fetch(`http://${host}:${port}/api/health`, {
        signal: AbortSignal.timeout(450)
      });
      // Any HTTP response (even 404 from Python http.server!) means another server owns this port
      const data = await res.json().catch(() => null);
      if (data?.app !== 'Global File Manager') return true;
      return true;
    } catch {
      // Connection refused = port is free on this loopback family
    }
  }
  return false;
}

/**
 * Starts the Global File Manager HTTP, WebSocket, and mDNS server.
 * Can be run standalone via `node src/server/index.js` or embedded inside Electron.
 */
export async function startServer(requestedPort = Number(process.env.PORT) || 8080, opts = {}) {
  let port = requestedPort;
  if (!process.env.PORT && await isPortOccupiedByForeignProcess(port)) {
    console.warn(`[Server] Port ${port} is already in use by another application; switching to dedicated port 18880.`);
    port = 18880;
  }

  const hostname = os.hostname();
  const app = express();
  app.use(express.json());
  app.use(requireAuth);
  app.use(express.static(PUBLIC_DIR));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/live' });
  let mdns = startMdns({ port, hostname, version: '1.1.5' });
  let lastLanIp = getLanIp();

  function getServerInfo() {
    const lanIp = getLanIp();
    return {
      status: 'ok',
      app: 'Global File Manager',
      version: '1.1.5',
      hostname,
      platform: process.platform,
      lanIp,
      port,
      url: `http://${lanIp}:${port}`,
      mdnsUrl: `http://globalfm.local:${port}`,
      peers: mdns.getPeers()
    };
  }

  function broadcastWs(payload) {
    const msg = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === 1) client.send(msg);
    }
  }

  setTransferBroadcast((snap) => {
    broadcastWs({ type: 'transfer-progress', data: snap });
  });

  app.get('/api/health', (_req, res) => res.json(getServerInfo()));
  registerAuthRoutes(app);

  app.get('/api/drives', async (_req, res) => {
    try {
      res.json(await scanDrives());
    } catch (err) {
      res.status(500).json({ error: 'Failed to scan drives', details: err.message });
    }
  });

  registerFileRoutes(app);
  registerMediaRoutes(app);
  registerDuplicateRoutes(app);
  registerVaultRoutes(app);
  const clipWatcher = registerClipboardRoutes(app, {
    broadcast: broadcastWs,
    getClientCount: () => wss.clients.size
  });
  const monitorWatcher = registerMonitorRoutes(app, {
    broadcast: broadcastWs,
    getClientCount: () => wss.clients.size
  });
  registerPeerRoutes(app, {
    getMdnsPeers: () => mdns.getPeers(),
    scanSubnet: () => mdns.scanSubnet(),
    port,
    hostname,
    broadcastWs
  });
  registerFtpRoutes(app);
  registerUpdateRoutes(app);
  registerWorkspaceRoutes(app);

  app.get('/api/qr', async (_req, res) => {
    try {
      const info = getServerInfo();
      const qrDataUrl = await generateQrDataUrl(info.url);
      res.json({ url: info.url, mdnsUrl: info.mdnsUrl, qrDataUrl });
    } catch (err) {
      res.status(500).json({ error: 'Failed to generate QR code', details: err.message });
    }
  });

  wss.on('connection', (ws, req) => {
    if (!isAuthenticated(req)) {
      ws.close(1008, 'PIN authentication required');
      return;
    }
    ws.send(JSON.stringify({ type: 'welcome', data: getServerInfo() }));
    const activeTransfer = getTransferProgress();
    if (activeTransfer?.active) {
      ws.send(JSON.stringify({ type: 'transfer-progress', data: activeTransfer }));
    }
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
      } catch {}
    });
  });

  // Watch for Wi-Fi / network IP changes every 3 seconds and auto-refresh mDNS + clients
  const networkWatcher = setInterval(() => {
    const newIp = getLanIp();
    if (newIp !== lastLanIp) {
      const oldIp = lastLanIp;
      lastLanIp = newIp;
      console.log(`[Network] LAN IP changed: ${oldIp} -> ${newIp}. Refreshing mDNS...`);
      try { mdns.stop(); } catch {}
      mdns = startMdns({ port, hostname, version: '1.1.5' });
      const info = getServerInfo();
      broadcastWs({ type: 'network', data: info });
      if (typeof opts.onNetworkChange === 'function') {
        try { opts.onNetworkChange(info); } catch {}
      }
    }
  }, 3000);

  function stop() {
    clearInterval(networkWatcher);
    clearRemoteTransferTimer();
    clipWatcher.stop();
    monitorWatcher.stop();
    mdns.stop();
    wss.close();
    server.close();
  }

  return new Promise((resolve, reject) => {
    const tryListen = (candidatePort) => {
      port = candidatePort;
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && candidatePort === 8080 && !process.env.PORT) {
          console.warn('[Server] Port 8080 EADDRINUSE; falling back to 18880.');
          try { mdns.stop(); } catch {}
          mdns = startMdns({ port: 18880, hostname, version: '1.1.5' });
          tryListen(18880);
        } else {
          reject(err);
        }
      });
      server.listen({ port: candidatePort, host: '0.0.0.0', exclusive: true }, () => {
        const info = getServerInfo();
        const auth = getAuthSummary();
        console.log('\n================================================');
        console.log(`  Global File Manager v${info.version} is LIVE!`);
        console.log(`  Local:   http://127.0.0.1:${port}`);
        console.log(`  LAN:     ${info.url}`);
        console.log(`  mDNS:    ${info.mdnsUrl}`);
        console.log(`  PIN:     ${auth.pinEnabled ? auth.pin + ' (ON)' : 'DISABLED'}`);
        console.log('================================================\n');
        resolve({ info, getServerInfo, getAuthSummary, stop });
      });
    };
    tryListen(port);
  });
}

// Run directly when invoked via `node src/server/index.js`
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === __filename.toLowerCase();
if (isDirectRun) {
  startServer().then((instance) => {
    const shutdown = () => {
      console.log('\nShutting down Global File Manager...');
      instance.stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}
