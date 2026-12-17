import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import archiver from 'archiver';
import multer from 'multer';
import { isHiddenSystemEntry, isProtectedPath, resolveSafePath } from './drives.js';
import {
  beginTransferScanning,
  beginTransferExecution,
  startTransferFile,
  addTransferBytes,
  completeTransferFile,
  finishTransfer
} from './transferState.js';

// Simple in-memory cache for folder sizes (expires after 60s)
const folderSizeCache = new Map();
const CACHE_TTL_MS = 60_000;
const MAX_WALK_ENTRIES = 25_000;
const MAX_DEEP_WALK_ENTRIES = 250_000;

export function clearFolderSizeCache() {
  folderSizeCache.clear();
}

const MIME_MAP = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.aac': 'audio/aac',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.json': 'application/json'
};

function getMimeType(filePath) {
  return MIME_MAP[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function isLocalRequest(req) {
  const ip = req.socket?.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

/**
 * Computes folder size asynchronously with safety limits against huge OS trees or symlink loops.
 */
async function computeFolderSize(dirPath, forceFresh = false, deep = false) {
  const cacheKey = `${dirPath}:${deep ? 'deep' : 'fast'}`;
  const cached = folderSizeCache.get(cacheKey);
  if (!forceFresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  let totalBytes = 0;
  let fileCount = 0;
  let folderCount = 0;
  let itemCount = 0;
  let truncated = false;
  const limit = deep ? MAX_DEEP_WALK_ENTRIES : MAX_WALK_ENTRIES;
  const stack = [dirPath];

  while (stack.length > 0) {
    const current = stack.pop();
    let dirEntries;
    try {
      dirEntries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of dirEntries) {
      if (itemCount >= limit) {
        truncated = true;
        break;
      }
      if (entry.isSymbolicLink()) continue;
      itemCount++;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        folderCount++;
        stack.push(full);
      } else {
        fileCount++;
        try {
          const st = await fsp.stat(full);
          totalBytes += st.size;
        } catch {
          // Ignore locked/unreadable file
        }
      }
    }
    if (truncated) break;
  }

  const data = { path: dirPath, totalBytes, fileCount, folderCount, itemCount, truncated };
  folderSizeCache.set(cacheKey, { ts: Date.now(), data });
  return data;
}

/**
 * Recursively walks a directory tree and returns normalized relative file/dir entries for smart folder sync.
 */
export async function scanDirectoryTree(dirPath, maxEntries = 100_000) {
  const resolvedRoot = resolveSafePath(dirPath);
  const files = [];
  const dirs = [];
  let truncated = false;
  let totalCount = 0;

  const stack = [{ absDir: resolvedRoot, relDir: '' }];
  while (stack.length > 0) {
    const { absDir, relDir } = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (totalCount >= maxEntries) {
        truncated = true;
        break;
      }
      if (isHiddenSystemEntry(entry.name) || entry.isSymbolicLink()) continue;
      const absChild = path.join(absDir, entry.name);
      const relChild = relDir ? `${relDir}/${entry.name}` : entry.name;
      totalCount++;

      if (entry.isDirectory()) {
        dirs.push(relChild);
        stack.push({ absDir: absChild, relDir: relChild });
      } else {
        try {
          const st = await fsp.stat(absChild);
          files.push({ relPath: relChild, size: st.size, mtimeMs: st.mtimeMs });
        } catch {
          // Skip unreadable files
        }
      }
    }
    if (truncated) break;
  }

  return { root: resolvedRoot, files, dirs, truncated };
}

/**
 * Counts total non-symlink files and bytes across an array of local source paths.
 */
export async function measureLocalSources(rawSources) {
  let totalFiles = 0;
  let totalBytes = 0;

  for (const rawSrc of rawSources || []) {
    let resolved;
    try {
      resolved = resolveSafePath(rawSrc);
    } catch {
      continue;
    }
    let st;
    try {
      st = await fsp.lstat(resolved);
      if (st.isSymbolicLink()) continue;
    } catch {
      continue;
    }
    if (!st.isDirectory()) {
      totalFiles += 1;
      totalBytes += st.size || 0;
      continue;
    }

    const stack = [resolved];
    while (stack.length > 0) {
      const current = stack.pop();
      let entries;
      try {
        entries = await fsp.readdir(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else {
          try {
            const fst = await fsp.stat(full);
            totalFiles += 1;
            totalBytes += fst.size || 0;
          } catch {
            // Skip unreadable file
          }
        }
      }
    }
  }

  return { totalFiles, totalBytes };
}

async function copyLocalPathWithProgress(src, dest, overwrite = false) {
  const srcResolved = path.resolve(src);
  const destResolved = path.resolve(dest);
  if (destResolved === srcResolved || destResolved.startsWith(srcResolved + path.sep)) {
    throw new Error('Cannot copy a folder into itself');
  }

  const st = await fsp.lstat(srcResolved);
  if (st.isSymbolicLink()) return;

  if (st.isDirectory()) {
    await fsp.mkdir(destResolved, { recursive: true });
    const entries = await fsp.readdir(srcResolved, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      await copyLocalPathWithProgress(
        path.join(srcResolved, entry.name),
        path.join(destResolved, entry.name),
        overwrite
      );
    }
    return;
  }

  if (!overwrite && fs.existsSync(destResolved)) {
    return;
  }

  const fileName = path.basename(srcResolved);
  const fileSize = st.size || 0;
  startTransferFile(fileName, fileSize);
  const meter = new Transform({
    transform(chunk, _enc, cb) {
      addTransferBytes(chunk.length, fileName);
      cb(null, chunk);
    }
  });
  await pipeline(fs.createReadStream(srcResolved), meter, fs.createWriteStream(destResolved));
  await fsp.utimes(destResolved, st.atime, st.mtime).catch(() => {});
  completeTransferFile(fileSize);
}

/**
 * Generates a non-colliding destination path if a file/folder already exists.
 */
function uniqueTargetPath(destDir, baseName) {
  let candidate = path.join(destDir, baseName);
  if (!fs.existsSync(candidate)) return candidate;
  const ext = path.extname(baseName);
  const stem = ext ? baseName.slice(0, -ext.length) : baseName;
  let n = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(destDir, `${stem} (${n})${ext}`);
    n++;
  }
  return candidate;
}

/**
 * Registers all file operation & streaming routes on the Express app.
 */
export function registerFileRoutes(app) {
  // Streaming disk upload using multer
  const storage = multer.diskStorage({
    destination: (req, _file, cb) => {
      try {
        const targetDir = resolveSafePath(req.query.path);
        if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
          return cb(new Error('Target upload directory does not exist'));
        }
        cb(null, targetDir);
      } catch (err) {
        cb(err);
      }
    },
    filename: (_req, file, cb) => {
      // Strip any path separators from uploaded filename
      const safeName = path.basename(file.originalname);
      cb(null, safeName);
    }
  });
  const upload = multer({ storage });

  // 1. List directory contents
  app.get('/api/files', async (req, res) => {
    try {
      const targetPath = resolveSafePath(req.query.path);
      const st = await fsp.stat(targetPath);
      if (!st.isDirectory()) {
        return res.status(400).json({ error: 'Path is not a directory' });
      }

      const rawEntries = await fsp.readdir(targetPath, { withFileTypes: true });
      const entries = [];

      for (const entry of rawEntries) {
        if (isHiddenSystemEntry(entry.name)) continue;
        const fullPath = path.join(targetPath, entry.name);
        let size = 0;
        let modifiedMs = 0;
        try {
          const info = await fsp.stat(fullPath);
          size = entry.isDirectory() ? 0 : info.size;
          modifiedMs = info.mtimeMs;
        } catch {
          // Skip entries we have zero read access to
          continue;
        }
        entries.push({
          name: entry.name,
          path: fullPath,
          isDirectory: entry.isDirectory(),
          size,
          modifiedMs,
          ext: entry.isDirectory() ? '' : path.extname(entry.name).toLowerCase(),
          isProtected: isProtectedPath(fullPath)
        });
      }

      // Folders first, then alphabetical
      entries.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      });

      const parentPath = path.dirname(targetPath);
      res.json({
        path: targetPath,
        parent: parentPath !== targetPath ? parentPath : null,
        count: entries.length,
        entries
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 1b. Recursive folder manifest (or single-file metadata) for smart sync and progress sizing
  app.get('/api/files/tree', async (req, res) => {
    try {
      const targetPath = resolveSafePath(req.query.path);
      const st = await fsp.stat(targetPath);
      if (!st.isDirectory()) {
        return res.json({
          root: targetPath,
          isFile: true,
          files: [{ relPath: path.basename(targetPath), size: st.size, mtimeMs: st.mtimeMs }],
          dirs: [],
          truncated: false
        });
      }
      res.json(await scanDirectoryTree(targetPath));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 2. Background folder size calculation
  app.get('/api/folder-size', async (req, res) => {
    try {
      const targetPath = resolveSafePath(req.query.path);
      const st = await fsp.stat(targetPath);
      if (!st.isDirectory()) {
        return res.status(400).json({ error: 'Path is not a directory' });
      }
      const result = await computeFolderSize(targetPath, req.query.fresh === '1', req.query.deep === '1');
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 3. Single file download
  app.get('/api/download', (req, res) => {
    try {
      const filePath = resolveSafePath(req.query.path);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return res.status(404).json({ error: 'File not found' });
      }
      res.download(filePath, path.basename(filePath), { dotfiles: 'allow' });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 4. Multi-file / folder ZIP download
  app.post('/api/download-zip', (req, res) => {
    try {
      const { paths } = req.body || {};
      if (!Array.isArray(paths) || paths.length === 0) {
        return res.status(400).json({ error: 'No paths provided' });
      }
      const archiveName = paths.length === 1
        ? `${path.basename(paths[0])}.zip`
        : 'GlobalFileManager_Selection.zip';

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(archiveName)}"`);

      const archive = archiver('zip', { zlib: { level: 5 } });
      archive.on('error', (err) => {
        if (!res.headersSent) res.status(500).json({ error: err.message });
      });
      archive.pipe(res);

      for (const raw of paths) {
        const resolved = resolveSafePath(raw);
        if (!fs.existsSync(resolved)) continue;
        const st = fs.statSync(resolved);
        if (st.isDirectory()) {
          archive.directory(resolved, path.basename(resolved));
        } else {
          archive.file(resolved, { name: path.basename(resolved) });
        }
      }
      archive.finalize();
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 5. Multi-file streaming upload (preserves mtime when provided for sync)
  app.post('/api/upload', upload.array('files'), async (req, res) => {
    const mtime = Number(req.query.mtime);
    const hasValidMtime = Number.isFinite(mtime) && mtime > 0;
    const uploaded = [];
    for (const f of (req.files || [])) {
      if (hasValidMtime) {
        const dt = new Date(mtime);
        await fsp.utimes(f.path, dt, dt).catch(() => {});
      }
      uploaded.push({ name: f.filename, path: f.path, size: f.size });
    }
    folderSizeCache.clear();
    res.json({ status: 'ok', count: uploaded.length, files: uploaded });
  });

  // 6. Create new folder (idempotent recursive mkdir for reliable cross-machine Copy/Sync)
  app.post('/api/folder', async (req, res) => {
    try {
      const parentPath = req.body?.parentPath || req.body?.path;
      const name = req.body?.name;
      if (!name || /[<>:"/\\|?*]/.test(name)) {
        return res.status(400).json({ error: 'Invalid folder name' });
      }
      const parent = resolveSafePath(parentPath);
      const newDir = path.join(parent, name.trim());
      await fsp.mkdir(newDir, { recursive: true });
      folderSizeCache.clear();
      res.json({ status: 'ok', path: newDir });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 7. Rename file or folder
  app.post('/api/rename', async (req, res) => {
    try {
      const { oldPath, newName } = req.body || {};
      if (!newName || /[<>:"/\\|?*]/.test(newName)) {
        return res.status(400).json({ error: 'Invalid new name' });
      }
      const resolvedOld = resolveSafePath(oldPath);
      if (isProtectedPath(resolvedOld)) {
        return res.status(403).json({ error: 'Cannot rename protected system path' });
      }
      const newPath = path.join(path.dirname(resolvedOld), newName.trim());
      await fsp.rename(resolvedOld, newPath);
      folderSizeCache.clear();
      res.json({ status: 'ok', path: newPath });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 8. Delete one or more files/folders
  app.delete('/api/files', async (req, res) => {
    try {
      const { paths } = req.body || {};
      if (!Array.isArray(paths) || paths.length === 0) {
        return res.status(400).json({ error: 'No paths provided' });
      }
      const deleted = [];
      for (const raw of paths) {
        const resolved = resolveSafePath(raw);
        if (isProtectedPath(resolved)) {
          return res.status(403).json({ error: `Protected system path cannot be deleted: ${resolved}` });
        }
        await fsp.rm(resolved, { recursive: true, force: true });
        deleted.push(resolved);
      }
      folderSizeCache.clear();
      res.json({ status: 'ok', deleted });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 9. Native Local Copy with metered overall + per-file progress
  app.post('/api/copy', async (req, res) => {
    try {
      const { sources, destinationDir, overwrite = false } = req.body || {};
      if (!Array.isArray(sources) || sources.length === 0) {
        return res.status(400).json({ error: 'No source paths provided' });
      }
      const destDir = resolveSafePath(destinationDir);
      const copied = [];

      beginTransferScanning('copy', 'Calculating total size...', { sourceLabel: 'This Computer', targetLabel: 'This Computer' });
      const { totalFiles, totalBytes } = await measureLocalSources(sources);
      beginTransferExecution(totalFiles, totalBytes);

      for (const rawSrc of sources) {
        const src = resolveSafePath(rawSrc);
        const dest = overwrite
          ? path.join(destDir, path.basename(src))
          : uniqueTargetPath(destDir, path.basename(src));
        await copyLocalPathWithProgress(src, dest, overwrite);
        copied.push({ from: src, to: dest });
      }
      finishTransfer();
      folderSizeCache.clear();
      res.json({ status: 'ok', copied });
    } catch (err) {
      finishTransfer(err.message);
      res.status(400).json({ error: err.message });
    }
  });

  // 10. Native SSD-speed Local Move (same drive instant rename, cross-drive metered copy + delete)
  app.post('/api/move', async (req, res) => {
    let tracked = false;
    try {
      const { sources, destinationDir, overwrite = false } = req.body || {};
      if (!Array.isArray(sources) || sources.length === 0) {
        return res.status(400).json({ error: 'No source paths provided' });
      }
      const destDir = resolveSafePath(destinationDir);
      const moved = [];
      const exdevItems = [];

      for (const rawSrc of sources) {
        const src = resolveSafePath(rawSrc);
        if (isProtectedPath(src)) {
          return res.status(403).json({ error: `Protected system path cannot be moved: ${src}` });
        }
        const dest = overwrite
          ? path.join(destDir, path.basename(src))
          : uniqueTargetPath(destDir, path.basename(src));
        try {
          await fsp.rename(src, dest);
          moved.push({ from: src, to: dest });
        } catch (renameErr) {
          // Cross-device move (EXDEV), e.g., C:\ to D:\
          if (renameErr.code === 'EXDEV') {
            exdevItems.push({ src, dest });
          } else {
            throw renameErr;
          }
        }
      }

      if (exdevItems.length > 0) {
        tracked = true;
        beginTransferScanning('move', 'Calculating total size...', { sourceLabel: 'This Computer', targetLabel: 'This Computer' });
        const { totalFiles, totalBytes } = await measureLocalSources(exdevItems.map((x) => x.src));
        beginTransferExecution(totalFiles, totalBytes);
        for (const { src, dest } of exdevItems) {
          await copyLocalPathWithProgress(src, dest, overwrite);
          await fsp.rm(src, { recursive: true, force: true });
          moved.push({ from: src, to: dest });
        }
        finishTransfer();
      }

      folderSizeCache.clear();
      res.json({ status: 'ok', moved });
    } catch (err) {
      if (tracked) finishTransfer(err.message);
      res.status(400).json({ error: err.message });
    }
  });

  // 11. Open file/folder in native OS app (localhost only for security)
  app.post('/api/open', (req, res) => {
    if (!isLocalRequest(req)) {
      return res.status(403).json({ error: 'Native OS open is only allowed from the host computer' });
    }
    try {
      const targetPath = resolveSafePath(req.body?.path);
      if (!fs.existsSync(targetPath)) {
        return res.status(404).json({ error: 'Path not found' });
      }
      if (process.platform === 'win32') {
        execFile('cmd.exe', ['/c', 'start', '', targetPath]);
      } else if (process.platform === 'darwin') {
        execFile('open', [targetPath]);
      } else {
        execFile('xdg-open', [targetPath]);
      }
      res.json({ status: 'ok', opened: targetPath });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 12. Media streaming with HTTP Range support (206 Partial Content)
  app.get('/api/stream', (req, res) => {
    try {
      const filePath = resolveSafePath(req.query.path);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return res.status(404).json({ error: 'File not found' });
      }
      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const mime = getMimeType(filePath);
      const range = req.headers.range;

      if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : Math.min(start + 1024 * 1024 - 1, fileSize - 1);
        const chunkSize = end - start + 1;

        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize,
          'Content-Type': mime
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': fileSize,
          'Content-Type': mime,
          'Accept-Ranges': 'bytes'
        });
        fs.createReadStream(filePath).pipe(res);
      }
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
}
