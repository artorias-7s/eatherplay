const SUPABASE_URL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) || '';

const SUPABASE_ANON_KEY =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY) || '';

const GIPHY_API_KEY =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GIPHY_API_KEY) || '';

const TENOR_API_KEY =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_TENOR_API_KEY) || '';

export interface AppConfig {
  appName: string;
  appUserModelId: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  giphyApiKey: string;
  tenorApiKey: string;
}

export const APP_CONFIG: AppConfig = {
  appName: 'AetherPlay',
  appUserModelId: 'com.aetherplay.launcher',
  supabaseUrl: SUPABASE_URL,
  supabaseAnonKey: SUPABASE_ANON_KEY,
  giphyApiKey: GIPHY_API_KEY,
  tenorApiKey: TENOR_API_KEY,
};

export function isSupabaseConfigured(): boolean {
  return Boolean(
    APP_CONFIG.supabaseUrl &&
      APP_CONFIG.supabaseAnonKey &&
      /^https:\/\/.+/i.test(APP_CONFIG.supabaseUrl),
  );
}
