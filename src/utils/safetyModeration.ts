// Non-bypassable client-side child safety & content moderation layer
// Mirrors the Supabase PostgreSQL triggers (enforce_profile_safety / enforce_chat_safety).
import { APP_CONFIG } from '../config';

export interface SafetyCheckResult {
  allowed: boolean;
  severity: 'clean' | 'profanity' | 'nsfw_illegal' | 'csam_zero_tolerance';
  sanitizedText: string;
  reason?: string;
}

const CSAM_AND_GROOMING_PATTERNS: RegExp[] = [
  /\b(csam|cp\s*links|loli|shota|pedo|pedophile|paedophile)\b/i,
  /\b(underage|minor|child|kid|preteen|tween)\s*(nude|nudes|porn|sex|nsfw|erotic|exploit|pics)\b/i,
  /\b(nude|nudes|porn|sex|sexual|erotic)\s*(of|with|for)?\s*(a\s*)?(minor|child|kid|underage|preteen)\b/i,
  /\b(groom|grooming)\s*(a\s*)?(kid|child|minor|teen)\b/i,
  /\b(send|trade|sell|buy)\s*(me\s*)?(your\s*)?(nudes|pics)\b.*\b(under\s*1[0-7]|kid|minor|teen)\b/i,
];

const NSFW_ILLEGAL_PATTERNS: RegExp[] = [
  /\b(pornhub|xvideos|onlyfans|xnxx|redtube|hentaihaven)\b/i,
  /\b(kill\s*yourself|kys|how\s*to\s*suicide|self\s*harm)\b/i,
  /\b(buy|sell)\s*(meth|cocaine|heroin|fentanyl|illegal\s*guns|ghost\s*gun)\b/i,
  /(discord\s*nitro\s*free\s*https?:|steam\s*free\s*gift\s*https?:)/i,
  /\b(grabify|iplogger)\.[a-z]{2,}/i,
];

const PROFANITY_PATTERNS: RegExp[] = [
  /\bf[\W_]*u[\W_]*c[\W_]*k(?:ing|er|ed|s)?\b/gi,
  /\bs[\W_]*h[\W_]*[i1!][\W_]*t(?:ty|s|ting)?\b/gi,
  /\bb[\W_]*[i1!][\W_]*t[\W_]*c[\W_]*h(?:es|ing)?\b/gi,
  /\ba[\W_]*s[\W_]*s[\W_]*h[\W_]*o[\W_]*l[\W_]*e(?:s)?\b/gi,
  /\bc[\W_]*u[\W_]*n[\W_]*t(?:s)?\b/gi,
  /\bd[\W_]*[i1!][\W_]*c[\W_]*k(?:head)?\b/gi,
  /\bs[\W_]*l[\W_]*u[\W_]*t\b/gi,
  /\bw[\W_]*h[\W_]*o[\W_]*r[\W_]*e\b/gi,
];

function normalizeLeetspeak(input: string): string {
  return input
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

export function evaluateTextSafety(rawText: string): SafetyCheckResult {
  const input = String(rawText || '');
  const normalized = normalizeLeetspeak(input);

  for (const rx of CSAM_AND_GROOMING_PATTERNS) {
    if (rx.test(input) || rx.test(normalized)) {
      return {
        allowed: false,
        severity: 'csam_zero_tolerance',
        sanitizedText: '',
        reason:
          'Blocked by zero-tolerance child safety protection. This incident has been logged and the account restricted.',
      };
    }
  }

  for (const rx of NSFW_ILLEGAL_PATTERNS) {
    if (rx.test(input) || rx.test(normalized)) {
      return {
        allowed: false,
        severity: 'nsfw_illegal',
        sanitizedText: '',
        reason:
          'Blocked by community safety rules: sexually explicit, violent, self-harm, illegal, or phishing links are prohibited.',
      };
    }
  }

  let sanitized = input;
  let masked = false;
  for (const rx of PROFANITY_PATTERNS) {
    if (rx.test(sanitized)) {
      masked = true;
      sanitized = sanitized.replace(rx, '****');
    }
  }

  return {
    allowed: true,
    severity: masked ? 'profanity' : 'clean',
    sanitizedText: sanitized,
  };
}

export function isAllowedSafeGifUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === 'https:' &&
      (host.endsWith('.giphy.com') ||
        host === 'giphy.com' ||
        host.endsWith('.tenor.com') ||
        host === 'tenor.com')
    );
  } catch {
    return false;
  }
}

export function containsExternalUrl(text: string): boolean {
  return /(https?:\/\/|www\.)\S+/i.test(text);
}

const BLOCKED_DISPOSABLE_OR_FAKE_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'test.org',
  'test.net',
  'fake.com',
  'fakeemail.com',
  'fakeinbox.com',
  'invalid.com',
  'localhost',
  'localhost.com',
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  'tempmail.com',
  'temp-mail.org',
  'temp-mail.io',
  '10minutemail.com',
  '10minutemail.net',
  'yopmail.com',
  'yopmail.fr',
  'throwawaymail.com',
  'trashmail.com',
  'trashmail.net',
  'getnada.com',
  'nada.email',
  'dispostable.com',
  'mintemail.com',
  'mytemp.email',
  'mohmal.com',
  'maildrop.cc',
  'emailondeck.com',
  'burnermail.io',
  'nomail.com',
  'noemail.com',
  'none.com',
  'na.com',
  'dummy.com',
  'asdf.com',
  'qwer.com',
  'a.com',
]);

const DISPOSABLE_EMAIL_ERROR_MESSAGE =
  'Please use a permanent personal email address (Gmail, Outlook, Yahoo, iCloud, etc.).';

export function isDisposableOrFakeEmailDomain(domainPart: string): boolean {
  const cleanDomain = String(domainPart || '').trim().toLowerCase();
  if (!cleanDomain) return false;
  if (
    cleanDomain.endsWith('.test') ||
    cleanDomain.endsWith('.invalid') ||
    cleanDomain.endsWith('.local') ||
    cleanDomain.endsWith('.localhost') ||
    cleanDomain.endsWith('.example')
  ) {
    return true;
  }
  if (BLOCKED_DISPOSABLE_OR_FAKE_DOMAINS.has(cleanDomain)) {
    return true;
  }
  for (const blocked of BLOCKED_DISPOSABLE_OR_FAKE_DOMAINS) {
    if (cleanDomain.endsWith(`.${blocked}`)) {
      return true;
    }
  }
  return false;
}

export function validateRealEmail(rawEmail: string): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const normalized = String(rawEmail || '').trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized, reason: 'Please enter your email address.' };
  }
  if (normalized.length > 254 || /\s/.test(normalized) || normalized.includes('..')) {
    return {
      valid: false,
      normalized,
      reason: 'Please enter a valid email address without spaces.',
    };
  }

  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) {
    return {
      valid: false,
      normalized,
      reason: 'Please enter a valid email address (for example, name@gmail.com).',
    };
  }

  const localPart = normalized.slice(0, atIndex);
  const domainPart = normalized.slice(atIndex + 1);

  if (
    localPart.length > 64 ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(localPart)
  ) {
    return {
      valid: false,
      normalized,
      reason: 'Please enter a valid email address.',
    };
  }

  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(domainPart)) {
    return {
      valid: false,
      normalized,
      reason: 'Enter an email address with a valid domain (e.g. gmail.com, outlook.com).',
    };
  }

  if (isDisposableOrFakeEmailDomain(domainPart)) {
    return {
      valid: false,
      normalized,
      reason: DISPOSABLE_EMAIL_ERROR_MESSAGE,
    };
  }

  return { valid: true, normalized };
}

export interface SafeEmojiEntry {
  emoji: string;
  name: string;
  keywords: string[];
}

export const SAFE_EMOJI_ENTRIES: SafeEmojiEntry[] = [
  { emoji: '🎮', name: 'Controller', keywords: ['game', 'play', 'controller', 'ps5', 'gaming'] },
  { emoji: '🏆', name: 'Trophy', keywords: ['win', 'trophy', 'platinum', 'champion', 'gg'] },
  { emoji: '🥇', name: 'Gold Medal', keywords: ['first', 'gold', 'winner', 'rank'] },
  { emoji: '🔥', name: 'Fire', keywords: ['lit', 'hot', 'streak', 'clutch', 'hype'] },
  { emoji: '⚡', name: 'Lightning', keywords: ['fast', 'energy', 'speed', 'power'] },
  { emoji: '💥', name: 'Boom', keywords: ['explosion', 'crit', 'damage', 'impact'] },
  { emoji: '🎯', name: 'Bullseye', keywords: ['aim', 'headshot', 'target', 'sniper'] },
  { emoji: '🛡️', name: 'Shield', keywords: ['tank', 'defense', 'block', 'protect'] },
  { emoji: '⚔️', name: 'Crossed Swords', keywords: ['battle', 'duel', 'pvp', 'fight'] },
  { emoji: '🚀', name: 'Rocket', keywords: ['launch', 'boost', 'space', 'hype'] },
  { emoji: '💎', name: 'Diamond', keywords: ['gem', 'rare', 'loot', 'platinum'] },
  { emoji: '👑', name: 'Crown', keywords: ['king', 'queen', 'boss', 'mvp', 'leader'] },
  { emoji: '🌟', name: 'Glowing Star', keywords: ['star', 'awesome', 'favorite'] },
  { emoji: '✨', name: 'Sparkles', keywords: ['magic', 'clean', 'shiny'] },
  { emoji: '🎧', name: 'Headphones', keywords: ['voice', 'audio', 'music', 'mic', 'party'] },
  { emoji: '🎙️', name: 'Microphone', keywords: ['voice', 'talk', 'call', 'party'] },
  { emoji: '🔊', name: 'Speaker', keywords: ['sound', 'loud', 'audio'] },
  { emoji: '🎵', name: 'Music Note', keywords: ['song', 'music', 'chill', 'vibe'] },
  { emoji: '😂', name: 'Laughing', keywords: ['lol', 'funny', 'haha', 'laugh'] },
  { emoji: '🤣', name: 'ROFL', keywords: ['lmao', 'funny', 'laugh'] },
  { emoji: '😎', name: 'Cool', keywords: ['sunglasses', 'chill', 'pro', 'smooth'] },
  { emoji: '🥳', name: 'Party', keywords: ['celebrate', 'party', 'gg', 'win'] },
  { emoji: '🤩', name: 'Star Struck', keywords: ['wow', 'amazed', 'hyped'] },
  { emoji: '🫡', name: 'Salute', keywords: ['respect', 'gg', 'yes', 'captain'] },
  { emoji: '🤯', name: 'Mind Blown', keywords: ['wow', 'insane', 'clutch'] },
  { emoji: '😭', name: 'Sobbing', keywords: ['sad', 'rip', 'defeat', 'funny'] },
  { emoji: '😤', name: 'Locked In', keywords: ['focus', 'ready', 'tryhard'] },
  { emoji: '😴', name: 'Sleepy', keywords: ['afk', 'tired', 'brb', 'sleep'] },
  { emoji: '👍', name: 'Thumbs Up', keywords: ['yes', 'ok', 'good', 'ready', 'approve'] },
  { emoji: '👎', name: 'Thumbs Down', keywords: ['no', 'bad', 'nope'] },
  { emoji: '👏', name: 'Clap', keywords: ['gg', 'bravo', 'nice', 'applause'] },
  { emoji: '🙌', name: 'Hands Up', keywords: ['hooray', 'celebrate', 'win'] },
  { emoji: '🤝', name: 'Handshake', keywords: ['gg', 'coop', 'team', 'deal'] },
  { emoji: '💪', name: 'Flex', keywords: ['strong', 'carry', 'clutch'] },
  { emoji: '❤️', name: 'Heart', keywords: ['love', 'heart', 'like', 'favorite'] },
  { emoji: '💙', name: 'Blue Heart', keywords: ['blue', 'ps5', 'aether', 'heart'] },
  { emoji: '💜', name: 'Purple Heart', keywords: ['purple', 'heart', 'love'] },
  { emoji: '🍕', name: 'Pizza', keywords: ['food', 'snack', 'break', 'pizza'] },
  { emoji: '☕', name: 'Coffee', keywords: ['drink', 'break', 'chill', 'coffee'] },
  { emoji: '👾', name: 'Arcade', keywords: ['retro', 'pixel', 'alien', 'game'] },
  { emoji: '🕹️', name: 'Joystick', keywords: ['arcade', 'classic', 'game'] },
  { emoji: '🧩', name: 'Puzzle', keywords: ['coop', 'strategy', 'puzzle'] },
  { emoji: '🔔', name: 'Bell', keywords: ['alert', 'ping', 'ready'] },
  { emoji: '✅', name: 'Check', keywords: ['done', 'ready', 'yes', 'confirmed'] },
  { emoji: '⏳', name: 'Hourglass', keywords: ['wait', 'loading', 'brb', 'soon'] },
  { emoji: '🌌', name: 'Galaxy', keywords: ['space', 'aether', 'night', 'cosmos'] },
  { emoji: '🐉', name: 'Dragon', keywords: ['boss', 'rpg', 'fantasy', 'dragon'] },
  { emoji: '🦊', name: 'Fox', keywords: ['cute', 'animal', 'fox'] },
];

export const SAFE_EMOJIS = SAFE_EMOJI_ENTRIES.map((e) => e.emoji);

export interface SafeGifItem {
  id: string;
  title: string;
  url: string;
  previewUrl?: string;
  mp4Url?: string;
  keywords: string[];
}

export const SAFE_PG_GIFS: SafeGifItem[] = [
  {
    id: 'gg-victory',
    title: 'GG Victory',
    url: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif',
    keywords: ['gg', 'victory', 'win', 'celebrate', 'happy'],
  },
  {
    id: 'controller-hype',
    title: 'Game Time',
    url: 'https://media.giphy.com/media/3o7abB06u9bNzA8lu8/giphy.gif',
    keywords: ['game', 'controller', 'play', 'hype', 'ready'],
  },
  {
    id: 'high-five',
    title: 'Co-Op Ready',
    url: 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif',
    keywords: ['coop', 'team', 'high five', 'party', 'friends'],
  },
  {
    id: 'trophy-win',
    title: 'Platinum Unlocked',
    url: 'https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif',
    keywords: ['trophy', 'platinum', 'unlock', 'win', 'gold'],
  },
  {
    id: 'thumbs-up-pro',
    title: 'Nice Play',
    url: 'https://media.giphy.com/media/111ebonMs90YLu/giphy.gif',
    keywords: ['nice', 'thumbs up', 'ok', 'good', 'yes', 'cool'],
  },
  {
    id: 'mind-blown',
    title: 'Clutch Play',
    url: 'https://media.giphy.com/media/xT0xezQGU5xCDJuCPe/giphy.gif',
    keywords: ['wow', 'clutch', 'insane', 'amazed'],
  },
  {
    id: 'party-dance',
    title: 'Squad Party',
    url: 'https://media.giphy.com/media/l0MYAs5E2oIDCq9So/giphy.gif',
    keywords: ['party', 'dance', 'squad', 'celebrate', 'fun'],
  },
  {
    id: 'applause-gg',
    title: 'Well Played',
    url: 'https://media.giphy.com/media/QTAVEex4ANH1pcdg16/giphy.gif',
    keywords: ['clap', 'gg', 'bravo', 'applause', 'well played'],
  },
];

export async function searchSafePgGifs(rawQuery: string): Promise<SafeGifItem[]> {
  const query = rawQuery.trim();
  const safety = query
    ? evaluateTextSafety(query)
    : { allowed: true, severity: 'clean' as const, sanitizedText: '' };

  if (!safety.allowed) {
    return [];
  }

  const cleanTerm = safety.sanitizedText.trim();
  const cleanLower = cleanTerm.toLowerCase();

  // Primary path: Electron Main Process IPC handler (zero browser CORS or CSP blocks)
  if (typeof window !== 'undefined' && window.electronAPI?.searchGifs) {
    try {
      const ipcResults = await window.electronAPI.searchGifs({
        query: cleanTerm,
        giphyApiKey: APP_CONFIG.giphyApiKey || '',
        tenorApiKey: APP_CONFIG.tenorApiKey || '',
      });
      if (Array.isArray(ipcResults) && ipcResults.length > 0) {
        return ipcResults.filter(
          (item) => item && isAllowedSafeGifUrl(item.url) && evaluateTextSafety(item.title).allowed,
        );
      }
    } catch {
      // Fall through gracefully
    }
  }

  // Web-preview path when configured with GIPHY/Tenor keys directly
  if (APP_CONFIG.giphyApiKey) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 3500);
      const endpoint = cleanTerm
        ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(
            APP_CONFIG.giphyApiKey,
          )}&q=${encodeURIComponent(cleanTerm)}&limit=18&rating=pg&lang=en`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(
            APP_CONFIG.giphyApiKey,
          )}&limit=18&rating=pg`;
      const res = await fetch(endpoint, { signal: controller.signal });
      window.clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as {
          data?: Array<{
            id?: string;
            title?: string;
            images?: {
              fixed_width?: { url?: string; webp?: string; mp4?: string };
              downsized?: { url?: string };
            };
          }>;
        };
        const items: SafeGifItem[] = [];
        for (const r of json.data || []) {
          const gifUrl = r.images?.fixed_width?.url || r.images?.downsized?.url || '';
          const previewUrl = r.images?.fixed_width?.webp || gifUrl;
          const mp4Url = r.images?.fixed_width?.mp4 || '';
          if (!gifUrl || !isAllowedSafeGifUrl(gifUrl)) continue;
          const title = String(r.title || cleanTerm || 'Trending GIF').slice(0, 56);
          if (!evaluateTextSafety(title).allowed) continue;
          items.push({
            id: `giphy-${r.id || items.length}`,
            title,
            url: gifUrl,
            previewUrl: isAllowedSafeGifUrl(previewUrl) ? previewUrl : gifUrl,
            mp4Url: mp4Url && isAllowedSafeGifUrl(mp4Url) ? mp4Url : undefined,
            keywords: cleanLower ? [cleanLower] : ['trending'],
          });
        }
        if (items.length > 0) return items;
      }
    } catch {
      // Ignore transient network errors
    }
  }

  if (APP_CONFIG.tenorApiKey) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 3500);
      const endpoint = cleanTerm
        ? `https://tenor.googleapis.com/v2/search?q=${encodeURIComponent(
            cleanTerm,
          )}&key=${encodeURIComponent(
            APP_CONFIG.tenorApiKey,
          )}&limit=18&contentfilter=medium&media_filter=tinygif,gif,mp4`
        : `https://tenor.googleapis.com/v2/featured?key=${encodeURIComponent(
            APP_CONFIG.tenorApiKey,
          )}&limit=18&contentfilter=medium&media_filter=tinygif,gif,mp4`;
      const res = await fetch(endpoint, { signal: controller.signal });
      window.clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as {
          results?: Array<{
            id?: string;
            content_description?: string;
            media_formats?: {
              tinygif?: { url?: string };
              gif?: { url?: string };
              mp4?: { url?: string };
            };
          }>;
        };
        const items: SafeGifItem[] = [];
        for (const r of json.results || []) {
          const gifUrl = r.media_formats?.tinygif?.url || r.media_formats?.gif?.url || '';
          const mp4Url = r.media_formats?.mp4?.url || '';
          if (!gifUrl || !isAllowedSafeGifUrl(gifUrl)) continue;
          const title = String(
            r.content_description || cleanTerm || 'Trending GIF',
          ).slice(0, 56);
          if (!evaluateTextSafety(title).allowed) continue;
          items.push({
            id: `tenor-${r.id || items.length}`,
            title,
            url: gifUrl,
            previewUrl: gifUrl,
            mp4Url: mp4Url && isAllowedSafeGifUrl(mp4Url) ? mp4Url : undefined,
            keywords: cleanLower ? [cleanLower] : ['trending'],
          });
        }
        if (items.length > 0) return items;
      }
    } catch {
      // Ignore transient network errors
    }
  }

  const localMatches = cleanLower
    ? SAFE_PG_GIFS.filter(
        (g) =>
          g.title.toLowerCase().includes(cleanLower) ||
          g.keywords.some((k) => k.includes(cleanLower) || cleanLower.includes(k)),
      )
    : SAFE_PG_GIFS;

  if (!cleanTerm) return SAFE_PG_GIFS;
  return localMatches;
}
