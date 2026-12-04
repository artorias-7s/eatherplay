import {
  DisplayNameFontId,
  ProfileBannerPresetId,
  ProfileEffectId,
  ProfileNameplateId,
} from '../types/launcher';

export interface ProfileBannerPresetMeta {
  id: ProfileBannerPresetId;
  label: string;
  labelFr: string;
  subtitle: string;
  subtitleFr: string;
  swatch: string;
  accentHex: string;
}

export const PROFILE_BANNER_PRESETS: ProfileBannerPresetMeta[] = [
  {
    id: 'none',
    label: 'Custom / Accent',
    labelFr: 'Image / Accentuation',
    subtitle: 'Your uploaded cover or accent tint',
    subtitleFr: 'Votre image ou couleur d’accentuation',
    swatch: 'linear-gradient(135deg, #161F31 0%, #0D131F 100%)',
    accentHex: '#94A3B8',
  },
  {
    id: 'celestial-horizon',
    label: 'Celestial Horizon',
    labelFr: 'Horizon céleste',
    subtitle: 'Deep nebula & orbital contours',
    subtitleFr: 'Nébuleuse profonde et courbes astrales',
    swatch:
      'radial-gradient(circle at 24% 35%, rgba(99,102,241,0.58), transparent 55%), linear-gradient(135deg, #090D1D 0%, #1B1845 52%, #0A162C 100%)',
    accentHex: '#818CF8',
  },
  {
    id: 'gilded-sanctum',
    label: 'Gilded Sanctum',
    labelFr: 'Sanctuaire doré',
    subtitle: 'Obsidian velvet & champagne gold rays',
    subtitleFr: 'Velours obsidienne et rayons or champagne',
    swatch:
      'radial-gradient(circle at 75% 25%, rgba(245,196,81,0.45), transparent 55%), linear-gradient(135deg, #0D0E14 0%, #1F1910 55%, #0B0D14 100%)',
    accentHex: '#F5C451',
  },
  {
    id: 'cyber-tokyo',
    label: 'Neon Metropolis',
    labelFr: 'Métropole néon',
    subtitle: 'Midnight skyline & precision telemetry',
    subtitleFr: 'Horizon nocturne et grille télémétrique',
    swatch:
      'radial-gradient(circle at 30% 30%, rgba(56,189,248,0.45), transparent 52%), radial-gradient(circle at 78% 70%, rgba(217,70,239,0.38), transparent 52%), linear-gradient(135deg, #070C1A 0%, #121735 100%)',
    accentHex: '#38BDF8',
  },
  {
    id: 'crimson-eclipse',
    label: 'Solar Eclipse',
    labelFr: 'Éclipse solaire',
    subtitle: 'Volcanic corona & molten ember drift',
    subtitleFr: 'Couronne ardente et braises dérivantes',
    swatch:
      'radial-gradient(circle at 72% 45%, rgba(249,115,22,0.52), transparent 52%), linear-gradient(135deg, #14090D 0%, #2A0F14 54%, #10080C 100%)',
    accentHex: '#FB7185',
  },
  {
    id: 'emerald-aurora',
    label: 'Northern Aurora',
    labelFr: 'Aurore boréale',
    subtitle: 'Alpine ridges & polar light curtains',
    subtitleFr: 'Crêtes alpines et rideaux d’aurore polaire',
    swatch:
      'radial-gradient(circle at 32% 30%, rgba(52,211,153,0.48), transparent 55%), radial-gradient(circle at 75% 45%, rgba(56,189,248,0.35), transparent 55%), linear-gradient(135deg, #071319 0%, #0C2526 55%, #08121B 100%)',
    accentHex: '#34D399',
  },
  {
    id: 'sakura-shrine',
    label: 'Sakura Dusk',
    labelFr: 'Crépuscule sakura',
    subtitle: 'Plum twilight & drifting blossom petals',
    subtitleFr: 'Crépuscule prune et pétales en dérive',
    swatch:
      'radial-gradient(circle at 68% 35%, rgba(244,114,182,0.48), transparent 55%), linear-gradient(135deg, #160B1D 0%, #2B1329 55%, #120918 100%)',
    accentHex: '#F472B6',
  },
  {
    id: 'arctic-prism',
    label: 'Arctic Refraction',
    labelFr: 'Réfraction arctique',
    subtitle: 'Glacial facets & crisp crystalline sheen',
    subtitleFr: 'Facettes glaciaires et reflets cristallins',
    swatch:
      'radial-gradient(circle at 25% 35%, rgba(186,230,253,0.45), transparent 55%), linear-gradient(135deg, #0A1524 0%, #152B43 52%, #0B1626 100%)',
    accentHex: '#BAE6FD',
  },
  {
    id: 'cyber-matrix',
    label: 'Neural Cascade',
    labelFr: 'Cascade neurale',
    subtitle: 'Animated emerald data rain & nodes',
    subtitleFr: 'Flux de données émeraude animés',
    swatch:
      'radial-gradient(circle at 50% 25%, rgba(16,185,129,0.42), transparent 58%), linear-gradient(135deg, #05110E 0%, #09241D 52%, #051015 100%)',
    accentHex: '#10B981',
  },
  {
    id: 'astral-astrolabe',
    label: 'Astral Astrolabe',
    labelFr: 'Astrolabe astral',
    subtitle: 'Rotating brass-sapphire celestial dials',
    subtitleFr: 'Anneaux célestes et étoiles scintillantes',
    swatch:
      'radial-gradient(circle at 68% 42%, rgba(245,196,81,0.36), transparent 52%), radial-gradient(circle at 25% 50%, rgba(99,102,241,0.4), transparent 55%), linear-gradient(135deg, #070B1A 0%, #121A3B 100%)',
    accentHex: '#F5C451',
  },
  {
    id: 'inferno-forge',
    label: 'Ember Forge',
    labelFr: 'Forge ardente',
    subtitle: 'Rising molten sparks & radiant heatwave',
    subtitleFr: 'Étincelles montantes et vague de chaleur',
    swatch:
      'radial-gradient(circle at 50% 85%, rgba(249,115,22,0.55), transparent 60%), linear-gradient(135deg, #170808 0%, #34110B 56%, #13080B 100%)',
    accentHex: '#F97316',
  },
  {
    id: 'oceanic-abyss',
    label: 'Abyssal Biolume',
    labelFr: 'Abysse bioluminescente',
    subtitle: 'Drifting ocean rays & glowing spores',
    subtitleFr: 'Rayons marins et spores bioluminescentes',
    swatch:
      'radial-gradient(circle at 30% 22%, rgba(34,211,238,0.44), transparent 56%), linear-gradient(135deg, #040E1A 0%, #072236 55%, #051220 100%)',
    accentHex: '#22D3EE',
  },
  {
    id: 'synthwave-sunset',
    label: 'Retro Horizon',
    labelFr: 'Horizon rétro',
    subtitle: 'Animated neon sun & scrolling laser grid',
    subtitleFr: 'Soleil néon et grille laser défilante',
    swatch:
      'radial-gradient(circle at 55% 42%, rgba(244,63,94,0.52), rgba(168,85,247,0.3) 45%, transparent 68%), linear-gradient(135deg, #12071F 0%, #2B0B38 52%, #0C091F 100%)',
    accentHex: '#F43F5E',
  },
  {
    id: 'obsidian-lightning',
    label: 'Storm Citadel',
    labelFr: 'Citadelle orageuse',
    subtitle: 'Charged stormfront & flashing sky bolts',
    subtitleFr: 'Front orageux et éclairs scintillants',
    swatch:
      'radial-gradient(circle at 70% 35%, rgba(96,165,250,0.48), transparent 55%), linear-gradient(135deg, #070B14 0%, #141E38 55%, #090D18 100%)',
    accentHex: '#60A5FA',
  },
];

export function normalizeProfileBannerPreset(value: unknown): ProfileBannerPresetId {
  const candidate = String(value || 'none').trim() as ProfileBannerPresetId;
  return PROFILE_BANNER_PRESETS.some((p) => p.id === candidate) ? candidate : 'none';
}

export function getProfileBannerPresetMeta(
  value: unknown,
): ProfileBannerPresetMeta {
  const id = normalizeProfileBannerPreset(value);
  return PROFILE_BANNER_PRESETS.find((p) => p.id === id) || PROFILE_BANNER_PRESETS[0];
}

export interface DisplayNameFontMeta {
  id: DisplayNameFontId;
  label: string;
  labelFr: string;
  sampleTag: string;
  sampleTagFr: string;
  fontFamily: string;
  fontWeight: number;
  letterSpacing: string;
  fontStyle?: 'normal' | 'italic';
}

export const DISPLAY_NAME_FONTS: DisplayNameFontMeta[] = [
  {
    id: 'default',
    label: 'Aether Sans',
    labelFr: 'Aether Sans',
    sampleTag: 'Balanced Geometric',
    sampleTagFr: 'Géométrique équilibrée',
    fontFamily: '"Outfit", "Plus Jakarta Sans", system-ui, sans-serif',
    fontWeight: 600,
    letterSpacing: '-0.015em',
  },
  {
    id: 'cinematic',
    label: 'Imperial Serif',
    labelFr: 'Sérif Impérial',
    sampleTag: 'Engraved Prestige',
    sampleTagFr: 'Prestige gravé',
    fontFamily: '"Cinzel", Georgia, serif',
    fontWeight: 700,
    letterSpacing: '0.03em',
  },
  {
    id: 'cyber',
    label: 'Chronos Tech',
    labelFr: 'Chronos Tech',
    sampleTag: 'Precision HUD',
    sampleTagFr: 'HUD haute précision',
    fontFamily: '"Orbitron", "Outfit", sans-serif',
    fontWeight: 700,
    letterSpacing: '0.04em',
  },
  {
    id: 'mecha',
    label: 'Mecha Vector',
    labelFr: 'Mecha Vectoriel',
    sampleTag: 'Angular Sci-Fi',
    sampleTagFr: 'Sci-Fi angulaire',
    fontFamily: '"Chakra Petch", "Outfit", sans-serif',
    fontWeight: 700,
    letterSpacing: '0.025em',
  },
  {
    id: 'arcade',
    label: 'Titan Display',
    labelFr: 'Titan Display',
    sampleTag: 'Heavy Esports',
    sampleTagFr: 'Esport massif',
    fontFamily: '"Russo One", "Outfit", sans-serif',
    fontWeight: 400,
    letterSpacing: '0.02em',
  },
  {
    id: 'tactical',
    label: 'Spec-Ops Stencil',
    labelFr: 'Pochoir Tactique',
    sampleTag: 'Armored Emblem',
    sampleTagFr: 'Emblème blindé',
    fontFamily: '"Black Ops One", "Russo One", sans-serif',
    fontWeight: 400,
    letterSpacing: '0.03em',
  },
  {
    id: 'editorial',
    label: 'Vanguard Serif',
    labelFr: 'Sérif Vanguard',
    sampleTag: 'Refined Editorial',
    sampleTagFr: 'Éditorial raffiné',
    fontFamily: '"Playfair Display", Georgia, serif',
    fontWeight: 700,
    letterSpacing: '-0.01em',
  },
  {
    id: 'avant',
    label: 'Sculpted Syne',
    labelFr: 'Syne Sculptée',
    sampleTag: 'Modern Architectural',
    sampleTagFr: 'Architecturale moderne',
    fontFamily: '"Syne", "Outfit", sans-serif',
    fontWeight: 800,
    letterSpacing: '-0.02em',
  },
  {
    id: 'mythic',
    label: 'Arcane Crest',
    labelFr: 'Blason Arcanes',
    sampleTag: 'Noble Calligraphic',
    sampleTagFr: 'Calligraphie noble',
    fontFamily: '"Cormorant Garamond", Georgia, serif',
    fontWeight: 700,
    letterSpacing: '0.01em',
  },
  {
    id: 'terminal',
    label: 'Tactical Mono',
    labelFr: 'Mono Tactique',
    sampleTag: 'Speedrun Telemetry',
    sampleTagFr: 'Télémétrie tactique',
    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
    fontWeight: 600,
    letterSpacing: '-0.02em',
  },
];

export function normalizeDisplayNameFont(value: unknown): DisplayNameFontId {
  const candidate = String(value || 'default').trim() as DisplayNameFontId;
  return DISPLAY_NAME_FONTS.some((f) => f.id === candidate) ? candidate : 'default';
}

export function getDisplayNameFontMeta(value: unknown): DisplayNameFontMeta {
  const id = normalizeDisplayNameFont(value);
  return DISPLAY_NAME_FONTS.find((f) => f.id === id) || DISPLAY_NAME_FONTS[0];
}

export interface ProfileNameplateMeta {
  id: ProfileNameplateId;
  label: string;
  labelFr: string;
  subtitle: string;
  subtitleFr: string;
  background: string;
  borderColor: string;
  accentHex: string;
  textGlow?: string;
}

export const PROFILE_NAMEPLATES: ProfileNameplateMeta[] = [
  {
    id: 'none',
    label: 'Classic Matte',
    labelFr: 'Mat classique',
    subtitle: 'Clean dark console plate',
    subtitleFr: 'Plaque sobre et épurée',
    background: 'rgba(10, 14, 24, 0.55)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    accentHex: '#94A3B8',
  },
  {
    id: 'gilded-onyx',
    label: 'Gilded Onyx',
    labelFr: 'Onyx doré',
    subtitle: 'Gold filigree & animated glint sweep',
    subtitleFr: 'Filigrane or et reflet animé',
    background:
      'linear-gradient(125deg, rgba(24,20,14,0.92) 0%, rgba(12,14,20,0.96) 55%, rgba(56,42,14,0.72) 100%)',
    borderColor: 'rgba(245, 196, 81, 0.42)',
    accentHex: '#F5C451',
    textGlow: '0 1px 12px rgba(245, 196, 81, 0.25)',
  },
  {
    id: 'aurora-silk',
    label: 'Aurora Silk',
    labelFr: 'Soie boréale',
    subtitle: 'Flowing emerald & sky polar sheen',
    subtitleFr: 'Ondulation soyeuse émeraude et ciel',
    background:
      'linear-gradient(125deg, rgba(8,26,28,0.92) 0%, rgba(11,18,34,0.94) 55%, rgba(16,66,58,0.68) 100%)',
    borderColor: 'rgba(52, 211, 153, 0.42)',
    accentHex: '#34D399',
    textGlow: '0 1px 12px rgba(52, 211, 153, 0.25)',
  },
  {
    id: 'cyber-hud',
    label: 'Tactical HUD',
    labelFr: 'HUD tactique',
    subtitle: 'Scanning cyan reticle & chamfered edge',
    subtitleFr: 'Réticule actif et balayage cyan',
    background:
      'linear-gradient(125deg, rgba(7,16,32,0.94) 0%, rgba(10,14,24,0.96) 58%, rgba(14,76,112,0.65) 100%)',
    borderColor: 'rgba(56, 189, 248, 0.48)',
    accentHex: '#38BDF8',
    textGlow: '0 1px 12px rgba(56, 189, 248, 0.28)',
  },
  {
    id: 'crimson-katana',
    label: 'Crimson Lacquer',
    labelFr: 'Laque carmin',
    subtitle: 'Glinting vermilion slash & ember drift',
    subtitleFr: 'Entaille vermillon et braises animées',
    background:
      'linear-gradient(125deg, rgba(28,10,16,0.94) 0%, rgba(14,10,16,0.96) 55%, rgba(115,22,38,0.68) 100%)',
    borderColor: 'rgba(251, 113, 133, 0.44)',
    accentHex: '#FB7185',
    textGlow: '0 1px 12px rgba(251, 113, 133, 0.28)',
  },
  {
    id: 'astral-constellation',
    label: 'Astral Orbit',
    labelFr: 'Orbite astrale',
    subtitle: 'Orbiting rings & twinkling starfield',
    subtitleFr: 'Anneau rotatif et étoiles scintillantes',
    background:
      'linear-gradient(125deg, rgba(16,14,38,0.94) 0%, rgba(10,13,26,0.96) 54%, rgba(67,56,162,0.66) 100%)',
    borderColor: 'rgba(167, 139, 250, 0.44)',
    accentHex: '#A78BFA',
    textGlow: '0 1px 12px rgba(167, 139, 250, 0.28)',
  },
  {
    id: 'sakura-velvet',
    label: 'Sakura Velvet',
    labelFr: 'Velours sakura',
    subtitle: 'Floating petals on twilight plum silk',
    subtitleFr: 'Pétales flottants sur soie prune',
    background:
      'linear-gradient(125deg, rgba(29,12,28,0.94) 0%, rgba(14,10,22,0.96) 56%, rgba(112,34,82,0.64) 100%)',
    borderColor: 'rgba(244, 114, 182, 0.42)',
    accentHex: '#F472B6',
    textGlow: '0 1px 12px rgba(244, 114, 182, 0.26)',
  },
  {
    id: 'prismatic-titanium',
    label: 'Prismatic Titanium',
    labelFr: 'Titane prismatique',
    subtitle: 'Brushed alloy & sweeping specular highlight',
    subtitleFr: 'Alliage brossé et reflet prismatique',
    background:
      'linear-gradient(125deg, rgba(22,28,42,0.92) 0%, rgba(13,18,28,0.95) 50%, rgba(44,54,84,0.72) 100%)',
    borderColor: 'rgba(186, 230, 253, 0.42)',
    accentHex: '#E0F2FE',
    textGlow: '0 1px 10px rgba(186, 230, 253, 0.22)',
  },
  {
    id: 'neon-pulse-rail',
    label: 'Neon Pulse Rail',
    labelFr: 'Rail néon pulsant',
    subtitle: 'Animated cybernetic light beam & pulse',
    subtitleFr: 'Faisceau cyan animé et onde lumineuse',
    background:
      'linear-gradient(125deg, rgba(6,18,36,0.94) 0%, rgba(12,15,32,0.96) 52%, rgba(28,78,136,0.72) 100%)',
    borderColor: 'rgba(34, 211, 238, 0.5)',
    accentHex: '#22D3EE',
    textGlow: '0 1px 14px rgba(34, 211, 238, 0.34)',
  },
  {
    id: 'dragon-ember-plate',
    label: 'Dragon Forge',
    labelFr: 'Forge draconique',
    subtitle: 'Rising molten sparks & radiant heat pulse',
    subtitleFr: 'Étincelles montantes et lueur volcanique',
    background:
      'linear-gradient(125deg, rgba(30,10,8,0.94) 0%, rgba(15,10,12,0.96) 54%, rgba(124,45,18,0.74) 100%)',
    borderColor: 'rgba(249, 115, 22, 0.48)',
    accentHex: '#F97316',
    textGlow: '0 1px 14px rgba(249, 115, 22, 0.32)',
  },
  {
    id: 'arcane-glyph-plate',
    label: 'Arcane Sigil',
    labelFr: 'Sceau arcanique',
    subtitle: 'Rotating runic seal & emerald pulse',
    subtitleFr: 'Sceau runique rotatif et aura émeraude',
    background:
      'linear-gradient(125deg, rgba(8,22,20,0.94) 0%, rgba(12,14,28,0.96) 55%, rgba(76,29,149,0.68) 100%)',
    borderColor: 'rgba(167, 139, 250, 0.48)',
    accentHex: '#34D399',
    textGlow: '0 1px 14px rgba(52, 211, 153, 0.28)',
  },
  {
    id: 'holo-wave-plate',
    label: 'Holo Wave',
    labelFr: 'Onde holographique',
    subtitle: 'Gliding iridescent foil refraction',
    subtitleFr: 'Réfraction holographique en mouvement',
    background:
      'linear-gradient(125deg, rgba(24,14,34,0.92) 0%, rgba(10,18,32,0.95) 52%, rgba(56,189,248,0.34) 100%)',
    borderColor: 'rgba(244, 114, 182, 0.45)',
    accentHex: '#F472B6',
    textGlow: '0 1px 12px rgba(244, 114, 182, 0.3)',
  },
  {
    id: 'volt-arc-plate',
    label: 'Volt Surge',
    labelFr: 'Arc électrique',
    subtitle: 'Flashing storm arc & electric border',
    subtitleFr: 'Éclair oscillant et bordure électrique',
    background:
      'linear-gradient(125deg, rgba(8,14,30,0.94) 0%, rgba(10,12,24,0.96) 55%, rgba(37,99,235,0.7) 100%)',
    borderColor: 'rgba(96, 165, 250, 0.54)',
    accentHex: '#60A5FA',
    textGlow: '0 1px 14px rgba(96, 165, 250, 0.36)',
  },
  {
    id: 'frost-aurora-plate',
    label: 'Glacial Drift',
    labelFr: 'Dérive glaciaire',
    subtitle: 'Twinkling frost shards & ice shimmer',
    subtitleFr: 'Éclats de givre et reflet polaire',
    background:
      'linear-gradient(125deg, rgba(10,24,38,0.94) 0%, rgba(12,18,30,0.96) 55%, rgba(56,189,248,0.36) 100%)',
    borderColor: 'rgba(186, 230, 253, 0.48)',
    accentHex: '#BAE6FD',
    textGlow: '0 1px 12px rgba(186, 230, 253, 0.28)',
  },
];

export function normalizeProfileNameplate(value: unknown): ProfileNameplateId {
  const candidate = String(value || 'none').trim() as ProfileNameplateId;
  return PROFILE_NAMEPLATES.some((n) => n.id === candidate) ? candidate : 'none';
}

export function getProfileNameplateMeta(value: unknown): ProfileNameplateMeta {
  const id = normalizeProfileNameplate(value);
  return PROFILE_NAMEPLATES.find((n) => n.id === id) || PROFILE_NAMEPLATES[0];
}

export interface StoredProfileCosmetics {
  profileEffect?: ProfileEffectId;
  bannerPreset?: ProfileBannerPresetId;
  displayNameFont?: DisplayNameFontId;
  nameplate?: ProfileNameplateId;
}

const COSMETICS_CACHE_KEY = 'aetherplay_cosmetics_v1';

export function readLocalProfileCosmeticsCache(
  userId?: string | null,
): StoredProfileCosmetics | null {
  if (!userId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COSMETICS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, StoredProfileCosmetics>;
    const entry = parsed?.[userId];
    if (!entry || typeof entry !== 'object') return null;
    return {
      profileEffect: entry.profileEffect,
      bannerPreset: entry.bannerPreset
        ? normalizeProfileBannerPreset(entry.bannerPreset)
        : undefined,
      displayNameFont: entry.displayNameFont
        ? normalizeDisplayNameFont(entry.displayNameFont)
        : undefined,
      nameplate: entry.nameplate
        ? normalizeProfileNameplate(entry.nameplate)
        : undefined,
    };
  } catch {
    return null;
  }
}

export function saveLocalProfileCosmeticsCache(
  userId: string | null | undefined,
  cosmetics: StoredProfileCosmetics,
): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(COSMETICS_CACHE_KEY);
    const parsed: Record<string, StoredProfileCosmetics> = raw
      ? (JSON.parse(raw) as Record<string, StoredProfileCosmetics>)
      : {};
    const prev = parsed[userId] || {};
    parsed[userId] = {
      profileEffect: cosmetics.profileEffect ?? prev.profileEffect,
      bannerPreset: cosmetics.bannerPreset ?? prev.bannerPreset,
      displayNameFont: cosmetics.displayNameFont ?? prev.displayNameFont,
      nameplate: cosmetics.nameplate ?? prev.nameplate,
    };
    window.localStorage.setItem(COSMETICS_CACHE_KEY, JSON.stringify(parsed));
  } catch {
  }
}
