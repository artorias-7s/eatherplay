import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Check, X } from 'lucide-react';
import { ControllerGlyph, GamepadLayout } from '../components/ControllerGlyph';
import { ControllerKeyboardModal } from '../components/ControllerKeyboardModal';
import { useGamepadHaptics } from '../hooks/useGamepadHaptics';
import { audioEngine } from '../utils/audioEngine';
import {
  applyButtonAssignment,
  ConflictCheckResult,
  ControllerActionId,
  ControllerBindingMap,
  ControllerProfileId,
  decodeRawHatDirection,
  detectControllerProfile,
  DetectedControllerProfile,
  extractProfileOverrides,
  findMappingConflict,
  getDefaultBindingsForProfile,
  normalizeStandardButtonPress,
  PersistedControllerMappings,
  resolveEffectiveBindings,
  sanitizePersistedControllerMappings,
} from '../utils/controllerMapping';
import { hapticsEngine } from '../utils/hapticsEngine';

const MAPPING_STORAGE_KEY = 'aetherplay_controller_mappings_v1';

export type ControllerScopeName =
  | 'vk'
  | 'select-picker'
  | 'modal'
  | 'overlay'
  | 'welcome'
  | 'account'
  | 'profile-page'
  | 'launcher';

export interface ScopeHandlers {
  onBack?: () => void;
  onAnyButton?: () => void;
  onPrev?: () => boolean | void;
  onNext?: () => boolean | void;
  onLaunch?: () => void;
  onLb?: () => void;
  onRb?: () => void;
  onLt?: () => void;
  onRt?: () => void;
  onX?: () => void;
  onY?: () => void;
  onStart?: () => void;
  onSelect?: () => void;
  onGuide?: () => void;
}

export interface GlobalShortcutHandlers {
  onLt?: () => void;
  onRt?: () => void;
  onX?: () => void;
  onY?: () => void;
  onStart?: () => void;
  onSelect?: () => void;
  onGuide?: () => void;
}

interface SelectPickerState {
  isOpen: boolean;
  label: string;
  options: { value: string; label: string }[];
  currentValue: string;
  targetEl: HTMLSelectElement | null;
}

interface VirtualKeyboardState {
  isOpen: boolean;
  label: string;
  initialValue: string;
  isPassword: boolean;
  maxLength?: number;
  targetEl: HTMLInputElement | HTMLTextAreaElement | null;
}

export interface PendingMappingConflict {
  targetActionId: ControllerActionId;
  buttonIndex: number;
  conflict: ConflictCheckResult;
}

export type FocusedControlKind = 'default' | 'range' | 'input';

interface ControllerContextValue {
  gamepadConnected: boolean;
  gamepadName: string | null;
  layout: GamepadLayout;
  inputMode: 'gamepad' | 'pointer';
  launcherZone: 'carousel' | 'header' | 'footer';
  activeScope: ControllerScopeName;
  activeScopeId: string;
  focusedControlKind: FocusedControlKind;
  hapticsEnabled: boolean;
  setHapticsEnabled: (enabled: boolean) => void;
  setStandbyMode: (standby: boolean) => void;
  toggleLayout: () => void;
  pulseNav: () => void;
  pulseConfirm: () => void;
  pulseNotification: () => void;
  pulseTest: () => boolean;
  pulseTestDetailed: () => Promise<{ fired: boolean; transport: string }>;
  pairBluetoothController: () => Promise<{
    paired: boolean;
    deviceName: string | null;
    transport: string;
    message: string;
  }>;
  registerScopeHandlers: (scope: ControllerScopeName, handlers: ScopeHandlers) => () => void;
  registerGlobalShortcuts: (handlers: GlobalShortcutHandlers) => () => void;
  openKeyboardForInput: (input: HTMLInputElement | HTMLTextAreaElement) => void;
  rightStickRef: React.MutableRefObject<{ x: number; y: number }>;
  subscribeRightStick: (listener: (x: number, y: number) => void) => () => void;
  detectedProfile: DetectedControllerProfile;
  padButtonCount: number;
  pressedPhysicalButtons: number[];
  effectiveBindings: ControllerBindingMap;
  customMappings: PersistedControllerMappings;
  captureActionId: ControllerActionId | null;
  captureConflict: PendingMappingConflict | null;
  mappingError: string | null;
  startButtonCapture: (actionId: ControllerActionId) => void;
  cancelButtonCapture: () => void;
  resolveMappingConflict: (mode: 'swap' | 'replace' | 'cancel') => void;
  clearMappingNotice: () => void;
  restoreDefaultMappings: (profileId?: ControllerProfileId) => void;
  syncPersistedMappings: (
    mappings: PersistedControllerMappings | undefined,
    onPersist?: (next: PersistedControllerMappings) => void,
  ) => void;
  setLiveMonitorEnabled: (enabled: boolean) => void;
  setTesterModeActive: (enabled: boolean) => void;
}

function loadLocalFallbackMappings(): PersistedControllerMappings {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(MAPPING_STORAGE_KEY);
    if (!raw) return {};
    return sanitizePersistedControllerMappings(JSON.parse(raw));
  } catch {
    return {};
  }
}

function saveLocalFallbackMappings(mappings: PersistedControllerMappings) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MAPPING_STORAGE_KEY, JSON.stringify(mappings));
  } catch {
  }
}

function applyStickDeadzone(raw: number, deadzone = 0.08): number {
  const abs = Math.abs(raw);
  if (abs <= deadzone) return 0;
  const normalized = Math.min(1, (abs - deadzone) / (1 - deadzone));
  return raw < 0 ? -normalized : normalized;
}

const ControllerContext = createContext<ControllerContextValue | null>(null);

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [role="switch"]:not([aria-disabled="true"]), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled), [data-focusable="true"]:not([aria-disabled="true"]), [data-controller-focusable="true"]';

const controllerProfileCache = new Map<string, DetectedControllerProfile>();

function getCachedControllerProfile(
  id: string,
  mapping: string,
): DetectedControllerProfile {
  const key = `${mapping}::${id}`;
  let cached = controllerProfileCache.get(key);
  if (!cached) {
    cached = detectControllerProfile(id, mapping);
    if (controllerProfileCache.size > 64) {
      controllerProfileCache.clear();
    }
    controllerProfileCache.set(key, cached);
  }
  return cached;
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.closest('[data-controller-ignore="true"]')) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 2 || rect.height <= 2) return false;
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
}

function getFocusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementVisible,
  );
}

function getNumericZIndex(el: HTMLElement): number {
  const raw =
    typeof window !== 'undefined' && window.getComputedStyle
      ? window.getComputedStyle(el).zIndex
      : '0';
  const parsed = Number.parseInt(raw || '0', 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getActiveScopeElement(): {
  scope: ControllerScopeName;
  el: HTMLElement;
} | null {
  for (const topScope of ['vk', 'select-picker'] as const) {
    const matches = document.querySelectorAll<HTMLElement>(
      `[data-controller-scope="${topScope}"]`,
    );
    if (matches.length > 0) {
      return { scope: topScope, el: matches[matches.length - 1] };
    }
  }

  const layeredScopes: ControllerScopeName[] = ['profile-page', 'modal', 'overlay'];
  let bestLayered: { scope: ControllerScopeName; el: HTMLElement; z: number } | null = null;
  for (const scope of layeredScopes) {
    const matches = document.querySelectorAll<HTMLElement>(
      `[data-controller-scope="${scope}"]`,
    );
    for (const el of Array.from(matches)) {
      const z = getNumericZIndex(el);
      if (!bestLayered || z >= bestLayered.z) {
        bestLayered = { scope, el, z };
      }
    }
  }
  if (bestLayered) {
    return { scope: bestLayered.scope, el: bestLayered.el };
  }

  for (const scope of ['welcome', 'account', 'launcher'] as const) {
    const matches = document.querySelectorAll<HTMLElement>(
      `[data-controller-scope="${scope}"]`,
    );
    if (matches.length > 0) {
      return { scope, el: matches[matches.length - 1] };
    }
  }
  return null;
}

export type RightStickScrollAxis = 'x' | 'y';

export function computeRightStickScrollDelta(
  axisValue: number,
  dtSec: number,
  deadzone = 0.12,
  maxSpeedPxPerSec = 860,
): number {
  const abs = Math.abs(axisValue);
  if (abs <= deadzone) return 0;
  const normalized = Math.min(1, (abs - deadzone) / (1 - deadzone));
  const curved = Math.pow(normalized, 1.35);
  return Math.sign(axisValue) * curved * maxSpeedPxPerSec * dtSec;
}

function isRightStickElementVisible(el: HTMLElement): boolean {
  if (el.isConnected === false) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 4 || rect.height <= 4) return false;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

function canElementScrollInDirection(
  el: HTMLElement,
  axis: RightStickScrollAxis,
  delta: number,
): boolean {
  if (!isRightStickElementVisible(el)) return false;
  if (el.closest?.('[data-right-stick-ignore="true"]')) return false;
  if (el.dataset?.rightStickScroll === 'off') return false;

  const hasOverflowProp =
    typeof window !== 'undefined' && typeof window.getComputedStyle === 'function';
  const style = hasOverflowProp ? window.getComputedStyle(el) : null;
  const overflowVal = style
    ? axis === 'y'
      ? style.overflowY
      : style.overflowX
    : '';
  const classNameStr = typeof el.className === 'string' ? el.className : '';
  const hasScrollClass =
    el.dataset?.rightStickScroll === 'primary' ||
    el.dataset?.rightStickScroll === 'true' ||
    (axis === 'y'
      ? /\boverflow-y-(auto|scroll)\b|\boverflow-(auto|scroll)\b/.test(classNameStr)
      : /\boverflow-x-(auto|scroll)\b|\boverflow-(auto|scroll)\b/.test(classNameStr));

  const overflowAllowed =
    overflowVal === 'auto' ||
    overflowVal === 'scroll' ||
    overflowVal === 'overlay' ||
    hasScrollClass;

  if (!overflowAllowed) return false;

  if (axis === 'y') {
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 2) return false;
    return delta > 0 ? el.scrollTop < maxScroll - 1 : el.scrollTop > 1;
  }

  const maxScroll = el.scrollWidth - el.clientWidth;
  if (maxScroll <= 2) return false;
  return delta > 0 ? el.scrollLeft < maxScroll - 1 : el.scrollLeft > 1;
}

export function findRightStickScrollTarget(
  scopeEl: HTMLElement | null,
  focusedEl: HTMLElement | null,
  axis: RightStickScrollAxis,
  delta: number,
): HTMLElement | null {
  if (!scopeEl || delta === 0) return null;
  if (scopeEl.dataset?.rightStickScroll === 'off') return null;

  const blocker = scopeEl.querySelector?.<HTMLElement>('[data-right-stick-scroll="off"]');
  if (blocker && isRightStickElementVisible(blocker)) {
    return null;
  }

  if (focusedEl && scopeEl.contains(focusedEl)) {
    let cur: HTMLElement | null = focusedEl;
    while (cur) {
      if (canElementScrollInDirection(cur, axis, delta)) {
        return cur;
      }
      if (cur === scopeEl) break;
      cur = cur.parentElement;
    }
  }

  const rawCandidates: HTMLElement[] = [];
  if (typeof scopeEl.querySelectorAll === 'function') {
    rawCandidates.push(
      ...Array.from(
        scopeEl.querySelectorAll<HTMLElement>(
          '[data-right-stick-scroll="primary"], .launcher-scroll, [class*="overflow-"]',
        ),
      ),
    );
  }
  if (!rawCandidates.includes(scopeEl)) {
    rawCandidates.push(scopeEl);
  }

  let bestEl: HTMLElement | null = null;
  let bestScore = -1;

  for (const cand of rawCandidates) {
    if (!canElementScrollInDirection(cand, axis, delta)) continue;
    const rect = cand.getBoundingClientRect();
    const isPrimary = cand.dataset?.rightStickScroll === 'primary';
    const areaScore = rect.width * rect.height + (isPrimary ? 10_000_000 : 0);
    if (areaScore > bestScore) {
      bestScore = areaScore;
      bestEl = cand;
    }
  }

  return bestEl;
}

export type NavigationDirection = 'up' | 'down' | 'left' | 'right';

export function findNextSpatialTarget(
  current: HTMLElement,
  candidates: HTMLElement[],
  dir: NavigationDirection,
): HTMLElement | null {
  const c = current.getBoundingClientRect();
  const cx = c.left + c.width / 2;
  const cy = c.top + c.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    if (cand === current) continue;
    const r = cand.getBoundingClientRect();
    const rx = r.left + r.width / 2;
    const ry = r.top + r.height / 2;

    const dx = rx - cx;
    const dy = ry - cy;

    let primary = 0;
    let ortho = 0;
    let overlap = false;

    if (dir === 'right') {
      if (dx <= 6) continue;
      primary = Math.max(0, r.left - c.right) + dx * 0.35;
      ortho = Math.abs(dy);
      overlap = Math.min(c.bottom, r.bottom) > Math.max(c.top, r.top) + 2;
    } else if (dir === 'left') {
      if (dx >= -6) continue;
      primary = Math.max(0, c.left - r.right) + Math.abs(dx) * 0.35;
      ortho = Math.abs(dy);
      overlap = Math.min(c.bottom, r.bottom) > Math.max(c.top, r.top) + 2;
    } else if (dir === 'down') {
      if (dy <= 6) continue;
      primary = Math.max(0, r.top - c.bottom) + dy * 0.35;
      ortho = Math.abs(dx);
      overlap = Math.min(c.right, r.right) > Math.max(c.left, r.left) + 2;
    } else {
      if (dy >= -6) continue;
      primary = Math.max(0, c.top - r.bottom) + Math.abs(dy) * 0.35;
      ortho = Math.abs(dx);
      overlap = Math.min(c.right, r.right) > Math.max(c.left, r.left) + 2;
    }

    const score = primary + ortho * (overlap ? 0.55 : 2.5) - (overlap ? 35 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

function getFieldLabel(el: HTMLElement): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return aria;
  if (el.id) {
    const labelEl = document.querySelector<HTMLLabelElement>(`label[for="${el.id}"]`);
    if (labelEl?.textContent) return labelEl.textContent.trim();
  }
  const parentLabel = el.closest('label');
  if (parentLabel?.textContent) return parentLabel.textContent.trim();
  const siblingLabel = el.parentElement?.querySelector('label');
  if (siblingLabel?.textContent) return siblingLabel.textContent.trim();
  if (
    (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
    el.placeholder
  ) {
    return el.placeholder;
  }
  return 'Text Input';
}

function setReactInputValue(
  input: HTMLInputElement | HTMLTextAreaElement,
  nextValue: string,
) {
  const proto =
    input instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(input, nextValue);
  } else {
    input.value = nextValue;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function setReactSelectValue(select: HTMLSelectElement, nextValue: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLSelectElement.prototype,
    'value',
  )?.set;
  if (setter) {
    setter.call(select, nextValue);
  } else {
    select.value = nextValue;
  }
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function getControlKind(el: HTMLElement | null): FocusedControlKind {
  if (!el) return 'default';
  if (el instanceof HTMLInputElement && el.type === 'range') return 'range';
  if (
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement &&
      el.type !== 'checkbox' &&
      el.type !== 'radio' &&
      el.type !== 'file')
  ) {
    return 'input';
  }
  return 'default';
}

function arraysEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

const DEFAULT_IDLE_PROFILE = detectControllerProfile('', 'standard');

export const ControllerProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [gamepadConnected, setGamepadConnected] = useState(false);
  const [gamepadName, setGamepadName] = useState<string | null>(null);
  const [layout, setLayout] = useState<GamepadLayout>('symbols');
  const [layoutOverridden, setLayoutOverridden] = useState(false);
  const [inputMode, setInputMode] = useState<'gamepad' | 'pointer'>('pointer');
  const [launcherZone, setLauncherZone] = useState<'carousel' | 'header' | 'footer'>(
    'carousel',
  );
  const [activeScope, setActiveScope] = useState<ControllerScopeName>('launcher');
  const [activeScopeId, setActiveScopeId] = useState<string>('');
  const [focusedControlKind, setFocusedControlKind] =
    useState<FocusedControlKind>('default');
  const [hapticsEnabled, setHapticsEnabled] = useState(true);

  const [detectedProfile, setDetectedProfile] =
    useState<DetectedControllerProfile>(DEFAULT_IDLE_PROFILE);
  const [padButtonCount, setPadButtonCount] = useState(17);
  const [pressedPhysicalButtons, setPressedPhysicalButtons] = useState<number[]>([]);
  const [customMappings, setCustomMappings] = useState<PersistedControllerMappings>(() =>
    loadLocalFallbackMappings(),
  );
  const [captureActionId, setCaptureActionId] = useState<ControllerActionId | null>(null);
  const [captureConflict, setCaptureConflict] =
    useState<PendingMappingConflict | null>(null);
  const [mappingError, setMappingError] = useState<string | null>(null);

  const {
    pulseNav,
    pulseConfirm,
    pulseNotification,
    pulseTest,
    pulseTestDetailed,
    pairBluetoothController,
  } = useGamepadHaptics(hapticsEnabled);

  const [vkState, setVkState] = useState<VirtualKeyboardState>({
    isOpen: false,
    label: '',
    initialValue: '',
    isPassword: false,
    targetEl: null,
  });

  const [selectState, setSelectState] = useState<SelectPickerState>({
    isOpen: false,
    label: '',
    options: [],
    currentValue: '',
    targetEl: null,
  });

  const handlersRef = useRef<Partial<Record<ControllerScopeName, ScopeHandlers>>>({});
  const globalShortcutsRef = useRef<GlobalShortcutHandlers>({});
  const focusedElRef = useRef<HTMLElement | null>(null);
  const focusHistoryRef = useRef<
    Array<{
      scopeEl: HTMLElement;
      focusedEl: HTMLElement | null;
      launcherZone: 'carousel' | 'header' | 'footer';
    }>
  >([]);
  const prevScopeElRef = useRef<HTMLElement | null>(null);
  const inputModeRef = useRef<'gamepad' | 'pointer'>('pointer');
  const launcherZoneRef = useRef<'carousel' | 'header' | 'footer'>('carousel');
  const layoutOverriddenRef = useRef(false);
  const standbyModeRef = useRef(false);
  const gamepadConnectedRef = useRef(false);
  const windowFocusedRef = useRef(
    typeof document !== 'undefined' ? document.hasFocus() : true,
  );
  const rightStickRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const rightStickListenersRef = useRef<Set<(x: number, y: number) => void>>(new Set());

  const detectedProfileRef = useRef<DetectedControllerProfile>(detectedProfile);
  const customMappingsRef = useRef<PersistedControllerMappings>(customMappings);
  const effectiveBindingsRef = useRef<ControllerBindingMap>(
    resolveEffectiveBindings(detectedProfile, customMappings),
  );
  const captureActionRef = useRef<ControllerActionId | null>(null);
  const awaitCaptureReleaseRef = useRef(false);
  const liveMonitorEnabledRef = useRef(false);
  const testerModeActiveRef = useRef(false);
  const lastPressedMonitorRef = useRef<number[]>([]);
  const persistMappingsFnRef = useRef<
    ((next: PersistedControllerMappings) => void) | null
  >(null);

  const effectiveBindings = useMemo(
    () => resolveEffectiveBindings(detectedProfile, customMappings),
    [detectedProfile, customMappings],
  );

  inputModeRef.current = inputMode;
  launcherZoneRef.current = launcherZone;
  layoutOverriddenRef.current = layoutOverridden;
  detectedProfileRef.current = detectedProfile;
  customMappingsRef.current = customMappings;
  effectiveBindingsRef.current = effectiveBindings;
  captureActionRef.current = captureActionId;

  const commitMappings = useCallback(
    (nextAll: PersistedControllerMappings) => {
      const sanitized = sanitizePersistedControllerMappings(nextAll);
      customMappingsRef.current = sanitized;
      effectiveBindingsRef.current = resolveEffectiveBindings(
        detectedProfileRef.current,
        sanitized,
      );
      setCustomMappings(sanitized);
      saveLocalFallbackMappings(sanitized);
      persistMappingsFnRef.current?.(sanitized);
    },
    [],
  );

  const commitEffectiveBindingsForActiveProfile = useCallback(
    (nextBindings: ControllerBindingMap) => {
      const profile = detectedProfileRef.current;
      const overrides = extractProfileOverrides(profile, nextBindings);
      const nextAll: PersistedControllerMappings = { ...customMappingsRef.current };
      if (Object.keys(overrides).length > 0) {
        nextAll[profile.id] = overrides;
      } else {
        delete nextAll[profile.id];
      }
      commitMappings(nextAll);
    },
    [commitMappings],
  );

  const syncPersistedMappings = useCallback(
    (
      mappings: PersistedControllerMappings | undefined,
      onPersist?: (next: PersistedControllerMappings) => void,
    ) => {
      if (onPersist) {
        persistMappingsFnRef.current = onPersist;
      }
      if (!mappings) return;
      const sanitized = sanitizePersistedControllerMappings(mappings);
      const localFallback = loadLocalFallbackMappings();
      const merged: PersistedControllerMappings = {
        ...localFallback,
        ...sanitized,
      };
      if (JSON.stringify(merged) !== JSON.stringify(customMappingsRef.current)) {
        customMappingsRef.current = merged;
        effectiveBindingsRef.current = resolveEffectiveBindings(
          detectedProfileRef.current,
          merged,
        );
        setCustomMappings(merged);
        saveLocalFallbackMappings(merged);
      }
    },
    [],
  );

  const startButtonCapture = useCallback((actionId: ControllerActionId) => {
    setMappingError(null);
    setCaptureConflict(null);
    awaitCaptureReleaseRef.current = false;
    captureActionRef.current = actionId;
    setCaptureActionId(actionId);
  }, []);

  const cancelButtonCapture = useCallback(() => {
    captureActionRef.current = null;
    awaitCaptureReleaseRef.current = false;
    setCaptureActionId(null);
    setCaptureConflict(null);
  }, []);

  const clearMappingNotice = useCallback(() => {
    setMappingError(null);
  }, []);

  const resolveMappingConflict = useCallback(
    (mode: 'swap' | 'replace' | 'cancel') => {
      const pending = captureConflict;
      if (!pending) return;

      if (mode === 'cancel') {
        setCaptureConflict(null);
        setMappingError(null);
        audioEngine.playBack();
        return;
      }

      const currentBindings = resolveEffectiveBindings(
        detectedProfileRef.current,
        customMappingsRef.current,
      );
      const result = applyButtonAssignment(
        currentBindings,
        pending.targetActionId,
        pending.buttonIndex,
        mode,
      );

      if (!result.changed) {
        audioEngine.playError();
        setMappingError(
          result.blockedReason || 'Unable to update button assignment.',
        );
        return;
      }

      setCaptureConflict(null);
      setMappingError(null);
      commitEffectiveBindingsForActiveProfile(result.nextBindings);
      audioEngine.playConfirm();
      pulseConfirm();
    },
    [captureConflict, commitEffectiveBindingsForActiveProfile, pulseConfirm],
  );

  const restoreDefaultMappings = useCallback(
    (profileId?: ControllerProfileId) => {
      const targetProfileId = profileId ?? detectedProfileRef.current.id;
      const nextAll: PersistedControllerMappings = { ...customMappingsRef.current };
      delete nextAll[targetProfileId];
      setCaptureConflict(null);
      setMappingError(null);
      cancelButtonCapture();
      commitMappings(nextAll);
      audioEngine.playConfirm();
      pulseConfirm();
    },
    [cancelButtonCapture, commitMappings, pulseConfirm],
  );

  const setLiveMonitorEnabled = useCallback((enabled: boolean) => {
    liveMonitorEnabledRef.current = enabled;
    if (!enabled) {
      lastPressedMonitorRef.current = [];
      setPressedPhysicalButtons([]);
    }
  }, []);

  useEffect(() => {
    if (!captureActionId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelButtonCapture();
        audioEngine.playBack();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [captureActionId, cancelButtonCapture]);

  const emitRightStick = useCallback((x: number, y: number) => {
    if (rightStickRef.current.x === x && rightStickRef.current.y === y) return;
    rightStickRef.current = { x, y };
    rightStickListenersRef.current.forEach((fn) => fn(x, y));
  }, []);

  const subscribeRightStick = useCallback((listener: (x: number, y: number) => void) => {
    rightStickListenersRef.current.add(listener);
    return () => {
      rightStickListenersRef.current.delete(listener);
    };
  }, []);

  const setStandbyMode = useCallback(
    (standby: boolean) => {
      standbyModeRef.current = standby;
      if (standby) {
        emitRightStick(0, 0);
      }
    },
    [emitRightStick],
  );

  const setTesterModeActive = useCallback(
    (enabled: boolean) => {
      testerModeActiveRef.current = enabled;
      if (enabled) {
        emitRightStick(0, 0);
      }
    },
    [emitRightStick],
  );

  useEffect(() => {
    const syncFocus = () => {
      const focused = document.visibilityState === 'visible' && document.hasFocus();
      windowFocusedRef.current = focused;
      if (!focused) {
        emitRightStick(0, 0);
      }
    };
    const onBlur = () => {
      windowFocusedRef.current = false;
      emitRightStick(0, 0);
    };
    window.addEventListener('focus', syncFocus, { passive: true });
    window.addEventListener('blur', onBlur, { passive: true });
    document.addEventListener('visibilitychange', syncFocus, { passive: true });
    return () => {
      window.removeEventListener('focus', syncFocus);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', syncFocus);
    };
  }, [emitRightStick]);

  const setControllerFocus = useCallback((el: HTMLElement | null) => {
    if (focusedElRef.current && focusedElRef.current !== el) {
      focusedElRef.current.removeAttribute('data-controller-focused');
    }
    focusedElRef.current = el;
    setFocusedControlKind(getControlKind(el));
    if (el && inputModeRef.current === 'gamepad') {
      el.setAttribute('data-controller-focused', 'true');
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
  }, []);

  const clearControllerFocus = useCallback(() => {
    if (focusedElRef.current) {
      focusedElRef.current.removeAttribute('data-controller-focused');
      focusedElRef.current = null;
    }
    setFocusedControlKind('default');
  }, []);

  const ensureFocusInScope = useCallback(
    (scopeEl: HTMLElement, preferredSelector?: string): HTMLElement | null => {
      const candidates = getFocusables(scopeEl);
      if (candidates.length === 0) {
        clearControllerFocus();
        return null;
      }

      if (
        focusedElRef.current &&
        scopeEl.contains(focusedElRef.current) &&
        isElementVisible(focusedElRef.current)
      ) {
        if (inputModeRef.current === 'gamepad') {
          focusedElRef.current.setAttribute('data-controller-focused', 'true');
        }
        setFocusedControlKind(getControlKind(focusedElRef.current));
        return focusedElRef.current;
      }

      let next: HTMLElement | null = null;
      if (preferredSelector) {
        const pref = scopeEl.querySelector<HTMLElement>(preferredSelector);
        if (pref && candidates.includes(pref)) next = pref;
      }
      if (!next) {
        next =
          candidates.find((c) => c.dataset.controllerDefault === 'true') ?? candidates[0];
      }
      setControllerFocus(next);
      return next;
    },
    [clearControllerFocus, setControllerFocus],
  );

  const registerScopeHandlers = useCallback(
    (scope: ControllerScopeName, handlers: ScopeHandlers) => {
      handlersRef.current[scope] = handlers;
      return () => {
        if (handlersRef.current[scope] === handlers) {
          delete handlersRef.current[scope];
        }
      };
    },
    [],
  );

  const registerGlobalShortcuts = useCallback((handlers: GlobalShortcutHandlers) => {
    globalShortcutsRef.current = handlers;
    return () => {
      if (globalShortcutsRef.current === handlers) {
        globalShortcutsRef.current = {};
      }
    };
  }, []);

  const openKeyboardForInput = useCallback(
    (input: HTMLInputElement | HTMLTextAreaElement) => {
      audioEngine.playConfirm();
      pulseConfirm();
      setVkState({
        isOpen: true,
        label: getFieldLabel(input),
        initialValue: input.value,
        isPassword: input instanceof HTMLInputElement && input.type === 'password',
        maxLength: input.maxLength > 0 ? input.maxLength : undefined,
        targetEl: input,
      });
    },
    [pulseConfirm],
  );

  const activateFocusedElement = useCallback(
    (el: HTMLElement) => {
      if (el instanceof HTMLInputElement) {
        if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file') {
          audioEngine.playConfirm();
          pulseConfirm();
          el.click();
          return;
        }
        if (el.type === 'range') {
          audioEngine.playConfirm();
          pulseConfirm();
          return;
        }
        openKeyboardForInput(el);
        return;
      }

      if (el instanceof HTMLTextAreaElement) {
        openKeyboardForInput(el);
        return;
      }

      if (el instanceof HTMLSelectElement) {
        audioEngine.playConfirm();
        pulseConfirm();
        const options = Array.from(el.options).map((o) => ({
          value: o.value,
          label: o.textContent || o.value,
        }));
        setSelectState({
          isOpen: true,
          label: getFieldLabel(el),
          options,
          currentValue: el.value,
          targetEl: el,
        });
        return;
      }

      audioEngine.playConfirm();
      pulseConfirm();
      el.click();
    },
    [openKeyboardForInput, pulseConfirm],
  );

  const toggleLayout = useCallback(() => {
    setLayoutOverridden(true);
    setLayout((prev) => (prev === 'xbox' ? 'symbols' : 'xbox'));
  }, []);

  useEffect(() => {
    let lastX = -1;
    let lastY = -1;
    const onMouseMove = (e: MouseEvent) => {
      if (lastX < 0) {
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      const dist = Math.hypot(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX;
      lastY = e.clientY;
      if (dist > 14 && inputModeRef.current === 'gamepad') {
        setInputMode('pointer');
        clearControllerFocus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || e.pointerType === 'touch') {
        if (inputModeRef.current === 'gamepad') {
          setInputMode('pointer');
          clearControllerFocus();
        }
      }
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [clearControllerFocus]);

  useEffect(() => {
    if (inputMode !== 'gamepad') return;
    const id = window.setTimeout(() => {
      const active = getActiveScopeElement();
      if (!active) return;
      if (active.scope === 'launcher' && launcherZoneRef.current === 'carousel') {
        clearControllerFocus();
        return;
      }
      ensureFocusInScope(active.el);
    }, 45);
    return () => window.clearTimeout(id);
  }, [vkState.isOpen, selectState.isOpen, inputMode, ensureFocusInScope, clearControllerFocus]);

  useEffect(() => {
    let disposed = false;
    let timerId = 0;
    let rafId = 0;
    let preferredPadIndex: number | null = null;
    const prevButtonsByPad = new Map<number, boolean[]>();
    const scratchButtonsByPad = new Map<number, boolean[]>();
    const lastEdgeAtByPad = new Map<number, number[]>();
    const lastGlobalBtnAt: Record<number, number> = {};
    let comboSelectStartLock = false;
    let lastDir: NavigationDirection | null = null;
    let dirPressedAt = 0;
    let lastDirStepAt = 0;
    let lastCatTime = 0;
    let lastPollAt = 0;
    let lastRightStickScrollAt = 0;
    let lastPadActivityAt = performance.now();
    let lastScopeSyncAt = 0;
    let lastGuideTriggerAt = -1000;
    let prevScopeKey = '';
    let lastPadSignature = '';

    const fillNormalizedButtons = (
      pad: Gamepad,
      profile: DetectedControllerProfile,
      targetMap: Map<number, boolean[]>,
    ): boolean[] => {
      let buf = targetMap.get(pad.index);
      const len = pad.buttons.length;
      if (!buf) {
        buf = new Array<boolean>(len);
        targetMap.set(pad.index, buf);
      } else if (buf.length !== len) {
        buf.length = len;
      }
      for (let i = 0; i < len; i += 1) {
        buf[i] = normalizeStandardButtonPress(pad, i, profile);
      }
      return buf;
    };

    const commitPrevButtons = (padIndex: number, src: boolean[]) => {
      let prev = prevButtonsByPad.get(padIndex);
      if (!prev) {
        prev = new Array<boolean>(src.length);
        prevButtonsByPad.set(padIndex, prev);
      } else if (prev.length !== src.length) {
        prev.length = src.length;
      }
      for (let i = 0; i < src.length; i += 1) {
        prev[i] = src[i];
      }
    };

    const scheduleNext = () => {
      if (disposed) return;
      window.clearTimeout(timerId);
      cancelAnimationFrame(rafId);

      if (!gamepadConnectedRef.current && document.hidden) {
        return;
      }

      const inBackgroundGameStandby =
        standbyModeRef.current && !windowFocusedRef.current;
      const isCaptureOrTester =
        Boolean(captureActionRef.current) ||
        liveMonitorEnabledRef.current ||
        testerModeActiveRef.current;
      const isPadIdle =
        performance.now() - lastPadActivityAt > 1200 && !isCaptureOrTester;

      const delay = !gamepadConnectedRef.current
        ? 2500
        : document.hidden && !inBackgroundGameStandby
          ? 250
          : inBackgroundGameStandby
            ? 90
            : !windowFocusedRef.current
              ? 120
              : standbyModeRef.current
                ? 45
                : isPadIdle
                  ? 75
                  : 0;

      if (delay === 0) {
        rafId = requestAnimationFrame(poll);
        return;
      }

      timerId = window.setTimeout(() => {
        if (disposed) return;
        poll(performance.now());
      }, delay);
    };

    const pickActivePad = (pads: (Gamepad | null)[]): Gamepad | null => {
      let firstConnected: Gamepad | null = null;
      let firstStandard: Gamepad | null = null;
      let preferredPad: Gamepad | null = null;

      for (const candidate of pads) {
        if (!candidate || !candidate.connected) continue;
        if (!firstConnected) firstConnected = candidate;
        if (!firstStandard && candidate.mapping === 'standard') firstStandard = candidate;
        if (preferredPadIndex !== null && candidate.index === preferredPadIndex) {
          preferredPad = candidate;
        }

        const prev = prevButtonsByPad.get(candidate.index);
        const candProfile = getCachedControllerProfile(candidate.id, candidate.mapping);
        let hasNewButton = false;
        for (let idx = 0; idx < candidate.buttons.length; idx += 1) {
          const down = normalizeStandardButtonPress(candidate, idx, candProfile);
          if (down && !(prev && prev[idx])) {
            hasNewButton = true;
            break;
          }
        }
        const hasLeftStick =
          Math.abs(candidate.axes[0] ?? 0) > 0.42 ||
          Math.abs(candidate.axes[1] ?? 0) > 0.42;
        const hasRightStick =
          Math.abs(candidate.axes[2] ?? 0) > 0.42 ||
          Math.abs(
            !candProfile.isStandardMapping &&
              (candProfile.id === 'ds4' || candProfile.id === 'dualsense') &&
              candidate.axes.length >= 6
              ? (candidate.axes[5] ?? 0)
              : (candidate.axes[3] ?? 0),
          ) > 0.42;
        const hasHatMotion =
          !candProfile.isStandardMapping &&
          candidate.axes.length >= 10 &&
          decodeRawHatDirection(candidate.axes[9]) !== null;
        if (hasNewButton || hasLeftStick || hasRightStick || hasHatMotion) {
          preferredPadIndex = candidate.index;
          return candidate;
        }
      }

      if (!firstConnected) return null;
      if (preferredPad) return preferredPad;

      const stdPad = firstStandard || firstConnected;
      preferredPadIndex = stdPad.index;
      return stdPad;
    };

    const syncActivePadMetadata = (active: Gamepad | null) => {
      const sig = active
        ? `${active.index}:${active.id}:${active.mapping}:${active.buttons.length}`
        : 'disconnected';
      if (sig === lastPadSignature) return;
      lastPadSignature = sig;

      if (!active) {
        setGamepadName(null);
        setPadButtonCount(17);
        const fallbackProfile = getCachedControllerProfile('', 'standard');
        detectedProfileRef.current = fallbackProfile;
        effectiveBindingsRef.current = resolveEffectiveBindings(
          fallbackProfile,
          customMappingsRef.current,
        );
        setDetectedProfile(fallbackProfile);
        if (lastPressedMonitorRef.current.length > 0) {
          lastPressedMonitorRef.current = [];
          setPressedPhysicalButtons([]);
        }
        return;
      }

      const nextProfile = getCachedControllerProfile(active.id, active.mapping);
      detectedProfileRef.current = nextProfile;
      effectiveBindingsRef.current = resolveEffectiveBindings(
        nextProfile,
        customMappingsRef.current,
      );
      setDetectedProfile(nextProfile);
      setPadButtonCount(Math.max(12, active.buttons.length));
      setGamepadName(active.id.split('(')[0].trim());

      if (!layoutOverriddenRef.current) {
        setLayout(nextProfile.promptLayout);
      }
    };

    const updateGamepadStatus = (e?: GamepadEvent) => {
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
      if (e?.type === 'gamepadconnected' && e.gamepad) {
        preferredPadIndex = e.gamepad.index;
      }
      if (e?.type === 'gamepaddisconnected' && e.gamepad) {
        prevButtonsByPad.delete(e.gamepad.index);
        scratchButtonsByPad.delete(e.gamepad.index);
        lastEdgeAtByPad.delete(e.gamepad.index);
        if (preferredPadIndex === e.gamepad.index) {
          preferredPadIndex = null;
        }
        if (captureActionRef.current) {
          cancelButtonCapture();
        }
      }
      const active = pickActivePad(pads);
      const connected = Boolean(active);
      gamepadConnectedRef.current = connected;
      setGamepadConnected(connected);
      syncActivePadMetadata(active);

      if (connected && !disposed) {
        scheduleNext();
      }
    };

    const dispatchVkAction = (action: string) => {
      window.dispatchEvent(
        new CustomEvent('aetherplay-vk-action', { detail: { action } }),
      );
    };

    const tryStepRangeSlider = (
      current: HTMLElement | null,
      dir: NavigationDirection,
    ): boolean => {
      if (
        !current ||
        (dir !== 'left' && dir !== 'right') ||
        !(current instanceof HTMLInputElement) ||
        current.type !== 'range'
      ) {
        return false;
      }

      const min = Number(current.min !== '' ? current.min : 0);
      const max = Number(current.max !== '' ? current.max : 100);
      const rawStep = Number(current.step) || 1;
      const span = max - min;
      const delta = span >= 20 && rawStep === 1 ? Math.max(1, Math.round(span / 20)) : rawStep;
      const currVal = Number(current.value || min);
      const nextVal = Math.max(
        min,
        Math.min(max, currVal + (dir === 'right' ? delta : -delta)),
      );

      if (nextVal !== currVal) {
        setReactInputValue(current, String(nextVal));
        audioEngine.playNavigate();
        pulseNav();
      }
      return true;
    };

    const handleDirection = (dir: NavigationDirection) => {
      const active = getActiveScopeElement();
      if (!active) return;

      if (active.scope === 'launcher' && launcherZoneRef.current === 'carousel') {
        const h = handlersRef.current.launcher;
        if (dir === 'left') {
          const moved = h?.onPrev?.();
          if (moved === true) {
            pulseNav();
          }
          return;
        }
        if (dir === 'right') {
          const moved = h?.onNext?.();
          if (moved === true) {
            pulseNav();
          }
          return;
        }
        if (dir === 'up') {
          const headerEl = active.el.querySelector<HTMLElement>(
            '[data-controller-zone="header"]',
          );
          if (headerEl) {
            const items = getFocusables(headerEl);
            if (items.length > 0) {
              setLauncherZone('header');
              audioEngine.playNavigate();
              pulseNav();
              setControllerFocus(items[0]);
            }
          }
          return;
        }
        if (dir === 'down') {
          const footerEl = active.el.querySelector<HTMLElement>(
            '[data-controller-zone="footer"]',
          );
          if (footerEl) {
            const items = getFocusables(footerEl);
            if (items.length > 0) {
              setLauncherZone('footer');
              audioEngine.playNavigate();
              pulseNav();
              setControllerFocus(items[0]);
            }
          }
          return;
        }
      }

      if (active.scope === 'launcher' && launcherZoneRef.current !== 'carousel') {
        const zoneName = launcherZoneRef.current;
        const zoneEl = active.el.querySelector<HTMLElement>(
          `[data-controller-zone="${zoneName}"]`,
        );
        if (zoneEl) {
          const items = getFocusables(zoneEl);
          const current = ensureFocusInScope(zoneEl);
          if (tryStepRangeSlider(current, dir)) {
            return;
          }
          if (current) {
            const next = findNextSpatialTarget(current, items, dir);
            if (next && next !== current) {
              audioEngine.playNavigate();
              pulseNav();
              setControllerFocus(next);
              return;
            }
          }
          if (
            (zoneName === 'header' && dir === 'down') ||
            (zoneName === 'footer' && dir === 'up')
          ) {
            setLauncherZone('carousel');
            clearControllerFocus();
            audioEngine.playNavigate();
            pulseNav();
            return;
          }
        }
        return;
      }

      const candidates = getFocusables(active.el);
      if (candidates.length === 0) return;

      const current = ensureFocusInScope(active.el);
      if (!current) return;

      if (tryStepRangeSlider(current, dir)) {
        return;
      }

      const next = findNextSpatialTarget(current, candidates, dir);
      if (next && next !== current) {
        audioEngine.playNavigate();
        pulseNav();
        setControllerFocus(next);
      }
    };

    const syncScopeTransitions = (active: { scope: ControllerScopeName; el: HTMLElement } | null) => {
      if (!active) return;
      const scopeId = active.el.dataset.scopeId || '';
      const scopeKey = `${active.scope}:${scopeId}`;

      if (scopeKey !== prevScopeKey) {
        prevScopeKey = scopeKey;
        setActiveScope(active.scope);
        setActiveScopeId(scopeId);
      }

      const prevEl = prevScopeElRef.current;
      if (active.el === prevEl) return;

      const stackIdx = focusHistoryRef.current.findIndex(
        (entry) => entry.scopeEl === active.el,
      );

      if (stackIdx >= 0) {
        const restored = focusHistoryRef.current[stackIdx];
        focusHistoryRef.current = focusHistoryRef.current.slice(0, stackIdx);
        prevScopeElRef.current = active.el;

        if (active.scope === 'launcher') {
          setLauncherZone(restored.launcherZone);
          if (restored.launcherZone === 'carousel') {
            clearControllerFocus();
          } else if (
            restored.focusedEl &&
            active.el.contains(restored.focusedEl) &&
            isElementVisible(restored.focusedEl)
          ) {
            setControllerFocus(restored.focusedEl);
          } else if (inputModeRef.current === 'gamepad') {
            ensureFocusInScope(active.el);
          }
        } else if (
          restored.focusedEl &&
          active.el.contains(restored.focusedEl) &&
          isElementVisible(restored.focusedEl)
        ) {
          setControllerFocus(restored.focusedEl);
        } else if (inputModeRef.current === 'gamepad') {
          ensureFocusInScope(active.el);
        }
        return;
      }

      if (prevEl && prevEl.isConnected && active.scope !== 'launcher') {
        const prevScopeAttr = prevEl.dataset.controllerScope;
        if (prevScopeAttr !== 'vk' && prevScopeAttr !== 'select-picker') {
          focusHistoryRef.current.push({
            scopeEl: prevEl,
            focusedEl: focusedElRef.current,
            launcherZone: launcherZoneRef.current,
          });
        }
      }

      prevScopeElRef.current = active.el;

      if (active.scope === 'launcher') {
        focusHistoryRef.current = [];
        setLauncherZone('carousel');
        clearControllerFocus();
      } else if (inputModeRef.current === 'gamepad') {
        ensureFocusInScope(active.el);
      }
    };

    const resolveStickDirection = (
      leftX: number,
      leftY: number,
      prevDir: NavigationDirection | null,
    ): NavigationDirection | null => {
      const upThresh = prevDir === 'up' ? -0.32 : -0.45;
      const downThresh = prevDir === 'down' ? 0.32 : 0.45;
      const leftThresh = prevDir === 'left' ? -0.32 : -0.45;
      const rightThresh = prevDir === 'right' ? 0.32 : 0.45;

      if (Math.abs(leftY) >= Math.abs(leftX)) {
        if (leftY < upThresh) return 'up';
        if (leftY > downThresh) return 'down';
        if (leftX < leftThresh) return 'left';
        if (leftX > rightThresh) return 'right';
      } else {
        if (leftX < leftThresh) return 'left';
        if (leftX > rightThresh) return 'right';
        if (leftY < upThresh) return 'up';
        if (leftY > downThresh) return 'down';
      }
      return null;
    };

    const poll = (now: number) => {
      if (disposed) return;

      if (!gamepadConnectedRef.current && document.hidden) {
        emitRightStick(0, 0);
        return;
      }

      const minStepMs = standbyModeRef.current ? 40 : 2;
      if (gamepadConnectedRef.current && now - lastPollAt < minStepMs) {
        scheduleNext();
        return;
      }
      lastPollAt = now;

      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
      const pad = pickActivePad(pads);
      const hasPad = Boolean(pad);
      hapticsEngine.setActivePadIndex(pad ? pad.index : null);
      if (hasPad !== gamepadConnectedRef.current) {
        gamepadConnectedRef.current = hasPad;
        setGamepadConnected(hasPad);
      }
      syncActivePadMetadata(pad);

      if (!pad) {
        emitRightStick(0, 0);
        scheduleNext();
        return;
      }

      const padProfile = detectedProfileRef.current;
      const bindings = effectiveBindingsRef.current;
      const prevButtons = prevButtonsByPad.get(pad.index) || [];
      const padEdgeTimes = lastEdgeAtByPad.get(pad.index) || [];
      const pressedNow = fillNormalizedButtons(pad, padProfile, scratchButtonsByPad);

      const anyButtonDown = pressedNow.some(Boolean);
      const anyButtonPrevDown = prevButtons.some(Boolean);
      const leftX = pad.axes[0] ?? 0;
      const leftY = pad.axes[1] ?? 0;
      const rightX = pad.axes[2] ?? 0;
      const rightY =
        !padProfile.isStandardMapping &&
        (padProfile.id === 'ds4' || padProfile.id === 'dualsense') &&
        pad.axes.length >= 6
          ? (pad.axes[5] ?? 0)
          : (pad.axes[3] ?? 0);
      const hasHatMotion =
        (!padProfile.isStandardMapping &&
          pad.axes.length >= 10 &&
          decodeRawHatDirection(pad.axes[9]) !== null) ||
        (!padProfile.isStandardMapping &&
          pad.axes.length >= 8 &&
          !(padProfile.id === 'ds4' || padProfile.id === 'dualsense') &&
          (Math.abs(pad.axes[6] ?? 0) > 0.6 || Math.abs(pad.axes[7] ?? 0) > 0.6));
      const hasStickMotion =
        Math.abs(leftX) > 0.14 ||
        Math.abs(leftY) > 0.14 ||
        Math.abs(rightX) > 0.12 ||
        Math.abs(rightY) > 0.12 ||
        hasHatMotion;

      if (
        anyButtonDown ||
        hasStickMotion ||
        Boolean(captureActionRef.current) ||
        liveMonitorEnabledRef.current ||
        testerModeActiveRef.current
      ) {
        lastPadActivityAt = now;
      }

      const needsScopeSync =
        anyButtonDown ||
        anyButtonPrevDown ||
        hasStickMotion ||
        Boolean(captureActionRef.current) ||
        liveMonitorEnabledRef.current ||
        testerModeActiveRef.current ||
        (!document.hidden && !standbyModeRef.current && now - lastScopeSyncAt >= 1000);

      if (!needsScopeSync) {
        emitRightStick(0, 0);
        lastDir = null;
        lastRightStickScrollAt = 0;
        scheduleNext();
        return;
      }

      lastScopeSyncAt = now;
      const active = getActiveScopeElement();
      syncScopeTransitions(active);

      for (const p of pads) {
        if (p && p.connected && p.index !== pad.index) {
          const otherProfile = getCachedControllerProfile(p.id, p.mapping);
          fillNormalizedButtons(p, otherProfile, prevButtonsByPad);
        }
      }

      if (liveMonitorEnabledRef.current) {
        const downIndices: number[] = [];
        for (let i = 0; i < pressedNow.length; i += 1) {
          if (pressedNow[i]) downIndices.push(i);
        }
        if (!arraysEqual(downIndices, lastPressedMonitorRef.current)) {
          lastPressedMonitorRef.current = downIndices;
          setPressedPhysicalButtons(downIndices);
        }
      }

      const capturingFor = captureActionRef.current;
      if (capturingFor) {
        emitRightStick(0, 0);
        const capturedIndex = pressedNow.findIndex((down, i) => down && !prevButtons[i]);
        commitPrevButtons(pad.index, pressedNow);
        if (capturedIndex >= 0) {
          captureActionRef.current = null;
          awaitCaptureReleaseRef.current = true;
          setCaptureActionId(null);

          const conflict = findMappingConflict(bindings, capturingFor, capturedIndex);
          if (!conflict.hasConflict) {
            const applied = applyButtonAssignment(
              bindings,
              capturingFor,
              capturedIndex,
              'assign',
            );
            setCaptureConflict(null);
            setMappingError(null);
            if (applied.changed) {
              commitEffectiveBindingsForActiveProfile(applied.nextBindings);
              audioEngine.playConfirm();
              pulseConfirm();
            } else {
              audioEngine.playSelect();
            }
          } else {
            audioEngine.playSelect();
            setMappingError(null);
            setCaptureConflict({
              targetActionId: capturingFor,
              buttonIndex: capturedIndex,
              conflict,
            });
          }
        }
        scheduleNext();
        return;
      }

      if (awaitCaptureReleaseRef.current) {
        if (pressedNow.some(Boolean)) {
          commitPrevButtons(pad.index, pressedNow);
          scheduleNext();
          return;
        }
        awaitCaptureReleaseRef.current = false;
      }

      if (testerModeActiveRef.current) {
        emitRightStick(0, 0);
        commitPrevButtons(pad.index, pressedNow);
        scheduleNext();
        return;
      }

      const isBtnPressed = (idx: number | null | undefined) =>
        typeof idx === 'number' && idx >= 0 ? Boolean(pressedNow[idx]) : false;

      const justBtnPressed = (idx: number | null | undefined) => {
        if (typeof idx !== 'number' || idx < 0) return false;
        if (!pressedNow[idx] || prevButtons[idx]) return false;
        const prevPadEdge = padEdgeTimes[idx] ?? -1000;
        if (now - prevPadEdge < 75) return false;
        const prevGlobalEdge = lastGlobalBtnAt[idx] ?? -1000;
        if (now - prevGlobalEdge < 40) return false;
        padEdgeTimes[idx] = now;
        lastGlobalBtnAt[idx] = now;
        return true;
      };

      const isActionDown = (action: ControllerActionId) => isBtnPressed(bindings[action]);
      const justAction = (action: ControllerActionId) => justBtnPressed(bindings[action]);

      lastEdgeAtByPad.set(pad.index, padEdgeTimes);

      const selectIdx = bindings.select;
      const startIdx = bindings.start;
      const selectAndStartDown =
        typeof selectIdx === 'number' &&
        typeof startIdx === 'number' &&
        selectIdx !== startIdx &&
        isBtnPressed(selectIdx) &&
        isBtnPressed(startIdx);
      if (!selectAndStartDown) {
        comboSelectStartLock = false;
      }
      const selectOrStartJustPressed =
        (typeof selectIdx === 'number' &&
          Boolean(pressedNow[selectIdx]) &&
          !prevButtons[selectIdx]) ||
        (typeof startIdx === 'number' &&
          Boolean(pressedNow[startIdx]) &&
          !prevButtons[startIdx]);
      const guideComboEdge =
        selectAndStartDown && selectOrStartJustPressed && !comboSelectStartLock;
      if (guideComboEdge) {
        comboSelectStartLock = true;
      }

      if ((justAction('guide') || guideComboEdge) && now - lastGuideTriggerAt >= 500) {
        lastGuideTriggerAt = now;
        audioEngine.unlockAndStart();
        audioEngine.playNotification();
        pulseConfirm();
        globalShortcutsRef.current.onGuide?.();
        commitPrevButtons(pad.index, pressedNow);
        scheduleNext();
        return;
      }

      if (standbyModeRef.current && !windowFocusedRef.current) {
        emitRightStick(0, 0);
        lastRightStickScrollAt = 0;
        commitPrevButtons(pad.index, pressedNow);
        scheduleNext();
        return;
      }

      const canEmitRightStick =
        !standbyModeRef.current && windowFocusedRef.current && active?.scope !== 'vk';

      if (canEmitRightStick) {
        const deadRightX = applyStickDeadzone(rightX, 0.08);
        const deadRightY = applyStickDeadzone(rightY, 0.08);
        emitRightStick(deadRightX, deadRightY);

        const dtSec =
          lastRightStickScrollAt > 0
            ? Math.min(0.05, Math.max(0.004, (now - lastRightStickScrollAt) / 1000))
            : 1 / 60;
        const rawDeltaY = computeRightStickScrollDelta(rightY, dtSec);
        const rawDeltaX = computeRightStickScrollDelta(rightX, dtSec);

        const allowLauncherAutoScroll =
          active?.scope !== 'launcher' || launcherZoneRef.current !== 'carousel';

        if (active?.el && allowLauncherAutoScroll && (rawDeltaY !== 0 || rawDeltaX !== 0)) {
          lastRightStickScrollAt = now;
          let scrolledVertically = false;
          if (rawDeltaY !== 0) {
            const targetY = findRightStickScrollTarget(
              active.el,
              focusedElRef.current,
              'y',
              rawDeltaY,
            );
            if (targetY) {
              targetY.scrollTop += rawDeltaY;
              scrolledVertically = true;
            }
          }
          if (
            rawDeltaX !== 0 &&
            (!scrolledVertically || Math.abs(rightX) >= Math.abs(rightY) * 0.55)
          ) {
            const targetX = findRightStickScrollTarget(
              active.el,
              focusedElRef.current,
              'x',
              rawDeltaX,
            );
            if (targetX) {
              targetX.scrollLeft += rawDeltaX;
            }
          }
        } else {
          lastRightStickScrollAt = 0;
        }
      } else {
        emitRightStick(0, 0);
        lastRightStickScrollAt = 0;
      }

      let dir: NavigationDirection | null = null;
      const isRawSonyPad =
        !padProfile.isStandardMapping &&
        (padProfile.id === 'ds4' || padProfile.id === 'dualsense');
      const hasCustomNavOverride = Boolean(
        customMappingsRef.current?.[padProfile.id]?.navUp !== undefined ||
          customMappingsRef.current?.[padProfile.id]?.navDown !== undefined ||
          customMappingsRef.current?.[padProfile.id]?.navLeft !== undefined ||
          customMappingsRef.current?.[padProfile.id]?.navRight !== undefined,
      );

      if (!padProfile.isStandardMapping && pad.axes.length >= 10) {
        dir = decodeRawHatDirection(pad.axes[9]);
      }

      if (!dir && (!isRawSonyPad || hasCustomNavOverride || pad.buttons.length >= 18)) {
        if (isActionDown('navUp')) dir = 'up';
        else if (isActionDown('navDown')) dir = 'down';
        else if (isActionDown('navLeft')) dir = 'left';
        else if (isActionDown('navRight')) dir = 'right';
      }

      if (!dir && !padProfile.isStandardMapping && pad.axes.length >= 8 && !isRawSonyPad) {
        const hatX = pad.axes[6] ?? 0;
        const hatY = pad.axes[7] ?? 0;
        if (hatY < -0.6) dir = 'up';
        else if (hatY > 0.6) dir = 'down';
        else if (hatX < -0.6) dir = 'left';
        else if (hatX > 0.6) dir = 'right';
      }

      if (!dir) {
        dir = resolveStickDirection(leftX, leftY, lastDir);
      }

      const anyButtonEdge = pressedNow.some((p, i) => p && !prevButtons[i]);
      const anyStickActive =
        Boolean(dir) || Math.abs(rightX) > 0.2 || Math.abs(rightY) > 0.2;

      if (anyButtonEdge || anyStickActive) {
        if (!standbyModeRef.current && !document.hasFocus()) {
          window.focus();
        }
        audioEngine.unlockAndStart();
        if (inputModeRef.current !== 'gamepad') {
          setInputMode('gamepad');
          inputModeRef.current = 'gamepad';
          if (
            active &&
            !(active.scope === 'launcher' && launcherZoneRef.current === 'carousel')
          ) {
            ensureFocusInScope(active.el);
          }
        }
      }

      if (active?.scope === 'welcome') {
        if (
          justAction('confirm') ||
          justAction('back') ||
          justAction('addGame') ||
          justAction('quickFriends') ||
          justAction('start')
        ) {
          audioEngine.playConfirm();
          pulseConfirm();
          handlersRef.current.welcome?.onAnyButton?.();
        }
        commitPrevButtons(pad.index, pressedNow);
        scheduleNext();
        return;
      }

      if (dir) {
        if (dir !== lastDir) {
          lastDir = dir;
          dirPressedAt = now;
          lastDirStepAt = now;
          handleDirection(dir);
        } else {
          const heldMs = now - dirPressedAt;
          const currentFocused = focusedElRef.current;
          const onRange =
            currentFocused instanceof HTMLInputElement &&
            currentFocused.type === 'range';
          const repeatInterval =
            active?.scope === 'launcher' && launcherZoneRef.current === 'carousel'
              ? 210
              : onRange
                ? 95
                : 145;
          if (heldMs > 290 && now - lastDirStepAt > repeatInterval) {
            lastDirStepAt = now;
            handleDirection(dir);
          }
        }
      } else {
        lastDir = null;
      }

      const strictTrap = active?.el.dataset.controllerTrap === 'strict';
      const g = globalShortcutsRef.current;

      if (active?.scope === 'vk') {
        if (justAction('confirm')) {
          const cur = ensureFocusInScope(active.el);
          if (cur) activateFocusedElement(cur);
        }
        if (justAction('back')) {
          audioEngine.playBack();
          setVkState((prev) => ({ ...prev, isOpen: false, targetEl: null }));
        }
        if (justAction('addGame')) {
          audioEngine.playNavigate();
          dispatchVkAction('vk-backspace');
        }
        if (justAction('quickFriends')) {
          audioEngine.playNavigate();
          dispatchVkAction('vk-space');
        }
        if (justAction('lb')) {
          audioEngine.playNavigate();
          dispatchVkAction('vk-shift');
        }
        if (justAction('start')) {
          audioEngine.playConfirm();
          pulseConfirm();
          dispatchVkAction('vk-confirm');
        }
      } else if (active?.scope === 'select-picker') {
        if (justAction('confirm')) {
          const cur = ensureFocusInScope(active.el);
          if (cur) activateFocusedElement(cur);
        }
        if (justAction('back')) {
          audioEngine.playBack();
          setSelectState((prev) => ({ ...prev, isOpen: false, targetEl: null }));
        }
      } else if (active?.scope === 'modal' || active?.scope === 'overlay') {
        const scopeH = handlersRef.current[active.scope];
        if (justAction('confirm')) {
          const cur = ensureFocusInScope(active.el);
          if (cur) activateFocusedElement(cur);
        }
        if (justAction('back')) {
          audioEngine.playBack();
          scopeH?.onBack?.();
        }
        if (justAction('addGame')) {
          if (scopeH?.onX) {
            scopeH.onX();
          } else if (!strictTrap && active.scope === 'modal') {
            pulseConfirm();
            g.onX?.();
          }
        }
        if (justAction('quickFriends')) {
          if (scopeH?.onY) {
            scopeH.onY();
          } else if (!strictTrap) {
            pulseConfirm();
            g.onY?.();
          }
        }
        if (justAction('select') && !comboSelectStartLock) {
          if (scopeH?.onSelect) {
            scopeH.onSelect();
          } else if (!strictTrap) {
            pulseConfirm();
            g.onSelect?.();
          }
        }
        if (justAction('start') && !comboSelectStartLock) {
          if (scopeH?.onStart) {
            scopeH.onStart();
          } else if (!strictTrap) {
            pulseConfirm();
            g.onStart?.();
          }
        }
        if ((justAction('lb') || justAction('rb')) && now - lastCatTime > 200) {
          if (justAction('lb')) scopeH?.onLb?.();
          if (justAction('rb')) scopeH?.onRb?.();
          lastCatTime = now;
        }
      } else if (active?.scope === 'account' || active?.scope === 'profile-page') {
        const scopeH = handlersRef.current[active.scope];
        if (justAction('confirm')) {
          const cur = ensureFocusInScope(active.el);
          if (cur) activateFocusedElement(cur);
        }
        if (justAction('back')) {
          audioEngine.playBack();
          scopeH?.onBack?.();
        }
        if (active.scope === 'profile-page' && !strictTrap) {
          if (justAction('addGame')) {
            pulseConfirm();
            g.onX?.();
          }
          if (justAction('quickFriends')) {
            pulseConfirm();
            g.onY?.();
          }
          if (justAction('select') && !comboSelectStartLock) {
            pulseConfirm();
            (scopeH?.onSelect || g.onSelect)?.();
          }
        }
        if (justAction('start') && !comboSelectStartLock && !strictTrap) {
          pulseConfirm();
          (scopeH?.onStart || g.onStart)?.();
        }
        if (
          active.scope === 'profile-page' &&
          (justAction('lb') || justAction('rb')) &&
          now - lastCatTime > 200
        ) {
          if (justAction('lb')) scopeH?.onLb?.();
          if (justAction('rb')) scopeH?.onRb?.();
          lastCatTime = now;
        }
      } else if (active?.scope === 'launcher') {
        const h = handlersRef.current.launcher;
        if (justAction('confirm')) {
          if (launcherZoneRef.current === 'carousel') {
            pulseConfirm();
            h?.onLaunch?.();
          } else {
            const zoneEl = active.el.querySelector<HTMLElement>(
              `[data-controller-zone="${launcherZoneRef.current}"]`,
            );
            const cur = zoneEl ? ensureFocusInScope(zoneEl) : null;
            if (cur) activateFocusedElement(cur);
          }
        }
        if (justAction('back')) {
          if (launcherZoneRef.current !== 'carousel') {
            setLauncherZone('carousel');
            clearControllerFocus();
            audioEngine.playBack();
          } else {
            audioEngine.playBack();
            h?.onBack?.();
          }
        }
        if (justAction('addGame')) {
          pulseConfirm();
          (h?.onX || g.onX)?.();
        }
        if (justAction('quickFriends')) {
          pulseConfirm();
          (h?.onY || g.onY)?.();
        }
        if (justAction('start') && !comboSelectStartLock) {
          pulseConfirm();
          (h?.onStart || g.onStart)?.();
        }
        if (justAction('select') && !comboSelectStartLock) {
          pulseConfirm();
          (h?.onSelect || g.onSelect)?.();
        }
        if ((justAction('lb') || justAction('rb')) && now - lastCatTime > 160) {
          if (justAction('lb')) h?.onLb?.();
          if (justAction('rb')) h?.onRb?.();
          lastCatTime = now;
        }
      }

      commitPrevButtons(pad.index, pressedNow);
      scheduleNext();
    };

    const onVisibilityChange = () => {
      if (!document.hidden && !disposed) {
        scheduleNext();
      }
    };

    window.addEventListener('gamepadconnected', updateGamepadStatus);
    window.addEventListener('gamepaddisconnected', updateGamepadStatus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    updateGamepadStatus();
    scheduleNext();

    return () => {
      disposed = true;
      window.clearTimeout(timerId);
      cancelAnimationFrame(rafId);
      emitRightStick(0, 0);
      window.removeEventListener('gamepadconnected', updateGamepadStatus);
      window.removeEventListener('gamepaddisconnected', updateGamepadStatus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [
    activateFocusedElement,
    cancelButtonCapture,
    clearControllerFocus,
    commitEffectiveBindingsForActiveProfile,
    emitRightStick,
    ensureFocusInScope,
    pulseConfirm,
    pulseNav,
    setControllerFocus,
  ]);

  useEffect(() => {
    if (!vkState.isOpen && !selectState.isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (vkState.isOpen) {
        audioEngine.playBack();
        setVkState((prev) => ({ ...prev, isOpen: false, targetEl: null }));
      } else if (selectState.isOpen) {
        audioEngine.playBack();
        setSelectState((prev) => ({ ...prev, isOpen: false, targetEl: null }));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [vkState.isOpen, selectState.isOpen]);

  const handleConfirmKeyboard = useCallback(
    (nextValue: string) => {
      const target = vkState.targetEl;
      if (target) {
        setReactInputValue(target, nextValue);
      }
      setVkState((prev) => ({ ...prev, isOpen: false, targetEl: null }));
      if (target && inputModeRef.current === 'gamepad') {
        setControllerFocus(target);
      }
    },
    [setControllerFocus, vkState.targetEl],
  );

  const handleCancelKeyboard = useCallback(() => {
    const target = vkState.targetEl;
    setVkState((prev) => ({ ...prev, isOpen: false, targetEl: null }));
    if (target && inputModeRef.current === 'gamepad') {
      setControllerFocus(target);
    }
  }, [setControllerFocus, vkState.targetEl]);

  const handleSelectOption = useCallback(
    (value: string) => {
      const target = selectState.targetEl;
      if (target) {
        setReactSelectValue(target, value);
      }
      audioEngine.playConfirm();
      setSelectState((prev) => ({ ...prev, isOpen: false, targetEl: null }));
      if (target && inputModeRef.current === 'gamepad') {
        setControllerFocus(target);
      }
    },
    [selectState.targetEl, setControllerFocus],
  );

  return (
    <ControllerContext.Provider
      value={{
        gamepadConnected,
        gamepadName,
        layout,
        inputMode,
        launcherZone,
        activeScope,
        activeScopeId,
        focusedControlKind,
        hapticsEnabled,
        setHapticsEnabled,
        setStandbyMode,
        toggleLayout,
        pulseNav,
        pulseConfirm,
        pulseNotification,
        pulseTest,
        pulseTestDetailed,
        pairBluetoothController,
        registerScopeHandlers,
        registerGlobalShortcuts,
        openKeyboardForInput,
        rightStickRef,
        subscribeRightStick,
        detectedProfile,
        padButtonCount,
        pressedPhysicalButtons,
        effectiveBindings,
        customMappings,
        captureActionId,
        captureConflict,
        mappingError,
        startButtonCapture,
        cancelButtonCapture,
        resolveMappingConflict,
        clearMappingNotice,
        restoreDefaultMappings,
        syncPersistedMappings,
        setLiveMonitorEnabled,
        setTesterModeActive,
      }}
    >
      {children}

      {selectState.isOpen && (
        <div
          data-controller-scope="select-picker"
          data-scope-id="select-picker"
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
          role="dialog"
          aria-modal="true"
          aria-label={selectState.label}
        >
          <div className="w-full max-w-sm rounded-2xl bg-[#0B0F18]/95 border border-white/15 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10">
              <h3 className="font-display text-sm font-semibold text-white">
                {selectState.label}
              </h3>
              <button
                type="button"
                onClick={() =>
                  setSelectState((prev) => ({ ...prev, isOpen: false, targetEl: null }))
                }
                aria-label="Close option picker"
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 space-y-1.5 max-h-72 overflow-y-auto launcher-scroll">
              {selectState.options.map((opt) => {
                const active = opt.value === selectState.currentValue;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-controller-default={active ? 'true' : undefined}
                    onClick={() => handleSelectOption(opt.value)}
                    className={`w-full flex items-center justify-between px-4 py-2.5 rounded-xl text-xs font-medium transition-colors ${
                      active
                        ? 'bg-white/15 text-white border border-white/25'
                        : 'bg-[#06080D] text-slate-300 hover:bg-white/10 border border-white/5'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                  </button>
                );
              })}
            </div>
            <div className="px-5 py-2.5 border-t border-white/10 bg-[#080B12] flex items-center gap-4 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <ControllerGlyph button="confirm" layout={layout} />
                <span>Select</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ControllerGlyph button="back" layout={layout} />
                <span>Cancel</span>
              </span>
            </div>
          </div>
        </div>
      )}

      <ControllerKeyboardModal
        isOpen={vkState.isOpen}
        label={vkState.label}
        initialValue={vkState.initialValue}
        isPassword={vkState.isPassword}
        maxLength={vkState.maxLength}
        layout={layout}
        onConfirm={handleConfirmKeyboard}
        onCancel={handleCancelKeyboard}
      />
    </ControllerContext.Provider>
  );
};

export function useController() {
  const ctx = useContext(ControllerContext);
  if (!ctx) {
    throw new Error('useController must be used inside ControllerProvider');
  }
  return ctx;
}

export function createDynamicHandlersProxy<T extends object>(latestRef: { current: T }): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      const fn = (latestRef.current as Record<PropertyKey, unknown>)[prop];
      if (typeof fn !== 'function') return undefined;
      return (...args: unknown[]) => (fn as (...a: unknown[]) => unknown)(...args);
    },
    has(_target, prop) {
      return typeof (latestRef.current as Record<PropertyKey, unknown>)[prop] === 'function';
    },
  });
}

export function useControllerScopeActions(
  scope: ControllerScopeName,
  handlers: ScopeHandlers,
  enabled = true,
) {
  const { registerScopeHandlers } = useController();
  const latestRef = useRef(handlers);
  latestRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    return registerScopeHandlers(scope, createDynamicHandlersProxy(latestRef));
  }, [enabled, registerScopeHandlers, scope]);
}

export function useGlobalControllerShortcuts(
  handlers: GlobalShortcutHandlers,
  enabled = true,
) {
  const { registerGlobalShortcuts } = useController();
  const latestRef = useRef(handlers);
  latestRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    return registerGlobalShortcuts(createDynamicHandlersProxy(latestRef));
  }, [enabled, registerGlobalShortcuts]);
}

export { getDefaultBindingsForProfile };
