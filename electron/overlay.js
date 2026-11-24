'use strict';

const path = require('path');
const { BrowserWindow, screen } = require('electron');

let overlayWindow = null;
let wantVisible = false;

function applyTopMostOverlayState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    win.webContents.setBackgroundThrottling(false);
  } catch {
  }
  const primary = screen.getPrimaryDisplay();
  const { x, y, width, height } = primary.bounds;
  win.setBounds({ x, y, width, height });
  win.setIgnoreMouseEvents(false);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.show();
  win.focus();
}

function createOrShowOverlay({ isDev, devServerUrl, distIndexHtml }) {
  const primary = screen.getPrimaryDisplay();
  const { x, y, width, height } = primary.bounds;
  wantVisible = true;

  if (overlayWindow && !overlayWindow.isDestroyed()) {
    applyTopMostOverlayState(overlayWindow);
    return overlayWindow;
  }

  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    fullscreen: true,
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

  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  overlayWindow.once('ready-to-show', () => {
    if (wantVisible && overlayWindow && !overlayWindow.isDestroyed()) {
      applyTopMostOverlayState(overlayWindow);
    } else if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.setIgnoreMouseEvents(true);
      overlayWindow.hide();
      try {
        overlayWindow.webContents.setBackgroundThrottling(true);
      } catch {
      }
    }
  });

  const targetUrl = isDev
    ? `${devServerUrl}#/overlay`
    : `file://${distIndexHtml}#/overlay`;
  overlayWindow.loadURL(targetUrl);

  overlayWindow.on('closed', () => {
    overlayWindow = null;
    wantVisible = false;
  });

  return overlayWindow;
}

function hideOverlay() {
  wantVisible = false;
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

function destroyOverlay() {
  wantVisible = false;
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    try {
      overlayWindow.destroy();
    } catch {
    }
    overlayWindow = null;
  }
}

function toggleOverlay(options) {
  if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
    hideOverlay();
    return false;
  }
  createOrShowOverlay(options);
  return true;
}

function getOverlayWindow() {
  return overlayWindow;
}

module.exports = {
  createOrShowOverlay,
  hideOverlay,
  destroyOverlay,
  toggleOverlay,
  getOverlayWindow,
};
