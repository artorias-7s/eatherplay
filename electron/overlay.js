'use strict';

const path = require('path');
const { BrowserWindow, screen } = require('electron');

let overlayWindow = null;

function createOrShowOverlay({ isDev, devServerUrl, distIndexHtml }) {
  const primary = screen.getPrimaryDisplay();
  const { x, y, width, height } = primary.bounds;

  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setBounds({ x, y, width, height });
    overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    overlayWindow.show();
    overlayWindow.focus();
    return overlayWindow;
  }

  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    skipTaskbar: true,
    focusable: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false,
    },
  });

  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const targetUrl = isDev
    ? `${devServerUrl}#/overlay`
    : `file://${distIndexHtml}#/overlay`;
  overlayWindow.loadURL(targetUrl);

  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });

  return overlayWindow;
}

function hideOverlay() {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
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
  toggleOverlay,
  getOverlayWindow,
};
