import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import si from 'systeminformation';

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

const WINDOWS_HIDDEN_NAMES = new Set([
  '$recycle.bin',
  'system volume information',
  'pagefile.sys',
  'hiberfil.sys',
  'swapfile.sys',
  'dumpstack.log.tmp',
  'recovery',
  'bootmgr',
  'bootnxt'
]);

const WINDOWS_PROTECTED_PREFIXES = [
  'c:\\windows',
  'c:\\program files\\windowsapps',
  'c:\\programdata\\microsoft\\windows'
];

const UNIX_PROTECTED_PREFIXES = [
  '/system',
  '/private',
  '/usr',
  '/bin',
  '/sbin',
  '/proc',
  '/sys',
  '/dev',
  '/boot'
];

const UNIX_HIDDEN_NAMES = new Set([
  '.trashes',
  '.spotlight-v100',
  '.fseventsd',
  '.documentrevisions-v100',
  '.temporaryitems'
]);

/**
 * Returns true if a file/folder name should be hidden from normal directory listings.
 */
export function isHiddenSystemEntry(name) {
  const lower = name.toLowerCase();
  if (IS_WIN) return WINDOWS_HIDDEN_NAMES.has(lower);
  return UNIX_HIDDEN_NAMES.has(lower);
}

/**
 * Returns true if a path is a critical OS folder that must NEVER be deleted or renamed.
 */
export function isProtectedPath(targetPath) {
  const normalized = path.resolve(targetPath);
  const lower = normalized.toLowerCase();

  if (IS_WIN) {
    // Protect drive roots themselves (e.g. C:\, D:\)
    if (/^[a-z]:\\?$/i.test(lower)) return true;
    if (WINDOWS_PROTECTED_PREFIXES.some((p) => lower === p || lower.startsWith(p + '\\'))) {
      return true;
    }
    const base = path.basename(lower);
    return WINDOWS_HIDDEN_NAMES.has(base);
  }

  if (lower === '/' || lower === '/volumes') return true;
  if (UNIX_PROTECTED_PREFIXES.some((p) => lower === p || lower.startsWith(p + '/'))) {
    return true;
  }
  return false;
}

/**
 * Normalizes and resolves a user-supplied path safely.
 */
export function resolveSafePath(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') {
    throw new Error('Path is required');
  }
  const cleaned = inputPath.trim();
  if (IS_WIN && /^[a-z]:$/i.test(cleaned)) {
    return `${cleaned.toUpperCase()}\\`;
  }
  return path.resolve(cleaned);
}

/**
 * Scans all mounted drives/volumes and computes aggregate storage balance.
 */
export async function scanDrives() {
  const rawSizes = await si.fsSize();
  const seenMounts = new Set();
  const drives = [];

  for (const item of rawSizes) {
    if (!item.mount || item.size <= 0) continue;

    // Skip macOS/Linux virtual system mounts
    if (!IS_WIN) {
      if (
        item.mount.startsWith('/System/Volumes/') &&
        item.mount !== '/System/Volumes/Data'
      ) {
        continue;
      }
      if (
        item.mount.startsWith('/snap/') ||
        item.mount.startsWith('/run/') ||
        item.mount.startsWith('/dev') ||
        item.mount.startsWith('/proc') ||
        item.mount.startsWith('/sys') ||
        item.mount.startsWith('/boot/efi')
      ) {
        continue;
      }
    }

    const mountPath = IS_WIN
      ? (item.mount.endsWith('\\') ? item.mount : `${item.mount}\\`)
      : item.mount;

    const mountKey = mountPath.toLowerCase();
    if (seenMounts.has(mountKey)) continue;
    seenMounts.add(mountKey);

    const totalBytes = Number(item.size) || 0;
    const usedBytes = Number(item.used) || 0;
    const freeBytes = Math.max(0, Number(item.available ?? (totalBytes - usedBytes)));
    const usePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;

    let displayName = mountPath;
    if (IS_WIN) {
      displayName = `Drive (${mountPath.replace('\\', '')})`;
    } else if (IS_MAC && mountPath === '/') {
      displayName = 'Macintosh HD';
    } else if (!IS_WIN && mountPath === '/') {
      displayName = 'Linux Root (/)';
    } else if (mountPath.startsWith('/Volumes/') || mountPath.startsWith('/media/') || mountPath.startsWith('/mnt/')) {
      displayName = path.basename(mountPath);
    }

    drives.push({
      id: mountPath,
      name: displayName,
      mount: mountPath,
      fs: item.fs || '',
      type: item.type || 'disk',
      totalBytes,
      usedBytes,
      freeBytes,
      usePercent
    });
  }

  // Build quick user folder shortcuts that actually exist on disk
  const home = os.homedir();
  const shortcutNames = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music'];
  const shortcuts = [];
  for (const folderName of shortcutNames) {
    const full = path.join(home, folderName);
    try {
      if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
        shortcuts.push({ name: folderName, path: full });
      }
    } catch {
      // Ignore unreadable user folder (e.g. macOS TCC not granted yet)
    }
  }

  const totalBytes = drives.reduce((sum, d) => sum + d.totalBytes, 0);
  const usedBytes = drives.reduce((sum, d) => sum + d.usedBytes, 0);
  const freeBytes = drives.reduce((sum, d) => sum + d.freeBytes, 0);
  const usePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;

  return {
    platform: process.platform,
    hostname: os.hostname(),
    drives,
    shortcuts,
    summary: {
      driveCount: drives.length,
      totalBytes,
      usedBytes,
      freeBytes,
      usePercent
    }
  };
}
