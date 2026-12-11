import os from 'node:os';
import { execFile } from 'node:child_process';
import si from 'systeminformation';
import { scanDrives } from './drives.js';
import { isLocalRequest } from './auth.js';

let staticInfo = null;

async function getStaticInfo() {
  if (staticInfo) return staticInfo;
  const [osInfo, cpu] = await Promise.all([si.osInfo(), si.cpu()]);
  staticInfo = {
    hostname: os.hostname(),
    osName: `${osInfo.distro || osInfo.platform} ${osInfo.release || ''}`.trim(),
    arch: os.arch(),
    cpuBrand: `${cpu.manufacturer} ${cpu.brand}`.trim(),
    cpuCores: cpu.cores || os.cpus().length
  };
  return staticInfo;
}

export async function getLiveSystemStats(includeDrives = false) {
  const [info, load, mem, battery] = await Promise.all([
    getStaticInfo(),
    si.currentLoad(),
    si.mem(),
    si.battery().catch(() => ({ hasBattery: false, percent: 100, isCharging: false }))
  ]);

  const ramUsed = mem.active || (mem.total - mem.available);
  const ramPercent = mem.total > 0 ? Math.round((ramUsed / mem.total) * 100) : 0;

  const payload = {
    ...info,
    uptimeSec: Math.floor(os.uptime()),
    cpuLoadPercent: Math.round(load.currentLoad || 0),
    ramTotal: mem.total,
    ramUsed,
    ramFree: mem.available,
    ramPercent,
    battery: {
      hasBattery: Boolean(battery.hasBattery),
      percent: Math.round(battery.percent ?? 100),
      isCharging: Boolean(battery.isCharging)
    }
  };

  if (includeDrives) {
    const driveData = await scanDrives();
    payload.drives = driveData.drives;
    payload.summary = driveData.summary;
  }

  return payload;
}

export function registerMonitorRoutes(app, { broadcast, getClientCount }) {
  const timer = setInterval(async () => {
    if (getClientCount() === 0) return;
    try {
      const data = await getLiveSystemStats(false);
      broadcast({ type: 'system', data });
    } catch {}
  }, 2500);

  app.get('/api/system', async (_req, res) => {
    try {
      const data = await getLiveSystemStats(true);
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // One-click Windows Firewall Allow popup (triggers standard Windows UAC Yes/No prompt; localhost only)
  app.post('/api/system/firewall', (req, res) => {
    if (!isLocalRequest(req)) {
      return res.status(403).json({ error: 'Only allowed from the host computer' });
    }
    if (process.platform !== 'win32') {
      return res.json({ status: 'ok', message: 'Not needed on this operating system' });
    }
    const cmd = 'Remove-NetFirewallRule -DisplayName "Global File Manager (Port 8080)" -ErrorAction SilentlyContinue; New-NetFirewallRule -DisplayName "Global File Manager (Port 8080)" -Direction Inbound -Protocol TCP -LocalPort 8080,18880 -Action Allow -Profile Private,Public -ErrorAction SilentlyContinue; Remove-NetFirewallRule -DisplayName "Global File Manager (mDNS)" -ErrorAction SilentlyContinue; New-NetFirewallRule -DisplayName "Global File Manager (mDNS)" -Direction Inbound -Protocol UDP -LocalPort 5353 -Action Allow -Profile Private,Public -ErrorAction SilentlyContinue';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-Command', `Start-Process powershell.exe -Verb RunAs -ArgumentList '-NoProfile','-Command','${cmd}'`],
      (err) => {
        if (err) return res.status(500).json({ error: 'Permission prompt was cancelled or failed' });
        res.json({ status: 'ok', message: 'Firewall permission granted for Wi-Fi!' });
      }
    );
  });

  // Open macOS Privacy & Security -> Local Network settings
  app.post('/api/system/local-network', (req, res) => {
    if (!isLocalRequest(req)) {
      return res.status(403).json({ error: 'Only allowed from the host computer' });
    }
    if (process.platform !== 'darwin') {
      return res.json({ status: 'ok', message: 'Not needed on this operating system' });
    }
    execFile('open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork'], (err) => {
      if (err) return res.status(500).json({ error: 'Could not open System Settings' });
      res.json({ status: 'ok', message: 'Opened Local Network settings — enable Global File Manager!' });
    });
  });

  return {
    stop: () => clearInterval(timer)
  };
}
