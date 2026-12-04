'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,

  storeGet: () => ipcRenderer.invoke('store:get'),
  storeSet: (partialState) => ipcRenderer.invoke('store:set', partialState),
  secretGetAll: () => ipcRenderer.invoke('secrets:getAll'),
  secretSet: (key, value) => ipcRenderer.invoke('secrets:set', { key, value }),
  wipeAllData: () => ipcRenderer.invoke('store:wipeAll'),

  focusWindow: () => ipcRenderer.invoke('window:focus'),
  startEmailCallbackServer: () => ipcRenderer.invoke('auth:startEmailCallbackServer'),
  stopEmailCallbackServer: () => ipcRenderer.invoke('auth:stopEmailCallbackServer'),

  pickAndCopyMedia: (kind, previousUrl) =>
    ipcRenderer.invoke('media:pickAndCopy', { kind, previousUrl }),
  deleteMediaUrl: (mediaUrl) => ipcRenderer.invoke('media:delete', mediaUrl),
  readMediaForUpload: (mediaUrl) => ipcRenderer.invoke('media:readForUpload', mediaUrl),
  pickExeFile: () => ipcRenderer.invoke('game:pickExe'),
  scanInstalledGames: () => ipcRenderer.invoke('games:scanInstalled'),
  launchExeGame: (game) => ipcRenderer.invoke('game:launch', game),
  forceQuitActiveGame: () => ipcRenderer.invoke('game:forceQuit'),
  getActiveGameState: () => ipcRenderer.invoke('game:activeState'),

  fetchSteamGridArtwork: (payload) => ipcRenderer.invoke('steamgrid:fetch', payload),
  fetchSteamOwnedGames: (steamId64) => ipcRenderer.invoke('steam:ownedGames', steamId64),
  fetchSteamWishlist: (steamId64) => ipcRenderer.invoke('steam:wishlist', steamId64),
  fetchSteamTrophies: (steamId64, appId) =>
    ipcRenderer.invoke('steam:trophies', { steamId64, appId }),
  syncSteamProfile: (payload) => ipcRenderer.invoke('steam:syncProfile', payload),
  autoDetectSteamId: () => ipcRenderer.invoke('steam:autoDetectId'),
  connectSteamGuided: (payload) => ipcRenderer.invoke('steam:connectGuided', payload),

  applyDisplaySettings: (displaySettings) =>
    ipcRenderer.invoke('display:apply', displaySettings),
  getAutoStart: () => ipcRenderer.invoke('system:getAutoStart'),
  setAutoStart: (enabled) => ipcRenderer.invoke('system:setAutoStart', enabled),
  quitApp: () => ipcRenderer.invoke('app:quit'),

  notify: (payload) => ipcRenderer.invoke('notify:native', payload),
  notifyNative: (payload) => ipcRenderer.invoke('notify:native', payload),
  searchGifs: (payload) => ipcRenderer.invoke('gifs:search', payload),
  captureScreenshot: () => ipcRenderer.invoke('screenshot:capture'),
  getScreenSources: () => ipcRenderer.invoke('screen:getSources'),

  toggleOverlay: () => ipcRenderer.invoke('overlay:toggle'),
  sendToggleOverlay: () => ipcRenderer.send('overlay:toggle'),
  closeOverlay: () => ipcRenderer.invoke('overlay:close'),
  registerOverlayShortcut: (accelerator) =>
    ipcRenderer.invoke('overlay:setShortcut', accelerator),

  getDownloads: () => ipcRenderer.invoke('download:list'),
  pauseDownload: (id) => ipcRenderer.invoke('download:pause', id),
  resumeDownload: (id) => ipcRenderer.invoke('download:resume', id),
  cancelDownload: (id) => ipcRenderer.invoke('download:cancel', id),
  revealDownload: (id) => ipcRenderer.invoke('download:reveal', id),

  getUpdaterState: () => ipcRenderer.invoke('updater:getState'),
  checkForSystemUpdate: () => ipcRenderer.invoke('updater:check'),
  restartAndInstallUpdate: () => ipcRenderer.invoke('updater:restartAndInstall'),
  fetchGamingNews: (payload) => ipcRenderer.invoke('news:fetch', payload),
  getDiscordRpcStatus: () => ipcRenderer.invoke('discord:getStatus'),
  configureDiscordRpc: (payload) => ipcRenderer.invoke('discord:configure', payload),
  setDiscordRpcPresence: (payload) => ipcRenderer.invoke('discord:setPresence', payload),

  getEmulatorStatuses: () => ipcRenderer.invoke('emulator:getStatuses'),
  installEmulator: (emulatorId) => ipcRenderer.invoke('emulator:installOrUpdate', emulatorId),
  cancelEmulatorInstall: (emulatorId) => ipcRenderer.invoke('emulator:cancelInstall', emulatorId),
  uninstallEmulator: (emulatorId) => ipcRenderer.invoke('emulator:uninstall', emulatorId),
  openEmulatorApp: (emulatorId) => ipcRenderer.invoke('emulator:openApp', emulatorId),
  openEmulatorFolder: (emulatorId, kind) =>
    ipcRenderer.invoke('emulator:openFolder', { emulatorId, kind }),
  pickCustomEmulatorExecutable: (emulatorId) =>
    ipcRenderer.invoke('emulator:pickCustomExecutable', emulatorId),
  pickEmulatorGame: (emulatorId, pickFolder) =>
    ipcRenderer.invoke('emulator:pickGame', { emulatorId, pickFolder }),
  scanEmulatorFolder: (emulatorId) => ipcRenderer.invoke('emulator:scanFolder', emulatorId),

  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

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
  onDiscordRpcStatus: (cb) => {
    const handler = (_e, status) => cb(status);
    ipcRenderer.on('discord:statusChanged', handler);
    return () => ipcRenderer.removeListener('discord:statusChanged', handler);
  },
  onEmulatorProgress: (cb) => {
    const handler = (_e, progress) => cb(progress);
    ipcRenderer.on('emulator:progress', handler);
    return () => ipcRenderer.removeListener('emulator:progress', handler);
  },
  onEmulatorStatusesChanged: (cb) => {
    const handler = (_e, statuses) => cb(statuses);
    ipcRenderer.on('emulator:statusesChanged', handler);
    return () => ipcRenderer.removeListener('emulator:statusesChanged', handler);
  },
});
