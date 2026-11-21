// Non-bypassable client-side child safety & content moderation layer
// Mirrors the Supabase PostgreSQL triggers (enforce_profile_safety / enforce_chat_safety).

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
    return (
      parsed.protocol === 'https:' &&
      (/\.giphy\.com$/i.test(parsed.hostname) ||
        parsed.hostname === 'media.tenor.com' ||
        parsed.hostname === 'c.tenor.com')
    );
  } catch {
    return false;
  }
}

export function containsExternalUrl(text: string): boolean {
  return /(https?:\/\/|www\.)\S+/i.test(text);
}

// Curated G/PG-rated built-in reaction packs & Tenor/GIPHY safe lookup helper
export const SAFE_EMOJIS = [
  '🎮',
  '🏆',
  '🔥',
  '⚡',
  '👏',
  '🙌',
  '😎',
  '🚀',
  '💎',
  '🛡️',
  '🎯',
  '✨',
  '❤️',
  '😂',
  '🤝',
  '👍',
];

export const SAFE_PG_GIFS: { id: string; title: string; url: string }[] = [
  {
    id: 'gg-victory',
    title: 'GG Victory',
    url: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif',
  },
  {
    id: 'controller-hype',
    title: 'Game Time',
    url: 'https://media.giphy.com/media/3o7abB06u9bNzA8lu8/giphy.gif',
  },
  {
    id: 'high-five',
    title: 'Co-Op Ready',
    url: 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif',
  },
  {
    id: 'trophy-win',
    title: 'Platinum Unlocked',
    url: 'https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif',
  },
];
