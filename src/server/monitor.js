import os from 'node:os';
import si from 'systeminformation';
import { scanDrives } from './drives.js';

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

  return {
    stop: () => clearInterval(timer)
  };
}
