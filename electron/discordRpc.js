'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const crypto = require('crypto');

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const DEFAULT_CLIENT_ID = String(
  process.env.AETHERPLAY_DISCORD_CLIENT_ID ||
    process.env.VITE_DISCORD_CLIENT_ID ||
    '',
).trim();

function isValidDiscordClientId(raw) {
  return /^\d{17,22}$/.test(String(raw || '').trim());
}

function encodeDiscordFrame(op, payload) {
  const json = JSON.stringify(payload);
  const body = Buffer.from(json, 'utf8');
  const packet = Buffer.alloc(8 + body.length);
  packet.writeInt32LE(op, 0);
  packet.writeInt32LE(body.length, 4);
  body.copy(packet, 8);
  return packet;
}

function getCandidateIpcPaths() {
  if (process.platform === 'win32') {
    const out = [];
    for (let i = 0; i < 10; i += 1) {
      out.push(`\\\\?\\pipe\\discord-ipc-${i}`);
    }
    return out;
  }

  const baseDir =
    process.env.XDG_RUNTIME_DIR ||
    process.env.TMPDIR ||
    process.env.TMP ||
    process.env.TEMP ||
    '/tmp';
  const dirs = [
    baseDir,
    path.join(baseDir, 'app', 'com.discordapp.Discord'),
    path.join(baseDir, 'snap.discord'),
  ];
  const out = [];
  for (const dir of dirs) {
    for (let i = 0; i < 10; i += 1) {
      out.push(path.join(dir, `discord-ipc-${i}`));
    }
  }
  return out;
}

function clampPresenceText(raw, fallback = '') {
  const clean = String(raw || '').trim();
  if (!clean) return fallback;
  if (clean.length <= 128) return clean;
  return `${clean.slice(0, 125).trimEnd()}...`;
}

class DiscordRpcClient {
  constructor() {
    this.enabled = true;
    this.showBrowsing = true;
    this.showElapsed = true;
    this.clientId = isValidDiscordClientId(DEFAULT_CLIENT_ID) ? DEFAULT_CLIENT_ID : '';

    this.socket = null;
    this.connecting = false;
    this.ready = false;
    this.discordUser = null;
    this.lastError = null;
    this.rxBuffer = Buffer.alloc(0);

    this.reconnectTimer = null;
    this.reconnectDelayMs = 5000;
    this.sessionStartedAtMs = Date.now();

    this.desiredPresence = {
      mode: 'browsing',
      libraryCount: 0,
      username: '',
    };
    this.statusListeners = new Set();
  }

  onStatusChange(listener) {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  emitStatus() {
    const snap = this.getStatus();
    for (const listener of this.statusListeners) {
      try {
        listener(snap);
      } catch {
      }
    }
  }

  buildActivityObject() {
    if (!this.enabled) return undefined;
    const p = this.desiredPresence || {};

    if (p.mode === 'playing' && p.gameTitle) {
      const sourceLabel =
        p.gameSource === 'steam'
          ? 'Steam'
          : p.gameSource === 'epic'
            ? 'Epic Games'
            : p.gameSource === 'ps3'
              ? 'PS3 · RPCS3'
              : p.gameSource === 'ps2'
                ? 'PS2 · PCSX2'
                : 'PC Game';
      const activity = {
        details: clampPresenceText(`Playing ${p.gameTitle}`),
        state: clampPresenceText(`${sourceLabel} · AetherPlay`),
        assets: {
          large_image: 'aetherplay',
          large_text: clampPresenceText(p.gameTitle, 'AetherPlay'),
        },
        instance: false,
      };
      if (this.showElapsed) {
        const startMs = Number.isFinite(p.startedAtMs) ? p.startedAtMs : Date.now();
        activity.timestamps = { start: Math.floor(startMs / 1000) };
      }
      return activity;
    }

    if (!this.showBrowsing) {
      return undefined;
    }

    const count = Number.isFinite(p.libraryCount) ? p.libraryCount : 0;
    const details = p.selectedGameTitle
      ? `Viewing ${p.selectedGameTitle}`
      : count > 0
        ? `Browsing Library (${count} ${count === 1 ? 'Title' : 'Titles'})`
        : 'In AetherPlay Dashboard';
    const state = p.username ? `${p.username} · AetherPlay` : 'AetherPlay Console';

    const activity = {
      details: clampPresenceText(details),
      state: clampPresenceText(state),
      assets: {
        large_image: 'aetherplay',
        large_text: 'AetherPlay Launcher',
      },
      instance: false,
    };

    if (this.showElapsed) {
      activity.timestamps = { start: Math.floor(this.sessionStartedAtMs / 1000) };
    }
    return activity;
  }

  getStatus() {
    const activity = this.buildActivityObject();
    const hasClientId = isValidDiscordClientId(this.clientId);
    let statusText = 'Disabled';

    if (!this.enabled) {
      statusText = 'Disabled';
    } else if (!hasClientId) {
      statusText = 'Enter your Discord Application ID to broadcast live';
    } else if (this.ready) {
      statusText = this.discordUser
        ? `Connected as ${this.discordUser}`
        : 'Connected to Discord';
    } else if (this.lastError) {
      statusText = this.lastError;
    } else if (this.connecting) {
      statusText = 'Connecting to Discord desktop client...';
    } else {
      statusText = 'Waiting for Discord desktop client';
    }

    return {
      supported: true,
      enabled: this.enabled,
      connected: this.ready,
      hasClientId,
      clientId: this.clientId,
      discordUser: this.discordUser,
      statusText,
      currentDetails: activity?.details || '',
      currentState: activity?.state || '',
    };
  }

  configure(opts = {}) {
    if (typeof opts.enabled === 'boolean') {
      this.enabled = opts.enabled;
    }
    if (typeof opts.showBrowsing === 'boolean') {
      this.showBrowsing = opts.showBrowsing;
    }
    if (typeof opts.showElapsed === 'boolean') {
      this.showElapsed = opts.showElapsed;
    }
    if (opts.clientId !== undefined) {
      const nextId = String(opts.clientId || '').trim();
      const validNext = isValidDiscordClientId(nextId) ? nextId : '';
      if (validNext !== this.clientId) {
        this.clientId = validNext;
        this.lastError = null;
        this.disconnectSocket();
      }
    }

    if (!this.enabled || !isValidDiscordClientId(this.clientId)) {
      this.clearActivityAndDisconnect();
      this.emitStatus();
      return this.getStatus();
    }

    if (!this.ready && !this.connecting) {
      this.reconnectDelayMs = 4000;
      void this.connect();
    } else if (this.ready) {
      this.pushActivityFrame();
    }

    this.emitStatus();
    return this.getStatus();
  }

  setPresence(nextPresence = {}) {
    this.desiredPresence = {
      ...this.desiredPresence,
      ...nextPresence,
    };

    if (!this.enabled || !isValidDiscordClientId(this.clientId)) {
      this.emitStatus();
      return this.getStatus();
    }

    if (this.ready) {
      this.pushActivityFrame();
    } else if (!this.connecting) {
      void this.connect();
    }

    this.emitStatus();
    return this.getStatus();
  }

  pushActivityFrame() {
    if (!this.socket || this.socket.destroyed || !this.ready) return;
    const activity = this.buildActivityObject();
    const payload = {
      cmd: 'SET_ACTIVITY',
      args: activity ? { pid: process.pid, activity } : { pid: process.pid },
      nonce: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    };
    try {
      this.socket.write(encodeDiscordFrame(OP_FRAME, payload));
    } catch {
    }
  }

  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  scheduleReconnect() {
    this.clearReconnectTimer();
    if (!this.enabled || !isValidDiscordClientId(this.clientId)) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(20000, Math.round(this.reconnectDelayMs * 1.4));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  disconnectSocket() {
    this.clearReconnectTimer();
    this.connecting = false;
    this.ready = false;
    this.discordUser = null;
    this.rxBuffer = Buffer.alloc(0);
    const sock = this.socket;
    this.socket = null;
    if (sock && !sock.destroyed) {
      try {
        sock.end();
      } catch {
      }
      try {
        sock.destroy();
      } catch {
      }
    }
  }

  clearActivityAndDisconnect() {
    this.clearReconnectTimer();
    if (this.socket && !this.socket.destroyed && this.ready) {
      try {
        this.socket.write(
          encodeDiscordFrame(OP_FRAME, {
            cmd: 'SET_ACTIVITY',
            args: { pid: process.pid },
            nonce: `${Date.now()}`,
          }),
        );
      } catch {
      }
    }
    this.disconnectSocket();
  }

  async connect() {
    if (this.connecting || this.ready) return;
    if (!this.enabled || !isValidDiscordClientId(this.clientId)) return;

    this.connecting = true;
    this.emitStatus();

    const candidates = getCandidateIpcPaths();
    let connectedSocket = null;

    for (const pipePath of candidates) {
      if (process.platform !== 'win32' && !fs.existsSync(pipePath)) {
        continue;
      }
      // eslint-disable-next-line no-await-in-loop
      const sock = await new Promise((resolve) => {
        const client = net.createConnection(pipePath);
        const timer = setTimeout(() => {
          client.destroy();
          resolve(null);
        }, 700);
        client.once('connect', () => {
          clearTimeout(timer);
          resolve(client);
        });
        client.once('error', () => {
          clearTimeout(timer);
          client.destroy();
          resolve(null);
        });
      });

      if (sock) {
        connectedSocket = sock;
        break;
      }
    }

    if (!connectedSocket) {
      this.connecting = false;
      this.ready = false;
      this.lastError = 'Discord desktop client not running';
      this.emitStatus();
      this.scheduleReconnect();
      return;
    }

    this.socket = connectedSocket;
    this.rxBuffer = Buffer.alloc(0);

    connectedSocket.on('data', (chunk) => {
      this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);
      while (this.rxBuffer.length >= 8) {
        const op = this.rxBuffer.readInt32LE(0);
        const len = this.rxBuffer.readInt32LE(4);
        if (len < 0 || len > 1024 * 1024) {
          this.disconnectSocket();
          this.scheduleReconnect();
          return;
        }
        if (this.rxBuffer.length < 8 + len) break;
        const bodySlice = this.rxBuffer.subarray(8, 8 + len).toString('utf8');
        this.rxBuffer = this.rxBuffer.subarray(8 + len);

        let parsed = null;
        try {
          parsed = JSON.parse(bodySlice);
        } catch {
          parsed = null;
        }

        if (op === OP_PING) {
          try {
            connectedSocket.write(encodeDiscordFrame(OP_PONG, parsed || {}));
          } catch {
          }
        } else if (op === OP_CLOSE) {
          this.lastError = parsed?.message || 'Rejected by Discord (check Application ID)';
          this.disconnectSocket();
          this.emitStatus();
          if (!String(this.lastError).toLowerCase().includes('invalid client id')) {
            this.scheduleReconnect();
          }
          return;
        } else if (op === OP_FRAME && parsed) {
          if (parsed.cmd === 'DISPATCH' && parsed.evt === 'READY') {
            this.connecting = false;
            this.ready = true;
            this.lastError = null;
            this.reconnectDelayMs = 5000;
            const u = parsed.data?.user;
            this.discordUser = u?.username
              ? u.discriminator && u.discriminator !== '0'
                ? `${u.username}#${u.discriminator}`
                : `@${u.username}`
              : null;
            this.pushActivityFrame();
            this.emitStatus();
          } else if (parsed.evt === 'ERROR') {
            this.lastError = parsed.data?.message || 'Discord RPC error';
            this.emitStatus();
          }
        }
      }
    });

    connectedSocket.once('close', () => {
      const wasActive = this.ready || this.connecting;
      this.connecting = false;
      this.ready = false;
      this.discordUser = null;
      this.socket = null;
      if (wasActive && this.enabled && isValidDiscordClientId(this.clientId)) {
        this.emitStatus();
        this.scheduleReconnect();
      }
    });

    connectedSocket.on('error', () => {
    });

    try {
      connectedSocket.write(
        encodeDiscordFrame(OP_HANDSHAKE, {
          v: 1,
          client_id: this.clientId,
        }),
      );
    } catch {
      this.disconnectSocket();
      this.scheduleReconnect();
    }
  }

  shutdown() {
    this.clearActivityAndDisconnect();
  }
}

module.exports = new DiscordRpcClient();
module.exports.isValidDiscordClientId = isValidDiscordClientId;
