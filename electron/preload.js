'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,

  // Persistence & Encrypted Secrets (Windows DPAPI via safeStorage)
  storeGet: () => ipcRenderer.invoke('store:get'),
  storeSet: (partialState) => ipcRenderer.invoke('store:set', partialState),
  secretGetAll: () => ipcRenderer.invoke('secrets:getAll'),
  secretSet: (key, value) => ipcRenderer.invoke('secrets:set', { key, value }),
  wipeAllData: () => ipcRenderer.invoke('store:wipeAll'),

  // Window Focus
  focusWindow: () => ipcRenderer.invoke('window:focus'),

  // Local Media & .exe + Steam/Epic Library
  pickAndCopyMedia: (kind, previousUrl) =>
    ipcRenderer.invoke('media:pickAndCopy', { kind, previousUrl }),
  deleteMediaUrl: (mediaUrl) => ipcRenderer.invoke('media:delete', mediaUrl),
  pickExeFile: () => ipcRenderer.invoke('game:pickExe'),
  scanInstalledGames: () => ipcRenderer.invoke('games:scanInstalled'),
  launchExeGame: (game) => ipcRenderer.invoke('game:launch', game),
  forceQuitActiveGame: () => ipcRenderer.invoke('game:forceQuit'),
  getActiveGameState: () => ipcRenderer.invoke('game:activeState'),

  // Artwork & Official Steam Web API
  fetchSteamGridArtwork: (payload) => ipcRenderer.invoke('steamgrid:fetch', payload),
  fetchSteamOwnedGames: (steamId64) => ipcRenderer.invoke('steam:ownedGames', steamId64),
  fetchSteamWishlist: (steamId64) => ipcRenderer.invoke('steam:wishlist', steamId64),
  fetchSteamTrophies: (steamId64, appId) =>
    ipcRenderer.invoke('steam:trophies', { steamId64, appId }),
  syncSteamProfile: (payload) => ipcRenderer.invoke('steam:syncProfile', payload),
  autoDetectSteamId: () => ipcRenderer.invoke('steam:autoDetectId'),
  connectSteamGuided: (payload) => ipcRenderer.invoke('steam:connectGuided', payload),

  // Display & Window Settings
  applyDisplaySettings: (displaySettings) =>
    ipcRenderer.invoke('display:apply', displaySettings),
  quitApp: () => ipcRenderer.invoke('app:quit'),

  // Notifications & Screenshot
  notifyNative: (payload) => ipcRenderer.invoke('notify:native', payload),
  captureScreenshot: () => ipcRenderer.invoke('screenshot:capture'),

  // Overlay & Shortcut
  toggleOverlay: () => ipcRenderer.invoke('overlay:toggle'),
  closeOverlay: () => ipcRenderer.invoke('overlay:close'),
  registerOverlayShortcut: (accelerator) =>
    ipcRenderer.invoke('overlay:setShortcut', accelerator),

  // Download Manager
  getDownloads: () => ipcRenderer.invoke('download:list'),
  pauseDownload: (id) => ipcRenderer.invoke('download:pause', id),
  resumeDownload: (id) => ipcRenderer.invoke('download:resume', id),
  cancelDownload: (id) => ipcRenderer.invoke('download:cancel', id),
  revealDownload: (id) => ipcRenderer.invoke('download:reveal', id),

  // Event Subscriptions
  onGameStateChange: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('game:stateChanged', handler);
    return () => ipcRenderer.removeListener('game:stateChanged', handler);
  },
  onDownloadsUpdate: (cb) => {
    const handler = (_e, list) => cb(list);
    ipcRenderer.on('download:list', handler);
    return () => ipcRenderer.removeListener('download:list', handler);
  },
  onDownloadBlocked: (cb) => {
    const handler = (_e, info) => cb(info);
    ipcRenderer.on('download:blocked', handler);
    return () => ipcRenderer.removeListener('download:blocked', handler);
  },
  onOverlayToggled: (cb) => {
    const handler = (_e, open) => cb(open);
    ipcRenderer.on('overlay:toggled', handler);
    return () => ipcRenderer.removeListener('overlay:toggled', handler);
  },
});
