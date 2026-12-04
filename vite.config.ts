import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import {createRequire} from 'module';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

const require = createRequire(import.meta.url);
const {fetchGamingNews} = require('./electron/newsFetcher.js');

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const extractFromConfigJs = (content: string, constName: string, propName: string): string => {
    const constMatch = content.match(new RegExp(`(?:const|let|var)\\s+${constName}\\s*=([^;]+);`));
    if (constMatch) {
      const literals = Array.from(constMatch[1].matchAll(/['"`]([^'"`\r\n]+)['"`]/g)).map((m) =>
        m[1].trim(),
      );
      const candidate = literals.reverse().find((v) => v && !v.startsWith('VITE_'));
      if (candidate) return candidate;
    }
    const propMatch = content.match(new RegExp(`${propName}\\s*:\\s*['"\`]([^'"\`\\r\\n]+)['"\`]`));
    if (propMatch && propMatch[1].trim()) return propMatch[1].trim();
    return '';
  };

  let legacyConfigContent = '';
  const legacyConfigJsPath = path.resolve(__dirname, 'src/config.js');
  if (fs.existsSync(legacyConfigJsPath)) {
    try {
      legacyConfigContent = fs.readFileSync(legacyConfigJsPath, 'utf8');
    } catch {
    }
  }

  const supabaseUrl =
    env.VITE_SUPABASE_URL ||
    env.SUPABASE_URL ||
    (legacyConfigContent ? extractFromConfigJs(legacyConfigContent, 'SUPABASE_URL', 'supabaseUrl') : '') ||
    '';
  const supabaseAnonKey =
    env.VITE_SUPABASE_ANON_KEY ||
    env.SUPABASE_ANON_KEY ||
    (legacyConfigContent
      ? extractFromConfigJs(legacyConfigContent, 'SUPABASE_ANON_KEY', 'supabaseAnonKey')
      : '') ||
    '';
  const giphyApiKey =
    env.VITE_GIPHY_API_KEY ||
    env.GIPHY_API_KEY ||
    (legacyConfigContent ? extractFromConfigJs(legacyConfigContent, 'GIPHY_API_KEY', 'giphyApiKey') : '') ||
    '';
  const tenorApiKey =
    env.VITE_TENOR_API_KEY ||
    env.TENOR_API_KEY ||
    (legacyConfigContent ? extractFromConfigJs(legacyConfigContent, 'TENOR_API_KEY', 'tenorApiKey') : '') ||
    '';

  const pkgJsonPath = path.resolve(__dirname, 'package.json');
  let appVersion = '1.1.2';
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    if (pkg?.version) appVersion = String(pkg.version);
  } catch {
  }

  const attachNewsMiddleware = (middlewares: {
    use: (
      route: string,
      handler: (
        req: {url?: string},
        res: {
          statusCode: number;
          setHeader: (name: string, value: string) => void;
          end: (body: string) => void;
        },
      ) => void | Promise<void>,
    ) => void;
  }) => {
    middlewares.use('/api/gaming-news', async (req, res) => {
      try {
        const urlObj = new URL(req.url || '/', 'http://localhost');
        const forceRefresh = urlObj.searchParams.get('refresh') === '1';
        const data = await fetchGamingNews({forceRefresh});
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(data));
      } catch {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            ok: false,
            items: [],
            sources: [],
            fetchedAt: new Date().toISOString(),
            error: 'Unable to reach gaming news feeds right now.',
          }),
        );
      }
    });
  };

  return {
    base: './',
    define: {
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion),
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(supabaseUrl),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(supabaseAnonKey),
      'import.meta.env.VITE_GIPHY_API_KEY': JSON.stringify(giphyApiKey),
      'import.meta.env.VITE_TENOR_API_KEY': JSON.stringify(tenorApiKey),
    },
    build: {
      outDir: 'build',
      emptyOutDir: true,
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'aetherplay-gaming-news-api',
        configureServer(server) {
          attachNewsMiddleware(server.middlewares);
        },
        configurePreviewServer(server) {
          attachNewsMiddleware(server.middlewares);
        },
      },
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const buildDir = path.resolve(__dirname, 'build');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const destAssets = path.resolve(buildDir, 'src/assets');
          if (fs.existsSync(buildDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, destAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
