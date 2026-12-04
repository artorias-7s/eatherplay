'use strict';

const EPIC_FREE_GAMES_URL =
  'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US';
const STEAM_FEATURED_CATEGORIES_URL =
  'https://store.steampowered.com/api/featuredcategories/?cc=us&l=en';
const STEAM_STORE_BASE = 'https://store.steampowered.com';

const FREE_GAMES_CACHE_MS = 15 * 60 * 1000;
const PRICE_CACHE_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 7500;

let cachedFreeGames = null;
let cachedFreeGamesAt = 0;
const priceCache = new Map();
const titleSearchCache = new Map();

function sanitizeHttpsUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
  }
  return '';
}

async function fetchJsonWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AetherPlay/1.1.2',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function pickEpicImage(element) {
  const images = Array.isArray(element?.keyImages) ? element.keyImages : [];
  const preferredTypes = [
    'OfferImageWide',
    'DieselStoreFrontWide',
    'Thumbnail',
    'OfferImageTall',
  ];
  for (const t of preferredTypes) {
    const match = images.find((img) => img?.type === t && img?.url);
    if (match) {
      const safe = sanitizeHttpsUrl(match.url);
      if (safe) return safe;
    }
  }
  for (const img of images) {
    const safe = sanitizeHttpsUrl(img?.url);
    if (safe) return safe;
  }
  return '';
}

function buildEpicStoreUrl(element) {
  const mappings = Array.isArray(element?.catalogNs?.mappings)
    ? element.catalogNs.mappings
    : [];
  const slug =
    mappings.find((m) => m?.pageType === 'productHome' && m?.pageSlug)?.pageSlug ||
    element?.productSlug ||
    element?.urlSlug ||
    '';
  const cleanSlug = String(slug || '').replace(/^\/+|\/+$/g, '');
  if (cleanSlug) {
    return `https://store.epicgames.com/en-US/p/${encodeURIComponent(cleanSlug).replace(/%2F/g, '/')}`;
  }
  return 'https://store.epicgames.com/en-US/free-games';
}

async function fetchEpicFreeGames() {
  try {
    const json = await fetchJsonWithTimeout(EPIC_FREE_GAMES_URL);
    const elements = json?.data?.Catalog?.searchStore?.elements || [];
    const now = Date.now();
    const offers = [];

    for (const el of elements) {
      if (!el || !el.title) continue;
      const promos = el?.promotions?.promotionalOffers || [];
      let activeOffer = null;
      for (const group of promos) {
        const list = Array.isArray(group?.promotionalOffers)
          ? group.promotionalOffers
          : [];
        for (const offer of list) {
          const start = offer?.startDate ? Date.parse(offer.startDate) : 0;
          const end = offer?.endDate ? Date.parse(offer.endDate) : 0;
          const pct = offer?.discountSetting?.discountPercentage;
          if (
            pct === 0 &&
            (!start || start <= now) &&
            (!end || end > now)
          ) {
            activeOffer = offer;
            break;
          }
        }
        if (activeOffer) break;
      }

      const discountPrice = el?.price?.totalPrice?.discountPrice;
      const originalPrice = el?.price?.totalPrice?.originalPrice;
      const originalFmt = el?.price?.totalPrice?.fmtPrice?.originalPrice || '';
      const isCurrentlyFree =
        Boolean(activeOffer) ||
        (discountPrice === 0 && typeof originalPrice === 'number' && originalPrice > 0);

      if (!isCurrentlyFree) continue;

      offers.push({
        id: `epic-free-${el.id || el.title}`,
        title: String(el.title),
        description: String(el.description || '').slice(0, 180),
        platform: 'epic',
        imageUrl: pickEpicImage(el),
        storeUrl: buildEpicStoreUrl(el),
        originalPriceFormatted:
          originalFmt && originalFmt !== '0' ? String(originalFmt) : undefined,
        endsAt: activeOffer?.endDate || undefined,
        isLimitedGiveaway: true,
      });
    }

    return offers;
  } catch {
    return [];
  }
}

async function fetchSteamFreeOffers() {
  try {
    const json = await fetchJsonWithTimeout(STEAM_FEATURED_CATEGORIES_URL);
    const specials = Array.isArray(json?.specials?.items) ? json.specials.items : [];
    const offers = [];

    for (const item of specials) {
      if (!item || !item.id || !item.name) continue;
      if (Number(item.discount_percent) !== 100 && Number(item.final_price) !== 0) {
        continue;
      }
      if (!item.discounted || Number(item.original_price || 0) <= 0) continue;

      const origCents = Number(item.original_price || 0);
      const origFmt =
        origCents > 0 ? `$${(origCents / 100).toFixed(2)}` : undefined;
      offers.push({
        id: `steam-free-${item.id}`,
        title: String(item.name),
        description: '100% off limited-time Steam giveaway.',
        platform: 'steam',
        imageUrl: sanitizeHttpsUrl(item.large_capsule_image || item.header_image || ''),
        storeUrl: `${STEAM_STORE_BASE}/app/${encodeURIComponent(String(item.id))}/`,
        originalPriceFormatted: origFmt,
        endsAt: item.discount_expiration
          ? new Date(Number(item.discount_expiration) * 1000).toISOString()
          : undefined,
        isLimitedGiveaway: true,
      });
    }

    return offers;
  } catch {
    return [];
  }
}

async function getFreeGamesCached(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedFreeGames && now - cachedFreeGamesAt < FREE_GAMES_CACHE_MS) {
    return { items: cachedFreeGames, cached: true };
  }
  const [epic, steam] = await Promise.all([fetchEpicFreeGames(), fetchSteamFreeOffers()]);
  const merged = [...epic, ...steam];
  cachedFreeGames = merged;
  cachedFreeGamesAt = now;
  return { items: merged, cached: false };
}

async function resolveSteamAppIdForTitle(title) {
  const clean = String(title || '').trim();
  if (!clean) return null;
  const key = clean.toLowerCase();
  const now = Date.now();
  const cached = titleSearchCache.get(key);
  if (cached && now - cached.checkedAt < PRICE_CACHE_MS) {
    return cached.appId;
  }
  try {
    const json = await fetchJsonWithTimeout(
      `${STEAM_STORE_BASE}/api/storesearch/?term=${encodeURIComponent(clean)}&l=english&cc=US`,
    );
    const items = Array.isArray(json?.items) ? json.items : [];
    const exact =
      items.find((it) => String(it?.name || '').trim().toLowerCase() === key) || items[0];
    const appId = exact?.id ? String(exact.id) : null;
    titleSearchCache.set(key, { appId, checkedAt: now });
    return appId;
  } catch {
    return null;
  }
}

async function fetchSteamPricesForAppIds(appIds, titleLookupMap) {
  const results = {};
  const uniqueIds = Array.from(
    new Set(appIds.map((id) => String(id || '').trim()).filter((id) => /^\d+$/.test(id))),
  ).slice(0, 30);

  const now = Date.now();
  const uncachedIds = [];

  for (const id of uniqueIds) {
    const cached = priceCache.get(id);
    if (cached && now - cached.checkedAt < PRICE_CACHE_MS) {
      if (cached.snapshot) {
        results[id] = cached.snapshot;
      }
    } else {
      uncachedIds.push(id);
    }
  }

  for (let i = 0; i < uncachedIds.length; i += 15) {
    const chunk = uncachedIds.slice(i, i + 15);
    try {
      const json = await fetchJsonWithTimeout(
        `${STEAM_STORE_BASE}/api/appdetails?appids=${chunk.join(',')}&filters=price_overview,basic&cc=us&l=en`,
      );
      if (!json || typeof json !== 'object') continue;
      for (const appId of chunk) {
        const entry = json[appId];
        if (!entry?.success || !entry.data) {
          priceCache.set(appId, { snapshot: null, checkedAt: now });
          continue;
        }
        const data = entry.data;
        const po = data.price_overview;
        const isFree = Boolean(data.is_free) || (po && Number(po.final) === 0);
        const discountPercent = Number(po?.discount_percent || 0);
        const priceFormatted = isFree
          ? 'Free'
          : String(po?.final_formatted || '').trim();
        const originalPriceFormatted =
          discountPercent > 0 && po?.initial_formatted
            ? String(po.initial_formatted).trim()
            : undefined;

        const snapshot =
          priceFormatted || discountPercent > 0 || isFree
            ? {
                steamAppId: appId,
                title: String(data.name || titleLookupMap.get(appId) || `App ${appId}`),
                priceFormatted: priceFormatted || 'Free',
                originalPriceFormatted,
                discountPercent,
                isFree,
                storeUrl: `${STEAM_STORE_BASE}/app/${appId}/`,
              }
            : null;

        priceCache.set(appId, { snapshot, checkedAt: now });
        if (snapshot) {
          results[appId] = snapshot;
        }
      }
    } catch {
    }
  }

  return results;
}

async function fetchDealsAndFreeGames(options = {}) {
  const forceRefresh = Boolean(options?.forceRefresh);
  const wishlistItems = Array.isArray(options?.wishlistItems) ? options.wishlistItems : [];

  const titleLookup = new Map();
  const itemAppIds = [];
  const unresolvedManual = [];

  for (const item of wishlistItems.slice(0, 30)) {
    if (!item) continue;
    const cleanId = item.steamAppId ? String(item.steamAppId).trim() : '';
    if (/^\d+$/.test(cleanId)) {
      itemAppIds.push(cleanId);
      if (item.title) titleLookup.set(cleanId, String(item.title));
    } else if (item.title) {
      unresolvedManual.push(String(item.title));
    }
  }

  const resolvedTitleToAppId = new Map();
  await Promise.all(
    unresolvedManual.slice(0, 8).map(async (title) => {
      const appId = await resolveSteamAppIdForTitle(title);
      if (appId) {
        resolvedTitleToAppId.set(title.trim().toLowerCase(), appId);
        itemAppIds.push(appId);
        titleLookup.set(appId, title);
      }
    }),
  );

  const [freeGamesRes, priceByAppId] = await Promise.all([
    getFreeGamesCached(forceRefresh),
    itemAppIds.length > 0
      ? fetchSteamPricesForAppIds(itemAppIds, titleLookup)
      : Promise.resolve({}),
  ]);

  const wishlistPrices = { ...priceByAppId };
  for (const [lowerTitle, appId] of resolvedTitleToAppId.entries()) {
    if (priceByAppId[appId]) {
      wishlistPrices[`title:${lowerTitle}`] = priceByAppId[appId];
    }
  }
  for (const item of wishlistItems) {
    const cleanId = item?.steamAppId ? String(item.steamAppId).trim() : '';
    const lowerTitle = String(item?.title || '').trim().toLowerCase();
    if (cleanId && priceByAppId[cleanId] && lowerTitle) {
      wishlistPrices[`title:${lowerTitle}`] = priceByAppId[cleanId];
    }
  }

  return {
    ok: true,
    freeGames: freeGamesRes.items,
    wishlistPrices,
    fetchedAt: new Date().toISOString(),
    cached: freeGamesRes.cached,
  };
}

module.exports = {
  fetchDealsAndFreeGames,
};
