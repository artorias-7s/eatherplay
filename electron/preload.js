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

  // Window Focus & Email Confirmation Callback
  focusWindow: () => ipcRenderer.invoke('window:focus'),
  startEmailCallbackServer: () => ipcRenderer.invoke('auth:startEmailCallbackServer'),
  stopEmailCallbackServer: () => ipcRenderer.invoke('auth:stopEmailCallbackServer'),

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

  // Notifications, GIF Search & Screenshot
  notify: (payload) => ipcRenderer.invoke('notify:native', payload),
  notifyNative: (payload) => ipcRenderer.invoke('notify:native', payload),
  searchGifs: (payload) => ipcRenderer.invoke('gifs:search', payload),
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

  // System Auto-Updater
  getUpdaterState: () => ipcRenderer.invoke('updater:getState'),
  checkForSystemUpdate: () => ipcRenderer.invoke('updater:check'),
  restartAndInstallUpdate: () => ipcRenderer.invoke('updater:restartAndInstall'),

  // Event Subscriptions
  onGameStateChange: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('game:stateChanged', handler);
    return () => ipcRenderer.removeListener('game:stateChanged', handler);
  },
  onGameArtworkUpdated: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('game:artworkUpdated', handler);
    return () => ipcRenderer.removeListener('game:artworkUpdated', handler);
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
  onUpdaterState: (cb) => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('updater:state', handler);
    return () => ipcRenderer.removeListener('updater:state', handler);
  },
  onAuthConfirmedSignal: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('auth:confirmedSignal', handler);
    return () => ipcRenderer.removeListener('auth:confirmedSignal', handler);
  },
});
