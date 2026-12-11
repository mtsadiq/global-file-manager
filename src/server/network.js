import os from 'node:os';
import { Bonjour } from 'bonjour-service';
import QRCode from 'qrcode';

/**
 * Finds the best non-internal IPv4 address on the local Wi-Fi / Ethernet network.
 */
export function getLanIp() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        // Deprioritize virtual adapters (Windows WSL/Hyper-V, macOS utun/awdl, Linux docker/veth/virbr/wg) and link-local (169.254.x.x)
        const lower = name.toLowerCase();
        const isVirtual = /^(br-|virbr|veth|tun|tap|wg\d)|vethernet|wsl|docker|virtual|vmware|loopback|tailscale|utun|awdl|llw/.test(lower);
        const isLinkLocal = addr.address.startsWith('169.254.');
        candidates.push({ address: addr.address, isVirtual, isLinkLocal, name });
      }
    }
  }

  candidates.sort((a, b) => (Number(a.isLinkLocal) - Number(b.isLinkLocal)) || (Number(a.isVirtual) - Number(b.isVirtual)));
  return candidates[0]?.address || '127.0.0.1';
}

/**
 * Generates a PNG Data URL QR code for quick phone/tablet connection.
 */
export async function generateQrDataUrl(url) {
  return QRCode.toDataURL(url, {
    width: 220,
    margin: 2,
    color: {
      dark: '#4fc3f7',
      light: '#16213e'
    }
  });
}

/**
 * Advertises this machine via mDNS AND performs fast unicast /24 subnet discovery
 * so Windows, macOS, and Linux peers find each other even on routers that block multicast mDNS.
 */
export function startMdns({ port, hostname, version = '1.1.1' }) {
  const lanIp = getLanIp();
  // Bind 0.0.0.0:5353 with reuseAddr (never pass a specific IP interface, which causes EADDRINUSE on macOS alongside mDNSResponder)
  const bonjour = new Bonjour({ reuseAddr: true }, (err) => {
    console.warn('[mDNS] UDP socket notice:', err?.message || err);
  });
  const discoveredPeers = new Map();
  const instanceName = `Global File Manager (${hostname})`;
  const safeHost = hostname.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'machine';

  let stopped = false;
  let activeScanPromise = null;

  let service = null;
  try {
    const suffix = port === 8080 ? '' : ` :${port}`;
    service = bonjour.publish({
      name: `${instanceName}${suffix}`,
      type: 'globalfm',
      port,
      host: `globalfm-${safeHost}.local`,
      probe: false,
      txt: {
        hostname,
        ip: lanIp,
        platform: process.platform,
        version
      }
    });
    service?.on?.('error', (err) => {
      console.warn('[mDNS] Service error:', err.message);
    });
  } catch (err) {
    console.warn('[mDNS] Could not publish service:', err.message);
  }

  const isValidLanIpv4 = (val) =>
    typeof val === 'string' &&
    /^\d+\.\d+\.\d+\.\d+$/.test(val) &&
    !val.startsWith('127.') &&
    !val.startsWith('169.254.');

  const browser = bonjour.find({ type: 'globalfm' }, (found) => {
    const peerHost = found.txt?.hostname || found.name;
    if (peerHost === hostname) return; // Ignore self
    const ip =
      (isValidLanIpv4(found.txt?.ip) ? found.txt.ip : null) ||
      found.addresses?.find((a) => isValidLanIpv4(a)) ||
      (isValidLanIpv4(found.referer?.address) ? found.referer.address : null) ||
      found.host;
    if (ip === lanIp) return;
    discoveredPeers.set(peerHost, {
      name: found.name,
      hostname: peerHost,
      ip,
      port: found.port,
      platform: found.txt?.platform || 'unknown',
      url: `http://${ip}:${found.port}`
    });
  });

  browser.on('down', (gone) => {
    const peerHost = gone.txt?.hostname || gone.name;
    discoveredPeers.delete(peerHost);
  });

  /**
   * Fast unicast /24 HTTP probe fallback for routers that isolate/drop multicast mDNS.
   */
  async function scanSubnet() {
    if (stopped) return Array.from(discoveredPeers.values());
    if (activeScanPromise) return activeScanPromise;

    activeScanPromise = (async () => {
      try {
        const currentIp = getLanIp();
        if (!isValidLanIpv4(currentIp)) return Array.from(discoveredPeers.values());
        const parts = currentIp.split('.');
        const selfHostOctet = Number(parts[3]);
        const prefix = `${parts[0]}.${parts[1]}.${parts[2]}.`;

        const targets = [];
        for (let i = 1; i <= 254; i++) {
          if (i !== selfHostOctet) targets.push(`${prefix}${i}`);
        }

        const candidatePorts = port === 8080 ? [8080, 18880] : [port, 8080, 18880];
        const uniquePorts = Array.from(new Set(candidatePorts));
        const BATCH_SIZE = 32;
        for (let idx = 0; idx < targets.length; idx += BATCH_SIZE) {
          if (stopped) break;
          const batch = targets.slice(idx, idx + BATCH_SIZE);
          await Promise.all(
            batch.flatMap((ip) =>
              uniquePorts.map(async (pPort) => {
                try {
                  const res = await fetch(`http://${ip}:${pPort}/api/health`, {
                    signal: AbortSignal.timeout(750)
                  });
                  if (!res.ok) return;
                  const data = await res.json();
                  if (data?.app === 'Global File Manager' && data.hostname && data.hostname !== hostname) {
                    const actualPort = Number(data.port) || pPort;
                    discoveredPeers.set(data.hostname, {
                      name: `Global File Manager (${data.hostname})`,
                      hostname: data.hostname,
                      ip,
                      port: actualPort,
                      platform: data.platform || 'unknown',
                      url: `http://${ip}:${actualPort}`
                    });
                  }
                } catch {
                  // Host offline or not running Global File Manager
                }
              })
            )
          );
        }
      } catch {}
      activeScanPromise = null;
      return Array.from(discoveredPeers.values());
    })();

    return activeScanPromise;
  }

  // Trigger an automatic background Wi-Fi scan 2s after startup
  const initialScanTimer = setTimeout(() => {
    scanSubnet().catch(() => {});
  }, 2000);

  return {
    getPeers: () => Array.from(discoveredPeers.values()),
    scanSubnet,
    stop: () => {
      stopped = true;
      clearTimeout(initialScanTimer);
      try { browser?.stop(); } catch {}
      try { service?.stop?.(); } catch {}
      try { bonjour.destroy(); } catch {}
    }
  };
}
