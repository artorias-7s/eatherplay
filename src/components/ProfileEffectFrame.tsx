import React from 'react';
import { ProfileEffectId } from '../types/launcher';

export interface ProfileEffectMeta {
  id: ProfileEffectId;
  label: string;
  labelFr: string;
  subtitle: string;
  subtitleFr: string;
  swatch: string;
}

export const PROFILE_EFFECT_OPTIONS: ProfileEffectMeta[] = [
  {
    id: 'none',
    label: 'Classic',
    labelFr: 'Classique',
    subtitle: 'Clean border',
    subtitleFr: 'Bordure épurée',
    swatch: 'linear-gradient(135deg, rgba(255,255,255,0.22), rgba(148,163,184,0.14))',
  },
  {
    id: 'neon-pulse',
    label: 'Neon Pulse',
    labelFr: 'Impulsion néon',
    subtitle: 'Cyan & electric blue orbit',
    subtitleFr: 'Orbite cyan et bleu électrique',
    swatch: 'conic-gradient(from 0deg, #38bdf8, #818cf8, #22d3ee, #38bdf8)',
  },
  {
    id: 'cosmic-aurora',
    label: 'Cosmic Aurora',
    labelFr: 'Aurore cosmique',
    subtitle: 'Emerald & violet shimmer',
    subtitleFr: 'Reflets émeraude et violet',
    swatch: 'conic-gradient(from 45deg, #34d399, #38bdf8, #a78bfa, #34d399)',
  },
  {
    id: 'crimson-ember',
    label: 'Crimson Ember',
    labelFr: 'Braise carmin',
    subtitle: 'Solar flare & ember aura',
    subtitleFr: 'Éruption solaire et aura ardente',
    swatch: 'conic-gradient(from 20deg, #fb7185, #f97316, #facc15, #fb7185)',
  },
  {
    id: 'holo-prism',
    label: 'Holo Prism',
    labelFr: 'Prisme holo',
    subtitle: 'Iridescent spectrum ring',
    subtitleFr: 'Anneau spectral iridescent',
    swatch: 'conic-gradient(from 90deg, #f472b6, #a78bfa, #38bdf8, #4ade80, #facc15, #f472b6)',
  },
  {
    id: 'cyber-grid',
    label: 'Cyber Overdrive',
    labelFr: 'Surcharge cyber',
    subtitle: 'Magenta & volt energy',
    subtitleFr: 'Énergie magenta et volt',
    swatch: 'conic-gradient(from 120deg, #e879f9, #22d3ee, #f43f5e, #e879f9)',
  },
  {
    id: 'golden-halo',
    label: 'Golden Halo',
    labelFr: 'Halo doré',
    subtitle: 'Champagne & warm gold crest',
    subtitleFr: 'Couronne champagne et or chaud',
    swatch: 'conic-gradient(from 0deg, #fde68a, #f59e0b, #fef08a, #f59e0b)',
  },
  {
    id: 'celestial-crown',
    label: 'Astral Crown',
    labelFr: 'Couronne astrale',
    subtitle: 'Starlight orbit & twin crescents',
    subtitleFr: 'Orbite stellaire et croissants dorés',
    swatch: 'conic-gradient(from 15deg, #fde68a, #818cf8, #f5c451, #fde68a)',
  },
  {
    id: 'sakura-blossom',
    label: 'Sakura Drift',
    labelFr: 'Brise sakura',
    subtitle: 'Rose-plum halo & drifting petals',
    subtitleFr: 'Halo rose prune et pétales',
    swatch: 'conic-gradient(from 35deg, #fbcfe8, #f472b6, #c084fc, #fbcfe8)',
  },
  {
    id: 'obsidian-wing',
    label: 'Obsidian Crest',
    labelFr: 'Blason obsidienne',
    subtitle: 'Metallic gold bezel & corner ticks',
    subtitleFr: 'Biseau or et repères métalliques',
    swatch: 'conic-gradient(from 45deg, #f5c451, #334155, #fde68a, #1e293b, #f5c451)',
  },
  {
    id: 'void-eclipse',
    label: 'Void Eclipse',
    labelFr: 'Éclipse du néant',
    subtitle: 'Deep ultraviolet solar corona',
    subtitleFr: 'Couronne solaire ultraviolette',
    swatch: 'conic-gradient(from 180deg, #6366f1, #0f172a, #a855f7, #38bdf8, #6366f1)',
  },
  {
    id: 'frost-crystal',
    label: 'Arctic Shard',
    labelFr: 'Éclat arctique',
    subtitle: 'Faceted ice crystal prism ring',
    subtitleFr: 'Anneau cristallin de glace pure',
    swatch: 'conic-gradient(from 0deg, #e0f2fe, #38bdf8, #7dd3fc, #bae6fd, #e0f2fe)',
  },
  {
    id: 'dragon-flame',
    label: 'Dragon Flame',
    labelFr: 'Flamme draconique',
    subtitle: 'Rising molten embers & crimson crown',
    subtitleFr: 'Braises montantes et couronne ardente',
    swatch: 'conic-gradient(from 15deg, #ef4444, #f97316, #fde047, #dc2626, #ef4444)',
  },
  {
    id: 'synthwave-pulse',
    label: 'Synthwave Ring',
    labelFr: 'Anneau synthwave',
    subtitle: 'Orbiting neon stars & laser pulse',
    subtitleFr: 'Étoiles néon rotatives et impulsion laser',
    swatch: 'conic-gradient(from 60deg, #f43f5e, #d946ef, #22d3ee, #8b5cf6, #f43f5e)',
  },
  {
    id: 'astral-wing',
    label: 'Seraphic Wings',
    labelFr: 'Ailes séraphiques',
    subtitle: 'Breathing feathered light wings & crest',
    subtitleFr: 'Ailes lumineuses animées et cimier astral',
    swatch: 'conic-gradient(from 30deg, #bae6fd, #fde68a, #818cf8, #e0f2fe, #bae6fd)',
  },
  {
    id: 'arcane-runes',
    label: 'Arcane Sigils',
    labelFr: 'Sceaux arcaniques',
    subtitle: 'Counter-rotating emerald runic rings',
    subtitleFr: 'Anneaux runiques contre-rotatifs émeraude',
    swatch: 'conic-gradient(from 90deg, #34d399, #8b5cf6, #2dd4bf, #a78bfa, #34d399)',
  },
  {
    id: 'quantum-orbit',
    label: 'Quantum Atom',
    labelFr: 'Orbite quantique',
    subtitle: 'Crossed atomic electron trails',
    subtitleFr: 'Trajectoires atomiques croisées en orbite',
    swatch: 'conic-gradient(from 180deg, #22d3ee, #e0f2fe, #6366f1, #38bdf8, #22d3ee)',
  },
  {
    id: 'lightning-storm',
    label: 'Storm Surge',
    labelFr: 'Déferlante orageuse',
    subtitle: 'Crackling cobalt bolts & ionized ring',
    subtitleFr: 'Éclairs cobalt et anneau ionisé',
    swatch: 'conic-gradient(from 0deg, #e0f2fe, #3b82f6, #1e3a8a, #93c5fd, #e0f2fe)',
  },
];

export function normalizeProfileEffect(value: unknown): ProfileEffectId {
  const candidate = String(value || 'none').trim() as ProfileEffectId;
  return PROFILE_EFFECT_OPTIONS.some((o) => o.id === candidate) ? candidate : 'none';
}

const renderDecorationOrnament = (effect: ProfileEffectId) => {
  switch (effect) {
    case 'celestial-crown':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[14%] w-[128%] h-[128%] pointer-events-none z-20"
          aria-hidden="true"
        >
          <circle
            cx="60"
            cy="60"
            r="52"
            fill="none"
            stroke="rgba(253,230,138,0.52)"
            strokeWidth="1"
            strokeDasharray="5 7"
            className="aether-cosmetic-orbit-slow"
          />
          <path
            d="M60 3 L63 11 L71 14 L63 17 L60 25 L57 17 L49 14 L57 11 Z"
            fill="#FDE68A"
            className="aether-cosmetic-twinkle"
          />
          <path
            d="M103 82 L104.8 87 L110 88.8 L104.8 90.6 L103 95.5 L101.2 90.6 L96 88.8 L101.2 87 Z"
            fill="#A5B4FC"
            className="aether-cosmetic-twinkle-delay"
          />
          <circle cx="17" cy="36" r="2.2" fill="#FDE68A" className="aether-cosmetic-twinkle" />
        </svg>
      );
    case 'sakura-blossom':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[13%] w-[126%] h-[126%] pointer-events-none z-20 aether-cosmetic-float"
          aria-hidden="true"
        >
          <g className="aether-cosmetic-twinkle">
            <g transform="translate(92 22) rotate(18)">
              <ellipse cx="0" cy="-5" rx="3.4" ry="5.5" fill="#FBCFE8" opacity="0.92" />
              <ellipse cx="4.8" cy="-1.5" rx="3.4" ry="5.5" transform="rotate(72)" fill="#F9A8D4" opacity="0.9" />
              <ellipse cx="3" cy="4.2" rx="3.4" ry="5.5" transform="rotate(144)" fill="#F472B6" opacity="0.88" />
              <ellipse cx="-3" cy="4.2" rx="3.4" ry="5.5" transform="rotate(216)" fill="#F9A8D4" opacity="0.9" />
              <ellipse cx="-4.8" cy="-1.5" rx="3.4" ry="5.5" transform="rotate(288)" fill="#FBCFE8" opacity="0.92" />
              <circle cx="0" cy="0" r="2.1" fill="#FEF08A" />
            </g>
          </g>
          <g className="aether-cosmetic-twinkle-delay">
            <g transform="translate(22 96) rotate(-25) scale(0.82)">
              <ellipse cx="0" cy="-5" rx="3.4" ry="5.5" fill="#F9A8D4" opacity="0.9" />
              <ellipse cx="4.8" cy="-1.5" rx="3.4" ry="5.5" transform="rotate(72)" fill="#FBCFE8" opacity="0.92" />
              <ellipse cx="3" cy="4.2" rx="3.4" ry="5.5" transform="rotate(144)" fill="#F472B6" opacity="0.86" />
              <ellipse cx="-3" cy="4.2" rx="3.4" ry="5.5" transform="rotate(216)" fill="#FBCFE8" opacity="0.9" />
              <ellipse cx="-4.8" cy="-1.5" rx="3.4" ry="5.5" transform="rotate(288)" fill="#F9A8D4" opacity="0.9" />
              <circle cx="0" cy="0" r="2" fill="#FEF08A" />
            </g>
          </g>
        </svg>
      );
    case 'obsidian-wing':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[12%] w-[124%] h-[124%] pointer-events-none z-20"
          aria-hidden="true"
        >
          <path
            d="M22 14 L10 24 L10 38 M98 14 L110 24 L110 38 M22 106 L10 96 L10 82 M98 106 L110 96 L110 82"
            fill="none"
            stroke="#F5C451"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.9"
          />
          <polygon points="60,4 65,11 60,15 55,11" fill="#FDE68A" className="aether-cosmetic-twinkle" />
          <polygon points="60,116 65,109 60,105 55,109" fill="#F5C451" className="aether-cosmetic-twinkle-delay" />
        </svg>
      );
    case 'void-eclipse':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[13%] w-[126%] h-[126%] pointer-events-none z-20"
          aria-hidden="true"
        >
          <g className="aether-cosmetic-orbit-slow">
            <path
              d="M16 58 A44 44 0 0 1 92 26"
              fill="none"
              stroke="rgba(192,132,252,0.82)"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <circle cx="94" cy="27" r="2.8" fill="#E9D5FF" />
          </g>
          <g className="aether-cosmetic-orbit-reverse">
            <path
              d="M104 62 A44 44 0 0 1 28 94"
              fill="none"
              stroke="rgba(56,189,248,0.75)"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <circle cx="26" cy="93" r="2.4" fill="#7DD3FC" />
          </g>
        </svg>
      );
    case 'frost-crystal':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[13%] w-[126%] h-[126%] pointer-events-none z-20 aether-cosmetic-orbit-slow"
          aria-hidden="true"
        >
          <polygon
            points="60,5 63.5,14 60,19 56.5,14"
            fill="#E0F2FE"
            stroke="#38BDF8"
            strokeWidth="0.8"
          />
          <polygon
            points="115,60 106,63.5 101,60 106,56.5"
            fill="#BAE6FD"
            stroke="#38BDF8"
            strokeWidth="0.8"
          />
          <polygon
            points="60,115 63.5,106 60,101 56.5,106"
            fill="#E0F2FE"
            stroke="#38BDF8"
            strokeWidth="0.8"
          />
          <polygon
            points="5,60 14,63.5 19,60 14,56.5"
            fill="#BAE6FD"
            stroke="#38BDF8"
            strokeWidth="0.8"
          />
        </svg>
      );
    case 'cyber-grid':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[10%] w-[120%] h-[120%] pointer-events-none z-20"
          aria-hidden="true"
        >
          <path
            d="M18 12 H10 V22 M102 12 H110 V22 M18 108 H10 V98 M102 108 H110 V98"
            fill="none"
            stroke="#22D3EE"
            strokeWidth="2"
            strokeLinecap="square"
            className="aether-cosmetic-twinkle"
          />
        </svg>
      );
    case 'golden-halo':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[12%] w-[124%] h-[124%] pointer-events-none z-20 aether-cosmetic-float"
          aria-hidden="true"
        >
          <ellipse
            cx="60"
            cy="12"
            rx="24"
            ry="4.5"
            fill="none"
            stroke="#FDE68A"
            strokeWidth="2"
            opacity="0.9"
          />
          <circle cx="84" cy="12" r="2" fill="#FEF08A" className="aether-cosmetic-twinkle" />
        </svg>
      );
    case 'dragon-flame':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[15%] w-[130%] h-[130%] pointer-events-none z-20"
          aria-hidden="true"
        >
          <path
            d="M24 26 Q35 6 48 16 Q60 2 72 16 Q85 6 96 26"
            fill="none"
            stroke="#FB923C"
            strokeWidth="2.2"
            strokeLinecap="round"
            className="aether-cosmetic-wing-breathe"
          />
          <circle cx="22" cy="86" r="2.6" fill="#FDE047" className="aether-cosmetic-rise" />
          <circle cx="98" cy="76" r="2.4" fill="#FB923C" className="aether-cosmetic-rise-delay" />
          <circle cx="60" cy="108" r="2.2" fill="#EF4444" className="aether-cosmetic-rise" />
          <polygon points="60,3 64,12 60,16 56,12" fill="#FDE047" className="aether-cosmetic-twinkle" />
        </svg>
      );
    case 'synthwave-pulse':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[14%] w-[128%] h-[128%] pointer-events-none z-20"
          aria-hidden="true"
        >
          <circle
            cx="60"
            cy="60"
            r="53"
            fill="none"
            stroke="rgba(34,211,238,0.65)"
            strokeWidth="1.2"
            strokeDasharray="10 6 3 6"
            className="aether-cosmetic-orbit-slow"
          />
          <polygon
            points="16,34 21,37 16,40"
            fill="#F43F5E"
            className="aether-cosmetic-twinkle"
          />
          <polygon
            points="104,84 99,87 104,90"
            fill="#22D3EE"
            className="aether-cosmetic-twinkle-delay"
          />
        </svg>
      );
    case 'astral-wing':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[17%] w-[134%] h-[134%] pointer-events-none z-20 aether-cosmetic-wing-breathe"
          aria-hidden="true"
        >
          <path
            d="M16 62 Q4 44 18 28 Q22 44 24 54 Q10 50 12 66 Q18 76 26 80"
            fill="none"
            stroke="#BAE6FD"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M104 62 Q116 44 102 28 Q98 44 96 54 Q110 50 108 66 Q102 76 94 80"
            fill="none"
            stroke="#BAE6FD"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M60 4 L62.5 10 L68.5 12.5 L62.5 15 L60 21 L57.5 15 L51.5 12.5 L57.5 10 Z"
            fill="#FDE68A"
          />
        </svg>
      );
    case 'arcane-runes':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[14%] w-[128%] h-[128%] pointer-events-none z-20"
          aria-hidden="true"
        >
          <circle
            cx="60"
            cy="60"
            r="53"
            fill="none"
            stroke="rgba(52,211,153,0.72)"
            strokeWidth="1.2"
            strokeDasharray="6 5"
            className="aether-cosmetic-orbit-slow"
          />
          <g className="aether-cosmetic-orbit-reverse">
            <circle
              cx="60"
              cy="60"
              r="49"
              fill="none"
              stroke="rgba(167,139,250,0.56)"
              strokeWidth="1"
              strokeDasharray="2 9"
            />
            <polygon points="60,5 63,10 60,15 57,10" fill="#34D399" />
            <polygon points="60,105 63,110 60,115 57,110" fill="#A78BFA" />
          </g>
        </svg>
      );
    case 'quantum-orbit':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[14%] w-[128%] h-[128%] pointer-events-none z-20"
          aria-hidden="true"
        >
          <g className="aether-cosmetic-orbit-slow">
            <ellipse
              cx="60"
              cy="60"
              rx="55"
              ry="20"
              transform="rotate(32 60 60)"
              fill="none"
              stroke="rgba(34,211,238,0.68)"
              strokeWidth="1.2"
            />
            <circle cx="106" cy="89" r="3" fill="#22D3EE" />
          </g>
          <g className="aether-cosmetic-orbit-reverse">
            <ellipse
              cx="60"
              cy="60"
              rx="55"
              ry="20"
              transform="rotate(-32 60 60)"
              fill="none"
              stroke="rgba(129,140,248,0.65)"
              strokeWidth="1.2"
            />
            <circle cx="14" cy="89" r="2.8" fill="#A5B4FC" />
          </g>
        </svg>
      );
    case 'lightning-storm':
      return (
        <svg
          viewBox="0 0 120 120"
          className="absolute -inset-[14%] w-[128%] h-[128%] pointer-events-none z-20"
          aria-hidden="true"
        >
          <polyline
            points="26,16 18,26 24,28 15,40"
            fill="none"
            stroke="#E0F2FE"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="aether-cosmetic-twinkle"
          />
          <polyline
            points="94,16 102,26 96,28 105,40"
            fill="none"
            stroke="#60A5FA"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="aether-cosmetic-twinkle-delay"
          />
          <polyline
            points="22,94 32,102 28,106 38,113"
            fill="none"
            stroke="#93C5FD"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="aether-cosmetic-twinkle-delay"
          />
          <polyline
            points="98,94 88,102 92,106 82,113"
            fill="none"
            stroke="#E0F2FE"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="aether-cosmetic-twinkle"
          />
        </svg>
      );
    default:
      return null;
  }
};

interface ProfileEffectFrameProps {
  effect?: ProfileEffectId | string | null;
  paused?: boolean;
  showOrnaments?: boolean;
  className?: string;
  children: React.ReactNode;
}

export const ProfileEffectFrame: React.FC<ProfileEffectFrameProps> = ({
  effect,
  paused = false,
  showOrnaments = true,
  className = '',
  children,
}) => {
  const normalized = normalizeProfileEffect(effect);
  const active = normalized !== 'none';

  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      data-profile-effect={normalized}
      data-effect-paused={paused ? 'true' : undefined}
    >
      {active && (
        <span
          aria-hidden="true"
          className={`aether-effect-ring aether-effect-${normalized}`}
        />
      )}
      {active && (
        <span
          aria-hidden="true"
          className={`aether-effect-aura aether-effect-aura-${normalized}`}
        />
      )}
      <div className="relative z-10 flex items-center justify-center w-full h-full">
        {children}
      </div>
      {active && showOrnaments && renderDecorationOrnament(normalized)}
    </div>
  );
};
