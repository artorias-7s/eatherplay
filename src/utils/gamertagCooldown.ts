import { UserProfile } from '../types/launcher';

export const GAMERTAG_COOLDOWN_DAYS = 30;
export const GAMERTAG_COOLDOWN_MS = GAMERTAG_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

const STORAGE_PREFIX = 'aetherplay_gamertag_changed_at:';

export interface GamertagCooldownStatus {
  locked: boolean;
  lastChangedAt: string | null;
  nextAvailableAt: string | null;
  remainingMs: number;
  remainingDays: number;
}

function parseTimestampMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function getStoredGamertagChangedAt(userId?: string): string | null {
  if (!userId || typeof localStorage === 'undefined') return null;
  try {
    const val = localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    return parseTimestampMs(val) ? val : null;
  } catch {
    return null;
  }
}

export function recordGamertagChangeTimestamp(
  userId?: string,
  isoTimestamp = new Date().toISOString(),
): string {
  if (userId && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(`${STORAGE_PREFIX}${userId}`, isoTimestamp);
    } catch {
    }
  }
  return isoTimestamp;
}

export function getGamertagCooldownStatus(
  profile: Pick<UserProfile, 'id' | 'usernameChangedAt'>,
  nowMs = Date.now(),
): GamertagCooldownStatus {
  const cloudMs = parseTimestampMs(profile.usernameChangedAt);
  const localMs = parseTimestampMs(getStoredGamertagChangedAt(profile.id));
  const latestMs =
    cloudMs && localMs
      ? Math.max(cloudMs, localMs)
      : cloudMs ?? localMs ?? null;

  if (!latestMs) {
    return {
      locked: false,
      lastChangedAt: null,
      nextAvailableAt: null,
      remainingMs: 0,
      remainingDays: 0,
    };
  }

  const nextAvailableMs = latestMs + GAMERTAG_COOLDOWN_MS;
  const remainingMs = Math.max(0, nextAvailableMs - nowMs);
  const locked = remainingMs > 0;
  const remainingDays = locked
    ? Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)))
    : 0;

  return {
    locked,
    lastChangedAt: new Date(latestMs).toISOString(),
    nextAvailableAt: new Date(nextAvailableMs).toISOString(),
    remainingMs,
    remainingDays,
  };
}

export function formatGamertagUnlockDate(isoDate: string | null): string {
  if (!isoDate) return '';
  const dt = new Date(isoDate);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    return dt.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}
