'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { net } = require('electron');
const { ensureDirs } = require('./storage');

const STEAMGRIDDB_API = 'https://www.steamgriddb.com/api/v2';

function sanitizeTitleForSearch(rawTitle) {
  return String(rawTitle || '')
    .replace(/[™®©]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(win64|x64|shipping|dx12|dx11|launcher|edition)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isDisallowedHostname(hostname) {
  const lower = String(hostname || '').toLowerCase();
  if (!lower || lower === 'localhost' || lower.endsWith('.local')) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(lower)) return true;
  if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd')) return true;
  return false;
}

async function fetchSgdbJson(endpointPath, apiKey) {
  const url = `${STEAMGRIDDB_API}${endpointPath}`;
  const res = await net.fetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401 || res.status === 403) {
    const err = new Error('Invalid or unauthorized SteamGridDB API key.');
    err.code = 'INVALID_API_KEY';
    throw err;
  }

  if (!res.ok) {
    const err = new Error(`SteamGridDB HTTP ${res.status}`);
    err.code = 'NETWORK_ERROR';
    throw err;
  }

  return res.json();
}

async function downloadImageToArtwork(imageUrl, prefix) {
  if (!imageUrl) return '';
  let parsed;
  try {
    parsed = new URL(imageUrl);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'https:' || isDisallowedHostname(parsed.hostname)) {
    return '';
  }

  const res = await net.fetch(imageUrl, {
    headers: { Accept: 'image/*,*/*;q=0.8' },
  });
  if (!res.ok) return '';

  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf || buf.length === 0) return '';

  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  const urlExt = path.extname(parsed.pathname).toLowerCase();
  let ext = '.jpg';
  if (contentType.includes('png') || urlExt === '.png') ext = '.png';
  else if (contentType.includes('webp') || urlExt === '.webp') ext = '.webp';

  const { artworkDir } = ensureDirs();
  const safePrefix = String(prefix || 'cover').replace(/[^a-z0-9_-]/gi, '');
  const fileName = `${safePrefix}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const fullPath = path.join(artworkDir, fileName);

  fs.writeFileSync(fullPath, buf);
  const stat = fs.statSync(fullPath);
  if (!stat || stat.size <= 0) {
    try {
      fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup failure
    }
    return '';
  }

  return `media://artwork/${fileName}?t=${Date.now()}`;
}

async function resolveSteamGridGameId(title, steamAppId, apiKey) {
  const cleanSteamId = String(steamAppId || '').trim();
  if (/^\d+$/.test(cleanSteamId)) {
    try {
      const exact = await fetchSgdbJson(`/games/steam/${cleanSteamId}`, apiKey);
      if (exact?.data?.id) {
        return exact.data.id;
      }
    } catch (err) {
      if (err?.code === 'INVALID_API_KEY') throw err;
    }
  }

  const cleanTitle = sanitizeTitleForSearch(title) || String(title || '').trim();
  if (!cleanTitle) return null;

  const searchJson = await fetchSgdbJson(
    `/search/autocomplete/${encodeURIComponent(cleanTitle)}`,
    apiKey,
  );
  return searchJson?.data?.[0]?.id ?? null;
}

async function fetchGameArtwork({ title, steamAppId, apiKey }) {
  const key = String(apiKey || '').trim();
  if (!key) {
    return {
      ok: false,
      coverUrl: '',
      heroUrl: '',
      reason: 'MISSING_API_KEY',
      message: 'Add your SteamGridDB API key in Settings -> API Vault to download cover art.',
    };
  }

  try {
    const gameId = await resolveSteamGridGameId(title, steamAppId, key);
    if (!gameId) {
      return {
        ok: false,
        coverUrl: '',
        heroUrl: '',
        reason: 'NOT_FOUND',
        message: `No SteamGridDB match found for "${title}".`,
      };
    }

    // 1. Primary vertical 600x900 grid
    let gridsJson = await fetchSgdbJson(
      `/grids/game/${gameId}?dimensions=600x900&limit=5`,
      key,
    ).catch((err) => {
      if (err?.code === 'INVALID_API_KEY') throw err;
      return null;
    });

    // 2. Fallback to any vertical static grid if 600x900 is empty
    if (!gridsJson?.data?.length) {
      const anyGrids = await fetchSgdbJson(
        `/grids/game/${gameId}?types=static&limit=10`,
        key,
      ).catch(() => null);
      const vertical =
        anyGrids?.data?.find((g) => (g.height || 0) >= (g.width || 0)) ||
        anyGrids?.data?.[0];
      if (vertical) {
        gridsJson = { data: [vertical] };
      }
    }

    const heroesJson = await fetchSgdbJson(`/heroes/game/${gameId}?limit=3`, key).catch(
      () => null,
    );

    const gridUrl = gridsJson?.data?.[0]?.url || '';
    const heroRemote = heroesJson?.data?.[0]?.url || '';

    const [coverUrl, heroUrl] = await Promise.all([
      downloadImageToArtwork(gridUrl, `cover-${gameId}`).catch(() => ''),
      downloadImageToArtwork(heroRemote, `hero-${gameId}`).catch(() => ''),
    ]);

    if (!coverUrl && !heroUrl) {
      return {
        ok: false,
        coverUrl: '',
        heroUrl: '',
        reason: 'NOT_FOUND',
        message: `SteamGridDB matched "${title}", but returned no downloadable artwork.`,
      };
    }

    return {
      ok: true,
      coverUrl,
      cover: coverUrl,
      boxArt: coverUrl,
      heroUrl,
    };
  } catch (err) {
    const reason =
      err?.code === 'INVALID_API_KEY' ? 'INVALID_API_KEY' : 'NETWORK_ERROR';
    return {
      ok: false,
      coverUrl: '',
      heroUrl: '',
      reason,
      message: err?.message || 'Failed to download artwork from SteamGridDB.',
    };
  }
}

module.exports = {
  fetchGameArtwork,
};
