// Shared live transfer/sync progress state across local and cross-machine operations

const state = {
  active: false,
  operation: 'copy', // 'copy' | 'move' | 'sync'
  phase: 'idle', // 'idle' | 'scanning' | 'transferring' | 'done'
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
  transferStartedAt: 0
};

/**
 * Starts a transfer or sync operation in scanning/measuring phase.
 */
export function beginTransferScanning(operation = 'copy', message = 'Calculating total size...') {
  state.active = true;
  state.operation = operation;
  state.phase = 'scanning';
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
}

/**
 * Switches progress into active transferring phase once totals are known.
 */
export function beginTransferExecution(totalFiles = 0, totalBytes = 0) {
  state.phase = 'transferring';
  state.totalFiles = Math.max(0, Number(totalFiles) || 0);
  state.totalBytes = Math.max(0, Number(totalBytes) || 0);
  state.transferStartedAt = Date.now();
}

/**
 * Marks the beginning of transferring a single file.
 */
export function startTransferFile(fileName, fileSize = 0) {
  state.currentFile = fileName || '';
  state.currentFileBytes = 0;
  state.currentFileSize = Math.max(0, Number(fileSize) || 0);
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
}

/**
 * Returns a JSON-serializable snapshot with computed overall and per-file percentages.
 */
export function getTransferProgress() {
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
    active: state.active,
    operation: state.operation,
    phase: state.phase,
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
    error: state.error
  };
}
