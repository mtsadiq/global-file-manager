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
        // Deprioritize virtual adapters (WSL, Hyper-V, VirtualBox, Docker) and link-local (169.254.x.x)
        const lower = name.toLowerCase();
        const isVirtual = /vethernet|wsl|docker|virtual|vmware|loopback|tailscale|utun|awdl|llw/.test(lower);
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
 * Advertises this machine via mDNS and discovers peer Global File Manager hosts on the LAN.
 */
export function startMdns({ port, hostname }) {
  const bonjour = new Bonjour();
  const discoveredPeers = new Map();
  const instanceName = `Global File Manager (${hostname})`;

  const lanIp = getLanIp();
  const safeHost = hostname.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'machine';

  let service = null;
  try {
    service = bonjour.publish({
      name: instanceName,
      type: 'globalfm',
      port,
      host: `globalfm-${safeHost}.local`,
      txt: {
        hostname,
        ip: lanIp,
        platform: process.platform,
        version: '1.0.11'
      }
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

  return {
    getPeers: () => Array.from(discoveredPeers.values()),
    stop: () => {
      try { browser?.stop(); } catch {}
      try { service?.stop?.(); } catch {}
      try { bonjour.destroy(); } catch {}
    }
  };
}
