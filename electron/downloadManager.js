'use strict';

const path = require('path');
const crypto = require('crypto');
const { app, session, shell } = require('electron');

const BLOCKED_EXECUTABLE_EXTS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.msi',
  '.scr',
  '.vbs',
  '.ps1',
  '.com',
  '.pif',
  '.hta',
]);

const activeDownloads = new Map();

function setupDownloadManager(broadcastFn, notifyFn) {
  const defaultSession = session.defaultSession;

  defaultSession.on('will-download', (_event, item) => {
    const filename = item.getFilename() || 'download';
    const ext = path.extname(filename).toLowerCase();

    if (BLOCKED_EXECUTABLE_EXTS.has(ext)) {
      item.cancel();
      broadcastFn('download:blocked', {
        filename,
        reason: `Blocked executable file type (${ext}) for safety.`,
      });
      notifyFn?.({
        title: 'Download Blocked',
        body: `Executable downloads (${filename}) are blocked in the overlay browser.`,
      });
      return;
    }

    const id = crypto.randomBytes(6).toString('hex');
    const savePath = path.join(app.getPath('downloads'), filename);
    item.setSavePath(savePath);

    let lastBytes = 0;
    let lastTime = Date.now();

    const record = {
      id,
      item,
      filename,
      savePath,
      receivedBytes: 0,
      totalBytes: item.getTotalBytes(),
      speedMbps: 0,
      state: 'progressing',
      paused: false,
    };

    activeDownloads.set(id, record);

    const emitSnapshot = () => {
      const list = Array.from(activeDownloads.values()).map((d) => ({
        id: d.id,
        filename: d.filename,
        savePath: d.savePath,
        receivedBytes: d.receivedBytes,
        totalBytes: d.totalBytes,
        speedMbps: d.speedMbps,
        state: d.state,
        paused: d.paused,
      }));
      broadcastFn('download:list', list);
    };

    emitSnapshot();

    item.on('updated', (_e, state) => {
      const now = Date.now();
      const elapsedSec = Math.max(0.05, (now - lastTime) / 1000);
      const currentBytes = item.getReceivedBytes();
      const deltaBytes = Math.max(0, currentBytes - lastBytes);
      const speedMbps = Number((deltaBytes / (1024 * 1024) / elapsedSec).toFixed(2));

      lastBytes = currentBytes;
      lastTime = now;

      record.receivedBytes = currentBytes;
      record.totalBytes = item.getTotalBytes();
      record.speedMbps = speedMbps;
      record.state = state;
      record.paused = item.isPaused();
      emitSnapshot();
    });

    item.once('done', (_e, state) => {
      record.state = state;
      record.paused = false;
      record.receivedBytes = item.getReceivedBytes();
      record.totalBytes = item.getTotalBytes();
      record.speedMbps = 0;
      emitSnapshot();

      if (state === 'completed') {
        notifyFn?.({
          title: 'Download Complete',
          body: `${filename} saved to Downloads.`,
        });
      }
    });
  });
}

function getDownloadsList() {
  return Array.from(activeDownloads.values()).map((d) => ({
    id: d.id,
    filename: d.filename,
    savePath: d.savePath,
    receivedBytes: d.receivedBytes,
    totalBytes: d.totalBytes,
    speedMbps: d.speedMbps,
    state: d.state,
    paused: d.paused,
  }));
}

function pauseDownload(id) {
  const rec = activeDownloads.get(id);
  if (rec && rec.item && !rec.item.isPaused()) {
    rec.item.pause();
    rec.paused = true;
    return true;
  }
  return false;
}

function resumeDownload(id) {
  const rec = activeDownloads.get(id);
  if (rec && rec.item && rec.item.canResume()) {
    rec.item.resume();
    rec.paused = false;
    return true;
  }
  return false;
}

function cancelDownload(id) {
  const rec = activeDownloads.get(id);
  if (rec && rec.item) {
    rec.item.cancel();
    rec.state = 'cancelled';
    return true;
  }
  return false;
}

function revealDownload(id) {
  const rec = activeDownloads.get(id);
  if (rec?.savePath) {
    shell.showItemInFolder(rec.savePath);
    return true;
  }
  return false;
}

module.exports = {
  setupDownloadManager,
  getDownloadsList,
  pauseDownload,
  resumeDownload,
  cancelDownload,
  revealDownload,
};
