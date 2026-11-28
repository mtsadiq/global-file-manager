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
        // Deprioritize virtual adapters (WSL, Hyper-V, VirtualBox, Docker)
        const lower = name.toLowerCase();
        const isVirtual = /vethernet|wsl|docker|virtual|vmware|loopback|tailscale/.test(lower);
        candidates.push({ address: addr.address, isVirtual, name });
      }
    }
  }

  candidates.sort((a, b) => Number(a.isVirtual) - Number(b.isVirtual));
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

  let service = null;
  try {
    service = bonjour.publish({
      name: instanceName,
      type: 'globalfm',
      port,
      host: 'globalfm.local',
      txt: {
        hostname,
        platform: process.platform,
        version: '0.1.0'
      }
    });
  } catch (err) {
    console.warn('[mDNS] Could not publish service:', err.message);
  }

  const browser = bonjour.find({ type: 'globalfm' }, (found) => {
    const peerHost = found.txt?.hostname || found.name;
    if (peerHost === hostname) return; // Ignore self
    const ip = found.addresses?.find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)) || found.host;
    discoveredPeers.set(peerHost, {
      name: found.name,
      hostname: peerHost,
      ip,
      port: found.port,
      platform: found.txt?.platform || 'unknown',
      url: `http://${ip}:${found.port}`
    });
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
