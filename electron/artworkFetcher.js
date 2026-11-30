'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let electronNet = null;
try {
  electronNet = require('electron').net || null;
} catch {
  electronNet = null;
}

const STEAMGRIDDB_API = 'https://www.steamgriddb.com/api/v2';

function httpFetch(url, options) {
  if (electronNet && typeof electronNet.fetch === 'function') {
    return electronNet.fetch(url, options);
  }
  return fetch(url, options);
}

function sanitizeTitleForSearch(rawTitle) {
  return String(rawTitle || '')
    .replace(/[™®©]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(win64|x64|shipping|dx12|dx11|launcher|edition)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMatchName(raw) {
  return sanitizeTitleForSearch(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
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

function isAnimatedAssetUrl(url) {
  const lower = String(url || '').toLowerCase().split('?')[0];
  return lower.endsWith('.webp') && lower.includes('animated');
}

function selectBestCoverGrid(grids) {
  if (!Array.isArray(grids) || grids.length === 0) return null;
  const candidates = grids.filter(
    (g) => g && typeof g.url === 'string' && g.url.startsWith('https://'),
  );
  if (candidates.length === 0) return null;

  const ranked = [...candidates].sort((a, b) => {
    const aPortrait = (a.height || 0) >= (a.width || 0) ? 1 : 0;
    const bPortrait = (b.height || 0) >= (b.width || 0) ? 1 : 0;
    if (aPortrait !== bPortrait) return bPortrait - aPortrait;

    const aExact = a.width === 600 && a.height === 900 ? 1 : 0;
    const bExact = b.width === 600 && b.height === 900 ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;

    const aArea = (a.width || 0) * (a.height || 0);
    const bArea = (b.width || 0) * (b.height || 0);
    if (aArea !== bArea) return bArea - aArea;

    return (b.upvotes || b.score || 0) - (a.upvotes || a.score || 0);
  });

  return ranked[0] || null;
}

function selectBestHeroArtwork(heroes) {
  if (!Array.isArray(heroes) || heroes.length === 0) return null;
  const candidates = heroes.filter((h) => {
    if (!h || typeof h.url !== 'string' || !h.url.startsWith('https://')) return false;
    if (isAnimatedAssetUrl(h.url) || h.mime === 'image/webp' && h.is_animated) return false;
    const w = Number(h.width || 0);
    const height = Number(h.height || 0);
    // Reject portrait cover-like images so hero art is strictly landscape game art
    if (w > 0 && height > 0 && w <= height) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  const ranked = [...candidates].sort((a, b) => {
    const aNonBlur = String(a.style || '').toLowerCase() !== 'blurred' ? 1 : 0;
    const bNonBlur = String(b.style || '').toLowerCase() !== 'blurred' ? 1 : 0;
    if (aNonBlur !== bNonBlur) return bNonBlur - aNonBlur;

    const aw = Number(a.width || 0);
    const ah = Number(a.height || 0);
    const bw = Number(b.width || 0);
    const bh = Number(b.height || 0);

    const aTier = aw >= 3000 || ah >= 1080 ? 3 : aw >= 1920 ? 2 : aw >= 1600 ? 1 : 0;
    const bTier = bw >= 3000 || bh >= 1080 ? 3 : bw >= 1920 ? 2 : bw >= 1600 ? 1 : 0;
    if (aTier !== bTier) return bTier - aTier;

    const aArea = aw * ah;
    const bArea = bw * bh;
    if (aArea !== bArea) return bArea - aArea;

    return (b.upvotes || b.score || 0) - (a.upvotes || a.score || 0);
  });

  return ranked[0] || null;
}

async function fetchSgdbJson(endpointPath, apiKey) {
  const url = `${STEAMGRIDDB_API}${endpointPath}`;
  const res = await httpFetch(url, {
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

  const res = await httpFetch(imageUrl, {
    headers: { Accept: 'image/*,*/*;q=0.8' },
  });
  if (!res.ok) return '';

  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  if (contentType && !contentType.startsWith('image/')) {
    return '';
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf || buf.length < 1024) return '';

  const urlExt = path.extname(parsed.pathname).toLowerCase();
  let ext = '.jpg';
  if (contentType.includes('png') || urlExt === '.png') ext = '.png';
  else if (contentType.includes('webp') || urlExt === '.webp') ext = '.webp';

  const { ensureDirs } = require('./storage');
  const { artworkDir } = ensureDirs();
  const safePrefix = String(prefix || 'cover').replace(/[^a-z0-9_-]/gi, '');
  const fileName = `${safePrefix}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const fullPath = path.join(artworkDir, fileName);

  fs.writeFileSync(fullPath, buf);
  const stat = fs.statSync(fullPath);
  if (!stat || stat.size < 1024) {
    try {
      fs.unlinkSync(fullPath);
    } catch {
    }
    return '';
  }

  return `media://artwork/${fileName}?t=${Date.now()}`;
}

async function resolveSteamGridGameInfo(title, steamAppId, apiKey) {
  const cleanSteamId = String(steamAppId || '').trim();
  if (/^\d+$/.test(cleanSteamId)) {
    try {
      const exact = await fetchSgdbJson(`/games/steam/${cleanSteamId}`, apiKey);
      if (exact?.data?.id) {
        return {
          gameId: exact.data.id,
          steamAppId: cleanSteamId,
        };
      }
    } catch (err) {
      if (err?.code === 'INVALID_API_KEY') throw err;
    }
  }

  const cleanTitle = sanitizeTitleForSearch(title) || String(title || '').trim();
  if (!cleanTitle) return { gameId: null, steamAppId: cleanSteamId || '' };

  const searchJson = await fetchSgdbJson(
    `/search/autocomplete/${encodeURIComponent(cleanTitle)}`,
    apiKey,
  );
  const firstMatch = searchJson?.data?.[0];
  if (!firstMatch?.id) {
    return { gameId: null, steamAppId: cleanSteamId || '' };
  }

  let resolvedSteamId = cleanSteamId;
  if (!resolvedSteamId) {
    try {
      const detail = await fetchSgdbJson(`/games/id/${firstMatch.id}?platformdata=steam`, apiKey);
      const steamPlatformId = detail?.data?.external_platform_data?.steam?.[0]?.id;
      if (steamPlatformId && /^\d+$/.test(String(steamPlatformId))) {
        resolvedSteamId = String(steamPlatformId);
      }
    } catch {
    }
  }

  return {
    gameId: firstMatch.id,
    steamAppId: resolvedSteamId || '',
  };
}

async function searchSteamStoreAppId(title) {
  const cleanTitle = sanitizeTitleForSearch(title) || String(title || '').trim();
  const normQuery = normalizeMatchName(cleanTitle);
  if (!normQuery) return '';

  try {
    const res = await httpFetch(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(cleanTitle)}&l=english&cc=us`,
      { headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return '';
    const json = await res.json();
    const items = Array.isArray(json?.items) ? json.items : [];
    if (items.length === 0) return '';

    const exact = items.find((item) => normalizeMatchName(item?.name) === normQuery);
    const close =
      exact ||
      items.find((item) => {
        const n = normalizeMatchName(item?.name);
        return n && (n.includes(normQuery) || normQuery.includes(n));
      });
    return close?.id ? String(close.id) : '';
  } catch {
    return '';
  }
}

async function fetchSteamStoreHeroCandidates(steamAppId) {
  const cleanId = String(steamAppId || '').trim();
  if (!/^\d+$/.test(cleanId)) return [];

  const urls = [
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${cleanId}/library_hero_2x.jpg`,
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${cleanId}/page_bg_generated_v6b.jpg`,
  ];

  try {
    const res = await httpFetch(
      `https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(cleanId)}&cc=us&l=en`,
      { headers: { Accept: 'application/json' } },
    );
    if (res.ok) {
      const json = await res.json();
      const data = json?.[cleanId]?.data;
      if (data) {
        if (typeof data.background_raw === 'string' && data.background_raw.startsWith('https://')) {
          urls.splice(1, 0, data.background_raw);
        }
        const firstShot = data.screenshots?.[0]?.path_full;
        if (typeof firstShot === 'string' && firstShot.startsWith('https://')) {
          urls.push(firstShot);
        }
      }
    }
  } catch {
  }

  urls.push(
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${cleanId}/library_hero.jpg`,
  );

  return Array.from(new Set(urls));
}

async function downloadFirstValidArtwork(urls, prefix) {
  for (const url of urls) {
    try {
      const localUrl = await downloadImageToArtwork(url, prefix);
      if (localUrl) return localUrl;
    } catch {
    }
  }
  return '';
}

async function fetchGameArtwork({ title, steamAppId, apiKey }) {
  const key = String(apiKey || '').trim();
  let resolvedSteamId = /^\d+$/.test(String(steamAppId || '').trim())
    ? String(steamAppId).trim()
    : '';

  try {
    let sgdbGridRemote = '';
    let sgdbHero = null;

    if (key) {
      const info = await resolveSteamGridGameInfo(title, resolvedSteamId, key);
      if (info.steamAppId) resolvedSteamId = info.steamAppId;

      if (info.gameId) {
        const [gridsExact, anyGrids, heroesJson] = await Promise.all([
          fetchSgdbJson(`/grids/game/${info.gameId}?dimensions=600x900&types=static&limit=8`, key).catch(
            (err) => {
              if (err?.code === 'INVALID_API_KEY') throw err;
              return null;
            },
          ),
          fetchSgdbJson(`/grids/game/${info.gameId}?types=static&limit=12`, key).catch(() => null),
          fetchSgdbJson(`/heroes/game/${info.gameId}?types=static&limit=25`, key).catch(() => null),
        ]);

        const chosenGrid =
          selectBestCoverGrid(gridsExact?.data) || selectBestCoverGrid(anyGrids?.data);
        sgdbGridRemote = chosenGrid?.url || '';
        sgdbHero = selectBestHeroArtwork(heroesJson?.data);
      }
    }

    if (!resolvedSteamId && title) {
      resolvedSteamId = await searchSteamStoreAppId(title);
    }

    const steamHeroCandidates = resolvedSteamId
      ? await fetchSteamStoreHeroCandidates(resolvedSteamId)
      : [];

    const steamCoverCandidates = resolvedSteamId
      ? [
          `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${resolvedSteamId}/library_600x900_2x.jpg`,
          `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${resolvedSteamId}/library_600x900.jpg`,
        ]
      : [];

    const sgdbHeroIsUltraHiRes =
      sgdbHero &&
      String(sgdbHero.style || '').toLowerCase() !== 'blurred' &&
      (Number(sgdbHero.width || 0) >= 2560 || Number(sgdbHero.height || 0) >= 1080);

    const orderedHeroUrls = sgdbHeroIsUltraHiRes
      ? [sgdbHero.url, ...steamHeroCandidates]
      : [
          ...steamHeroCandidates,
          ...(sgdbHero?.url ? [sgdbHero.url] : []),
        ];

    const orderedCoverUrls = sgdbGridRemote
      ? [sgdbGridRemote, ...steamCoverCandidates]
      : steamCoverCandidates;

    const idTag = resolvedSteamId || 'sgdb';
    const [coverUrl, heroUrl] = await Promise.all([
      downloadFirstValidArtwork(orderedCoverUrls, `cover-${idTag}`),
      downloadFirstValidArtwork(orderedHeroUrls, `hero-${idTag}`),
    ]);

    if (!coverUrl && !heroUrl) {
      if (!key) {
        return {
          ok: false,
          coverUrl: '',
          heroUrl: '',
          reason: 'MISSING_API_KEY',
          message: 'Add your SteamGridDB API key in Settings -> API Vault to download cover art.',
        };
      }
      return {
        ok: false,
        coverUrl: '',
        heroUrl: '',
        reason: 'NOT_FOUND',
        message: `No artwork found for "${title}".`,
      };
    }

    const distinctHeroUrl = heroUrl && heroUrl !== coverUrl ? heroUrl : '';

    return {
      ok: true,
      coverUrl,
      cover: coverUrl,
      boxArt: coverUrl,
      heroUrl: distinctHeroUrl,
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
  selectBestHeroArtwork,
  selectBestCoverGrid,
};
