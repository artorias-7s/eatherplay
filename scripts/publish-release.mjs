import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const PKG_PATH = path.join(ROOT_DIR, 'package.json');
const ENV_PUBLISH_PATH = path.join(ROOT_DIR, '.env.publish');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const RELEASE_DIR = path.join(ROOT_DIR, 'release');

function getOutputDir() {
  if (fs.existsSync(path.join(DIST_DIR, 'latest.yml'))) return DIST_DIR;
  if (fs.existsSync(path.join(RELEASE_DIR, 'latest.yml'))) return RELEASE_DIR;
  return DIST_DIR;
}

function loadTokenFromEnvPublish() {
  if (!fs.existsSync(ENV_PUBLISH_PATH)) return '';
  const lines = fs.readFileSync(ENV_PUBLISH_PATH, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (key === 'GH_TOKEN' && val) return val;
  }
  return '';
}

function getRepoTarget(pkg) {
  const pubList = Array.isArray(pkg?.build?.publish)
    ? pkg.build.publish
    : pkg?.build?.publish
      ? [pkg.build.publish]
      : [];
  const gh = pubList.find((p) => p && p.provider === 'github') || {};
  return {
    owner: gh.owner || 'artorias-7s',
    repo: gh.repo || 'AetherPlay',
  };
}

function resolveAssetsToUpload() {
  const outputDir = getOutputDir();
  const latestYmlPath = path.join(outputDir, 'latest.yml');
  if (!fs.existsSync(latestYmlPath)) {
    throw new Error('dist/latest.yml was not generated. Run electron-builder first.');
  }

  const ymlContent = fs.readFileSync(latestYmlPath, 'utf8');
  const pathMatch = ymlContent.match(/^path:\s*(.+)$/m);
  let exeName = pathMatch ? pathMatch[1].trim().replace(/^["']|["']$/g, '') : '';

  if (!exeName || !fs.existsSync(path.join(outputDir, exeName))) {
    const exeFiles = fs
      .readdirSync(outputDir)
      .filter((f) => f.toLowerCase().endsWith('.exe'));
    if (exeFiles.length === 0) {
      throw new Error(`No Windows installer (.exe) found inside ${path.basename(outputDir)}/.`);
    }
    exeName = exeFiles[0];
  }

  const assets = [
    {
      name: exeName,
      fullPath: path.join(outputDir, exeName),
      contentType: 'application/octet-stream',
    },
    {
      name: 'latest.yml',
      fullPath: latestYmlPath,
      contentType: 'text/yaml',
    },
  ];

  const blockmapName = `${exeName}.blockmap`;
  const blockmapPath = path.join(outputDir, blockmapName);
  if (fs.existsSync(blockmapPath)) {
    assets.push({
      name: blockmapName,
      fullPath: blockmapPath,
      contentType: 'application/octet-stream',
    });
  }

  return assets;
}

async function githubRequest(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'AetherPlay-Release-Publisher',
      ...(options.headers || {}),
    },
  });
  return res;
}

async function ensureRelease({ owner, repo, tag, version, token }) {
  const baseApi = `https://api.github.com/repos/${owner}/${repo}/releases`;
  const existingRes = await githubRequest(`${baseApi}/tags/${encodeURIComponent(tag)}`, token);

  if (existingRes.ok) {
    return existingRes.json();
  }

  if (existingRes.status !== 404) {
    const errText = await existingRes.text();
    throw new Error(
      `GitHub API error (${existingRes.status}) while checking release ${tag}: ${errText}`,
    );
  }

  const createRes = await githubRequest(baseApi, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tag_name: tag,
      name: `AetherPlay v${version}`,
      body: `AetherPlay Windows 11 Release v${version}`,
      draft: false,
      prerelease: false,
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(
      `Failed to create GitHub Release ${tag} (${createRes.status}): ${errText}`,
    );
  }

  return createRes.json();
}

async function uploadReleaseAsset({ owner, repo, release, asset, token }) {
  const existingAsset = (release.assets || []).find((a) => a.name === asset.name);
  if (existingAsset) {
    const delRes = await githubRequest(
      `https://api.github.com/repos/${owner}/${repo}/releases/assets/${existingAsset.id}`,
      token,
      { method: 'DELETE' },
    );
    if (!delRes.ok) {
      const errText = await delRes.text();
      throw new Error(`Failed to replace existing asset ${asset.name}: ${errText}`);
    }
  }

  const uploadBase = String(release.upload_url || '').replace(/\{[^}]*\}/g, '');
  if (!uploadBase) {
    throw new Error('GitHub Release response did not include an upload_url.');
  }

  const buffer = fs.readFileSync(asset.fullPath);
  const uploadUrl = `${uploadBase}?name=${encodeURIComponent(asset.name)}`;
  console.log(`  Uploading ${asset.name} (${(buffer.length / (1024 * 1024)).toFixed(2)} MB)...`);

  const upRes = await githubRequest(uploadUrl, token, {
    method: 'POST',
    headers: {
      'Content-Type': asset.contentType,
      'Content-Length': String(buffer.length),
    },
    body: buffer,
  });

  if (!upRes.ok) {
    const errText = await upRes.text();
    throw new Error(`Upload failed for ${asset.name} (${upRes.status}): ${errText}`);
  }
}

async function main() {
  const token = (process.env.GH_TOKEN || loadTokenFromEnvPublish()).trim();
  if (!token) {
    throw new Error('Missing GH_TOKEN. Provide it in .env.publish or GH_TOKEN environment variable.');
  }

  if (!fs.existsSync(PKG_PATH)) {
    throw new Error('package.json not found in current working directory.');
  }

  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
  const version = String(pkg.version || '').trim();
  if (!version) {
    throw new Error('package.json is missing a valid "version" field.');
  }

  const { owner, repo } = getRepoTarget(pkg);
  const tag = `v${version}`;
  const assets = resolveAssetsToUpload();

  console.log(`Publishing AetherPlay ${tag} to https://github.com/${owner}/${repo}/releases ...`);
  const release = await ensureRelease({ owner, repo, tag, version, token });

  for (const asset of assets) {
    await uploadReleaseAsset({ owner, repo, release, asset, token });
  }

  console.log('');
  console.log(`Release published successfully:`);
  console.log(`  https://github.com/${owner}/${repo}/releases/tag/${tag}`);
}

main().catch((err) => {
  console.error(`[ERROR] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
