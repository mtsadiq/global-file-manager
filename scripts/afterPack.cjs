const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MH_MAGIC_64 = 0xfeedfacf; // Little-endian readUInt32LE -> 0xfeedfacf
const FAT_MAGIC = 0xcafebabe;   // Big-endian readUInt32BE -> 0xcafebabe
const LC_UUID = 0x1b;

/**
 * Patches the LC_UUID load command inside a 64-bit Mach-O slice at sliceOffset.
 * Prevents macOS Sequoia (15+) Local Network Privacy collisions caused by stock prebuilt Electron binaries sharing identical LC_UUIDs.
 */
function patchMachOSliceUuid(buf, sliceOffset, seedString) {
  if (sliceOffset + 32 > buf.length) return false;
  const magic = buf.readUInt32LE(sliceOffset);
  if (magic !== MH_MAGIC_64) return false;

  const ncmds = buf.readUInt32LE(sliceOffset + 16);
  let cmdOffset = sliceOffset + 32; // sizeof(mach_header_64)

  for (let i = 0; i < ncmds; i++) {
    if (cmdOffset + 8 > buf.length) break;
    const cmd = buf.readUInt32LE(cmdOffset);
    const cmdsize = buf.readUInt32LE(cmdOffset + 4);
    if (cmdsize < 8 || cmdOffset + cmdsize > buf.length) break;

    if (cmd === LC_UUID && cmdsize >= 24) {
      const hash = crypto.createHash('sha256').update(seedString).digest();
      const uuid = Buffer.from(hash.subarray(0, 16));
      // Conform to RFC 4122 v4 variant bits
      uuid[6] = (uuid[6] & 0x0f) | 0x40;
      uuid[8] = (uuid[8] & 0x3f) | 0x80;
      uuid.copy(buf, cmdOffset + 8);
      console.log(`[afterPack] Patched Mach-O LC_UUID -> ${uuid.toString('hex')} (${seedString})`);
      return true;
    }
    cmdOffset += cmdsize;
  }
  return false;
}

function patchExecutableUuid(execPath, seedBase) {
  const buf = fs.readFileSync(execPath);
  if (buf.length < 32) return false;

  let patched = false;
  if (buf.readUInt32BE(0) === FAT_MAGIC) {
    const nfat = buf.readUInt32BE(4);
    for (let i = 0; i < nfat; i++) {
      const archOffset = 8 + i * 20;
      if (archOffset + 20 > buf.length) break;
      const sliceOffset = buf.readUInt32BE(archOffset + 8);
      if (patchMachOSliceUuid(buf, sliceOffset, `${seedBase}:slice${i}`)) {
        patched = true;
      }
    }
  } else {
    patched = patchMachOSliceUuid(buf, 0, seedBase);
  }

  if (patched) {
    fs.writeFileSync(execPath, buf);
  }
  return patched;
}

exports.patchExecutableUuid = patchExecutableUuid;
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const appName = context.packager.appInfo.productFilename;
  const version = context.packager.appInfo.version;
  const appId = context.packager.appInfo.id || 'com.globalfilemanager.app';
  const appBundlePath = path.join(context.appOutDir, `${appName}.app`);
  const mainExecPath = path.join(appBundlePath, 'Contents', 'MacOS', appName);
  const entitlementsPath = path.resolve(__dirname, 'entitlements.mac.plist');

  if (!fs.existsSync(mainExecPath)) {
    console.warn(`[afterPack] macOS executable not found at ${mainExecPath}`);
    return;
  }

  // 1. Patch stock Electron LC_UUID so macOS Sequoia treats Global File Manager as a unique app
  patchExecutableUuid(mainExecPath, `${appId}:${version}:${context.arch}`);

  // 2. Ad-hoc sign the app bundle with network client/server entitlements and consistent identifier
  try {
    execFileSync('xattr', ['-cr', appBundlePath], { stdio: 'inherit' });
  } catch {}

  execFileSync(
    'codesign',
    [
      '--force',
      '--deep',
      '--sign', '-',
      '--entitlements', entitlementsPath,
      appBundlePath
    ],
    { stdio: 'inherit' }
  );
  console.log(`[afterPack] Ad-hoc signed ${appBundlePath} with Local Network entitlements.`);
};
