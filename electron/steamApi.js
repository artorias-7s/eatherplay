'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ensureDirs } = require('./storage');
const { fetchGameArtwork } = require('./artworkFetcher');
const {
  resolveSteamRoot,
  queryWindowsRegistryDword,
} = require('./gameScanner');

const STEAM_API = 'https://api.steampowered.com';
const STEAM_STORE = 'https://store.steampowered.com';
const STEAM_ID64_BASE = BigInt('76561197960265728');

async function fetchJson(url, headers = {}) {
  const parsed = new URL(url);
  if (
    parsed.protocol !== 'https:' ||
    (parsed.hostname !== 'www.steamgriddb.com' &&
      parsed.hostname !== 'api.steampowered.com' &&
      parsed.hostname !== 'store.steampowered.com')
  ) {
    throw new Error('Disallowed external API host');
  }

  const res = await fetch(url, { headers });
  const text = await res.text();
  let parsedBody = null;
  try {
    parsedBody = text ? JSON.parse(text) : null;
  } catch {
    parsedBody = null;
  }

  if (!res.ok) {
    const apiErr =
      parsedBody?.playerstats?.error ||
      parsedBody?.error ||
      (res.status === 401 || res.status === 403
        ? 'Invalid Steam Web API Key or private Steam profile'
        : `HTTP ${res.status} from ${parsed.hostname}`);
    const err = new Error(apiErr);
    err.status = res.status;
    err.body = parsedBody;
    throw err;
  }

  return parsedBody;
}

async function fetchSteamGridArtwork(payload, apiKey) {
  if (typeof payload === 'string') {
    return fetchGameArtwork({ title: payload, apiKey });
  }
  return fetchGameArtwork({
    title: payload?.title || '',
    steamAppId: payload?.steamAppId,
    apiKey,
  });
}

async function fetchSteamPlayerSummary(steamApiKey, steamId64) {
  const key = String(steamApiKey || '').trim();
  const id = String(steamId64 || '').trim();
  if (!key) throw new Error('Steam Web API Key is missing. Add it in Settings → API Vault.');
  if (!/^\d{17}$/.test(id)) {
    throw new Error('SteamID64 must be a 17-digit number (e.g. 76561198000000000).');
  }

  const url = `${STEAM_API}/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(
    key,
  )}&steamids=${encodeURIComponent(id)}`;
  const json = await fetchJson(url);
  const player = json?.response?.players?.[0];
  if (!player) {
    throw new Error('Steam profile not found. Check your 17-digit SteamID64.');
  }

  return {
    steamId64: String(player.steamid || id),
    personaName: String(player.personaname || 'Steam Player'),
    avatarUrl: String(player.avatarfull || player.avatarmedium || player.avatar || ''),
    profileUrl: String(player.profileurl || ''),
    communityVisibilityState: Number(player.communityvisibilitystate || 1),
  };
}

async function fetchSteamOwnedGames(steamApiKey, steamId64) {
  const key = String(steamApiKey || '').trim();
  const id = String(steamId64 || '').trim();
  if (!key || !id) return [];

  const url = `${STEAM_API}/IPlayerService/GetOwnedGames/v0001/?key=${encodeURIComponent(
    key,
  )}&steamid=${encodeURIComponent(
    id,
  )}&include_appinfo=1&include_played_free_games=1&format=json`;

  const json = await fetchJson(url);
  const games = json?.response?.games || [];
  return [...games]
    .sort((a, b) => (b.playtime_forever || 0) - (a.playtime_forever || 0))
    .map((g) => ({
      appId: String(g.appid),
      name: g.name || `App ${g.appid}`,
      playtimeHours: Number(((g.playtime_forever || 0) / 60).toFixed(1)),
      coverUrl: `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${g.appid}/library_600x900_2x.jpg`,
    }));
}

async function fetchSteamWishlist(steamApiKey, steamId64) {
  const key = String(steamApiKey || '').trim();
  const id = String(steamId64 || '').trim();
  if (!id) return [];

  // 1. Try public store wishlistdata endpoint first (contains titles & capsule images)
  try {
    const legacyUrl = `${STEAM_STORE}/wishlist/profiles/${encodeURIComponent(
      id,
    )}/wishlistdata/?p=0`;
    const legacy = await fetchJson(legacyUrl);
    if (legacy && typeof legacy === 'object' && legacy.success !== 2 && !Array.isArray(legacy)) {
      const entries = Object.entries(legacy);
      if (entries.length > 0) {
        return entries.slice(0, 40).map(([appId, data]) => ({
          id: `steam-wish-${appId}`,
          steamAppId: String(appId),
          title: String(data?.name || `Steam App ${appId}`),
          coverUrl: `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900_2x.jpg`,
          source: 'steam',
          createdAt: new Date().toISOString(),
        }));
      }
    }
  } catch {
    // Fallback to official Steam Web API IWishlistService below
  }

  // 2. Official IWishlistService endpoint (handles accounts where legacy wishlistdata is retired/empty)
  if (!key) return [];
  try {
    const url = `${STEAM_API}/IWishlistService/GetWishlist/v1/?key=${encodeURIComponent(
      key,
    )}&steamid=${encodeURIComponent(id)}`;
    const json = await fetchJson(url);
    const items = json?.response?.items || [];
    if (items.length === 0) return [];

    const topItems = items.slice(0, 30);
    // Resolve app titles for top 12 items safely in parallel
    const titleMap = new Map();
    await Promise.all(
      topItems.slice(0, 12).map(async (item) => {
        try {
          const detail = await fetchJson(
            `${STEAM_STORE}/api/appdetails?appids=${encodeURIComponent(item.appid)}&filters=basic`,
          );
          const name = detail?.[String(item.appid)]?.data?.name;
          if (name) titleMap.set(String(item.appid), name);
        } catch {
          // Ignore individual store title lookup failures
        }
      }),
    );

    return topItems.map((item) => {
      const appId = String(item.appid);
      return {
        id: `steam-wish-${appId}`,
        steamAppId: appId,
        title: titleMap.get(appId) || `Steam App ${appId}`,
        coverUrl: `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900_2x.jpg`,
        source: 'steam',
        createdAt: new Date().toISOString(),
      };
    });
  } catch {
    // Private or empty wishlist should not break profile sync
    return [];
  }
}

async function fetchSteamTrophies(steamApiKey, steamId64, appId, fallbackGameName = '') {
  const key = String(steamApiKey || '').trim();
  const id = String(steamId64 || '').trim();
  if (!key || !id || !appId) {
    return {
      gameName: fallbackGameName || `App ${appId}`,
      achievements: [],
      summary: { bronze: 0, silver: 0, gold: 0, platinum: false, completionPct: 0 },
    };
  }

  const [playerRes, schemaRes] = await Promise.all([
    fetchJson(
      `${STEAM_API}/ISteamUserStats/GetPlayerAchievements/v0001/?appid=${encodeURIComponent(
        appId,
      )}&key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(id)}`,
    ),
    fetchJson(
      `${STEAM_API}/ISteamUserStats/GetSchemaForGame/v2/?key=${encodeURIComponent(
        key,
      )}&appid=${encodeURIComponent(appId)}`,
    ).catch(() => null),
  ]);

  if (playerRes?.playerstats?.success === false) {
    throw new Error(playerRes.playerstats.error || 'Unable to load Steam achievements');
  }

  const rawList = playerRes?.playerstats?.achievements || [];
  const schemaMap = new Map(
    (schemaRes?.game?.availableGameStats?.achievements || []).map((a) => [a.name, a]),
  );

  let bronze = 0;
  let silver = 0;
  let gold = 0;

  const achievements = rawList.map((ach, idx) => {
    const schema = schemaMap.get(ach.apiname);
    const unlocked = ach.achieved === 1;
    const tier = idx % 10 === 0 ? 'gold' : idx % 3 === 0 ? 'silver' : 'bronze';
    if (unlocked) {
      if (tier === 'gold') gold += 1;
      else if (tier === 'silver') silver += 1;
      else bronze += 1;
    }
    return {
      apiName: ach.apiname,
      title: schema?.displayName || ach.name || ach.apiname,
      description: schema?.description || '',
      iconUrl: unlocked ? schema?.icon || '' : schema?.icongray || '',
      unlocked,
      unlockTime: ach.unlocktime || 0,
      tier,
    };
  });

  const unlockedCount = achievements.filter((a) => a.unlocked).length;
  const platinum = achievements.length > 0 && unlockedCount === achievements.length;

  return {
    gameName: playerRes?.playerstats?.gameName || fallbackGameName || `App ${appId}`,
    achievements,
    summary: {
      bronze,
      silver,
      gold,
      platinum,
      completionPct:
        achievements.length > 0
          ? Math.round((unlockedCount / achievements.length) * 100)
          : 0,
    },
  };
}

async function syncSteamProfile({ apiKey, steamId }) {
  const cleanKey = String(apiKey || '').trim();
  const cleanId = String(steamId || '').trim();

  // 1. Verify Steam API key & 17-digit SteamID64 via GetPlayerSummaries
  const player = await fetchSteamPlayerSummary(cleanKey, cleanId);
  let isPrivate = player.communityVisibilityState !== 3;

  // 2. Fetch owned games
  let ownedGames = [];
  try {
    ownedGames = await fetchSteamOwnedGames(cleanKey, cleanId);
    if (ownedGames.length === 0) {
      // Steam returns empty response when Game Details privacy is Private/Friends Only
      isPrivate = true;
    }
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      throw err;
    }
  }

  // 3. Fetch real achievements/trophies for top played games (batched cleanly)
  const playedCandidates = ownedGames.filter((g) => g.playtimeHours > 0).slice(0, 12);
  const trophyTargets =
    playedCandidates.length > 0 ? playedCandidates : ownedGames.slice(0, 6);

  const gameTrophies = [];
  let bronzeTotal = 0;
  let silverTotal = 0;
  let goldTotal = 0;
  let platinumTotal = 0;
  let unlockedTotal = 0;
  let totalAchCount = 0;

  for (let i = 0; i < trophyTargets.length; i += 4) {
    const chunk = trophyTargets.slice(i, i + 4);
    const results = await Promise.all(
      chunk.map(async (g) => {
        try {
          const report = await fetchSteamTrophies(cleanKey, cleanId, g.appId, g.name);
          if (report.achievements.length === 0) return null;
          const unlockedCount = report.achievements.filter((a) => a.unlocked).length;
          return {
            appId: g.appId,
            gameName: report.gameName || g.name,
            bronze: report.summary.bronze,
            silver: report.summary.silver,
            gold: report.summary.gold,
            platinum: report.summary.platinum,
            unlockedCount,
            totalCount: report.achievements.length,
            completionPct: report.summary.completionPct,
            achievements: report.achievements,
          };
        } catch (err) {
          if (String(err.message || '').toLowerCase().includes('not public')) {
            isPrivate = true;
          }
          return null;
        }
      }),
    );

    for (const r of results) {
      if (!r) continue;
      gameTrophies.push(r);
      bronzeTotal += r.bronze;
      silverTotal += r.silver;
      goldTotal += r.gold;
      if (r.platinum) platinumTotal += 1;
      unlockedTotal += r.unlockedCount;
      totalAchCount += r.totalCount;
    }
  }

  // 4. Fetch Steam wishlist safely (never fails sync if private/empty)
  const wishlist = await fetchSteamWishlist(cleanKey, cleanId);

  return {
    linked: true,
    steamId64: player.steamId64,
    personaName: player.personaName,
    avatarUrl: player.avatarUrl,
    profileUrl: player.profileUrl,
    isPrivate,
    lastSyncedAt: new Date().toISOString(),
    ownedGames,
    trophyTotals: {
      bronze: bronzeTotal,
      silver: silverTotal,
      gold: goldTotal,
      platinum: platinumTotal,
      unlockedCount: unlockedTotal,
      totalCount: totalAchCount,
    },
    gameTrophies,
    wishlist,
  };
}

function parseLoginUsersVdf(vdfText) {
  const entries = [];
  const blockRegex = /"(\d{17})"\s*\{([^}]*)\}/g;
  let match;
  while ((match = blockRegex.exec(String(vdfText || ''))) !== null) {
    const steamId64 = match[1];
    const body = match[2];
    const mostRecentMatch = body.match(/"MostRecent"\s+"([^"]*)"/i);
    const personaMatch = body.match(/"PersonaName"\s+"([^"]*)"/i);
    const tsMatch = body.match(/"Timestamp"\s+"(\d+)"/i);
    entries.push({
      steamId64,
      mostRecent: mostRecentMatch?.[1]?.trim() === '1',
      personaName: personaMatch?.[1]?.trim() || '',
      timestamp: tsMatch ? Number(tsMatch[1]) || 0 : 0,
    });
  }
  return entries;
}

async function autoDetectSteamId() {
  let activeSteamId64 = null;

  // 1. Check Windows Registry ActiveProcess -> ActiveUser DWORD
  const activeUser = await queryWindowsRegistryDword(
    'HKCU\\Software\\Valve\\Steam\\ActiveProcess',
    'ActiveUser',
  );
  if (typeof activeUser === 'number' && activeUser > 0) {
    const candidate = (STEAM_ID64_BASE + BigInt(activeUser)).toString();
    if (/^\d{17}$/.test(candidate)) {
      activeSteamId64 = candidate;
    }
  }

  // 2. Parse loginusers.vdf from resolved Steam root and default Windows paths
  const steamRoot = await resolveSteamRoot().catch(() => null);
  const vdfCandidates = [
    steamRoot ? path.join(steamRoot, 'config', 'loginusers.vdf') : null,
    'C:\\Program Files (x86)\\Steam\\config\\loginusers.vdf',
    'C:\\Program Files\\Steam\\config\\loginusers.vdf',
  ].filter(Boolean);

  let users = [];
  for (const vdfPath of vdfCandidates) {
    try {
      if (fs.existsSync(vdfPath)) {
        const raw = fs.readFileSync(vdfPath, 'utf8');
        users = parseLoginUsersVdf(raw);
        if (users.length > 0) break;
      }
    } catch {
      // Ignore unreadable VDF and try next candidate
    }
  }

  if (activeSteamId64) {
    const matched = users.find((u) => u.steamId64 === activeSteamId64);
    return {
      steamId64: activeSteamId64,
      personaName: matched?.personaName || null,
      source: 'registry',
    };
  }

  if (users.length > 0) {
    const recent =
      users.find((u) => u.mostRecent) ||
      [...users].sort((a, b) => b.timestamp - a.timestamp)[0];
    if (recent && /^\d{17}$/.test(recent.steamId64)) {
      return {
        steamId64: recent.steamId64,
        personaName: recent.personaName || null,
        source: 'loginusers',
      };
    }
  }

  return {
    steamId64: null,
    personaName: null,
    source: null,
  };
}

module.exports = {
  fetchSteamGridArtwork,
  fetchSteamPlayerSummary,
  fetchSteamOwnedGames,
  fetchSteamWishlist,
  fetchSteamTrophies,
  syncSteamProfile,
  autoDetectSteamId,
};
