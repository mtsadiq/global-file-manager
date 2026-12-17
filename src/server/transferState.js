import crypto from 'node:crypto';

// Shared live transfer/sync progress state across local, WebSocket, and peer-mirrored operations

const REMOTE_STALE_MS = Math.max(1000, Number(process.env.GFM_REMOTE_STALE_MS) || 12_000);

const state = {
  transferId: '',
  isRemote: false,
  active: false,
  operation: 'copy', // 'copy' | 'move' | 'sync'
  direction: 'one-way', // 'one-way' | 'two-way'
  phase: 'idle', // 'idle' | 'scanning' | 'transferring' | 'done'
  sourceLabel: '',
  targetLabel: '',
  initiatorHost: '',
  currentFile: '',
  currentFileBytes: 0,
  currentFileSize: 0,
  filesDone: 0,
  totalFiles: 0,
  bytesDone: 0,
  totalBytes: 0,
  speedBps: 0,
  etaSec: null,
  skipped: 0,
  error: null,
  startedAt: 0,
  transferStartedAt: 0,
  updatedAt: 0
};

let broadcastListener = null;
let remotePushHook = null;
let lastEmitAt = 0;

let remoteState = null;
let remoteStaleTimer = null;

export function setTransferBroadcast(fn) {
  broadcastListener = typeof fn === 'function' ? fn : null;
}

export function setTransferRemotePush(fn) {
  remotePushHook = typeof fn === 'function' ? fn : null;
}

export function clearRemoteTransferTimer() {
  if (remoteStaleTimer) {
    clearTimeout(remoteStaleTimer);
    remoteStaleTimer = null;
  }
}

function getLocalTransferProgress() {
  let overallPercent = null;
  if (state.phase === 'scanning') {
    overallPercent = null;
  } else if (state.totalBytes > 0) {
    overallPercent = Math.min(100, Math.round((state.bytesDone / state.totalBytes) * 100));
  } else if (state.totalFiles > 0) {
    overallPercent = Math.min(100, Math.round((state.filesDone / state.totalFiles) * 100));
  } else if (state.phase === 'done') {
    overallPercent = 100;
  } else {
    overallPercent = 0;
  }

  const currentFilePercent = state.currentFileSize > 0
    ? Math.min(100, Math.round((state.currentFileBytes / state.currentFileSize) * 100))
    : 0;

  return {
    transferId: state.transferId,
    isRemote: false,
    active: state.active,
    operation: state.operation,
    direction: state.direction,
    phase: state.phase,
    sourceLabel: state.sourceLabel,
    targetLabel: state.targetLabel,
    initiatorHost: state.initiatorHost,
    currentFile: state.currentFile,
    currentFileBytes: state.currentFileBytes,
    currentFileSize: state.currentFileSize,
    currentFilePercent,
    filesDone: state.filesDone,
    totalFiles: state.totalFiles,
    bytesDone: state.bytesDone,
    totalBytes: state.totalBytes,
    overallPercent,
    speedBps: state.speedBps,
    etaSec: state.etaSec,
    skipped: state.skipped,
    error: state.error,
    updatedAt: state.updatedAt
  };
}

function emitProgress(force = false) {
  const now = Date.now();
  if (!force && now - lastEmitAt < 350) return;
  lastEmitAt = now;
  state.updatedAt = now;
  const snapshot = getLocalTransferProgress();
  if (typeof broadcastListener === 'function') {
    try { broadcastListener(snapshot); } catch {}
  }
  if (typeof remotePushHook === 'function') {
    try { remotePushHook(snapshot, force); } catch {}
  }
}

/**
 * Starts a transfer or sync operation in scanning/measuring phase.
 */
export function beginTransferScanning(operation = 'copy', message = 'Calculating total size...', meta = {}) {
  state.transferId = crypto.randomUUID();
  state.isRemote = false;
  state.active = true;
  state.operation = operation;
  state.direction = meta.direction === 'two-way' ? 'two-way' : 'one-way';
  state.phase = 'scanning';
  state.sourceLabel = typeof meta.sourceLabel === 'string' ? meta.sourceLabel : '';
  state.targetLabel = typeof meta.targetLabel === 'string' ? meta.targetLabel : '';
  state.initiatorHost = typeof meta.initiatorHost === 'string' ? meta.initiatorHost : '';
  state.currentFile = message;
  state.currentFileBytes = 0;
  state.currentFileSize = 0;
  state.filesDone = 0;
  state.totalFiles = 0;
  state.bytesDone = 0;
  state.totalBytes = 0;
  state.speedBps = 0;
  state.etaSec = null;
  state.skipped = 0;
  state.error = null;
  state.startedAt = Date.now();
  state.transferStartedAt = 0;
  emitProgress(true);
}

/**
 * Switches progress into active transferring phase once totals are known.
 */
export function beginTransferExecution(totalFiles = 0, totalBytes = 0) {
  state.phase = 'transferring';
  state.totalFiles = Math.max(0, Number(totalFiles) || 0);
  state.totalBytes = Math.max(0, Number(totalBytes) || 0);
  state.transferStartedAt = Date.now();
  emitProgress(true);
}

/**
 * Marks the beginning of transferring a single file.
 */
export function startTransferFile(fileName, fileSize = 0) {
  state.currentFile = fileName || '';
  state.currentFileBytes = 0;
  state.currentFileSize = Math.max(0, Number(fileSize) || 0);
  emitProgress(false);
}

/**
 * Adds streamed bytes for the active file and updates overall speed and ETA.
 */
export function addTransferBytes(addedBytes, fileName = null) {
  if (fileName !== null && fileName !== undefined) {
    state.currentFile = fileName;
  }
  const inc = Math.max(0, Number(addedBytes) || 0);
  if (inc > 0) {
    state.bytesDone += inc;
    state.currentFileBytes += inc;
  }
  const baseTime = state.transferStartedAt || state.startedAt || Date.now();
  const elapsed = Math.max(0.1, (Date.now() - baseTime) / 1000);
  state.speedBps = Math.round(state.bytesDone / elapsed);
  if (state.speedBps > 0 && state.totalBytes > 0) {
    const remaining = Math.max(0, state.totalBytes - state.bytesDone);
    state.etaSec = Math.ceil(remaining / state.speedBps);
  } else {
    state.etaSec = null;
  }
  emitProgress(false);
}

/**
 * Completes the active file and ensures byte counters stay aligned.
 */
export function completeTransferFile(expectedFileSize = 0) {
  state.filesDone += 1;
  const targetSize = Math.max(0, Number(expectedFileSize) || 0);
  if (state.currentFileBytes < targetSize) {
    addTransferBytes(targetSize - state.currentFileBytes);
  }
  if (state.currentFileSize > 0 && state.currentFileBytes < state.currentFileSize) {
    state.currentFileBytes = state.currentFileSize;
  }
  emitProgress(false);
}

/**
 * Updates skipped item count.
 */
export function recordTransferSkipped(skippedCount) {
  state.skipped = Math.max(0, Number(skippedCount) || 0);
}

/**
 * Marks the operation as finished (or failed if errorMessage is provided).
 */
export function finishTransfer(errorMessage = null) {
  state.active = false;
  state.phase = errorMessage ? 'idle' : 'done';
  state.error = errorMessage || null;
  if (!errorMessage) {
    state.etaSec = 0;
  }
  emitProgress(true);
  remotePushHook = null;
}

/**
 * Stores a mirrored progress snapshot pushed from a paired remote computer and schedules stale auto-clear.
 */
export function updateRemoteTransferProgress(payload) {
  if (!payload || typeof payload !== 'object') return null;

  const cleanSnap = {
    transferId: typeof payload.transferId === 'string' ? payload.transferId : '',
    isRemote: true,
    active: Boolean(payload.active),
    operation: ['copy', 'move', 'sync'].includes(payload.operation) ? payload.operation : 'copy',
    direction: payload.direction === 'two-way' ? 'two-way' : 'one-way',
    phase: ['idle', 'scanning', 'transferring', 'done'].includes(payload.phase) ? payload.phase : 'idle',
    sourceLabel: typeof payload.sourceLabel === 'string' ? payload.sourceLabel : '',
    targetLabel: typeof payload.targetLabel === 'string' ? payload.targetLabel : '',
    initiatorHost: typeof payload.initiatorHost === 'string' ? payload.initiatorHost : '',
    currentFile: typeof payload.currentFile === 'string' ? payload.currentFile : '',
    currentFileBytes: Math.max(0, Number(payload.currentFileBytes) || 0),
    currentFileSize: Math.max(0, Number(payload.currentFileSize) || 0),
    currentFilePercent: Math.max(0, Math.min(100, Number(payload.currentFilePercent) || 0)),
    filesDone: Math.max(0, Number(payload.filesDone) || 0),
    totalFiles: Math.max(0, Number(payload.totalFiles) || 0),
    bytesDone: Math.max(0, Number(payload.bytesDone) || 0),
    totalBytes: Math.max(0, Number(payload.totalBytes) || 0),
    overallPercent: payload.overallPercent === null ? null : Math.max(0, Math.min(100, Number(payload.overallPercent) || 0)),
    speedBps: Math.max(0, Number(payload.speedBps) || 0),
    etaSec: payload.etaSec === null || payload.etaSec === undefined ? null : Math.max(0, Number(payload.etaSec) || 0),
    skipped: Math.max(0, Number(payload.skipped) || 0),
    error: typeof payload.error === 'string' ? payload.error : null,
    updatedAt: Date.now()
  };

  remoteState = cleanSnap;
  clearRemoteTransferTimer();

  if (cleanSnap.active) {
    remoteStaleTimer = setTimeout(() => {
      if (remoteState && remoteState.active) {
        remoteState = {
          ...remoteState,
          active: false,
          phase: 'idle',
          updatedAt: Date.now()
        };
        if (typeof broadcastListener === 'function') {
          try { broadcastListener(remoteState); } catch {}
        }
      }
      remoteStaleTimer = null;
    }, REMOTE_STALE_MS);
    remoteStaleTimer.unref?.();
  }

  if (typeof broadcastListener === 'function') {
    try { broadcastListener(cleanSnap); } catch {}
  }
  return cleanSnap;
}

/**
 * Returns the active local or mirrored remote transfer snapshot.
 */
export function getTransferProgress() {
  if (state.active) return getLocalTransferProgress();
  if (remoteState?.active) return remoteState;
  if (remoteState && (!state.updatedAt || remoteState.updatedAt > state.updatedAt)) {
    return remoteState;
  }
  return getLocalTransferProgress();
}
