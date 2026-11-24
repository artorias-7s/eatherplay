import React from 'react';
import { ProfileEffectId } from '../types/launcher';

export interface ProfileEffectMeta {
  id: ProfileEffectId;
  label: string;
  subtitle: string;
  swatch: string;
}

export const PROFILE_EFFECT_OPTIONS: ProfileEffectMeta[] = [
  {
    id: 'none',
    label: 'Classic',
    subtitle: 'Clean border',
    swatch: 'linear-gradient(135deg, rgba(255,255,255,0.22), rgba(148,163,184,0.14))',
  },
  {
    id: 'neon-pulse',
    label: 'Neon Pulse',
    subtitle: 'Cyan & electric blue orbit',
    swatch: 'conic-gradient(from 0deg, #38bdf8, #818cf8, #22d3ee, #38bdf8)',
  },
  {
    id: 'cosmic-aurora',
    label: 'Cosmic Aurora',
    subtitle: 'Emerald & violet shimmer',
    swatch: 'conic-gradient(from 45deg, #34d399, #38bdf8, #a78bfa, #34d399)',
  },
  {
    id: 'crimson-ember',
    label: 'Crimson Ember',
    subtitle: 'Solar flare & ember aura',
    swatch: 'conic-gradient(from 20deg, #fb7185, #f97316, #facc15, #fb7185)',
  },
  {
    id: 'holo-prism',
    label: 'Holo Prism',
    subtitle: 'Iridescent spectrum ring',
    swatch: 'conic-gradient(from 90deg, #f472b6, #a78bfa, #38bdf8, #4ade80, #facc15, #f472b6)',
  },
  {
    id: 'cyber-grid',
    label: 'Cyber Overdrive',
    subtitle: 'Magenta & volt energy',
    swatch: 'conic-gradient(from 120deg, #e879f9, #22d3ee, #f43f5e, #e879f9)',
  },
  {
    id: 'golden-halo',
    label: 'Golden Halo',
    subtitle: 'Champagne & warm gold crest',
    swatch: 'conic-gradient(from 0deg, #fde68a, #f59e0b, #fef08a, #f59e0b)',
  },
];

export function normalizeProfileEffect(value: unknown): ProfileEffectId {
  const candidate = String(value || 'none').trim() as ProfileEffectId;
  return PROFILE_EFFECT_OPTIONS.some((o) => o.id === candidate) ? candidate : 'none';
}

interface ProfileEffectFrameProps {
  effect?: ProfileEffectId | string | null;
  paused?: boolean;
  className?: string;
  children: React.ReactNode;
}

export const ProfileEffectFrame: React.FC<ProfileEffectFrameProps> = ({
  effect,
  paused = false,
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
    </div>
  );
};
