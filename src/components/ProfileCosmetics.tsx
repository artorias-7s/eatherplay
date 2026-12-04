import React from 'react';
import {
  DisplayNameFontId,
  ProfileBannerPresetId,
  ProfileNameplateId,
} from '../types/launcher';
import {
  getDisplayNameFontMeta,
  getProfileBannerPresetMeta,
  getProfileNameplateMeta,
  normalizeProfileBannerPreset,
  normalizeProfileNameplate,
} from '../utils/profileCosmetics';

interface DisplayNameTextProps {
  username: string;
  fontId?: DisplayNameFontId | string | null;
  nameplate?: ProfileNameplateId | string | null;
  className?: string;
  style?: React.CSSProperties;
}

export const DisplayNameText: React.FC<DisplayNameTextProps> = ({
  username,
  fontId,
  nameplate,
  className = '',
  style,
}) => {
  const meta = getDisplayNameFontMeta(fontId);
  const np = getProfileNameplateMeta(nameplate);

  return (
    <span
      data-display-font={meta.id}
      className={className}
      style={{
        fontFamily: meta.fontFamily,
        fontWeight: meta.fontWeight,
        letterSpacing: meta.letterSpacing,
        fontStyle: meta.fontStyle,
        textShadow: np.id !== 'none' ? np.textGlow : undefined,
        ...style,
      }}
    >
      {username}
    </span>
  );
};

interface ProfileBannerArtProps {
  preset?: ProfileBannerPresetId | string | null;
  imageUrl?: string;
  accentColor?: string;
  paused?: boolean;
  imageFailed?: boolean;
  onImageError?: () => void;
}

export const ProfileBannerArt: React.FC<ProfileBannerArtProps> = ({
  preset,
  imageUrl,
  accentColor = '#3B82F6',
  paused = false,
  imageFailed = false,
  onImageError,
}) => {
  const normalizedPreset = normalizeProfileBannerPreset(preset);
  const presetMeta = getProfileBannerPresetMeta(normalizedPreset);
  const showCustomImage = normalizedPreset === 'none' && Boolean(imageUrl) && !imageFailed;

  if (showCustomImage && imageUrl) {
    return (
      <img
        src={imageUrl}
        alt="Profile cover"
        referrerPolicy="no-referrer"
        onError={onImageError}
        className="w-full h-full object-cover opacity-85 pointer-events-none"
      />
    );
  }

  if (normalizedPreset === 'none') {
    return null;
  }

  return (
    <div
      data-banner-preset={normalizedPreset}
      data-effect-paused={paused ? 'true' : undefined}
      className="absolute inset-0 overflow-hidden pointer-events-none"
      style={{ background: presetMeta.swatch }}
      aria-hidden="true"
    >
      {normalizedPreset === 'celestial-horizon' && (
        <>
          <div
            className="absolute -inset-6 opacity-80 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(ellipse at 26% 32%, rgba(129,140,248,0.42), transparent 56%), radial-gradient(ellipse at 76% 52%, rgba(56,189,248,0.28), transparent 52%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-80"
          >
            <path
              d="M0 165 Q 200 110 410 155 T 800 130 L 800 220 L 0 220 Z"
              fill="rgba(15,23,42,0.52)"
            />
            <path
              d="M0 185 Q 260 140 520 175 T 800 155"
              fill="none"
              stroke="rgba(165,180,252,0.42)"
              strokeWidth="1.2"
            />
            <circle cx="145" cy="48" r="2" fill="#E0E7FF" className="aether-cosmetic-twinkle" />
            <circle cx="290" cy="34" r="1.6" fill="#C7D2FE" className="aether-cosmetic-twinkle-delay" />
            <circle cx="515" cy="42" r="2.5" fill="#FDE68A" className="aether-cosmetic-twinkle" />
            <circle cx="660" cy="65" r="1.8" fill="#BAE6FD" className="aether-cosmetic-twinkle-delay" />
            <line
              x1="145"
              y1="48"
              x2="290"
              y2="34"
              stroke="rgba(199,210,254,0.24)"
              strokeWidth="0.9"
            />
            <line
              x1="515"
              y1="42"
              x2="660"
              y2="65"
              stroke="rgba(186,230,253,0.24)"
              strokeWidth="0.9"
            />
          </svg>
        </>
      )}

      {normalizedPreset === 'gilded-sanctum' && (
        <>
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-80"
          >
            <defs>
              <linearGradient id="gilded-arch" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FDE68A" stopOpacity="0.65" />
                <stop offset="50%" stopColor="#F5C451" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#B45309" stopOpacity="0.06" />
              </linearGradient>
            </defs>
            <circle
              cx="620"
              cy="90"
              r="145"
              fill="none"
              stroke="url(#gilded-arch)"
              strokeWidth="1.4"
              strokeDasharray="16 10"
              className="aether-cosmetic-orbit-slow"
            />
            <circle
              cx="620"
              cy="90"
              r="95"
              fill="none"
              stroke="url(#gilded-arch)"
              strokeWidth="1.1"
              strokeDasharray="10 8"
              className="aether-cosmetic-orbit-reverse"
            />
            <circle cx="620" cy="90" r="48" fill="none" stroke="url(#gilded-arch)" strokeWidth="1" />
            <line x1="420" y1="15" x2="795" y2="175" stroke="rgba(245,196,81,0.2)" strokeWidth="1" />
            <line x1="450" y1="210" x2="790" y2="25" stroke="rgba(253,230,138,0.18)" strokeWidth="1" />
          </svg>
          <div
            className="absolute inset-y-0 w-40 aether-banner-glint"
            style={{
              background:
                'linear-gradient(90deg, transparent, rgba(253,230,138,0.22), transparent)',
            }}
          />
        </>
      )}

      {normalizedPreset === 'cyber-tokyo' && (
        <>
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-85"
          >
            <g fill="rgba(7,12,26,0.72)" stroke="rgba(56,189,248,0.28)" strokeWidth="1">
              <rect x="35" y="95" width="44" height="125" />
              <rect x="92" y="65" width="52" height="155" />
              <rect x="158" y="108" width="38" height="112" />
              <rect x="520" y="72" width="56" height="148" />
              <rect x="590" y="45" width="48" height="175" />
              <rect x="652" y="88" width="64" height="132" />
            </g>
            <line x1="0" y1="176" x2="800" y2="176" stroke="rgba(56,189,248,0.42)" strokeWidth="1.2" />
            <line x1="0" y1="196" x2="800" y2="196" stroke="rgba(217,70,239,0.28)" strokeWidth="1" />
            <circle cx="614" cy="45" r="2.8" fill="#F472B6" className="aether-cosmetic-twinkle" />
            <circle cx="118" cy="65" r="2.5" fill="#38BDF8" className="aether-cosmetic-twinkle-delay" />
          </svg>
          <div
            className="absolute inset-y-0 w-32 aether-banner-glint"
            style={{
              background:
                'linear-gradient(90deg, transparent, rgba(56,189,248,0.2), transparent)',
            }}
          />
        </>
      )}

      {normalizedPreset === 'crimson-eclipse' && (
        <>
          <div
            className="absolute -inset-6 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(circle at 72% 46%, rgba(249,115,22,0.45), rgba(225,29,72,0.24) 36%, transparent 64%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full"
          >
            <circle
              cx="585"
              cy="96"
              r="54"
              fill="#0E070A"
              stroke="rgba(251,146,60,0.85)"
              strokeWidth="3"
            />
            <circle
              cx="585"
              cy="96"
              r="68"
              fill="none"
              stroke="rgba(251,113,133,0.46)"
              strokeWidth="1.4"
              strokeDasharray="8 8"
              className="aether-cosmetic-orbit-slow"
            />
            <circle cx="230" cy="110" r="2.2" fill="#FDBA74" className="aether-cosmetic-rise" />
            <circle cx="340" cy="138" r="1.9" fill="#FB7185" className="aether-cosmetic-rise-delay" />
            <circle cx="445" cy="96" r="2.2" fill="#FDE047" className="aether-cosmetic-rise" />
          </svg>
        </>
      )}

      {normalizedPreset === 'emerald-aurora' && (
        <>
          <div
            className="absolute -inset-6 aether-banner-aurora"
            style={{
              background:
                'linear-gradient(112deg, transparent 15%, rgba(52,211,153,0.34) 38%, rgba(56,189,248,0.3) 62%, transparent 85%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-85"
          >
            <polygon points="0,220 120,132 235,186 385,118 530,188 680,126 800,175 800,220" fill="rgba(7,16,22,0.72)" />
            <polygon points="0,220 190,152 340,205 510,145 710,198 800,165 800,220" fill="rgba(5,12,18,0.85)" />
            <circle cx="195" cy="58" r="2" fill="#6EE7B7" className="aether-cosmetic-twinkle" />
            <circle cx="465" cy="42" r="1.8" fill="#7DD3FC" className="aether-cosmetic-twinkle-delay" />
          </svg>
        </>
      )}

      {normalizedPreset === 'sakura-shrine' && (
        <>
          <div
            className="absolute -inset-4 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(circle at 72% 36%, rgba(244,114,182,0.35), transparent 52%), radial-gradient(circle at 22% 65%, rgba(168,85,247,0.25), transparent 54%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-90"
          >
            <path
              d="M0 175 Q 190 130 390 168 T 800 150 L 800 220 L 0 220 Z"
              fill="rgba(18,9,24,0.72)"
            />
            <g className="aether-cosmetic-float">
              <ellipse cx="215" cy="54" rx="5.5" ry="3.2" transform="rotate(24 215 54)" fill="#FBCFE8" opacity="0.86" />
              <ellipse cx="520" cy="48" rx="6" ry="3.4" transform="rotate(35 520 48)" fill="#FBCFE8" opacity="0.88" />
            </g>
            <g className="aether-cosmetic-cascade">
              <ellipse cx="365" cy="86" rx="4.5" ry="2.6" transform="rotate(-18 365 86)" fill="#F9A8D4" opacity="0.8" />
              <ellipse cx="648" cy="92" rx="4.8" ry="2.8" transform="rotate(-28 648 92)" fill="#F472B6" opacity="0.82" />
            </g>
          </svg>
        </>
      )}

      {normalizedPreset === 'arctic-prism' && (
        <>
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-75"
          >
            <polygon points="0,0 260,0 140,145 0,90" fill="rgba(186,230,253,0.12)" />
            <polygon points="260,0 510,0 385,120 140,145" fill="rgba(56,189,248,0.14)" />
            <polygon points="510,0 800,0 800,115 620,165 385,120" fill="rgba(224,242,254,0.16)" />
            <polyline
              points="0,90 140,145 385,120 620,165 800,115"
              fill="none"
              stroke="rgba(186,230,253,0.42)"
              strokeWidth="1.2"
            />
            <circle cx="140" cy="145" r="2.4" fill="#E0F2FE" className="aether-cosmetic-twinkle" />
            <circle cx="620" cy="165" r="2.4" fill="#7DD3FC" className="aether-cosmetic-twinkle-delay" />
          </svg>
          <div
            className="absolute inset-y-0 w-36 aether-banner-glint"
            style={{
              background:
                'linear-gradient(90deg, transparent, rgba(224,242,254,0.24), transparent)',
            }}
          />
        </>
      )}

      {normalizedPreset === 'cyber-matrix' && (
        <>
          <div
            className="absolute -inset-6 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(ellipse at 50% 28%, rgba(16,185,129,0.28), transparent 56%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-85"
          >
            <g className="aether-cosmetic-cascade" strokeLinecap="round">
              <line x1="120" y1="15" x2="120" y2="75" stroke="#10B981" strokeWidth="2" opacity="0.72" />
              <line x1="250" y1="30" x2="250" y2="115" stroke="#34D399" strokeWidth="1.6" opacity="0.55" />
              <line x1="410" y1="10" x2="410" y2="90" stroke="#6EE7B7" strokeWidth="2.2" opacity="0.78" />
              <line x1="560" y1="40" x2="560" y2="130" stroke="#10B981" strokeWidth="1.8" opacity="0.6" />
              <line x1="705" y1="20" x2="705" y2="105" stroke="#34D399" strokeWidth="2" opacity="0.72" />
              <circle cx="120" cy="75" r="2.4" fill="#A7F3D0" />
              <circle cx="410" cy="90" r="2.6" fill="#A7F3D0" />
              <circle cx="705" cy="105" r="2.4" fill="#6EE7B7" />
            </g>
            <g stroke="rgba(16,185,129,0.22)" strokeWidth="1">
              <line x1="0" y1="168" x2="800" y2="168" />
              <line x1="0" y1="194" x2="800" y2="194" />
            </g>
          </svg>
        </>
      )}

      {normalizedPreset === 'astral-astrolabe' && (
        <>
          <div
            className="absolute -inset-6 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(circle at 72% 45%, rgba(245,196,81,0.28), rgba(99,102,241,0.22) 44%, transparent 70%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-85"
          >
            <circle
              cx="605"
              cy="102"
              r="78"
              fill="none"
              stroke="rgba(245,196,81,0.52)"
              strokeWidth="1.4"
              strokeDasharray="10 7"
              className="aether-cosmetic-orbit-slow"
            />
            <circle
              cx="605"
              cy="102"
              r="52"
              fill="none"
              stroke="rgba(165,180,252,0.48)"
              strokeWidth="1.2"
              strokeDasharray="5 8"
              className="aether-cosmetic-orbit-reverse"
            />
            <circle cx="605" cy="102" r="22" fill="none" stroke="rgba(253,230,138,0.5)" strokeWidth="1" />
            <circle cx="165" cy="48" r="2" fill="#FDE68A" className="aether-cosmetic-twinkle" />
            <circle cx="315" cy="82" r="1.8" fill="#C7D2FE" className="aether-cosmetic-twinkle-delay" />
            <circle cx="435" cy="36" r="2.2" fill="#FDE68A" className="aether-cosmetic-twinkle" />
          </svg>
        </>
      )}

      {normalizedPreset === 'inferno-forge' && (
        <>
          <div
            className="absolute -inset-6 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(ellipse at 50% 95%, rgba(249,115,22,0.52), rgba(220,38,38,0.24) 45%, transparent 72%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-90"
          >
            <g className="aether-cosmetic-rise">
              <circle cx="160" cy="145" r="2.8" fill="#FDE047" />
              <circle cx="340" cy="160" r="2.4" fill="#FB923C" />
              <circle cx="520" cy="140" r="3" fill="#FDBA74" />
              <circle cx="695" cy="155" r="2.5" fill="#EF4444" />
            </g>
            <g className="aether-cosmetic-rise-delay">
              <circle cx="245" cy="175" r="2.2" fill="#F97316" />
              <circle cx="445" cy="165" r="2.8" fill="#FDE047" />
              <circle cx="620" cy="170" r="2.2" fill="#FB923C" />
            </g>
          </svg>
        </>
      )}

      {normalizedPreset === 'oceanic-abyss' && (
        <>
          <div
            className="absolute -inset-6 aether-banner-aurora"
            style={{
              background:
                'linear-gradient(125deg, rgba(34,211,238,0.22) 15%, transparent 45%, rgba(14,165,233,0.26) 72%, transparent 90%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-85"
          >
            <path d="M0 170 Q 210 135 420 165 T 800 150 L 800 220 L 0 220 Z" fill="rgba(4,14,26,0.72)" />
            <g className="aether-cosmetic-rise">
              <circle cx="180" cy="135" r="3.2" fill="#67E8F9" opacity="0.82" />
              <circle cx="430" cy="150" r="2.4" fill="#22D3EE" opacity="0.75" />
              <circle cx="660" cy="128" r="3" fill="#A5F3FC" opacity="0.85" />
            </g>
            <g className="aether-cosmetic-rise-delay">
              <circle cx="290" cy="160" r="2" fill="#38BDF8" opacity="0.75" />
              <circle cx="560" cy="155" r="2.6" fill="#67E8F9" opacity="0.8" />
            </g>
          </svg>
        </>
      )}

      {normalizedPreset === 'synthwave-sunset' && (
        <>
          <div
            className="absolute -inset-6 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(circle at 60% 42%, rgba(244,63,94,0.45), rgba(168,85,247,0.25) 48%, transparent 72%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-90"
          >
            <defs>
              <linearGradient id="synth-sun" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FDE047" />
                <stop offset="55%" stopColor="#F43F5E" />
                <stop offset="100%" stopColor="#A855F7" />
              </linearGradient>
            </defs>
            <circle cx="560" cy="96" r="52" fill="url(#synth-sun)" opacity="0.75" />
            <g stroke="rgba(18,7,31,0.88)" strokeWidth="4">
              <line x1="495" y1="92" x2="625" y2="92" />
              <line x1="495" y1="106" x2="625" y2="106" />
              <line x1="495" y1="120" x2="625" y2="120" />
              <line x1="495" y1="134" x2="625" y2="134" />
            </g>
            <g stroke="rgba(34,211,238,0.42)" strokeWidth="1">
              <line x1="0" y1="146" x2="800" y2="146" />
              <line x1="0" y1="168" x2="800" y2="168" />
              <line x1="0" y1="194" x2="800" y2="194" />
              <line x1="400" y1="146" x2="120" y2="220" />
              <line x1="400" y1="146" x2="680" y2="220" />
            </g>
          </svg>
          <div
            className="absolute inset-y-0 w-32 aether-banner-glint"
            style={{
              background:
                'linear-gradient(90deg, transparent, rgba(244,63,94,0.24), transparent)',
            }}
          />
        </>
      )}

      {normalizedPreset === 'obsidian-lightning' && (
        <>
          <div
            className="absolute -inset-6 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(circle at 68% 36%, rgba(96,165,250,0.42), transparent 58%)',
            }}
          />
          <svg
            viewBox="0 0 800 220"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-90"
          >
            <polyline
              points="560,0 532,68 564,76 520,165"
              fill="none"
              stroke="#E0F2FE"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="aether-cosmetic-twinkle"
            />
            <polyline
              points="665,15 645,62 672,70 640,136"
              fill="none"
              stroke="#60A5FA"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="aether-cosmetic-twinkle-delay"
            />
            <polyline
              points="210,10 194,54 218,62 192,118"
              fill="none"
              stroke="#93C5FD"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="aether-cosmetic-twinkle-delay"
            />
          </svg>
        </>
      )}

      {/* Subtle accent harmonization */}
      <div
        className="absolute inset-0 opacity-30"
        style={{
          background: `radial-gradient(circle at 12% 85%, ${accentColor}33, transparent 52%)`,
        }}
      />
    </div>
  );
};

interface NameplateBackdropProps {
  nameplate?: ProfileNameplateId | string | null;
  accentColor?: string;
  paused?: boolean;
  compact?: boolean;
  className?: string;
}

export const NameplateBackdrop: React.FC<NameplateBackdropProps> = ({
  nameplate,
  paused = false,
  compact = false,
  className = '',
}) => {
  const normalized = normalizeProfileNameplate(nameplate);
  if (normalized === 'none') return null;

  const meta = getProfileNameplateMeta(normalized);

  return (
    <div
      data-nameplate={normalized}
      data-effect-paused={paused ? 'true' : undefined}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] ${className}`}
      style={{
        background: meta.background,
        boxShadow: `inset 0 0 0 1px ${meta.borderColor}`,
      }}
    >
      {normalized === 'gilded-onyx' && (
        <>
          <svg
            viewBox="0 0 360 90"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-75"
          >
            <path
              d="M12 10 H36 M12 10 V28 M348 80 H324 M348 80 V62"
              fill="none"
              stroke="#F5C451"
              strokeWidth="1.5"
              strokeOpacity="0.65"
            />
            <circle
              cx="315"
              cy="24"
              r="24"
              fill="none"
              stroke="rgba(245,196,81,0.28)"
              strokeWidth="1"
              strokeDasharray="6 6"
              className="aether-cosmetic-orbit-slow"
            />
          </svg>
          {!compact && (
            <div
              className="absolute inset-y-0 w-24 aether-nameplate-beam"
              style={{
                background:
                  'linear-gradient(90deg, transparent, rgba(253,230,138,0.2), transparent)',
              }}
            />
          )}
        </>
      )}

      {normalized === 'aurora-silk' && (
        <div
          className="absolute -inset-3 opacity-80 aether-banner-aurora"
          style={{
            background:
              'radial-gradient(ellipse at 85% 30%, rgba(52,211,153,0.34), transparent 55%), radial-gradient(ellipse at 18% 80%, rgba(56,189,248,0.26), transparent 52%)',
          }}
        />
      )}

      {normalized === 'cyber-hud' && (
        <>
          <svg
            viewBox="0 0 360 90"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-80"
          >
            <path
              d="M8 18 L18 8 H42 M352 72 L342 82 H318"
              fill="none"
              stroke="#38BDF8"
              strokeWidth="1.6"
            />
            <line x1="250" y1="0" x2="295" y2="90" stroke="rgba(56,189,248,0.2)" strokeWidth="1" />
            <line x1="268" y1="0" x2="313" y2="90" stroke="rgba(56,189,248,0.14)" strokeWidth="1" />
            <circle cx="338" cy="18" r="2.2" fill="#38BDF8" className="aether-cosmetic-twinkle" />
          </svg>
          {!compact && (
            <div
              className="absolute inset-y-0 w-20 aether-nameplate-beam"
              style={{
                background:
                  'linear-gradient(90deg, transparent, rgba(56,189,248,0.22), transparent)',
              }}
            />
          )}
        </>
      )}

      {normalized === 'crimson-katana' && (
        <>
          <svg
            viewBox="0 0 360 90"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-85"
          >
            <path d="M220 90 L330 0 L360 0 L360 90 Z" fill="rgba(225,29,72,0.16)" />
            <line x1="215" y1="90" x2="328" y2="0" stroke="rgba(251,113,133,0.65)" strokeWidth="1.6" />
            <line x1="226" y1="90" x2="339" y2="0" stroke="rgba(253,230,138,0.38)" strokeWidth="1" />
            <circle cx="290" cy="64" r="1.8" fill="#FDBA74" className="aether-cosmetic-rise" />
            <circle cx="324" cy="48" r="1.6" fill="#FB7185" className="aether-cosmetic-rise-delay" />
          </svg>
        </>
      )}

      {normalized === 'astral-constellation' && (
        <svg
          viewBox="0 0 360 90"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full opacity-85"
        >
          <circle cx="290" cy="24" r="2" fill="#E0E7FF" className="aether-cosmetic-twinkle" />
          <circle cx="322" cy="44" r="1.6" fill="#C4B5FD" className="aether-cosmetic-twinkle-delay" />
          <circle cx="272" cy="60" r="1.7" fill="#A5B4FC" className="aether-cosmetic-twinkle" />
          <polyline
            points="272,60 290,24 322,44"
            fill="none"
            stroke="rgba(167,139,250,0.4)"
            strokeWidth="0.9"
          />
          <circle
            cx="310"
            cy="45"
            r="34"
            fill="none"
            stroke="rgba(167,139,250,0.28)"
            strokeWidth="1.1"
            strokeDasharray="6 6"
            className="aether-cosmetic-orbit-slow"
          />
        </svg>
      )}

      {normalized === 'sakura-velvet' && (
        <svg
          viewBox="0 0 360 90"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full opacity-85"
        >
          <g className="aether-cosmetic-float">
            <ellipse cx="292" cy="22" rx="5" ry="2.8" transform="rotate(25 292 22)" fill="#FBCFE8" opacity="0.78" />
            <ellipse cx="268" cy="66" rx="4" ry="2.3" transform="rotate(35 268 66)" fill="#F9A8D4" opacity="0.68" />
          </g>
          <g className="aether-cosmetic-cascade">
            <ellipse cx="326" cy="54" rx="4.4" ry="2.5" transform="rotate(-22 326 54)" fill="#F472B6" opacity="0.74" />
          </g>
        </svg>
      )}

      {normalized === 'prismatic-titanium' && (
        <div
          className={`absolute inset-y-0 w-24 ${compact ? 'opacity-30' : 'aether-nameplate-beam'}`}
          style={{
            background:
              'linear-gradient(90deg, transparent, rgba(224,242,254,0.26), transparent)',
          }}
        />
      )}

      {normalized === 'neon-pulse-rail' && (
        <>
          <div
            className="absolute inset-y-0 w-28 aether-nameplate-beam"
            style={{
              background:
                'linear-gradient(90deg, transparent, rgba(34,211,238,0.34), rgba(129,140,248,0.22), transparent)',
            }}
          />
          <svg
            viewBox="0 0 360 90"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-85"
          >
            <line x1="0" y1="6" x2="360" y2="6" stroke="rgba(34,211,238,0.45)" strokeWidth="1.2" />
            <line x1="0" y1="84" x2="360" y2="84" stroke="rgba(99,102,241,0.4)" strokeWidth="1.2" />
            <circle cx="332" cy="45" r="3" fill="#22D3EE" className="aether-cosmetic-twinkle" />
          </svg>
        </>
      )}

      {normalized === 'dragon-ember-plate' && (
        <>
          <div
            className="absolute -inset-3 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(circle at 86% 65%, rgba(249,115,22,0.38), rgba(220,38,38,0.2) 48%, transparent 74%)',
            }}
          />
          <svg
            viewBox="0 0 360 90"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-90"
          >
            <g className="aether-cosmetic-rise">
              <circle cx="272" cy="58" r="2.2" fill="#FDE047" />
              <circle cx="318" cy="64" r="2" fill="#FB923C" />
            </g>
            <g className="aether-cosmetic-rise-delay">
              <circle cx="294" cy="70" r="1.8" fill="#EF4444" />
              <circle cx="340" cy="54" r="2.1" fill="#FDBA74" />
            </g>
          </svg>
        </>
      )}

      {normalized === 'arcane-glyph-plate' && (
        <svg
          viewBox="0 0 360 90"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full opacity-85"
        >
          <circle
            cx="316"
            cy="45"
            r="30"
            fill="none"
            stroke="rgba(52,211,153,0.48)"
            strokeWidth="1.2"
            strokeDasharray="6 5"
            className="aether-cosmetic-orbit-slow"
          />
          <circle
            cx="316"
            cy="45"
            r="19"
            fill="none"
            stroke="rgba(167,139,250,0.52)"
            strokeWidth="1.1"
            strokeDasharray="3 6"
            className="aether-cosmetic-orbit-reverse"
          />
          <polygon points="316,37 322,45 316,53 310,45" fill="rgba(52,211,153,0.55)" className="aether-cosmetic-twinkle" />
        </svg>
      )}

      {normalized === 'holo-wave-plate' && (
        <>
          <div
            className="absolute -inset-4 aether-nameplate-holo"
            style={{
              background:
                'linear-gradient(115deg, transparent 15%, rgba(244,114,182,0.32) 38%, rgba(56,189,248,0.28) 58%, rgba(250,204,21,0.2) 76%, transparent 92%)',
            }}
          />
          {!compact && (
            <div
              className="absolute inset-y-0 w-24 aether-nameplate-beam"
              style={{
                background:
                  'linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)',
              }}
            />
          )}
        </>
      )}

      {normalized === 'volt-arc-plate' && (
        <svg
          viewBox="0 0 360 90"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full opacity-90"
        >
          <polyline
            points="250,82 276,48 268,44 302,12"
            fill="none"
            stroke="#93C5FD"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="aether-cosmetic-twinkle"
          />
          <polyline
            points="300,80 326,42 318,38 348,8"
            fill="none"
            stroke="#E0F2FE"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="aether-cosmetic-twinkle-delay"
          />
        </svg>
      )}

      {normalized === 'frost-aurora-plate' && (
        <>
          <div
            className="absolute -inset-3 aether-banner-aurora"
            style={{
              background:
                'radial-gradient(ellipse at 82% 35%, rgba(186,230,253,0.28), transparent 58%)',
            }}
          />
          <svg
            viewBox="0 0 360 90"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full opacity-85"
          >
            <polygon points="295,18 299,26 295,34 291,26" fill="#E0F2FE" className="aether-cosmetic-twinkle" />
            <polygon points="332,48 335,55 332,62 329,55" fill="#7DD3FC" className="aether-cosmetic-twinkle-delay" />
            <polygon points="274,56 277,62 274,68 271,62" fill="#BAE6FD" className="aether-cosmetic-twinkle" />
          </svg>
        </>
      )}

      {/* Contrast safety scrim so username and #00001 tag stay high contrast */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(6,8,13,0.46) 0%, rgba(6,8,13,0.22) 65%, rgba(6,8,13,0.12) 100%)',
        }}
      />
    </div>
  );
};
