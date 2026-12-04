'use strict';

const FEED_SOURCES = [
  {
    id: 'ign',
    name: 'IGN',
    url: 'https://feeds.feedburner.com/ign/games-all',
    defaultCategory: 'general',
  },
  {
    id: 'eurogamer',
    name: 'Eurogamer',
    url: 'https://www.eurogamer.net/feed',
    defaultCategory: 'general',
  },
  {
    id: 'rps',
    name: 'Rock Paper Shotgun',
    url: 'https://www.rockpapershotgun.com/feed',
    defaultCategory: 'pc',
  },
  {
    id: 'gamespot',
    name: 'GameSpot',
    url: 'https://www.gamespot.com/feeds/mashup/',
    defaultCategory: 'general',
  },
  {
    id: 'polygon',
    name: 'Polygon',
    url: 'https://www.polygon.com/rss/index.xml',
    defaultCategory: 'features',
  },
  {
    id: 'pcgamer',
    name: 'PC Gamer',
    url: 'https://www.pcgamer.com/rss/',
    defaultCategory: 'pc',
  },
];

const CACHE_TTL_MS = 2 * 60 * 1000;
const FETCH_TIMEOUT_MS = 6500;
const MAX_XML_CHARS = 950000;
const MAX_ITEMS_PER_FEED = 14;

let cachedPayload = null;
let cachedAtMs = 0;

function isSafeHttpUrl(raw, requireHttps = false) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    if (requireHttps) {
      return parsed.protocol === 'https:';
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function decodeHtmlEntities(input) {
  if (!input) return '';
  const named = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&apos;': "'",
    '&#39;': "'",
    '&#039;': "'",
    '&rsquo;': '’',
    '&lsquo;': '‘',
    '&ldquo;': '“',
    '&rdquo;': '”',
    '&mdash;': '—',
    '&ndash;': '–',
    '&hellip;': '…',
    '&nbsp;': ' ',
  };

  let out = String(input).replace(
    /&(?:amp|lt|gt|quot|apos|#39|#039|rsquo|lsquo|ldquo|rdquo|mdash|ndash|hellip|nbsp);/gi,
    (m) => named[m.toLowerCase()] ?? m,
  );

  out = out.replace(/&#(\d+);/g, (_m, dec) => {
    const code = Number(dec);
    if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return ' ';
    try {
      return String.fromCodePoint(code);
    } catch {
      return ' ';
    }
  });

  out = out.replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
    const code = parseInt(hex, 16);
    if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return ' ';
    try {
      return String.fromCodePoint(code);
    } catch {
      return ' ';
    }
  });

  return out;
}

function stripCdata(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .trim();
}

function cleanPlainText(raw, maxLen = 220) {
  if (!raw) return '';
  const unwrapped = stripCdata(raw);
  const withoutTags = unwrapped
    .replace(/<\/?(?:b|strong|i|em|u|span|a|code|small|sub|sup)\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, ' ');
  const decoded = decodeHtmlEntities(withoutTags)
    .replace(/\s+/g, ' ')
    .trim();
  if (!maxLen || decoded.length <= maxLen) return decoded;
  return `${decoded.slice(0, maxLen - 1).trimEnd()}…`;
}

function extractTagValue(block, tagNames) {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const match = block.match(re);
    if (match && match[1]) {
      return match[1];
    }
  }
  return '';
}

function extractAllTags(block, tagName) {
  const results = [];
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  let match;
  while ((match = re.exec(block)) !== null) {
    const text = cleanPlainText(match[1], 48);
    if (text) results.push(text);
    if (results.length >= 8) break;
  }
  return results;
}

function extractImageUrl(block) {
  const candidates = [];

  const mediaMatches = block.matchAll(
    /<(?:media:content|media:thumbnail|enclosure)\b([^>]*?)\/?>/gi,
  );
  for (const m of mediaMatches) {
    const attrs = m[1] || '';
    const urlMatch = attrs.match(/\burl=["']([^"']+)["']/i);
    if (urlMatch && urlMatch[1]) {
      candidates.push(decodeHtmlEntities(urlMatch[1]));
    }
  }

  const imgMatch = block.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  if (imgMatch && imgMatch[1]) {
    candidates.push(decodeHtmlEntities(imgMatch[1]));
  }

  for (const url of candidates) {
    const normalized = url.startsWith('//') ? `https:${url}` : url;
    if (isSafeHttpUrl(normalized, true)) {
      return normalized;
    }
  }
  return '';
}

function classifyTopic(title, categories, sourceDefault) {
  const haystack = `${title} ${categories.join(' ')}`.toLowerCase();
  if (
    /\b(deal|deals|discount|sale|cheaper|free game|free on|giveaway|bundle|save \$|off at)\b/.test(
      haystack,
    )
  ) {
    return 'deals';
  }
  if (
    /\b(gpu|cpu|rtx|radeon|ryzen|intel|steam deck|handheld|driver|hardware|pc|benchmark|nvidia|amd|dlss|fsr)\b/.test(
      haystack,
    ) ||
    sourceDefault === 'pc'
  ) {
    return 'pc';
  }
  if (
    /\b(patch|update|hotfix|notes|roadmap|season|expansion|dlc|release date|launch|trailer|announced|reveal)\b/.test(
      haystack,
    )
  ) {
    return 'updates';
  }
  if (
    /\b(review|preview|interview|opinion|feature|impressions|ranking|ranked|best )\b/.test(
      haystack,
    ) ||
    sourceDefault === 'features'
  ) {
    return 'features';
  }
  return 'general';
}

const NSFW_TEXT_RE =
  /(?:^|[\s([\["'-])(?:18\+|plus\s*18|\+18)(?=$|[\s)\]"\'.,!?:/-])|\b(nsfw|adults?[\s-]+only|ao[\s-]+rated|nc-?17|x-?rated|r-?18|r18|eroge|hentai|ecchi|porn|pornograph\w*|xxx|onlyfans|fansly|chaturbate|camgirl|camboy|strip\s*club|strip\s*poker|stripping\s*game|sex|sexual\w*|sexually|nude|nudity|naked|topless|bottomless|erotic\w*|lewd|fetish\w*|bdsm|kink\w*|lingerie|bikini\s+mod|nude\s+mod|nsfw\s+mod|adult\s+mod|jiggle\s+physics|boob\w*|breasts?|cleavage|genital\w*|penis\w*|vagina\w*|orgasm\w*|masturbat\w*|prostitut\w*|brothel\w*|succubus|body\s+pillow|sex\s+scene\w*|intimate\s+scene\w*|uncensored\s+patch|adult\s+game\w*|explicit\s+content|sex\s+sim\w*|adult\s+visual\s+novel)\b/i;

const NSFW_URL_RE =
  /\/(?:nsfw|18-plus|plus-18|adult(?:-games?)?|hentai|erotic\w*|nudity|onlyfans|porn|xxx)(?:\/|-|$)/i;

function isNsfwOrAdultNews(entry) {
  const title = String(entry?.title || '');
  const summary = String(entry?.summary || '');
  const url = String(entry?.url || '');
  const tags = Array.isArray(entry?.tags) ? entry.tags.join(' ') : '';
  const combined = `${title} ${summary} ${tags}`;
  if (NSFW_TEXT_RE.test(combined)) return true;
  if (NSFW_URL_RE.test(url)) return true;
  return false;
}

function parseRssFeedXml(xmlText, source) {
  const truncated =
    xmlText.length > MAX_XML_CHARS ? xmlText.slice(0, MAX_XML_CHARS) : xmlText;
  const items = [];
  const itemRe = /<(item|entry)\b[\s\S]*?<\/\1>/gi;
  let match;

  while ((match = itemRe.exec(truncated)) !== null) {
    if (items.length >= MAX_ITEMS_PER_FEED) break;
    const block = match[0];

    const title = cleanPlainText(extractTagValue(block, ['title']), 160);
    if (!title) continue;

    let rawLink = cleanPlainText(extractTagValue(block, ['link', 'guid']), 600);
    if (!isSafeHttpUrl(rawLink, false)) {
      const atomLink = block.match(/<link\b[^>]*\bhref=["']([^"']+)["']/i);
      if (atomLink && atomLink[1]) {
        rawLink = decodeHtmlEntities(atomLink[1]).trim();
      }
    }
    if (!isSafeHttpUrl(rawLink, false)) continue;

    const rawDate = cleanPlainText(
      extractTagValue(block, ['pubDate', 'published', 'updated', 'dc:date']),
      80,
    );
    const parsedTime = rawDate ? Date.parse(rawDate) : NaN;
    const publishedAtMs = Number.isFinite(parsedTime) ? parsedTime : Date.now();

    const rawSummary = extractTagValue(block, ['description', 'summary', 'content:encoded']);
    const summary = cleanPlainText(rawSummary, 210);
    const author = cleanPlainText(extractTagValue(block, ['dc:creator', 'author']), 64);
    const tags = extractAllTags(block, 'category');
    const rawSnippet = cleanPlainText(rawSummary, 500);

    if (
      isNsfwOrAdultNews({
        title,
        summary: rawSnippet || summary,
        url: rawLink,
        tags,
      })
    ) {
      continue;
    }

    const imageUrl = extractImageUrl(block);
    const topic = classifyTopic(title, tags, source.defaultCategory);

    items.push({
      id: `${source.id}:${rawLink}`,
      title,
      summary,
      url: new URL(rawLink).toString(),
      sourceId: source.id,
      sourceName: source.name,
      topic,
      tags: tags.slice(0, 3),
      author,
      imageUrl,
      publishedAt: new Date(publishedAtMs).toISOString(),
      publishedAtMs,
    });
  }

  return items;
}

async function fetchSingleFeed(source) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(source.url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': 'AetherPlay/1.1.2 GamingNewsHub',
        Accept: 'application/rss+xml, application/xml, text/xml, application/atom+xml',
        'Cache-Control': 'no-cache, no-store, max-age=0',
        Pragma: 'no-cache',
      },
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const xmlText = await resp.text();
    return parseRssFeedXml(xmlText, source);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGamingNews(options = {}) {
  const forceRefresh = Boolean(options?.forceRefresh);
  const now = Date.now();
  if (!forceRefresh && cachedPayload && now - cachedAtMs < CACHE_TTL_MS) {
    return {
      ...cachedPayload,
      items: (cachedPayload.items || []).filter((item) => !isNsfwOrAdultNews(item)),
      cached: true,
    };
  }

  const settled = await Promise.allSettled(
    FEED_SOURCES.map((source) => fetchSingleFeed(source)),
  );

  const seenUrls = new Set();
  const seenTitles = new Set();
  const allItems = [];
  const activeSources = [];

  settled.forEach((result, idx) => {
    const src = FEED_SOURCES[idx];
    if (result.status === 'fulfilled' && Array.isArray(result.value)) {
      const safeItems = result.value.filter((item) => !isNsfwOrAdultNews(item));
      if (safeItems.length > 0) {
        activeSources.push(src.name);
      }
      for (const item of safeItems) {
        const canonicalUrl = item.url.replace(/\/+$/, '').toLowerCase();
        const canonicalTitle = item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (seenUrls.has(canonicalUrl) || seenTitles.has(canonicalTitle)) continue;
        seenUrls.add(canonicalUrl);
        seenTitles.add(canonicalTitle);
        allItems.push(item);
      }
    }
  });

  allItems.sort((a, b) => b.publishedAtMs - a.publishedAtMs);
  const trimmed = allItems.slice(0, 48).map(({ publishedAtMs: _ms, ...rest }) => rest);

  if (trimmed.length === 0 && cachedPayload) {
    return {
      ...cachedPayload,
      items: (cachedPayload.items || []).filter((item) => !isNsfwOrAdultNews(item)),
      cached: true,
    };
  }

  const payload = {
    ok: trimmed.length > 0,
    items: trimmed,
    sources: activeSources,
    fetchedAt: new Date().toISOString(),
    cached: false,
    error: trimmed.length === 0 ? 'Unable to reach gaming news feeds right now.' : undefined,
  };

  if (trimmed.length > 0) {
    cachedPayload = payload;
    cachedAtMs = now;
  }

  return payload;
}

module.exports = {
  FEED_SOURCES,
  fetchGamingNews,
  parseRssFeedXml,
  isSafeHttpUrl,
  cleanPlainText,
  isNsfwOrAdultNews,
};
