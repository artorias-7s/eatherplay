import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Check, X } from 'lucide-react';
import { ControllerGlyph, GamepadLayout } from '../components/ControllerGlyph';
import { ControllerKeyboardModal } from '../components/ControllerKeyboardModal';
import { useGamepadHaptics } from '../hooks/useGamepadHaptics';
import { audioEngine } from '../utils/audioEngine';
import { hapticsEngine } from '../utils/hapticsEngine';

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
  onPrev?: () => void;
  onNext?: () => void;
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

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.closest('[data-controller-ignore="true"]')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 2 && rect.height > 2;
}

function getFocusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementVisible,
  );
}

function getActiveScopeElement(): {
  scope: ControllerScopeName;
  el: HTMLElement;
} | null {
  const priority: ControllerScopeName[] = [
    'vk',
    'select-picker',
    'profile-page',
    'modal',
    'overlay',
    'welcome',
    'account',
    'launcher',
  ];
  for (const scope of priority) {
    const matches = document.querySelectorAll<HTMLElement>(
      `[data-controller-scope="${scope}"]`,
    );
    if (matches.length > 0) {
      return { scope, el: matches[matches.length - 1] };
    }
  }
  return null;
}

type Direction = 'up' | 'down' | 'left' | 'right';

function findNextSpatialTarget(
  current: HTMLElement,
  candidates: HTMLElement[],
  dir: Direction,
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

function isPadButtonPressed(pad: Gamepad, idx: number): boolean {
  const btn = pad.buttons[idx];
  if (!btn) return false;
  if (btn.pressed) return true;
  if (idx === 6 || idx === 7) {
    return (btn.value ?? 0) > 0.55;
  }
  return false;
}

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
    Array<{ scopeEl: HTMLElement; focusedEl: HTMLElement | null; launcherZone: 'carousel' | 'header' | 'footer' }>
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

  inputModeRef.current = inputMode;
  launcherZoneRef.current = launcherZone;
  layoutOverriddenRef.current = layoutOverridden;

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
          pulseNav();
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
    [openKeyboardForInput, pulseConfirm, pulseNav],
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
    let prevButtons: boolean[] = [];
    let comboSelectStartLock = false;
    let lastDir: Direction | null = null;
    let dirPressedAt = 0;
    let lastDirStepAt = 0;
    let lastCatTime = 0;
    let lastPollAt = 0;
    let lastGuideTriggerAt = -1000;
    let prevScopeKey = '';

    const scheduleNext = () => {
      if (disposed) return;
      window.clearTimeout(timerId);
      cancelAnimationFrame(rafId);

      const inBackgroundGameStandby =
        standbyModeRef.current && !windowFocusedRef.current;

      const delay = inBackgroundGameStandby
        ? 50
        : !gamepadConnectedRef.current
          ? 120
          : standbyModeRef.current
            ? 32
            : 16;

      timerId = window.setTimeout(() => {
        if (disposed) return;
        if (inBackgroundGameStandby) {
          poll(performance.now());
        } else {
          rafId = requestAnimationFrame(poll);
        }
      }, delay);
    };

    const updateGamepadStatus = () => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const active = Array.from(pads).find((p) => p && p.connected) ?? null;
      const connected = Boolean(active);
      gamepadConnectedRef.current = connected;
      setGamepadConnected(connected);
      setGamepadName(active ? active.id.split('(')[0].trim() : null);

      if (active && !layoutOverriddenRef.current) {
        const isXbox = /xbox|xinput|045e/i.test(active.id);
        setLayout(isXbox ? 'xbox' : 'symbols');
      }
    };

    const dispatchVkAction = (action: string) => {
      window.dispatchEvent(
        new CustomEvent('aetherplay-vk-action', { detail: { action } }),
      );
    };

    const tryStepRangeSlider = (current: HTMLElement | null, dir: Direction): boolean => {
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

    const handleDirection = (dir: Direction) => {
      const active = getActiveScopeElement();
      if (!active) return;

      if (active.scope === 'launcher' && launcherZoneRef.current === 'carousel') {
        const h = handlersRef.current.launcher;
        if (dir === 'left') {
          pulseNav();
          h?.onPrev?.();
          return;
        }
        if (dir === 'right') {
          pulseNav();
          h?.onNext?.();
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
            if (next) {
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
      if (next) {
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

    const poll = (now: number) => {
      if (disposed) return;

      const minStepMs = standbyModeRef.current ? 40 : 14;
      if (now - lastPollAt < minStepMs) {
        scheduleNext();
        return;
      }
      lastPollAt = now;

      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = Array.from(pads).find((p) => p && p.connected);
      const hasPad = Boolean(pad);
      hapticsEngine.setActivePadIndex(pad ? pad.index : null);
      if (hasPad !== gamepadConnectedRef.current) {
        gamepadConnectedRef.current = hasPad;
        setGamepadConnected(hasPad);
      }

      const active = getActiveScopeElement();
      syncScopeTransitions(active);

      if (!pad) {
        emitRightStick(0, 0);
        scheduleNext();
        return;
      }

      {
        const pressedNow = pad.buttons.map((_, i) => isPadButtonPressed(pad, i));
        const isPressed = (idx: number) => Boolean(pressedNow[idx]);
        const justPressed = (idx: number) => isPressed(idx) && !prevButtons[idx];

        const selectAndStartDown = isPressed(8) && isPressed(9);
        if (!selectAndStartDown) {
          comboSelectStartLock = false;
        }
        const selectOrStartJustPressed = justPressed(8) || justPressed(9);
        const guideComboEdge = selectAndStartDown && selectOrStartJustPressed && !comboSelectStartLock;
        if (guideComboEdge) {
          comboSelectStartLock = true;
        }

        if ((justPressed(16) || guideComboEdge) && now - lastGuideTriggerAt >= 500) {
          lastGuideTriggerAt = now;
          audioEngine.unlockAndStart();
          audioEngine.playNotification();
          pulseConfirm();
          globalShortcutsRef.current.onGuide?.();
          prevButtons = pressedNow;
          scheduleNext();
          return;
        }

        if (standbyModeRef.current && !windowFocusedRef.current) {
          emitRightStick(0, 0);
          prevButtons = pressedNow;
          scheduleNext();
          return;
        }

        const leftX = pad.axes[0] ?? 0;
        const leftY = pad.axes[1] ?? 0;
        const rightX = pad.axes[2] ?? 0;
        const rightY = pad.axes[3] ?? 0;

        if (
          !standbyModeRef.current &&
          active?.scope === 'launcher' &&
          launcherZoneRef.current === 'carousel'
        ) {
          emitRightStick(
            applyStickDeadzone(rightX, 0.08),
            applyStickDeadzone(rightY, 0.08),
          );
        } else {
          emitRightStick(0, 0);
        }

        let dir: Direction | null = null;
        if (isPressed(12) || leftY < -0.52) dir = 'up';
        else if (isPressed(13) || leftY > 0.52) dir = 'down';
        else if (isPressed(14) || leftX < -0.52) dir = 'left';
        else if (isPressed(15) || leftX > 0.52) dir = 'right';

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
            justPressed(0) ||
            justPressed(1) ||
            justPressed(2) ||
            justPressed(3) ||
            justPressed(9)
          ) {
            audioEngine.playConfirm();
            pulseConfirm();
            handlersRef.current.welcome?.onAnyButton?.();
          }
          prevButtons = pressedNow;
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
          if (justPressed(0)) {
            const cur = ensureFocusInScope(active.el);
            if (cur) activateFocusedElement(cur);
          }
          if (justPressed(1)) {
            audioEngine.playBack();
            setVkState((prev) => ({ ...prev, isOpen: false, targetEl: null }));
          }
          if (justPressed(2)) {
            audioEngine.playNavigate();
            dispatchVkAction('vk-backspace');
          }
          if (justPressed(3)) {
            audioEngine.playNavigate();
            dispatchVkAction('vk-space');
          }
          if (justPressed(4)) {
            audioEngine.playNavigate();
            dispatchVkAction('vk-shift');
          }
          if (justPressed(9)) {
            audioEngine.playConfirm();
            pulseConfirm();
            dispatchVkAction('vk-confirm');
          }
        } else if (active?.scope === 'select-picker') {
          if (justPressed(0)) {
            const cur = ensureFocusInScope(active.el);
            if (cur) activateFocusedElement(cur);
          }
          if (justPressed(1)) {
            audioEngine.playBack();
            setSelectState((prev) => ({ ...prev, isOpen: false, targetEl: null }));
          }
        } else if (active?.scope === 'modal' || active?.scope === 'overlay') {
          const scopeH = handlersRef.current[active.scope];
          if (justPressed(0)) {
            const cur = ensureFocusInScope(active.el);
            if (cur) activateFocusedElement(cur);
          }
          if (justPressed(1)) {
            audioEngine.playBack();
            scopeH?.onBack?.();
          }
          if (justPressed(2)) {
            if (scopeH?.onX) {
              scopeH.onX();
            } else if (!strictTrap && active.scope === 'modal') {
              pulseConfirm();
              g.onX?.();
            }
          }
          if (justPressed(3)) {
            if (scopeH?.onY) {
              scopeH.onY();
            } else if (!strictTrap) {
              pulseConfirm();
              g.onY?.();
            }
          }
          if (justPressed(6) && !strictTrap) {
            if (scopeH?.onLt) {
              scopeH.onLt();
            } else {
              pulseConfirm();
              g.onLt?.();
            }
          }
          if (justPressed(7) && !strictTrap) {
            if (scopeH?.onRt) {
              scopeH.onRt();
            } else {
              pulseConfirm();
              g.onRt?.();
            }
          }
          if (justPressed(8) && !comboSelectStartLock) {
            if (scopeH?.onSelect) {
              scopeH.onSelect();
            } else if (!strictTrap) {
              pulseConfirm();
              g.onSelect?.();
            }
          }
          if (justPressed(9) && !comboSelectStartLock) {
            if (scopeH?.onStart) {
              scopeH.onStart();
            } else if (!strictTrap) {
              pulseConfirm();
              g.onStart?.();
            }
          }
          if ((justPressed(4) || justPressed(5)) && now - lastCatTime > 200) {
            if (justPressed(4)) scopeH?.onLb?.();
            if (justPressed(5)) scopeH?.onRb?.();
            lastCatTime = now;
          }
        } else if (active?.scope === 'account' || active?.scope === 'profile-page') {
          const scopeH = handlersRef.current[active.scope];
          if (justPressed(0)) {
            const cur = ensureFocusInScope(active.el);
            if (cur) activateFocusedElement(cur);
          }
          if (justPressed(1)) {
            audioEngine.playBack();
            scopeH?.onBack?.();
          }
          if (active.scope === 'profile-page' && !strictTrap) {
            if (justPressed(2)) {
              pulseConfirm();
              g.onX?.();
            }
            if (justPressed(3)) {
              pulseConfirm();
              g.onY?.();
            }
            if (justPressed(6)) {
              pulseConfirm();
              g.onLt?.();
            }
            if (justPressed(7)) {
              pulseConfirm();
              g.onRt?.();
            }
            if (justPressed(8) && !comboSelectStartLock) {
              pulseConfirm();
              (scopeH?.onSelect || g.onSelect)?.();
            }
          }
          if (justPressed(9) && !comboSelectStartLock && !strictTrap) {
            pulseConfirm();
            (scopeH?.onStart || g.onStart)?.();
          }
          if (
            active.scope === 'profile-page' &&
            (justPressed(4) || justPressed(5)) &&
            now - lastCatTime > 200
          ) {
            if (justPressed(4)) scopeH?.onLb?.();
            if (justPressed(5)) scopeH?.onRb?.();
            lastCatTime = now;
          }
        } else if (active?.scope === 'launcher') {
          const h = handlersRef.current.launcher;
          if (justPressed(0)) {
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
          if (justPressed(1)) {
            if (launcherZoneRef.current !== 'carousel') {
              setLauncherZone('carousel');
              clearControllerFocus();
              audioEngine.playBack();
            } else {
              audioEngine.playBack();
              h?.onBack?.();
            }
          }
          if (justPressed(2)) {
            pulseConfirm();
            (h?.onX || g.onX)?.();
          }
          if (justPressed(3)) {
            pulseConfirm();
            (h?.onY || g.onY)?.();
          }
          if (justPressed(6)) {
            pulseConfirm();
            (h?.onLt || g.onLt)?.();
          }
          if (justPressed(7)) {
            pulseConfirm();
            (h?.onRt || g.onRt)?.();
          }
          if (justPressed(9) && !comboSelectStartLock) {
            pulseConfirm();
            (h?.onStart || g.onStart)?.();
          }
          if (justPressed(8) && !comboSelectStartLock) {
            pulseConfirm();
            (h?.onSelect || g.onSelect)?.();
          }
          if ((justPressed(4) || justPressed(5)) && now - lastCatTime > 160) {
            if (justPressed(4)) h?.onLb?.();
            if (justPressed(5)) h?.onRb?.();
            lastCatTime = now;
          }
        }

        prevButtons = pressedNow;
      }

      scheduleNext();
    };

    window.addEventListener('gamepadconnected', updateGamepadStatus);
    window.addEventListener('gamepaddisconnected', updateGamepadStatus);
    updateGamepadStatus();
    scheduleNext();

    return () => {
      disposed = true;
      window.clearTimeout(timerId);
      cancelAnimationFrame(rafId);
      emitRightStick(0, 0);
      window.removeEventListener('gamepadconnected', updateGamepadStatus);
      window.removeEventListener('gamepaddisconnected', updateGamepadStatus);
    };
  }, [
    activateFocusedElement,
    clearControllerFocus,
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
    return registerScopeHandlers(scope, {
      onBack: () => latestRef.current.onBack?.(),
      onAnyButton: () => latestRef.current.onAnyButton?.(),
      onPrev: () => latestRef.current.onPrev?.(),
      onNext: () => latestRef.current.onNext?.(),
      onLaunch: () => latestRef.current.onLaunch?.(),
      onLb: () => latestRef.current.onLb?.(),
      onRb: () => latestRef.current.onRb?.(),
      onLt: () => latestRef.current.onLt?.(),
      onRt: () => latestRef.current.onRt?.(),
      onX: () => latestRef.current.onX?.(),
      onY: () => latestRef.current.onY?.(),
      onStart: () => latestRef.current.onStart?.(),
      onSelect: () => latestRef.current.onSelect?.(),
      onGuide: () => latestRef.current.onGuide?.(),
    });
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
    return registerGlobalShortcuts({
      onLt: () => latestRef.current.onLt?.(),
      onRt: () => latestRef.current.onRt?.(),
      onX: () => latestRef.current.onX?.(),
      onY: () => latestRef.current.onY?.(),
      onStart: () => latestRef.current.onStart?.(),
      onSelect: () => latestRef.current.onSelect?.(),
      onGuide: () => latestRef.current.onGuide?.(),
    });
  }, [enabled, registerGlobalShortcuts]);
}
