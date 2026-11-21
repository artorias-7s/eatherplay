import { ThemeId } from '../types/launcher';

export interface ConsoleTheme {
  id: ThemeId;
  name: string;
  generation: 'PS5' | 'PS4';
  subtitle: string;
  accentHex: string;
  secondaryHex: string;
  bgBaseHex: string;
  bgGradient: string;
  glassTint: string;
  caseHeaderHex: string;
  caseHeaderStyle: 'ps5-white-blue' | 'ps4-blue' | 'ps4-retro';
  visualStyle: 'particles' | 'waves' | 'aurora';
  ambientChord: number[]; // Gentle Hz frequencies (< 550Hz)
  retroColors?: string[];
}

export const CONSOLE_THEMES: Record<ThemeId, ConsoleTheme> = {
  'ps5-white-gold': {
    id: 'ps5-white-gold',
    name: 'PS5 DualSense White & Gold',
    generation: 'PS5',
    subtitle: 'Floating golden light dust & crisp frosted glass',
    accentHex: '#F5C451',
    secondaryHex: '#E2E8F0',
    bgBaseHex: '#0A0D14',
    bgGradient:
      'radial-gradient(circle at 24% 28%, rgba(245, 196, 81, 0.16), transparent 52%), radial-gradient(circle at 78% 70%, rgba(226, 232, 240, 0.12), transparent 55%)',
    glassTint: 'rgba(18, 22, 34, 0.62)',
    caseHeaderHex: '#F1F5F9',
    caseHeaderStyle: 'ps5-white-blue',
    visualStyle: 'particles',
    ambientChord: [130.81, 196.0, 246.94, 293.66, 329.63], // Cmaj9
  },
  'ps5-midnight-black': {
    id: 'ps5-midnight-black',
    name: 'PS5 Midnight Black',
    generation: 'PS5',
    subtitle: 'Deep OLED obsidian & subtle silver-blue rim light',
    accentHex: '#93C5FD',
    secondaryHex: '#64748B',
    bgBaseHex: '#04060A',
    bgGradient:
      'radial-gradient(circle at 50% 25%, rgba(147, 197, 253, 0.12), transparent 58%), radial-gradient(circle at 80% 80%, rgba(51, 65, 85, 0.14), transparent 50%)',
    glassTint: 'rgba(8, 11, 18, 0.72)',
    caseHeaderHex: '#0F172A',
    caseHeaderStyle: 'ps5-white-blue',
    visualStyle: 'particles',
    ambientChord: [110.0, 164.81, 220.0, 261.63, 329.63], // Am9
  },
  'ps4-flow-blue': {
    id: 'ps4-flow-blue',
    name: 'PS4 Classic Flow Blue',
    generation: 'PS4',
    subtitle: 'Iconic silky flowing PlayStation blue ribbon waves',
    accentHex: '#3B82F6',
    secondaryHex: '#1D4ED8',
    bgBaseHex: '#031230',
    bgGradient:
      'radial-gradient(circle at 30% 30%, rgba(37, 99, 235, 0.34), transparent 60%), radial-gradient(circle at 75% 75%, rgba(14, 165, 233, 0.18), transparent 55%)',
    glassTint: 'rgba(6, 20, 52, 0.64)',
    caseHeaderHex: '#00439C',
    caseHeaderStyle: 'ps4-blue',
    visualStyle: 'waves',
    ambientChord: [146.83, 220.0, 261.63, 329.63, 392.0], // Dm11
  },
  'ps4-20th-retro': {
    id: 'ps4-20th-retro',
    name: 'PS4 20th Anniversary Retro',
    generation: 'PS4',
    subtitle: 'Original PlayStation warm grey & four-color emblem accents',
    accentHex: '#D4D0C8',
    secondaryHex: '#00AC9F',
    bgBaseHex: '#19191B',
    bgGradient:
      'radial-gradient(circle at 26% 32%, rgba(212, 208, 200, 0.16), transparent 52%), radial-gradient(circle at 78% 68%, rgba(0, 172, 159, 0.11), transparent 52%)',
    glassTint: 'rgba(30, 31, 35, 0.68)',
    caseHeaderHex: '#52525B',
    caseHeaderStyle: 'ps4-retro',
    visualStyle: 'waves',
    retroColors: ['#DF0024', '#F3C300', '#00AC9F', '#2E6DB4'],
    ambientChord: [130.81, 164.81, 196.0, 246.94, 293.66], // Warm nostalgia maj9
  },
  'ps5-cosmic-red': {
    id: 'ps5-cosmic-red',
    name: 'PS5 Cosmic Red',
    generation: 'PS5',
    subtitle: 'Deep crimson nebula waves & warm ember dust',
    accentHex: '#F43F5E',
    secondaryHex: '#FB7185',
    bgBaseHex: '#12050A',
    bgGradient:
      'radial-gradient(circle at 28% 30%, rgba(225, 29, 72, 0.25), transparent 55%), radial-gradient(circle at 75% 75%, rgba(190, 24, 93, 0.16), transparent 55%)',
    glassTint: 'rgba(24, 9, 16, 0.66)',
    caseHeaderHex: '#881337',
    caseHeaderStyle: 'ps5-white-blue',
    visualStyle: 'waves',
    ambientChord: [116.54, 174.61, 207.65, 261.63, 311.13], // Bbm9
  },
  'ps5-galactic-purple': {
    id: 'ps5-galactic-purple',
    name: 'PS5 Galactic Purple',
    generation: 'PS5',
    subtitle: 'Vibrant violet-indigo ambient aurora',
    accentHex: '#A78BFA',
    secondaryHex: '#6366F1',
    bgBaseHex: '#0A0716',
    bgGradient:
      'radial-gradient(circle at 28% 28%, rgba(139, 92, 246, 0.26), transparent 56%), radial-gradient(circle at 76% 74%, rgba(79, 70, 229, 0.2), transparent 55%)',
    glassTint: 'rgba(15, 11, 31, 0.66)',
    caseHeaderHex: '#4C1D95',
    caseHeaderStyle: 'ps5-white-blue',
    visualStyle: 'aurora',
    ambientChord: [123.47, 185.0, 246.94, 293.66, 369.99], // Bm11
  },
};

export const THEME_LIST: ConsoleTheme[] = Object.values(CONSOLE_THEMES);
