import { SystemUpdaterState } from '../types/launcher';

const rawEnvVersion =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_APP_VERSION
    : undefined;

export const APP_VERSION: string =
  (rawEnvVersion && String(rawEnvVersion).trim()) || '1.1.2';

export const GITHUB_REPO_SLUG = 'artorias-7s/AetherPlay';
export const GITHUB_RELEASES_LIST_API_URL =
  `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases?per_page=10`;
export const GITHUB_RELEASES_API_URL =
  `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`;
export const GITHUB_RELEASES_PAGE_URL =
  `https://github.com/${GITHUB_REPO_SLUG}/releases`;

export interface VersionComponents {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
  canonical: string;
}

export function extractVersionComponents(raw: string | null | undefined): VersionComponents {
  const input = String(raw || '').trim();
  if (!input) {
    return { major: 0, minor: 0, patch: 0, prerelease: '', canonical: '' };
  }

  const prefixBeforeDigitsMatch = input.match(
    /(?:^|[\s/])(alpha|beta|rc)[-\s._]*v?(\d+)\.(\d+)\.(\d+)(?:[-.]([0-9a-zA-Z.-]+))?/i,
  );
  if (prefixBeforeDigitsMatch) {
    const channel = prefixBeforeDigitsMatch[1].toLowerCase();
    const major = Number.parseInt(prefixBeforeDigitsMatch[2], 10) || 0;
    const minor = Number.parseInt(prefixBeforeDigitsMatch[3], 10) || 0;
    const patch = Number.parseInt(prefixBeforeDigitsMatch[4], 10) || 0;
    const suffix = prefixBeforeDigitsMatch[5]
      ? `${channel}.${prefixBeforeDigitsMatch[5].toLowerCase()}`
      : channel;
    return {
      major,
      minor,
      patch,
      prerelease: suffix,
      canonical: `${major}.${minor}.${patch}-${suffix}`,
    };
  }

  const semverMatch = input.match(/v?(\d+)\.(\d+)\.(\d+)(?:-([0-9a-zA-Z.-]+))?/i);
  if (semverMatch) {
    const major = Number.parseInt(semverMatch[1], 10) || 0;
    const minor = Number.parseInt(semverMatch[2], 10) || 0;
    const patch = Number.parseInt(semverMatch[3], 10) || 0;
    const prerelease = semverMatch[4] ? semverMatch[4].toLowerCase() : '';
    return {
      major,
      minor,
      patch,
      prerelease,
      canonical: prerelease
        ? `${major}.${minor}.${patch}-${prerelease}`
        : `${major}.${minor}.${patch}`,
    };
  }

  return { major: 0, minor: 0, patch: 0, prerelease: '', canonical: '' };
}

export function normalizeSemver(raw: string | null | undefined): string {
  const parsed = extractVersionComponents(raw);
  if (!parsed.canonical) return '';
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

export function extractPrereleaseTag(raw: string | null | undefined): string {
  return extractVersionComponents(raw).prerelease;
}

export function formatDisplayVersion(raw: string | null | undefined): string {
  const parsed = extractVersionComponents(raw ?? APP_VERSION);
  if (parsed.canonical) {
    const alphaMatch = parsed.prerelease.match(/^alpha(?:\.(.*))?$/i);
    if (alphaMatch) {
      const base = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
      return alphaMatch[1] ? `Alpha ${base}.${alphaMatch[1]}` : `Alpha ${base}`;
    }
    return `v${parsed.canonical}`;
  }
  const clean = String(raw || APP_VERSION).trim().replace(/^v/i, '');
  return `v${clean}`;
}

function comparePrereleaseIdentifiers(preA: string, preB: string): number {
  if (!preA && !preB) return 0;
  if (!preA && preB) return 1;
  if (preA && !preB) return -1;
  const partsA = preA.split('.');
  const partsB = preB.split('.');
  const maxLen = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < maxLen; i += 1) {
    const a = partsA[i];
    const b = partsB[i];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const numA = /^\d+$/.test(a) ? Number.parseInt(a, 10) : null;
    const numB = /^\d+$/.test(b) ? Number.parseInt(b, 10) : null;
    if (numA !== null && numB !== null) {
      if (numA > numB) return 1;
      if (numA < numB) return -1;
      continue;
    }
    if (numA !== null && numB === null) return -1;
    if (numA === null && numB !== null) return 1;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

export function compareSemver(a: string, b: string): number {
  const pa = extractVersionComponents(a);
  const pb = extractVersionComponents(b);
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  return comparePrereleaseIdentifiers(pa.prerelease, pb.prerelease);
}

export function shouldNotifyAvailableUpdate(
  updaterState: SystemUpdaterState | null | undefined,
  alreadyNotifiedVersion: string | null | undefined,
): string | null {
  if (!updaterState) return null;
  if (
    updaterState.status !== 'available' &&
    updaterState.status !== 'downloading' &&
    updaterState.status !== 'downloaded'
  ) {
    return null;
  }
  const latestRaw = String(updaterState.latestVersion || '').trim();
  if (!latestRaw) return null;
  const currentRaw = String(updaterState.currentVersion || APP_VERSION).trim();
  const latestCanonical = extractVersionComponents(latestRaw).canonical || latestRaw;
  if (compareSemver(latestCanonical, currentRaw) <= 0) {
    return null;
  }
  const notifiedCanonical = alreadyNotifiedVersion
    ? extractVersionComponents(alreadyNotifiedVersion).canonical || alreadyNotifiedVersion
    : '';
  if (notifiedCanonical && notifiedCanonical === latestCanonical) {
    return null;
  }
  return latestCanonical;
}

interface GitHubReleaseRecord {
  tag_name?: string;
  name?: string;
  html_url?: string;
  draft?: boolean;
}

export async function checkGitHubLatestRelease(
  currentVersion = APP_VERSION,
  isPackaged = false,
): Promise<SystemUpdaterState> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof setTimeout === 'function'
      ? setTimeout(() => controller.abort(), 8000)
      : null;

  try {
    const displayCurrent = formatDisplayVersion(currentVersion);
    let releases: GitHubReleaseRecord[] = [];

    const listRes = await fetch(GITHUB_RELEASES_LIST_API_URL, {
      signal: controller?.signal,
      headers: {
        Accept: 'application/vnd.github+json',
      },
    });

    if (listRes.ok) {
      const listJson = (await listRes.json()) as GitHubReleaseRecord[];
      if (Array.isArray(listJson)) {
        releases = listJson.filter((r) => r && !r.draft);
      }
    }

    if (releases.length === 0) {
      const latestRes = await fetch(GITHUB_RELEASES_API_URL, {
        signal: controller?.signal,
        headers: {
          Accept: 'application/vnd.github+json',
        },
      });
      if (latestRes.status === 404) {
        return {
          currentVersion,
          isPackaged,
          status: 'up-to-date',
          latestVersion: currentVersion,
          percent: 0,
          restartCountdown: null,
          releaseUrl: GITHUB_RELEASES_PAGE_URL,
          message: `You are running AetherPlay ${displayCurrent}. No newer GitHub release is published yet.`,
        };
      }
      if (!latestRes.ok) {
        throw new Error(`GitHub Releases returned HTTP ${latestRes.status}.`);
      }
      const single = (await latestRes.json()) as GitHubReleaseRecord;
      if (single && !single.draft) {
        releases = [single];
      }
    }

    if (releases.length === 0) {
      return {
        currentVersion,
        isPackaged,
        status: 'up-to-date',
        latestVersion: currentVersion,
        percent: 0,
        restartCountdown: null,
        releaseUrl: GITHUB_RELEASES_PAGE_URL,
        message: `You are running AetherPlay ${displayCurrent}. No newer GitHub release is published yet.`,
      };
    }

    const candidates = releases
      .map((rel) => {
        const parsed =
          extractVersionComponents(rel.tag_name).canonical ||
          extractVersionComponents(rel.name).canonical;
        return {
          rel,
          version: parsed || currentVersion,
        };
      })
      .sort((a, b) => compareSemver(b.version, a.version));

    const best = candidates[0];
    const latestVersion = best.version;
    const releaseUrl = best.rel.html_url || GITHUB_RELEASES_PAGE_URL;
    const cmp = compareSemver(latestVersion, currentVersion);

    if (cmp > 0) {
      return {
        currentVersion,
        isPackaged,
        status: 'available',
        latestVersion,
        percent: 0,
        restartCountdown: null,
        releaseUrl,
        message: `Update ${formatDisplayVersion(latestVersion)} is available on GitHub Releases (current: ${displayCurrent}).`,
      };
    }

    return {
      currentVersion,
      isPackaged,
      status: 'up-to-date',
      latestVersion,
      percent: 0,
      restartCountdown: null,
      releaseUrl,
      message: `AetherPlay is up to date (${displayCurrent}).`,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const isAbort = /abort/i.test(rawMsg);
    return {
      currentVersion,
      isPackaged,
      status: 'error',
      latestVersion: null,
      percent: 0,
      restartCountdown: null,
      releaseUrl: GITHUB_RELEASES_PAGE_URL,
      message: isAbort
        ? 'Update check timed out while contacting GitHub Releases.'
        : rawMsg || 'Unable to check GitHub Releases for updates.',
    };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}
