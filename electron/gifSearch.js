'use strict';

const { net } = require('electron');

const CSAM_AND_GROOMING_PATTERNS = [
  /\b(csam|cp\s*links|loli|shota|pedo|pedophile|paedophile)\b/i,
  /\b(underage|minor|child|kid|preteen|tween)\s*(nude|nudes|porn|sex|nsfw|erotic|exploit|pics)\b/i,
  /\b(nude|nudes|porn|sex|sexual|erotic)\s*(of|with|for)?\s*(a\s*)?(minor|child|kid|underage|preteen)\b/i,
  /\b(groom|grooming)\s*(a\s*)?(kid|child|minor|teen)\b/i,
  /\b(send|trade|sell|buy)\s*(me\s*)?(your\s*)?(nudes|pics)\b.*\b(under\s*1[0-7]|kid|minor|teen)\b/i,
];

const NSFW_ILLEGAL_PATTERNS = [
  /\b(pornhub|xvideos|onlyfans|xnxx|redtube|hentaihaven|hentai|nsfw|porn|xxx|nude|nudes)\b/i,
  /\b(kill\s*yourself|kys|how\s*to\s*suicide|self\s*harm)\b/i,
  /\b(buy|sell)\s*(meth|cocaine|heroin|fentanyl|illegal\s*guns|ghost\s*gun)\b/i,
];

const PROFANITY_PATTERNS = [
  /\bf[\W_]*u[\W_]*c[\W_]*k(?:ing|er|ed|s)?\b/gi,
  /\bs[\W_]*h[\W_]*[i1!][\W_]*t(?:ty|s|ting)?\b/gi,
  /\bb[\W_]*[i1!][\W_]*t[\W_]*c[\W_]*h(?:es|ing)?\b/gi,
  /\ba[\W_]*s[\W_]*s[\W_]*h[\W_]*o[\W_]*l[\W_]*e(?:s)?\b/gi,
  /\bc[\W_]*u[\W_]*n[\W_]*t(?:s)?\b/gi,
  /\bd[\W_]*[i1!][\W_]*c[\W_]*k(?:head)?\b/gi,
  /\bs[\W_]*l[\W_]*u[\W_]*t\b/gi,
  /\bw[\W_]*h[\W_]*o[\W_]*r[\W_]*e\b/gi,
];

function normalizeLeetspeak(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/[1!|]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4|@/g, 'a')
    .replace(/5|\$/g, 's')
    .replace(/7/g, 't')
    .replace(/[^\w\s:/.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafeGifQueryOrTitle(rawText) {
  const input = String(rawText || '');
  const normalized = normalizeLeetspeak(input);
  for (const rx of CSAM_AND_GROOMING_PATTERNS) {
    if (rx.test(input) || rx.test(normalized)) return false;
  }
  for (const rx of NSFW_ILLEGAL_PATTERNS) {
    if (rx.test(input) || rx.test(normalized)) return false;
  }
  for (const rx of PROFANITY_PATTERNS) {
    rx.lastIndex = 0;
    if (rx.test(input) || rx.test(normalized)) return false;
  }
  return true;
}

function isAllowedSafeGifMediaUrl(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith('.giphy.com') ||
      host === 'giphy.com' ||
      host.endsWith('.tenor.com') ||
      host === 'tenor.com'
    );
  } catch {
    return false;
  }
}

function humanizeSlug(slug, fallback) {
  const cleaned = decodeURIComponent(String(slug || ''))
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback || 'GIF';
  return cleaned
    .split(' ')
    .slice(0, 6)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await net.fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AetherPlay/1.1.2',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await net.fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function searchOfficialGiphy(trimmedQuery, apiKey, limit) {
  if (!apiKey) return [];
  const encodedKey = encodeURIComponent(apiKey);
  const url = trimmedQuery
    ? `https://api.giphy.com/v1/gifs/search?api_key=${encodedKey}&q=${encodeURIComponent(
        trimmedQuery,
      )}&limit=${limit}&rating=pg&lang=en`
    : `https://api.giphy.com/v1/gifs/trending?api_key=${encodedKey}&limit=${limit}&rating=pg`;

  const json = await fetchJsonWithTimeout(url);
  if (!json || !Array.isArray(json.data)) return [];

  const items = [];
  for (const row of json.data) {
    const images = row?.images || {};
    const gifUrl =
      images.downsized?.url ||
      images.fixed_height?.url ||
      images.fixed_width?.url ||
      images.original?.url ||
      '';
    const previewUrl =
      images.fixed_height?.webp ||
      images.fixed_width?.webp ||
      images.downsized?.url ||
      gifUrl;
    const mp4Url =
      images.fixed_height?.mp4 ||
      images.downsized_small?.mp4 ||
      images.fixed_width?.mp4 ||
      '';

    if (!isAllowedSafeGifMediaUrl(gifUrl)) continue;
    const title = String(row.title || trimmedQuery || 'GIPHY GIF')
      .replace(/\s+by\s+@?\w+$/i, '')
      .trim()
      .slice(0, 56);
    if (!isSafeGifQueryOrTitle(title)) continue;

    items.push({
      id: `giphy-${row.id || items.length}`,
      title: title || trimmedQuery || 'Trending GIF',
      url: gifUrl,
      previewUrl: isAllowedSafeGifMediaUrl(previewUrl) ? previewUrl : gifUrl,
      mp4Url: isAllowedSafeGifMediaUrl(mp4Url) ? mp4Url : undefined,
      keywords: trimmedQuery ? [trimmedQuery.toLowerCase()] : ['trending'],
    });
  }
  return items;
}

async function searchOfficialTenorV2(trimmedQuery, apiKey, limit) {
  if (!apiKey) return [];
  const encodedKey = encodeURIComponent(apiKey);
  const url = trimmedQuery
    ? `https://tenor.googleapis.com/v2/search?q=${encodeURIComponent(
        trimmedQuery,
      )}&key=${encodedKey}&limit=${limit}&contentfilter=medium&media_filter=tinygif,gif,mp4,tinymp4`
    : `https://tenor.googleapis.com/v2/featured?key=${encodedKey}&limit=${limit}&contentfilter=medium&media_filter=tinygif,gif,mp4,tinymp4`;

  const json = await fetchJsonWithTimeout(url);
  if (!json || !Array.isArray(json.results)) return [];

  const items = [];
  for (const row of json.results) {
    const formats = row?.media_formats || {};
    const gifUrl = formats.gif?.url || formats.tinygif?.url || '';
    const previewUrl = formats.tinygif?.url || formats.gif?.url || gifUrl;
    const mp4Url = formats.mp4?.url || formats.tinymp4?.url || '';
    if (!isAllowedSafeGifMediaUrl(gifUrl)) continue;

    const title = String(
      row.content_description || row.title || trimmedQuery || 'Tenor GIF',
    )
      .trim()
      .slice(0, 56);
    if (!isSafeGifQueryOrTitle(title)) continue;

    items.push({
      id: `tenor-${row.id || items.length}`,
      title: title || trimmedQuery || 'Trending GIF',
      url: gifUrl,
      previewUrl: isAllowedSafeGifMediaUrl(previewUrl) ? previewUrl : gifUrl,
      mp4Url: isAllowedSafeGifMediaUrl(mp4Url) ? mp4Url : undefined,
      keywords: trimmedQuery ? [trimmedQuery.toLowerCase()] : ['trending'],
    });
  }
  return items;
}

async function searchPublicTenorFallback(trimmedQuery, limit) {
  const slug = encodeURIComponent(
    trimmedQuery
      .toLowerCase()
      .replace(/[^a-z0-9\s-]+/g, ' ')
      .trim()
      .replace(/\s+/g, '-'),
  );
  const targetUrl =
    trimmedQuery && slug
      ? `https://tenor.com/search/${slug}-gifs`
      : 'https://tenor.com/';

  const html = await fetchTextWithTimeout(targetUrl, 4500);
  if (!html) return [];

  const seen = new Set();
  const items = [];
  const rx = /https:\/\/media\.tenor\.com\/([A-Za-z0-9_-]{8,})AAAAM\/([A-Za-z0-9_-]+)\.gif/g;
  let match;

  while ((match = rx.exec(html)) !== null && items.length < limit) {
    const mediaId = match[1];
    const titleSlug = match[2];
    const gifUrl = match[0];
    if (seen.has(mediaId) || !isAllowedSafeGifMediaUrl(gifUrl)) continue;

    const title = humanizeSlug(titleSlug, trimmedQuery || 'Trending GIF').slice(0, 56);
    if (!isSafeGifQueryOrTitle(title)) continue;

    seen.add(mediaId);
    items.push({
      id: `tenor-pub-${mediaId}`,
      title,
      url: gifUrl,
      previewUrl: gifUrl,
      keywords: trimmedQuery ? [trimmedQuery.toLowerCase()] : ['trending'],
    });
  }
  return items;
}

async function searchPublicGiphyFallback(trimmedQuery, limit) {
  const slug = encodeURIComponent(
    trimmedQuery
      .toLowerCase()
      .replace(/[^a-z0-9\s-]+/g, ' ')
      .trim()
      .replace(/\s+/g, '-'),
  );
  const targetUrl =
    trimmedQuery && slug
      ? `https://giphy.com/search/${slug}`
      : 'https://giphy.com/trending-gifs';

  const html = await fetchTextWithTimeout(targetUrl, 4500);
  if (!html) return [];

  const grouped = new Map();
  const rx =
    /https:\/\/media\d?\.giphy\.com\/media\/(?:v1\.[^/]+\/)?([A-Za-z0-9]+)\/(200w\.webp|200w\.gif|giphy\.webp|giphy\.gif|giphy\.mp4)/g;
  let match;

  while ((match = rx.exec(html)) !== null) {
    const mediaId = match[1];
    const variant = match[2];
    const rawUrl = match[0];
    if (!isAllowedSafeGifMediaUrl(rawUrl)) continue;

    const existing = grouped.get(mediaId) || { id: mediaId };
    if (variant === '200w.webp' || variant === 'giphy.webp') {
      if (!existing.webp || variant === 'giphy.webp') existing.webp = rawUrl;
    } else if (variant === '200w.gif' || variant === 'giphy.gif') {
      if (!existing.gif || variant === 'giphy.gif') existing.gif = rawUrl;
    } else if (variant === 'giphy.mp4') {
      existing.mp4 = rawUrl;
    }
    grouped.set(mediaId, existing);
    if (grouped.size >= limit * 2) break;
  }

  const items = [];
  for (const entry of grouped.values()) {
    if (items.length >= limit) break;
    const shareUrl = entry.gif || entry.webp;
    const previewUrl = entry.webp || entry.gif;
    if (!shareUrl || !isAllowedSafeGifMediaUrl(shareUrl)) continue;
    items.push({
      id: `giphy-pub-${entry.id}`,
      title: trimmedQuery ? `${trimmedQuery} GIF` : 'Trending GIF',
      url: shareUrl,
      previewUrl: isAllowedSafeGifMediaUrl(previewUrl) ? previewUrl : shareUrl,
      mp4Url: entry.mp4 && isAllowedSafeGifMediaUrl(entry.mp4) ? entry.mp4 : undefined,
      keywords: trimmedQuery ? [trimmedQuery.toLowerCase()] : ['trending'],
    });
  }
  return items;
}

async function searchGifs(payload, secretKeys = {}) {
  const rawQuery =
    typeof payload === 'string'
      ? payload
      : payload && typeof payload.query === 'string'
        ? payload.query
        : '';
  const trimmedQuery = rawQuery.trim();
  const limit = 18;

  if (trimmedQuery && !isSafeGifQueryOrTitle(trimmedQuery)) {
    return [];
  }

  const payloadObj = typeof payload === 'object' && payload !== null ? payload : {};
  const giphyKey = String(
    secretKeys.giphyApiKey || payloadObj.giphyApiKey || '',
  ).trim();
  const tenorKey = String(
    secretKeys.tenorApiKey || payloadObj.tenorApiKey || '',
  ).trim();

  const officialCalls = [];
  if (giphyKey) {
    officialCalls.push(searchOfficialGiphy(trimmedQuery, giphyKey, limit));
  }
  if (tenorKey) {
    officialCalls.push(searchOfficialTenorV2(trimmedQuery, tenorKey, limit));
  }

  let combined = [];
  if (officialCalls.length > 0) {
    const settled = await Promise.allSettled(officialCalls);
    for (const res of settled) {
      if (res.status === 'fulfilled' && Array.isArray(res.value)) {
        combined.push(...res.value);
      }
    }
  }

  if (combined.length < 6) {
    const fallbackSettled = await Promise.allSettled([
      searchPublicTenorFallback(trimmedQuery, limit),
      searchPublicGiphyFallback(trimmedQuery, limit),
    ]);
    for (const res of fallbackSettled) {
      if (res.status === 'fulfilled' && Array.isArray(res.value)) {
        combined.push(...res.value);
      }
    }
  }

  const deduped = [];
  const seenUrls = new Set();
  for (const item of combined) {
    if (!item || !item.url || seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    deduped.push(item);
    if (deduped.length >= limit) break;
  }

  return deduped;
}

module.exports = {
  searchGifs,
};
