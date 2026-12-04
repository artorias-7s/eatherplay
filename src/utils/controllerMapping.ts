export type ControllerProfileId = 'xbox' | 'ds4' | 'dualsense' | 'generic';

export type ControllerActionId =
  | 'navUp'
  | 'navDown'
  | 'navLeft'
  | 'navRight'
  | 'confirm'
  | 'back'
  | 'start'
  | 'select'
  | 'addGame'
  | 'quickFriends'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'guide';

export type ControllerBindingMap = Record<ControllerActionId, number | null>;

export type PersistedControllerMappings = Partial<
  Record<ControllerProfileId, Partial<Record<ControllerActionId, number | null>>>
>;

export interface ControllerActionMeta {
  id: ControllerActionId;
  label: string;
  description: string;
  category: 'Navigation' | 'Core Actions' | 'Launcher Shortcuts';
  essential: boolean;
}

export interface DetectedControllerProfile {
  id: ControllerProfileId;
  label: string;
  shortLabel: string;
  isStandardMapping: boolean;
  promptLayout: 'xbox' | 'symbols';
  vendorId: string | null;
  productId: string | null;
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  conflictingAction: ControllerActionMeta | null;
  canReplaceWithoutSwap: boolean;
}

export const CONTROLLER_ACTIONS: ControllerActionMeta[] = [
  {
    id: 'navUp',
    label: 'Navigate Up',
    description: 'Move highlight up or enter header bar from library',
    category: 'Navigation',
    essential: true,
  },
  {
    id: 'navDown',
    label: 'Navigate Down',
    description: 'Move highlight down or enter footer actions',
    category: 'Navigation',
    essential: true,
  },
  {
    id: 'navLeft',
    label: 'Navigate Left / Previous Game',
    description: 'Move left through games, tabs, and sliders',
    category: 'Navigation',
    essential: true,
  },
  {
    id: 'navRight',
    label: 'Navigate Right / Next Game',
    description: 'Move right through games, tabs, and sliders',
    category: 'Navigation',
    essential: true,
  },
  {
    id: 'confirm',
    label: 'Confirm / Play',
    description: 'Launch selected game or activate focused control',
    category: 'Core Actions',
    essential: true,
  },
  {
    id: 'back',
    label: 'Back / Cancel',
    description: 'Return to previous menu or close active panel',
    category: 'Core Actions',
    essential: true,
  },
  {
    id: 'start',
    label: 'Open Settings (Start)',
    description: 'Toggle Settings menu from anywhere in the launcher',
    category: 'Launcher Shortcuts',
    essential: false,
  },
  {
    id: 'select',
    label: 'Open Friends List (Share)',
    description: 'Toggle Friends & Party Chat sidebar from anywhere',
    category: 'Launcher Shortcuts',
    essential: false,
  },
  {
    id: 'addGame',
    label: 'Browse Game (.exe) / Quick Action',
    description: 'Open Quick Search & Add Game (.exe) picker',
    category: 'Launcher Shortcuts',
    essential: false,
  },
  {
    id: 'quickFriends',
    label: 'Search Games (.exe) / View Profile',
    description: 'Search games & executables globally, or inspect friend profile in Friends',
    category: 'Launcher Shortcuts',
    essential: false,
  },
  {
    id: 'lb',
    label: 'Previous Game / Previous Tab',
    description: 'Switch to previous game in library or previous category tab',
    category: 'Launcher Shortcuts',
    essential: false,
  },
  {
    id: 'rb',
    label: 'Next Game / Next Tab',
    description: 'Switch to next game in library or next category tab',
    category: 'Launcher Shortcuts',
    essential: false,
  },
  {
    id: 'lt',
    label: 'Quick Settings Trigger',
    description: 'Instant Settings drawer toggle shortcut',
    category: 'Launcher Shortcuts',
    essential: false,
  },
  {
    id: 'rt',
    label: 'My Profile Shortcut',
    description: 'Open or close your AetherPlay Profile page',
    category: 'Launcher Shortcuts',
    essential: false,
  },
  {
    id: 'guide',
    label: 'In-Game Control Center',
    description: 'Open or close Overlay while playing a game',
    category: 'Launcher Shortcuts',
    essential: false,
  },
];

const ACTION_META_BY_ID: Record<ControllerActionId, ControllerActionMeta> =
  CONTROLLER_ACTIONS.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<ControllerActionId, ControllerActionMeta>,
  );

export function getControllerActionMeta(id: ControllerActionId): ControllerActionMeta {
  return ACTION_META_BY_ID[id];
}

const FR_CONTROLLER_ACTION_LABELS: Record<
  ControllerActionId,
  { label: string; description: string }
> = {
  navUp: {
    label: 'Naviguer vers le haut',
    description: 'Déplacer la sélection vers le haut ou accéder à l’en-tête',
  },
  navDown: {
    label: 'Naviguer vers le bas',
    description: 'Déplacer la sélection vers le bas ou accéder aux actions',
  },
  navLeft: {
    label: 'Naviguer à gauche / Jeu précédent',
    description: 'Se déplacer à gauche dans les jeux, onglets et curseurs',
  },
  navRight: {
    label: 'Naviguer à droite / Jeu suivant',
    description: 'Se déplacer à droite dans les jeux, onglets et curseurs',
  },
  confirm: {
    label: 'Confirmer / Jouer',
    description: 'Lancer le jeu sélectionné ou activer l’élément ciblé',
  },
  back: {
    label: 'Retour / Annuler',
    description: 'Revenir au menu précédent ou fermer le panneau actif',
  },
  start: {
    label: 'Ouvrir Paramètres (Start)',
    description: 'Ouvrir ou fermer les paramètres depuis n’importe où',
  },
  select: {
    label: 'Ouvrir Liste d’amis (Share)',
    description: 'Ouvrir ou fermer le panneau Amis et groupes de discussion',
  },
  addGame: {
    label: 'Ajouter un jeu (.exe) / Action rapide',
    description: 'Ouvrir la recherche rapide et l’ajout de jeu (.exe)',
  },
  quickFriends: {
    label: 'Rechercher un jeu (.exe) / Voir profil',
    description: 'Rechercher dans la bibliothèque ou consulter le profil d’un ami',
  },
  lb: {
    label: 'Jeu précédent / Onglet précédent',
    description: 'Passer au jeu précédent ou à l’onglet de catégorie précédent',
  },
  rb: {
    label: 'Jeu suivant / Onglet suivant',
    description: 'Passer au jeu suivant ou à l’onglet de catégorie suivant',
  },
  lt: {
    label: 'Accès rapide Paramètres',
    description: 'Raccourci instantané pour ouvrir ou fermer les paramètres',
  },
  rt: {
    label: 'Raccourci Mon profil',
    description: 'Ouvrir ou fermer votre page de profil AetherPlay',
  },
  guide: {
    label: 'Centre de contrôle en jeu',
    description: 'Ouvrir ou fermer l’overlay pendant une partie',
  },
};

export function getLocalizedControllerActionMeta(
  id: ControllerActionId,
  language: 'en' | 'fr',
): ControllerActionMeta {
  const base = ACTION_META_BY_ID[id];
  if (language !== 'fr') return base;
  const fr = FR_CONTROLLER_ACTION_LABELS[id];
  if (!fr) return base;
  return {
    ...base,
    label: fr.label,
    description: fr.description,
  };
}

const STANDARD_DEFAULT_BINDINGS: ControllerBindingMap = {
  navUp: 12,
  navDown: 13,
  navLeft: 14,
  navRight: 15,
  confirm: 0,
  back: 1,
  addGame: 2,
  quickFriends: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  select: 8,
  start: 9,
  guide: 16,
};

const SONY_RAW_HID_DEFAULT_BINDINGS: ControllerBindingMap = {
  navUp: 14,
  navDown: 16,
  navLeft: 17,
  navRight: 15,
  confirm: 1,
  back: 2,
  addGame: 0,
  quickFriends: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  select: 8,
  start: 9,
  guide: 12,
};

const STANDARD_XBOX_BUTTON_LABELS: Record<number, string> = {
  0: 'A',
  1: 'B',
  2: 'X',
  3: 'Y',
  4: 'LB',
  5: 'RB',
  6: 'LT',
  7: 'RT',
  8: 'View / Share',
  9: 'Menu / Start',
  10: 'L3 (LS Press)',
  11: 'R3 (RS Press)',
  12: 'D-Pad Up',
  13: 'D-Pad Down',
  14: 'D-Pad Left',
  15: 'D-Pad Right',
  16: 'Guide',
};

const STANDARD_DS4_BUTTON_LABELS: Record<number, string> = {
  0: 'Cross (✕)',
  1: 'Circle (○)',
  2: 'Square (□)',
  3: 'Triangle (△)',
  4: 'L1',
  5: 'R1',
  6: 'L2',
  7: 'R2',
  8: 'SHARE',
  9: 'OPTIONS',
  10: 'L3',
  11: 'R3',
  12: 'D-Pad Up',
  13: 'D-Pad Down',
  14: 'D-Pad Left',
  15: 'D-Pad Right',
  16: 'PS Button',
  17: 'Touchpad',
};

const STANDARD_DUALSENSE_BUTTON_LABELS: Record<number, string> = {
  0: 'Cross (✕)',
  1: 'Circle (○)',
  2: 'Square (□)',
  3: 'Triangle (△)',
  4: 'L1',
  5: 'R1',
  6: 'L2',
  7: 'R2',
  8: 'Create (Share)',
  9: 'Options (Start)',
  10: 'L3',
  11: 'R3',
  12: 'D-Pad Up',
  13: 'D-Pad Down',
  14: 'D-Pad Left',
  15: 'D-Pad Right',
  16: 'PS Button',
  17: 'Touchpad',
};

const RAW_SONY_BUTTON_LABELS: Record<number, string> = {
  0: 'Square (□)',
  1: 'Cross (✕)',
  2: 'Circle (○)',
  3: 'Triangle (△)',
  4: 'L1',
  5: 'R1',
  6: 'L2',
  7: 'R2',
  8: 'SHARE / Create',
  9: 'OPTIONS',
  10: 'L3',
  11: 'R3',
  12: 'PS Button',
  13: 'Touchpad',
  14: 'Mic / Extra 14',
};

const GENERIC_BUTTON_LABELS: Record<number, string> = {
  0: 'Button 0 (South)',
  1: 'Button 1 (East)',
  2: 'Button 2 (West)',
  3: 'Button 3 (North)',
  4: 'Button 4 (L1 / LB)',
  5: 'Button 5 (R1 / RB)',
  6: 'Button 6 (L2 / LT)',
  7: 'Button 7 (R2 / RT)',
  8: 'Button 8 (Share / Select)',
  9: 'Button 9 (Start / Menu)',
  10: 'Button 10 (L3)',
  11: 'Button 11 (R3)',
  12: 'Button 12 (D-Pad Up)',
  13: 'Button 13 (D-Pad Down)',
  14: 'Button 14 (D-Pad Left)',
  15: 'Button 15 (D-Pad Right)',
  16: 'Button 16 (Home / Guide)',
};

function extractVendorProduct(gamepadId: string): {
  vendorId: string | null;
  productId: string | null;
} {
  const raw = String(gamepadId || '').toLowerCase();
  const vMatch = raw.match(/vendor:\s*([0-9a-f]{4})/);
  const pMatch = raw.match(/product:\s*([0-9a-f]{4})/);
  if (vMatch || pMatch) {
    return {
      vendorId: vMatch?.[1] ?? null,
      productId: pMatch?.[1] ?? null,
    };
  }
  const vidPidMatch = raw.match(/vid[_:]([0-9a-f]{4}).*?pid[_:]([0-9a-f]{4})/);
  if (vidPidMatch) {
    return {
      vendorId: vidPidMatch[1],
      productId: vidPidMatch[2],
    };
  }
  return { vendorId: null, productId: null };
}

export function detectControllerProfile(
  gamepadId?: string | null,
  mapping?: string | null,
): DetectedControllerProfile {
  const raw = String(gamepadId || '').toLowerCase();
  const isStandardMapping = mapping === 'standard';
  const { vendorId, productId } = extractVendorProduct(raw);

  if (
    vendorId === '045e' ||
    /\bxbox\b|\bxinput\b|x-box|\b045e\b/.test(raw)
  ) {
    return {
      id: 'xbox',
      label: 'Xbox Controller',
      shortLabel: 'Xbox',
      isStandardMapping: true,
      promptLayout: 'xbox',
      vendorId,
      productId,
    };
  }

  if (
    (vendorId === '054c' && (productId === '0ce6' || productId === '0df2')) ||
    /dualsense|0ce6|0df2/.test(raw)
  ) {
    return {
      id: 'dualsense',
      label: 'PlayStation 5 (DualSense)',
      shortLabel: 'PS5 DualSense',
      isStandardMapping,
      promptLayout: 'symbols',
      vendorId,
      productId,
    };
  }

  if (
    (vendorId === '054c' &&
      (productId === '05c4' || productId === '09cc' || productId === '0ba0')) ||
    /dualshock|05c4|09cc|0ba0|054c/.test(raw) ||
    (/wireless controller/.test(raw) && !/xbox/.test(raw))
  ) {
    return {
      id: 'ds4',
      label: 'PlayStation 4 (DualShock 4)',
      shortLabel: 'PS4 DualShock 4',
      isStandardMapping,
      promptLayout: 'symbols',
      vendorId,
      productId,
    };
  }

  return {
    id: 'generic',
    label: 'Generic Bluetooth / HID Controller',
    shortLabel: 'Generic BT',
    isStandardMapping,
    promptLayout: isStandardMapping ? 'xbox' : 'symbols',
    vendorId,
    productId,
  };
}

export function getDefaultBindingsForProfile(
  profileId: ControllerProfileId,
  isStandardMapping = true,
): ControllerBindingMap {
  if (!isStandardMapping && (profileId === 'ds4' || profileId === 'dualsense')) {
    return { ...SONY_RAW_HID_DEFAULT_BINDINGS };
  }
  return { ...STANDARD_DEFAULT_BINDINGS };
}

export function resolveEffectiveBindings(
  profile: DetectedControllerProfile,
  persisted?: PersistedControllerMappings | null,
): ControllerBindingMap {
  const defaults = getDefaultBindingsForProfile(profile.id, profile.isStandardMapping);
  const overrides = persisted?.[profile.id];
  if (!overrides || typeof overrides !== 'object') {
    return defaults;
  }

  const next: ControllerBindingMap = { ...defaults };
  for (const action of CONTROLLER_ACTIONS) {
    const val = overrides[action.id];
    if (val === null && !action.essential) {
      next[action.id] = null;
    } else if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 31) {
      next[action.id] = val;
    }
  }
  return next;
}

export function extractProfileOverrides(
  profile: DetectedControllerProfile,
  effective: ControllerBindingMap,
): Partial<Record<ControllerActionId, number | null>> {
  const defaults = getDefaultBindingsForProfile(profile.id, profile.isStandardMapping);
  const overrides: Partial<Record<ControllerActionId, number | null>> = {};

  for (const action of CONTROLLER_ACTIONS) {
    const val = effective[action.id];
    if (val !== defaults[action.id]) {
      overrides[action.id] = val;
    }
  }
  return overrides;
}

export function getPhysicalButtonLabel(
  buttonIndex: number | null | undefined,
  profile: DetectedControllerProfile,
): string {
  if (buttonIndex === null || buttonIndex === undefined || buttonIndex < 0) {
    return 'Unassigned';
  }
  if (profile.id === 'xbox') {
    return STANDARD_XBOX_BUTTON_LABELS[buttonIndex] || `Button ${buttonIndex}`;
  }
  if (profile.id === 'ds4') {
    if (!profile.isStandardMapping) {
      return RAW_SONY_BUTTON_LABELS[buttonIndex] || `Button ${buttonIndex}`;
    }
    return STANDARD_DS4_BUTTON_LABELS[buttonIndex] || `Button ${buttonIndex}`;
  }
  if (profile.id === 'dualsense') {
    if (!profile.isStandardMapping) {
      return RAW_SONY_BUTTON_LABELS[buttonIndex] || `Button ${buttonIndex}`;
    }
    return STANDARD_DUALSENSE_BUTTON_LABELS[buttonIndex] || `Button ${buttonIndex}`;
  }
  return GENERIC_BUTTON_LABELS[buttonIndex] || `Button ${buttonIndex}`;
}

export function findMappingConflict(
  bindings: ControllerBindingMap,
  targetActionId: ControllerActionId,
  physicalButtonIndex: number,
): ConflictCheckResult {
  for (const action of CONTROLLER_ACTIONS) {
    if (action.id === targetActionId) continue;
    if (bindings[action.id] === physicalButtonIndex) {
      return {
        hasConflict: true,
        conflictingAction: action,
        canReplaceWithoutSwap: !action.essential,
      };
    }
  }
  return {
    hasConflict: false,
    conflictingAction: null,
    canReplaceWithoutSwap: true,
  };
}

export function applyButtonAssignment(
  bindings: ControllerBindingMap,
  targetActionId: ControllerActionId,
  physicalButtonIndex: number,
  mode: 'assign' | 'swap' | 'replace',
): {
  nextBindings: ControllerBindingMap;
  changed: boolean;
  blockedReason?: string;
} {
  const prevTargetButton = bindings[targetActionId];
  if (prevTargetButton === physicalButtonIndex) {
    return { nextBindings: bindings, changed: false };
  }

  const conflict = findMappingConflict(bindings, targetActionId, physicalButtonIndex);
  if (!conflict.hasConflict || !conflict.conflictingAction) {
    return {
      nextBindings: {
        ...bindings,
        [targetActionId]: physicalButtonIndex,
      },
      changed: true,
    };
  }

  const otherId = conflict.conflictingAction.id;
  if (mode === 'swap') {
    if (prevTargetButton === null && conflict.conflictingAction.essential) {
      return {
        nextBindings: bindings,
        changed: false,
        blockedReason: `"${conflict.conflictingAction.label}" is essential and cannot become unassigned.`,
      };
    }
    return {
      nextBindings: {
        ...bindings,
        [targetActionId]: physicalButtonIndex,
        [otherId]: prevTargetButton,
      },
      changed: true,
    };
  }

  if (mode === 'replace') {
    if (conflict.conflictingAction.essential) {
      return {
        nextBindings: bindings,
        changed: false,
        blockedReason: `"${conflict.conflictingAction.label}" is an essential action and cannot be left unassigned. Choose Swap Bindings instead.`,
      };
    }
    return {
      nextBindings: {
        ...bindings,
        [targetActionId]: physicalButtonIndex,
        [otherId]: null,
      },
      changed: true,
    };
  }

  return {
    nextBindings: bindings,
    changed: false,
  };
}

export function sanitizePersistedControllerMappings(
  raw: unknown,
): PersistedControllerMappings {
  if (!raw || typeof raw !== 'object') return {};
  const out: PersistedControllerMappings = {};
  const validProfiles: ControllerProfileId[] = ['xbox', 'ds4', 'dualsense', 'generic'];
  const validActionIds = new Set<string>(CONTROLLER_ACTIONS.map((a) => a.id));

  for (const profileId of validProfiles) {
    const rawProfileMap = (raw as Record<string, unknown>)[profileId];
    if (!rawProfileMap || typeof rawProfileMap !== 'object') continue;
    const cleanedProfile: Partial<Record<ControllerActionId, number | null>> = {};
    let hasEntries = false;
    for (const [key, value] of Object.entries(rawProfileMap as Record<string, unknown>)) {
      if (!validActionIds.has(key)) continue;
      const actionMeta = ACTION_META_BY_ID[key as ControllerActionId];
      if (value === null && !actionMeta.essential) {
        cleanedProfile[key as ControllerActionId] = null;
        hasEntries = true;
      } else if (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 0 &&
        value <= 31
      ) {
        cleanedProfile[key as ControllerActionId] = value;
        hasEntries = true;
      }
    }
    if (hasEntries) {
      out[profileId] = cleanedProfile;
    }
  }
  return out;
}

export function decodeRawHatDirection(
  hatAxisValue: number,
): 'up' | 'down' | 'left' | 'right' | null {
  if (!Number.isFinite(hatAxisValue) || hatAxisValue > 1.05 || hatAxisValue < -1.05) {
    return null;
  }
  if (hatAxisValue <= -0.82) return 'up';
  if (hatAxisValue <= -0.25 && hatAxisValue >= -0.6) return 'right';
  if (hatAxisValue >= -0.05 && hatAxisValue <= 0.3) return 'down';
  if (hatAxisValue >= 0.55 && hatAxisValue <= 0.88) return 'left';
  return null;
}

export function normalizeStandardButtonPress(
  pad: Pick<Gamepad, 'buttons'>,
  buttonIndex: number,
  profile: DetectedControllerProfile,
): boolean {
  const btn = pad.buttons[buttonIndex];
  if (!btn) return false;
  if (btn.pressed) return true;
  if (buttonIndex === 6 || buttonIndex === 7) {
    return (btn.value ?? 0) > (profile.isStandardMapping ? 0.55 : 0.4);
  }
  return false;
}
