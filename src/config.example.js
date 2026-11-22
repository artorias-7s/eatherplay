// AetherPlay Configuration Template
// Copy this file to `src/config.js` and fill in your Supabase project credentials.
// `src/config.js` is gitignored so your API keys stay private when pushing to GitHub.

const SUPABASE_URL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) || '';

const SUPABASE_ANON_KEY =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY) || '';

const GIPHY_API_KEY =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GIPHY_API_KEY) || '';

const TENOR_API_KEY =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_TENOR_API_KEY) || '';

export const APP_CONFIG = {
  appName: 'AetherPlay',
  appUserModelId: 'com.aetherplay.launcher',
  supabaseUrl: SUPABASE_URL,
  supabaseAnonKey: SUPABASE_ANON_KEY,
  giphyApiKey: GIPHY_API_KEY,
  tenorApiKey: TENOR_API_KEY,
};

export function isSupabaseConfigured() {
  return Boolean(
    APP_CONFIG.supabaseUrl &&
      APP_CONFIG.supabaseAnonKey &&
      /^https:\/\/.+/i.test(APP_CONFIG.supabaseUrl),
  );
}
