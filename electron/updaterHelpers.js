'use strict';

function extractVersionComponents(raw) {
  const input = String(raw || '').trim();
  if (!input) {
    return {
      major: 0,
      minor: 0,
      patch: 0,
      prerelease: '',
      canonical: '',
    };
  }

  // Matches formats such as:
  // "1.0.4", "v1.0.4", "1.0.3-alpha", "v1.0.3-alpha.1",
  // "alpha1.0.3", "alpha-1.0.3", "alpha 1.0.3", "AetherPlay v1.0.4"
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

  return {
    major: 0,
    minor: 0,
    patch: 0,
    prerelease: '',
    canonical: '',
  };
}

function normalizeSemver(raw) {
  const parsed = extractVersionComponents(raw);
  if (!parsed.canonical) return '';
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

function extractPrereleaseTag(raw) {
  return extractVersionComponents(raw).prerelease;
}

function formatDisplayVersion(raw) {
  const parsed = extractVersionComponents(raw);
  if (parsed.canonical) {
    const alphaMatch = parsed.prerelease.match(/^alpha(?:\.(.*))?$/i);
    if (alphaMatch) {
      const base = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
      return alphaMatch[1] ? `Alpha ${base}.${alphaMatch[1]}` : `Alpha ${base}`;
    }
    return `v${parsed.canonical}`;
  }
  const clean = String(raw || '').trim().replace(/^v/i, '');
  return clean ? `v${clean}` : 'v0.0.0';
}

function comparePrereleaseIdentifiers(preA, preB) {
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

function compareSemver(a, b) {
  const pa = extractVersionComponents(a);
  const pb = extractVersionComponents(b);
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  return comparePrereleaseIdentifiers(pa.prerelease, pb.prerelease);
}

function stripYamlQuotes(value) {
  return String(value || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .trim();
}

function parseLatestYml(ymlText) {
  const text = String(ymlText || '');
  if (!text.trim()) return null;

  const versionMatch = text.match(/^version:\s*(.+)$/m);
  const pathMatch = text.match(/^path:\s*(.+)$/m);
  const shaMatch = text.match(/^sha512:\s*(.+)$/m);

  let fileUrl = '';
  let fileSha512 = '';
  let fileSize = 0;

  const urlInFilesMatch = text.match(/^\s*-\s*url:\s*(.+)$/m);
  if (urlInFilesMatch) {
    fileUrl = stripYamlQuotes(urlInFilesMatch[1]);
  }
  const shaInFilesMatch = text.match(/^\s+sha512:\s*(.+)$/m);
  if (shaInFilesMatch) {
    fileSha512 = stripYamlQuotes(shaInFilesMatch[1]);
  }
  const sizeInFilesMatch = text.match(/^\s+size:\s*(\d+)\s*$/m);
  if (sizeInFilesMatch) {
    fileSize = Number.parseInt(sizeInFilesMatch[1], 10) || 0;
  }

  const version = versionMatch ? stripYamlQuotes(versionMatch[1]) : '';
  const exePath = pathMatch ? stripYamlQuotes(pathMatch[1]) : fileUrl;
  const sha512 = shaMatch ? stripYamlQuotes(shaMatch[1]) : fileSha512;

  if (!version && !exePath && !sha512) return null;

  return {
    version,
    path: exePath,
    sha512,
    size: fileSize,
  };
}

function normalizeAssetNameForMatch(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\s._-]+/g, '');
}

function selectInstallerAsset(release, preferredExeName) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const exeAssets = assets.filter(
    (asset) =>
      asset &&
      typeof asset.name === 'string' &&
      typeof asset.browser_download_url === 'string' &&
      asset.name.toLowerCase().endsWith('.exe'),
  );
  if (exeAssets.length === 0) return null;

  if (preferredExeName) {
    const exact = exeAssets.find(
      (a) => a.name.toLowerCase() === String(preferredExeName).trim().toLowerCase(),
    );
    if (exact) return exact;

    const normalizedPref = normalizeAssetNameForMatch(preferredExeName);
    const fuzzy = exeAssets.find(
      (a) => normalizeAssetNameForMatch(a.name) === normalizedPref,
    );
    if (fuzzy) return fuzzy;
  }

  const setupAsset = exeAssets.find((a) => /setup|installer/i.test(a.name));
  return setupAsset || exeAssets[0];
}

function selectLatestYmlAsset(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  return (
    assets.find(
      (asset) =>
        asset &&
        typeof asset.name === 'string' &&
        typeof asset.browser_download_url === 'string' &&
        asset.name.toLowerCase() === 'latest.yml',
    ) ||
    assets.find(
      (asset) =>
        asset &&
        typeof asset.name === 'string' &&
        typeof asset.browser_download_url === 'string' &&
        /^(alpha|beta|latest)\.yml$/i.test(asset.name),
    ) ||
    null
  );
}

function resolveReleaseVersion(release, ymlMeta) {
  if (ymlMeta?.version) {
    const parsed = extractVersionComponents(ymlMeta.version);
    if (parsed.canonical) return parsed.canonical;
  }
  const tagParsed = extractVersionComponents(release?.tag_name);
  if (tagParsed.canonical) return tagParsed.canonical;
  const nameParsed = extractVersionComponents(release?.name);
  if (nameParsed.canonical) return nameParsed.canonical;
  return '';
}

function selectBestReleaseCandidate(releases, currentVersion) {
  const list = Array.isArray(releases) ? releases : releases ? [releases] : [];
  const valid = list.filter((rel) => rel && !rel.draft);
  if (valid.length === 0) return null;

  const scored = valid
    .map((release) => {
      const version = resolveReleaseVersion(release, null);
      const exeAsset = selectInstallerAsset(release, '');
      const ymlAsset = selectLatestYmlAsset(release);
      return {
        release,
        version,
        exeAsset,
        ymlAsset,
      };
    })
    .filter((item) => item.version);

  if (scored.length === 0) {
    const first = valid[0];
    return {
      release: first,
      version: '',
      exeAsset: selectInstallerAsset(first, ''),
      ymlAsset: selectLatestYmlAsset(first),
    };
  }

  scored.sort((a, b) => compareSemver(b.version, a.version));
  const newerWithExe = scored.find(
    (item) => compareSemver(item.version, currentVersion) > 0 && item.exeAsset,
  );
  if (newerWithExe) return newerWithExe;

  const newerAny = scored.find((item) => compareSemver(item.version, currentVersion) > 0);
  if (newerAny) return newerAny;

  return scored[0];
}

module.exports = {
  extractVersionComponents,
  normalizeSemver,
  extractPrereleaseTag,
  formatDisplayVersion,
  compareSemver,
  parseLatestYml,
  selectInstallerAsset,
  selectLatestYmlAsset,
  resolveReleaseVersion,
  selectBestReleaseCandidate,
};
