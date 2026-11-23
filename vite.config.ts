import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const supabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL || '';
  const supabaseAnonKey = env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || '';
  const giphyApiKey = env.VITE_GIPHY_API_KEY || env.GIPHY_API_KEY || '';
  const tenorApiKey = env.VITE_TENOR_API_KEY || env.TENOR_API_KEY || '';

  return {
    base: './',
    define: {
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
