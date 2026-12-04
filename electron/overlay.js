'use strict';

const path = require('path');
const { BrowserWindow, screen } = require('electron');

let overlayWindow = null;
let wantInteractive = false;
let wantHudActive = false;
let toastClearTimer = null;
let toastActive = false;
let reassertTimer = null;

function clearReassertTimer() {
  if (reassertTimer) {
    clearTimeout(reassertTimer);
    reassertTimer = null;
  }
}

function clearToastTimer() {
  if (toastClearTimer) {
    clearTimeout(toastClearTimer);
    toastClearTimer = null;
  }
}

function getOverlayModePayload() {
  return {
    interactive: wantInteractive,
    hudActive: wantHudActive,
    toastActive,
  };
}

function applyTopMostOverlayState(win) {
  if (!win || win.isDestroyed()) return;
  clearReassertTimer();
  try {
    win.webContents.setBackgroundThrottling(false);
  } catch {
  }
  const primary = screen.getPrimaryDisplay();
  const { x, y, width, height } = primary.bounds;
  try {
    if (win.isFullScreen()) {
      win.setFullScreen(false);
    }
  } catch {
  }
  win.setBounds({ x, y, width, height });
  win.setIgnoreMouseEvents(false);
  win.setAlwaysOnTop(true, 'screen-saver', 1);
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.show();
  try {
    win.moveTop();
  } catch {
  }
  win.focus();

  reassertTimer = setTimeout(() => {
    reassertTimer = null;
    if (!wantInteractive || !win || win.isDestroyed()) return;
    try {
      win.setAlwaysOnTop(true, 'screen-saver', 1);
      win.moveTop();
    } catch {
    }
  }, 120);
}

function applyPassiveHudState(win) {
  if (!win || win.isDestroyed()) return;
  clearReassertTimer();
  try {
    win.webContents.setBackgroundThrottling(false);
  } catch {
  }
  const primary = screen.getPrimaryDisplay();
  const { x, y, width, height } = primary.bounds;
  win.setBounds({ x, y, width, height });
  win.setIgnoreMouseEvents(true, { forward: false });
  win.setAlwaysOnTop(true, 'screen-saver', 1);
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (!win.isVisible()) {
    win.showInactive();
  }
}

function syncOverlayWindowVisibility(options) {
  const needsWindow = wantInteractive || wantHudActive || toastActive;
  if (!needsWindow) {
    hideOverlayWindowOnly();
    return false;
  }

  if (!overlayWindow || overlayWindow.isDestroyed()) {
    createOverlayWindow(options);
    return true;
  }

  if (wantInteractive) {
    applyTopMostOverlayState(overlayWindow);
  } else {
    applyPassiveHudState(overlayWindow);
  }
  return true;
}

function createOverlayWindow({ isDev, devServerUrl, distIndexHtml }) {
  const primary = screen.getPrimaryDisplay();
  const { x, y, width, height } = primary.bounds;

  if (overlayWindow && !overlayWindow.isDestroyed()) {
    if (wantInteractive) {
      applyTopMostOverlayState(overlayWindow);
    } else if (wantHudActive || toastActive) {
      applyPassiveHudState(overlayWindow);
    }
    return overlayWindow;
  }

  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    fullscreen: false,
    enableLargerThanScreen: true,
    transparent: true,
    frame: false,
    skipTaskbar: true,
    focusable: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });

  overlayWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  overlayWindow.once('ready-to-show', () => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    if (wantInteractive) {
      applyTopMostOverlayState(overlayWindow);
    } else if (wantHudActive || toastActive) {
      applyPassiveHudState(overlayWindow);
    } else {
      overlayWindow.setIgnoreMouseEvents(true);
      overlayWindow.hide();
      try {
        overlayWindow.webContents.setBackgroundThrottling(true);
      } catch {
      }
    }
    try {
      overlayWindow.webContents.send('overlay:modeChanged', getOverlayModePayload());
    } catch {
    }
  });

  const targetUrl = isDev
    ? `${devServerUrl}#/overlay`
    : `file://${distIndexHtml}#/overlay`;
  overlayWindow.loadURL(targetUrl);

  overlayWindow.on('closed', () => {
    clearReassertTimer();
    clearToastTimer();
    overlayWindow = null;
    wantInteractive = false;
    wantHudActive = false;
    toastActive = false;
  });

  return overlayWindow;
}

function hideOverlayWindowOnly() {
  clearReassertTimer();
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    try {
      overlayWindow.setIgnoreMouseEvents(true);
      overlayWindow.setAlwaysOnTop(false);
      overlayWindow.hide();
      overlayWindow.webContents.setBackgroundThrottling(true);
    } catch {
    }
  }
}

function hideOverlay(options) {
  wantInteractive = false;
  if (wantHudActive || toastActive) {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      applyPassiveHudState(overlayWindow);
    } else if (options) {
      syncOverlayWindowVisibility(options);
    }
    return;
  }
  hideOverlayWindowOnly();
}

function destroyOverlay() {
  wantInteractive = false;
  wantHudActive = false;
  toastActive = false;
  clearReassertTimer();
  clearToastTimer();
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    try {
      overlayWindow.destroy();
    } catch {
    }
    overlayWindow = null;
  }
}

function toggleOverlay(options) {
  if (wantInteractive && overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
    hideOverlay(options);
    return false;
  }
  wantInteractive = true;
  createOverlayWindow(options);
  return true;
}

function setOverlayHudActive(active, options) {
  wantHudActive = Boolean(active);
  syncOverlayWindowVisibility(options);
  return getOverlayModePayload();
}

function triggerOverlayPassiveToastWindow(durationMs = 6200, options) {
  toastActive = true;
  clearToastTimer();
  syncOverlayWindowVisibility(options);
  toastClearTimer = setTimeout(() => {
    toastClearTimer = null;
    toastActive = false;
    if (!wantInteractive && !wantHudActive) {
      hideOverlayWindowOnly();
    }
  }, durationMs);
  return getOverlayModePayload();
}

function getOverlayWindow() {
  return overlayWindow;
}

module.exports = {
  createOrShowOverlay: createOverlayWindow,
  hideOverlay,
  destroyOverlay,
  toggleOverlay,
  setOverlayHudActive,
  triggerOverlayPassiveToastWindow,
  getOverlayModePayload,
  getOverlayWindow,
};
