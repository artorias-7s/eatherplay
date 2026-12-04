import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Gamepad2,
  Lock,
  LockOpen,
  RotateCcw,
  Vibrate,
} from 'lucide-react';
import { useController } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import { audioEngine } from '../utils/audioEngine';
import {
  decodeRawHatDirection,
  detectControllerProfile,
  getPhysicalButtonLabel,
  normalizeStandardButtonPress,
} from '../utils/controllerMapping';
import { GamepadLayout } from './ControllerGlyph';

type LogicalControlKey =
  | 'south'
  | 'east'
  | 'west'
  | 'north'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'dpadUp'
  | 'dpadDown'
  | 'dpadLeft'
  | 'dpadRight'
  | 'select'
  | 'start'
  | 'guide'
  | 'l3'
  | 'r3';

interface ButtonSample {
  pressed: boolean;
  touched: boolean;
  value: number;
}

interface PadSnapshot {
  index: number;
  id: string;
  mapping: string;
  buttons: ButtonSample[];
  axes: number[];
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  ltValue: number;
  rtValue: number;
  active: Record<LogicalControlKey, boolean>;
}

const LOGICAL_CONTROL_LABELS: Array<{ key: LogicalControlKey; xbox: string; symbols: string }> = [
  { key: 'south', xbox: 'A', symbols: '✕ Cross' },
  { key: 'east', xbox: 'B', symbols: '○ Circle' },
  { key: 'west', xbox: 'X', symbols: '□ Square' },
  { key: 'north', xbox: 'Y', symbols: '△ Triangle' },
  { key: 'lb', xbox: 'LB', symbols: 'L1' },
  { key: 'rb', xbox: 'RB', symbols: 'R1' },
  { key: 'lt', xbox: 'LT', symbols: 'L2' },
  { key: 'rt', xbox: 'RT', symbols: 'R2' },
  { key: 'dpadUp', xbox: 'D-Up', symbols: 'D-Up' },
  { key: 'dpadDown', xbox: 'D-Down', symbols: 'D-Down' },
  { key: 'dpadLeft', xbox: 'D-Left', symbols: 'D-Left' },
  { key: 'dpadRight', xbox: 'D-Right', symbols: 'D-Right' },
  { key: 'l3', xbox: 'L3', symbols: 'L3' },
  { key: 'r3', xbox: 'R3', symbols: 'R3' },
  { key: 'select', xbox: 'View', symbols: 'Share' },
  { key: 'start', xbox: 'Menu', symbols: 'Options' },
  { key: 'guide', xbox: 'Guide', symbols: 'PS / Home' },
];

const ALL_CONTROL_KEYS = LOGICAL_CONTROL_LABELS.map((c) => c.key);

function emptyActiveMap(): Record<LogicalControlKey, boolean> {
  return {
    south: false,
    east: false,
    west: false,
    north: false,
    lb: false,
    rb: false,
    lt: false,
    rt: false,
    dpadUp: false,
    dpadDown: false,
    dpadLeft: false,
    dpadRight: false,
    select: false,
    start: false,
    guide: false,
    l3: false,
    r3: false,
  };
}

function clampAxis(val: number | undefined): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.max(-1, Math.min(1, val));
}

function roundQ(n: number, step = 100): number {
  return Math.round(n * step) / step;
}

function sameSnapshot(a: PadSnapshot | null, b: PadSnapshot | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (
    a.index !== b.index ||
    a.id !== b.id ||
    a.lx !== b.lx ||
    a.ly !== b.ly ||
    a.rx !== b.rx ||
    a.ry !== b.ry ||
    a.ltValue !== b.ltValue ||
    a.rtValue !== b.rtValue ||
    a.buttons.length !== b.buttons.length ||
    a.axes.length !== b.axes.length
  ) {
    return false;
  }
  for (let i = 0; i < a.buttons.length; i += 1) {
    if (
      a.buttons[i].pressed !== b.buttons[i].pressed ||
      a.buttons[i].value !== b.buttons[i].value
    ) {
      return false;
    }
  }
  for (let i = 0; i < a.axes.length; i += 1) {
    if (a.axes[i] !== b.axes[i]) return false;
  }
  for (const key of ALL_CONTROL_KEYS) {
    if (a.active[key] !== b.active[key]) return false;
  }
  return true;
}

function readTriggerAnalogValue(pad: Gamepad, buttonIdx: number | null, rawAxisIdx?: number): number {
  const btn = typeof buttonIdx === 'number' && buttonIdx >= 0 ? pad.buttons[buttonIdx] : undefined;
  let val = 0;
  if (btn) {
    if (typeof btn.value === 'number' && Number.isFinite(btn.value) && btn.value > 0) {
      val = btn.value;
    } else if (btn.pressed) {
      val = 1;
    }
  }
  if (val === 0 && typeof rawAxisIdx === 'number' && typeof pad.axes[rawAxisIdx] === 'number') {
    const normalizedAxis = (clampAxis(pad.axes[rawAxisIdx]) + 1) / 2;
    if (normalizedAxis > 0.04) val = normalizedAxis;
  }
  return roundQ(Math.max(0, Math.min(1, val)));
}

interface ControllerTesterProps {
  layout: GamepadLayout;
  onToggleLayout: () => void;
  onCloseModal?: () => void;
}

export const ControllerTester: React.FC<ControllerTesterProps> = ({
  layout,
  onToggleLayout,
}) => {
  const { tr } = useLanguage();
  const {
    gamepadConnected,
    effectiveBindings,
    pulseTestDetailed,
    setTesterModeActive,
  } = useController();

  const [inputIsolated, setInputIsolated] = useState(true);
  const [selectedPadIndex, setSelectedPadIndex] = useState<number | null>(null);
  const [availablePads, setAvailablePads] = useState<Array<{ index: number; label: string }>>([]);
  const [snapshot, setSnapshot] = useState<PadSnapshot | null>(null);
  const [testedControls, setTestedControls] = useState<Record<string, boolean>>({});
  const [rumbleNote, setRumbleNote] = useState<string | null>(null);
  const [holdExitProgress, setHoldExitProgress] = useState(0);

  const prevSnapRef = useRef<PadSnapshot | null>(null);
  const testedRef = useRef<Record<string, boolean>>({});
  const comboHoldStartRef = useRef<number | null>(null);

  useEffect(() => {
    const shouldLock = inputIsolated && gamepadConnected;
    setTesterModeActive(shouldLock);
    return () => {
      setTesterModeActive(false);
    };
  }, [gamepadConnected, inputIsolated, setTesterModeActive]);

  useEffect(() => {
    let rafId = 0;
    let disposed = false;

    const sample = (now: number) => {
      if (disposed) return;

      const rawPads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
      const connectedPads = rawPads.filter((p): p is Gamepad => Boolean(p && p.connected));

      setAvailablePads((prev) => {
        if (
          prev.length === connectedPads.length &&
          prev.every(
            (item, i) =>
              item.index === connectedPads[i].index && item.label === connectedPads[i].id,
          )
        ) {
          return prev;
        }
        return connectedPads.map((p) => ({ index: p.index, label: p.id }));
      });

      const targetPad =
        (selectedPadIndex !== null
          ? connectedPads.find((p) => p.index === selectedPadIndex)
          : undefined) ||
        connectedPads.find((p) => p.mapping === 'standard') ||
        connectedPads[0] ||
        null;

      if (!targetPad) {
        if (prevSnapRef.current !== null) {
          prevSnapRef.current = null;
          setSnapshot(null);
        }
        comboHoldStartRef.current = null;
        setHoldExitProgress(0);
        rafId = requestAnimationFrame(sample);
        return;
      }

      const profile = detectControllerProfile(targetPad.id, targetPad.mapping);
      const isRawSony =
        !profile.isStandardMapping && (profile.id === 'ds4' || profile.id === 'dualsense');

      const buttons: ButtonSample[] = targetPad.buttons.map((b, idx) => ({
        pressed: normalizeStandardButtonPress(targetPad, idx, profile),
        touched: Boolean(b?.touched),
        value: roundQ(b?.value ?? (b?.pressed ? 1 : 0)),
      }));

      const axes = targetPad.axes.map((a) => roundQ(clampAxis(a)));
      const lx = axes[0] ?? 0;
      const ly = axes[1] ?? 0;
      const rx = axes[2] ?? 0;
      const ry = isRawSony && axes.length >= 6 ? (axes[5] ?? 0) : (axes[3] ?? 0);

      const btnDown = (idx: number | null | undefined) =>
        typeof idx === 'number' && idx >= 0 ? Boolean(buttons[idx]?.pressed) : false;

      const active = emptyActiveMap();

      if (isRawSony) {
        active.west = btnDown(0);
        active.south = btnDown(1);
        active.east = btnDown(2);
        active.north = btnDown(3);
      } else {
        active.south = btnDown(effectiveBindings.confirm ?? 0);
        active.east = btnDown(effectiveBindings.back ?? 1);
        active.west = btnDown(effectiveBindings.addGame ?? 2);
        active.north = btnDown(effectiveBindings.quickFriends ?? 3);
      }

      active.lb = btnDown(effectiveBindings.lb ?? 4);
      active.rb = btnDown(effectiveBindings.rb ?? 5);

      const ltIdx = effectiveBindings.lt ?? 6;
      const rtIdx = effectiveBindings.rt ?? 7;
      const ltValue = readTriggerAnalogValue(targetPad, ltIdx, isRawSony ? 3 : undefined);
      const rtValue = readTriggerAnalogValue(targetPad, rtIdx, isRawSony ? 4 : undefined);

      active.lt = btnDown(ltIdx) || ltValue > 0.12;
      active.rt = btnDown(rtIdx) || rtValue > 0.12;

      active.select = btnDown(effectiveBindings.select ?? 8);
      active.start = btnDown(effectiveBindings.start ?? 9);
      active.l3 = btnDown(10);
      active.r3 = btnDown(11);
      active.guide = btnDown(effectiveBindings.guide ?? (isRawSony ? 12 : 16));

      active.dpadUp = btnDown(effectiveBindings.navUp ?? (isRawSony ? 14 : 12));
      active.dpadDown = btnDown(effectiveBindings.navDown ?? (isRawSony ? 16 : 13));
      active.dpadLeft = btnDown(effectiveBindings.navLeft ?? (isRawSony ? 17 : 14));
      active.dpadRight = btnDown(effectiveBindings.navRight ?? (isRawSony ? 15 : 15));

      if (isRawSony && targetPad.axes.length >= 10) {
        const hatDir = decodeRawHatDirection(targetPad.axes[9] ?? 9);
        if (hatDir === 'up') active.dpadUp = true;
        if (hatDir === 'down') active.dpadDown = true;
        if (hatDir === 'left') active.dpadLeft = true;
        if (hatDir === 'right') active.dpadRight = true;
      }

      if (inputIsolated && active.select && active.start) {
        if (comboHoldStartRef.current === null) {
          comboHoldStartRef.current = now;
        }
        const elapsed = now - comboHoldStartRef.current;
        const pct = Math.min(100, Math.round((elapsed / 850) * 100));
        setHoldExitProgress(pct);
        if (elapsed >= 850) {
          comboHoldStartRef.current = null;
          setHoldExitProgress(0);
          setInputIsolated(false);
          audioEngine.playConfirm();
        }
      } else if (comboHoldStartRef.current !== null) {
        comboHoldStartRef.current = null;
        setHoldExitProgress(0);
      }

      let newlyVerified = false;
      const nextTested = { ...testedRef.current };
      for (const key of ALL_CONTROL_KEYS) {
        if (active[key] && !nextTested[key]) {
          nextTested[key] = true;
          newlyVerified = true;
        }
      }
      if (Math.hypot(lx, ly) > 0.35 && !nextTested.leftStickMove) {
        nextTested.leftStickMove = true;
        newlyVerified = true;
      }
      if (Math.hypot(rx, ry) > 0.35 && !nextTested.rightStickMove) {
        nextTested.rightStickMove = true;
        newlyVerified = true;
      }
      if (newlyVerified) {
        testedRef.current = nextTested;
        setTestedControls(nextTested);
      }

      const nextSnap: PadSnapshot = {
        index: targetPad.index,
        id: targetPad.id,
        mapping: targetPad.mapping || 'raw',
        buttons,
        axes,
        lx,
        ly,
        rx,
        ry,
        ltValue,
        rtValue,
        active,
      };

      if (!sameSnapshot(prevSnapRef.current, nextSnap)) {
        prevSnapRef.current = nextSnap;
        setSnapshot(nextSnap);
      }

      rafId = requestAnimationFrame(sample);
    };

    rafId = requestAnimationFrame(sample);
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
    };
  }, [effectiveBindings, inputIsolated, selectedPadIndex]);

  const activeProfile = useMemo(
    () =>
      snapshot
        ? detectControllerProfile(snapshot.id, snapshot.mapping)
        : detectControllerProfile(null, 'standard'),
    [snapshot],
  );

  const verifiedCount = useMemo(
    () => ALL_CONTROL_KEYS.filter((k) => Boolean(testedControls[k])).length,
    [testedControls],
  );

  const handleResetChecks = useCallback(() => {
    audioEngine.playSelect();
    testedRef.current = {};
    setTestedControls({});
    setRumbleNote(null);
  }, []);

  const handleRumbleTest = useCallback(async () => {
    const res = await pulseTestDetailed();
    if (res.fired) {
      audioEngine.playConfirm();
      setRumbleNote(
        tr(
          `Vibration pulse sent via ${res.transport}`,
          `Impulsion de vibration envoyée via ${res.transport}`,
        ),
      );
    } else {
      audioEngine.playError();
      setRumbleNote(
        tr(
          'No rumble motor responded — press a button or check Settings vibration.',
          'Aucun moteur de vibration n’a répondu — appuyez sur un bouton ou vérifiez les vibrations dans Paramètres.',
        ),
      );
    }
  }, [pulseTestDetailed, tr]);

  const faceLabels =
    layout === 'symbols'
      ? {
          south: '✕',
          east: '○',
          west: '□',
          north: '△',
          lb: 'L1',
          rb: 'R1',
          lt: 'L2',
          rt: 'R2',
          select: 'SHARE',
          start: 'OPT',
        }
      : {
          south: 'A',
          east: 'B',
          west: 'X',
          north: 'Y',
          lb: 'LB',
          rb: 'RB',
          lt: 'LT',
          rt: 'RT',
          select: 'VIEW',
          start: 'MENU',
        };

  const faceColors =
    layout === 'symbols'
      ? {
          south: '#38bdf8',
          east: '#fb7185',
          west: '#f472b6',
          north: '#34d399',
        }
      : {
          south: '#22c55e',
          east: '#ef4444',
          west: '#3b82f6',
          north: '#eab308',
        };

  const active = snapshot?.active ?? emptyActiveMap();
  const lx = snapshot?.lx ?? 0;
  const ly = snapshot?.ly ?? 0;
  const rx = snapshot?.rx ?? 0;
  const ry = snapshot?.ry ?? 0;
  const ltVal = snapshot?.ltValue ?? 0;
  const rtVal = snapshot?.rtValue ?? 0;
  const ltPct = Math.round(ltVal * 100);
  const rtPct = Math.round(rtVal * 100);
  const anyPressed = Object.values(active).some(Boolean);

  const btnSurfaceFill = (key: LogicalControlKey) => {
    if (active[key]) return 'url(#aetherCtrlActiveFill)';
    if (testedControls[key]) return 'url(#aetherCtrlTestedFill)';
    return 'url(#aetherCtrlButtonIdle)';
  };

  const btnSurfaceStroke = (key: LogicalControlKey, accentColor?: string) => {
    if (active[key]) return accentColor || '#7dd3fc';
    if (testedControls[key]) return 'rgba(52, 211, 153, 0.78)';
    return 'rgba(255, 255, 255, 0.22)';
  };

  return (
    <div className="space-y-4">
      {/* Header Hardware Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#070A12] border border-white/10">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              snapshot
                ? 'bg-sky-500/12 border-sky-400/35 text-sky-300'
                : 'bg-white/[0.04] border-white/10 text-slate-400'
            }`}
          >
            <Gamepad2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-white truncate">
                {snapshot ? activeProfile.label : tr('Waiting for Controller', 'En attente d’une manette')}
              </span>
              {snapshot && (
                <span className="text-slate-400 font-mono tabular-nums">
                  · {snapshot.buttons.length} {tr('buttons', 'boutons')} · {snapshot.axes.length}{' '}
                  {tr('axes', 'axes')}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate mt-0.5 font-mono">
              {snapshot
                ? snapshot.id
                : tr(
                    'Connect via USB-C or Bluetooth and press any button',
                    'Branchez en USB-C ou Bluetooth et appuyez sur un bouton',
                  )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {availablePads.length > 1 && (
            <select
              value={snapshot?.index ?? ''}
              onChange={(e) => setSelectedPadIndex(Number(e.target.value))}
              aria-label={tr('Select controller slot', 'Sélectionner l’emplacement de la manette')}
              className="h-8 px-2.5 rounded-lg bg-white/[0.06] border border-white/15 text-[11px] text-white focus:outline-none"
            >
              {availablePads.map((p) => (
                <option key={p.index} value={p.index} className="bg-[#0B0F18]">
                  {tr('Slot', 'Port')} {p.index + 1}: {p.label.slice(0, 26)}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => {
              audioEngine.playConfirm();
              onToggleLayout();
            }}
            className="h-8 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-[11px] font-medium text-white transition-colors whitespace-nowrap"
          >
            {layout === 'symbols'
              ? tr('Layout: PlayStation', 'Disposition : PlayStation')
              : tr('Layout: Xbox', 'Disposition : Xbox')}
          </button>

          <button
            type="button"
            onClick={() => void handleRumbleTest()}
            disabled={!snapshot}
            className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-40 border border-white/15 text-[11px] font-medium text-white transition-colors whitespace-nowrap"
          >
            <Vibrate className="w-3.5 h-3.5 text-sky-300" />
            <span>{tr('Test Rumble', 'Tester vibration')}</span>
          </button>

          <button
            type="button"
            onClick={handleResetChecks}
            className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-[11px] font-medium text-white transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{tr('Reset', 'Réinitialiser')}</span>
          </button>
        </div>
      </div>

      {/* Input Isolation Status Row */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs ${
          inputIsolated && snapshot
            ? 'bg-sky-500/[0.08] border-sky-400/30 text-sky-100'
            : 'bg-white/[0.025] border-white/10 text-slate-300'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {inputIsolated && snapshot ? (
            <Lock className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          ) : (
            <LockOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
          <span className="truncate">
            {inputIsolated && snapshot
              ? tr(
                  'Safe Input Isolation ON — test any button freely without closing or switching menus.',
                  'Isolation sécurisée ACTIVÉE — testez chaque bouton librement sans fermer ni changer de menu.',
                )
              : tr(
                  'Safe Input Isolation paused — normal launcher shortcuts are active.',
                  'Isolation sécurisée en pause — les raccourcis habituels sont actifs.',
                )}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {holdExitProgress > 0 && (
            <span className="text-[11px] font-mono text-sky-200 tabular-nums">
              {tr(`Unlocking ${holdExitProgress}%`, `Déverrouillage ${holdExitProgress}%`)}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              audioEngine.playSelect();
              setInputIsolated((v) => !v);
            }}
            className="px-2.5 py-1 rounded-lg bg-black/45 hover:bg-black/65 border border-white/15 text-[11px] font-medium text-white transition-colors whitespace-nowrap"
          >
            {inputIsolated
              ? tr('Pause Lock (or hold Select+Start)', 'Suspendre (ou maintenir Select+Start)')
              : tr('Enable Safe Lock', 'Activer le verrouillage')}
          </button>
        </div>
      </div>

      {rumbleNote && (
        <p className="px-4 py-2 rounded-xl bg-sky-500/10 border border-sky-400/30 text-[11px] text-sky-200">
          {rumbleNote}
        </p>
      )}

      {/* Main Precision Controller Stage + Analog Scopes */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] gap-4 items-stretch">
        {/* Hardware Chassis Diagram */}
        <div className="relative p-4 rounded-xl bg-gradient-to-b from-[#090E1A] to-[#05070D] border border-white/10 flex flex-col justify-between gap-3 overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-10 top-6 h-44 rounded-full blur-3xl opacity-35 transition-opacity duration-200"
            style={{
              background: anyPressed
                ? 'radial-gradient(circle, rgba(56,189,248,0.45), transparent 70%)'
                : 'radial-gradient(circle, rgba(148,163,184,0.16), transparent 70%)',
            }}
          />

          {/* Analog Trigger Gauges */}
          <div className="relative z-10 grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] tabular-nums">
                <span
                  className={`font-medium ${
                    active.lt
                      ? 'text-sky-300'
                      : testedControls.lt
                        ? 'text-emerald-300'
                        : 'text-slate-300'
                  }`}
                >
                  {faceLabels.lt} {tr('Left Trigger', 'Gâchette gauche')}
                </span>
                <span className="font-mono text-slate-400">{ltPct}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full transition-[width] duration-75"
                  style={{
                    width: `${ltPct}%`,
                    background: 'linear-gradient(90deg, #0284c7, #38bdf8)',
                  }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] tabular-nums">
                <span
                  className={`font-medium ${
                    active.rt
                      ? 'text-sky-300'
                      : testedControls.rt
                        ? 'text-emerald-300'
                        : 'text-slate-300'
                  }`}
                >
                  {faceLabels.rt} {tr('Right Trigger', 'Gâchette droite')}
                </span>
                <span className="font-mono text-slate-400">{rtPct}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full transition-[width] duration-75"
                  style={{
                    width: `${rtPct}%`,
                    background: 'linear-gradient(90deg, #0284c7, #38bdf8)',
                  }}
                />
              </div>
            </div>
          </div>

          {/* Sculpted Multi-Layer Controller Hardware SVG */}
          <svg
            viewBox="0 0 600 360"
            className="relative z-10 w-full max-w-[540px] mx-auto select-none"
            role="img"
            aria-label={tr(
              'Precision controller telemetry diagram',
              'Schéma télémétrique de la manette',
            )}
          >
            <defs>
              <linearGradient id="aetherCtrlBody" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#263147" />
                <stop offset="32%" stopColor="#161D2C" />
                <stop offset="100%" stopColor="#0C101B" />
              </linearGradient>

              <linearGradient id="aetherCtrlGrip" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#121826" />
                <stop offset="55%" stopColor="#0D121D" />
                <stop offset="100%" stopColor="#080B12" />
              </linearGradient>

              <linearGradient id="aetherCtrlBridge" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#101624" />
                <stop offset="100%" stopColor="#090D16" />
              </linearGradient>

              <linearGradient id="aetherCtrlButtonIdle" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#222B3F" />
                <stop offset="100%" stopColor="#111622" />
              </linearGradient>

              <linearGradient id="aetherCtrlActiveFill" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#38bdf8" />
                <stop offset="100%" stopColor="#0284c7" />
              </linearGradient>

              <linearGradient id="aetherCtrlTestedFill" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="rgba(16, 185, 129, 0.34)" />
                <stop offset="100%" stopColor="rgba(5, 150, 105, 0.16)" />
              </linearGradient>

              <radialGradient id="aetherCtrlStickWell" cx="50%" cy="45%" r="55%">
                <stop offset="0%" stopColor="#05070C" />
                <stop offset="78%" stopColor="#0A0F1A" />
                <stop offset="100%" stopColor="#1B2438" />
              </radialGradient>

              <radialGradient id="aetherCtrlStickCap" cx="38%" cy="32%" r="65%">
                <stop offset="0%" stopColor="#323F5C" />
                <stop offset="60%" stopColor="#192133" />
                <stop offset="100%" stopColor="#0D121D" />
              </radialGradient>

              <filter id="aetherChassisShadow" x="-15%" y="-15%" width="130%" height="135%">
                <feDropShadow dx="0" dy="14" stdDeviation="12" floodColor="#000000" floodOpacity="0.65" />
              </filter>

              <filter id="aetherActiveGlow" x="-35%" y="-35%" width="170%" height="170%">
                <feDropShadow dx="0" dy="0" stdDeviation="4.5" floodColor="#38bdf8" floodOpacity="0.8" />
              </filter>
            </defs>

            {/* Left & Right Curved Shoulder Triggers (L2/LT & R2/RT) */}
            <path
              d="M 88 52 C 92 26, 110 18, 138 18 C 166 18, 182 26, 186 52 Z"
              fill={btnSurfaceFill('lt')}
              stroke={btnSurfaceStroke('lt')}
              strokeWidth="1.4"
              filter={active.lt ? 'url(#aetherActiveGlow)' : undefined}
            />
            {ltVal > 0.03 && !active.lt && (
              <path
                d="M 92 50 C 96 30, 111 22, 138 22 C 165 22, 179 30, 182 50 Z"
                fill="rgba(56, 189, 248, 0.55)"
                opacity={ltVal}
              />
            )}
            <text x="137" y="40" textAnchor="middle" fill="#f8fafc" fontSize="11" fontWeight="700" letterSpacing="0.06em">
              {faceLabels.lt}
            </text>

            <path
              d="M 414 52 C 418 26, 434 18, 462 18 C 490 18, 508 26, 512 52 Z"
              fill={btnSurfaceFill('rt')}
              stroke={btnSurfaceStroke('rt')}
              strokeWidth="1.4"
              filter={active.rt ? 'url(#aetherActiveGlow)' : undefined}
            />
            {rtVal > 0.03 && !active.rt && (
              <path
                d="M 418 50 C 421 30, 435 22, 462 22 C 489 22, 504 30, 508 50 Z"
                fill="rgba(56, 189, 248, 0.55)"
                opacity={rtVal}
              />
            )}
            <text x="463" y="40" textAnchor="middle" fill="#f8fafc" fontSize="11" fontWeight="700" letterSpacing="0.06em">
              {faceLabels.rt}
            </text>

            {/* Contoured Wrap-Around Bumpers (L1/LB & R1/RB) */}
            <path
              d="M 74 86 C 78 58, 106 49, 146 49 C 176 49, 198 56, 206 72 L 194 84 L 74 86 Z"
              fill={btnSurfaceFill('lb')}
              stroke={btnSurfaceStroke('lb')}
              strokeWidth="1.5"
              filter={active.lb ? 'url(#aetherActiveGlow)' : undefined}
            />
            <text x="138" y="70" textAnchor="middle" fill="#f8fafc" fontSize="11" fontWeight="700" letterSpacing="0.05em">
              {faceLabels.lb}
            </text>

            <path
              d="M 526 86 C 522 58, 494 49, 454 49 C 424 49, 402 56, 394 72 L 406 84 L 526 86 Z"
              fill={btnSurfaceFill('rb')}
              stroke={btnSurfaceStroke('rb')}
              strokeWidth="1.5"
              filter={active.rb ? 'url(#aetherActiveGlow)' : undefined}
            />
            <text x="462" y="70" textAnchor="middle" fill="#f8fafc" fontSize="11" fontWeight="700" letterSpacing="0.05em">
              {faceLabels.rb}
            </text>

            {/* Sculpted Main Controller Unibody Silhouette */}
            <path
              d="M 118 74 L 210 74 C 232 74, 242 82, 260 82 L 340 82 C 358 82, 368 74, 390 74 L 482 74 C 526 74, 554 114, 566 174 L 580 258 C 586 300, 562 332, 524 330 C 492 328, 472 292, 444 252 C 426 226, 404 222, 376 222 L 224 222 C 196 222, 174 226, 156 252 C 128 292, 108 328, 76 330 C 38 332, 14 300, 20 258 L 34 174 C 46 114, 74 74, 118 74 Z"
              fill="url(#aetherCtrlBody)"
              stroke="rgba(255,255,255,0.2)"
              strokeWidth="1.8"
              filter="url(#aetherChassisShadow)"
            />

            {/* Top Specular Bevel Edge */}
            <path
              d="M 118 76 L 208 76 C 232 76, 242 84, 260 84 L 340 84 C 358 84, 368 76, 392 76 L 482 76"
              fill="none"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1.2"
              strokeLinecap="round"
            />

            {/* Textured Left & Right Ergonomic Palm Grip Panels */}
            <path
              d="M 52 192 C 38 228, 30 264, 32 288 C 36 314, 56 324, 76 323 C 100 322, 118 292, 140 256 C 126 226, 98 202, 52 192 Z"
              fill="url(#aetherCtrlGrip)"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1.1"
            />
            <path
              d="M 548 192 C 562 228, 570 264, 568 288 C 564 314, 544 324, 524 323 C 500 322, 482 292, 460 256 C 474 226, 502 202, 548 192 Z"
              fill="url(#aetherCtrlGrip)"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1.1"
            />

            {/* Center Recessed Bridge / Touchpad Well */}
            <path
              d="M 226 84 L 374 84 L 364 152 C 362 162, 354 168, 344 168 L 256 168 C 246 168, 238 162, 236 152 Z"
              fill="url(#aetherCtrlBridge)"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1.2"
            />

            {/* Dynamic Console Light Bar along Touchpad Rim */}
            <path
              d="M 232 88 L 368 88"
              stroke={anyPressed ? '#38bdf8' : 'rgba(148, 163, 184, 0.38)'}
              strokeWidth={anyPressed ? '3.2' : '2'}
              strokeLinecap="round"
              filter={anyPressed ? 'url(#aetherActiveGlow)' : undefined}
            />

            {/* Center Hardware Cluster: View/Share, Home Jewel, Menu/Options */}
            <g>
              <rect
                x="198"
                y="108"
                width="20"
                height="32"
                rx="10"
                transform="rotate(-12 208 124)"
                fill={btnSurfaceFill('select')}
                stroke={btnSurfaceStroke('select')}
                strokeWidth="1.3"
                filter={active.select ? 'url(#aetherActiveGlow)' : undefined}
              />
              <text x="208" y="156" textAnchor="middle" fill="#94a3b8" fontSize="8" fontWeight="600" letterSpacing="0.08em">
                {faceLabels.select}
              </text>

              <rect
                x="382"
                y="108"
                width="20"
                height="32"
                rx="10"
                transform="rotate(12 392 124)"
                fill={btnSurfaceFill('start')}
                stroke={btnSurfaceStroke('start')}
                strokeWidth="1.3"
                filter={active.start ? 'url(#aetherActiveGlow)' : undefined}
              />
              <text x="392" y="156" textAnchor="middle" fill="#94a3b8" fontSize="8" fontWeight="600" letterSpacing="0.08em">
                {faceLabels.start}
              </text>

              {/* Center Home / Guide Jewel */}
              <circle
                cx="300"
                cy="188"
                r="20"
                fill="rgba(5, 8, 14, 0.88)"
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="1.2"
              />
              <circle
                cx="300"
                cy="188"
                r="15.5"
                fill={btnSurfaceFill('guide')}
                stroke={btnSurfaceStroke('guide', '#7dd3fc')}
                strokeWidth="1.5"
                filter={active.guide ? 'url(#aetherActiveGlow)' : undefined}
              />
              {/* Aether Diamond Crest Inside Guide Button */}
              <polygon
                points="300,179 307,188 300,197 293,188"
                fill="none"
                stroke={active.guide ? '#ffffff' : 'rgba(226, 232, 240, 0.78)'}
                strokeWidth="1.5"
              />
            </g>

            {/* Recessed Circular Well + Sculpted 4-Way D-Pad */}
            <circle
              cx="132"
              cy="144"
              r="46"
              fill="#0A0E18"
              stroke="rgba(255,255,255,0.1)"
              strokeWidth="1.2"
            />
            <circle
              cx="132"
              cy="144"
              r="38"
              fill="rgba(255,255,255,0.025)"
              stroke="rgba(255,255,255,0.06)"
              strokeWidth="1"
            />

            {/* D-Pad Up */}
            <path
              d="M 119 104 C 119 100, 122 97, 126 97 L 138 97 C 142 97, 145 100, 145 104 L 145 130 L 132 140 L 119 130 Z"
              fill={btnSurfaceFill('dpadUp')}
              stroke={btnSurfaceStroke('dpadUp')}
              strokeWidth="1.4"
              filter={active.dpadUp ? 'url(#aetherActiveGlow)' : undefined}
            />
            <polygon points="132,107 137,117 127,117" fill="#e2e8f0" opacity={active.dpadUp ? 1 : 0.68} />

            {/* D-Pad Down */}
            <path
              d="M 119 158 L 132 148 L 145 158 L 145 184 C 145 188, 142 191, 138 191 L 126 191 C 122 191, 119 188, 119 184 Z"
              fill={btnSurfaceFill('dpadDown')}
              stroke={btnSurfaceStroke('dpadDown')}
              strokeWidth="1.4"
              filter={active.dpadDown ? 'url(#aetherActiveGlow)' : undefined}
            />
            <polygon points="132,181 137,171 127,171" fill="#e2e8f0" opacity={active.dpadDown ? 1 : 0.68} />

            {/* D-Pad Left */}
            <path
              d="M 92 131 L 118 131 L 128 144 L 118 157 L 92 157 C 88 157, 85 154, 85 150 L 85 138 C 85 134, 88 131, 92 131 Z"
              fill={btnSurfaceFill('dpadLeft')}
              stroke={btnSurfaceStroke('dpadLeft')}
              strokeWidth="1.4"
              filter={active.dpadLeft ? 'url(#aetherActiveGlow)' : undefined}
            />
            <polygon points="95,144 105,139 105,149" fill="#e2e8f0" opacity={active.dpadLeft ? 1 : 0.68} />

            {/* D-Pad Right */}
            <path
              d="M 146 131 L 172 131 C 176 131, 179 134, 179 138 L 179 150 C 179 154, 176 157, 172 157 L 146 157 L 136 144 Z"
              fill={btnSurfaceFill('dpadRight')}
              stroke={btnSurfaceStroke('dpadRight')}
              strokeWidth="1.4"
              filter={active.dpadRight ? 'url(#aetherActiveGlow)' : undefined}
            />
            <polygon points="169,144 159,139 159,149" fill="#e2e8f0" opacity={active.dpadRight ? 1 : 0.68} />

            <circle cx="132" cy="144" r="7" fill="#0B101B" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />

            {/* Face Button Recessed Island + Glass-Dome Buttons */}
            <circle
              cx="468"
              cy="144"
              r="54"
              fill="rgba(7, 10, 18, 0.72)"
              stroke="rgba(255,255,255,0.09)"
              strokeWidth="1.2"
            />

            {(
              [
                { key: 'north' as const, cx: 468, cy: 108, label: faceLabels.north, accent: faceColors.north },
                { key: 'east' as const, cx: 504, cy: 144, label: faceLabels.east, accent: faceColors.east },
                { key: 'south' as const, cx: 468, cy: 180, label: faceLabels.south, accent: faceColors.south },
                { key: 'west' as const, cx: 432, cy: 144, label: faceLabels.west, accent: faceColors.west },
              ]
            ).map((btn) => {
              const isDown = active[btn.key];
              const isVerified = Boolean(testedControls[btn.key]);
              return (
                <g key={btn.key}>
                  {/* Socket Ring */}
                  <circle cx={btn.cx} cy={btn.cy} r="20.5" fill="#06080E" />
                  {/* Button Dome */}
                  <circle
                    cx={btn.cx}
                    cy={btn.cy}
                    r="17.5"
                    fill={
                      isDown
                        ? btn.accent
                        : isVerified
                          ? 'url(#aetherCtrlTestedFill)'
                          : 'url(#aetherCtrlButtonIdle)'
                    }
                    stroke={
                      isDown
                        ? '#ffffff'
                        : isVerified
                          ? 'rgba(52, 211, 153, 0.78)'
                          : `${btn.accent}88`
                    }
                    strokeWidth={isDown ? '2' : '1.4'}
                    filter={isDown ? 'url(#aetherActiveGlow)' : undefined}
                  />
                  {/* Specular Glass Highlight Crescent */}
                  <path
                    d={`M ${btn.cx - 10} ${btn.cy - 8} A 13 13 0 0 1 ${btn.cx + 10} ${btn.cy - 8}`}
                    fill="none"
                    stroke="rgba(255,255,255,0.28)"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                  <text
                    x={btn.cx}
                    y={btn.cy + 5}
                    textAnchor="middle"
                    fill={isDown ? '#06080D' : '#f8fafc'}
                    fontSize={layout === 'symbols' ? '14' : '13'}
                    fontWeight="800"
                  >
                    {btn.label}
                  </text>
                </g>
              );
            })}

            {/* Left Concave Thumbstick (L3) */}
            <g>
              <circle
                cx="222"
                cy="214"
                r="38"
                fill="url(#aetherCtrlStickWell)"
                stroke={btnSurfaceStroke('l3', '#38bdf8')}
                strokeWidth={active.l3 ? '2.4' : '1.4'}
                filter={active.l3 ? 'url(#aetherActiveGlow)' : undefined}
              />
              <circle cx="222" cy="214" r="30" fill="none" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 4" />
              <g transform={`translate(${(lx * 15).toFixed(2)}, ${(ly * 15).toFixed(2)})`}>
                <circle
                  cx="222"
                  cy="214"
                  r="22"
                  fill={active.l3 ? 'url(#aetherCtrlActiveFill)' : 'url(#aetherCtrlStickCap)'}
                  stroke={active.l3 ? '#ffffff' : 'rgba(255,255,255,0.34)'}
                  strokeWidth="1.5"
                />
                <circle
                  cx="222"
                  cy="214"
                  r="14.5"
                  fill="none"
                  stroke="rgba(255,255,255,0.16)"
                  strokeWidth="1"
                />
                <text x="222" y="218" textAnchor="middle" fill="#f8fafc" fontSize="9.5" fontWeight="700" letterSpacing="0.06em">
                  L3
                </text>
              </g>
            </g>

            {/* Right Concave Thumbstick (R3) */}
            <g>
              <circle
                cx="378"
                cy="214"
                r="38"
                fill="url(#aetherCtrlStickWell)"
                stroke={btnSurfaceStroke('r3', '#38bdf8')}
                strokeWidth={active.r3 ? '2.4' : '1.4'}
                filter={active.r3 ? 'url(#aetherActiveGlow)' : undefined}
              />
              <circle cx="378" cy="214" r="30" fill="none" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 4" />
              <g transform={`translate(${(rx * 15).toFixed(2)}, ${(ry * 15).toFixed(2)})`}>
                <circle
                  cx="378"
                  cy="214"
                  r="22"
                  fill={active.r3 ? 'url(#aetherCtrlActiveFill)' : 'url(#aetherCtrlStickCap)'}
                  stroke={active.r3 ? '#ffffff' : 'rgba(255,255,255,0.34)'}
                  strokeWidth="1.5"
                />
                <circle
                  cx="378"
                  cy="214"
                  r="14.5"
                  fill="none"
                  stroke="rgba(255,255,255,0.16)"
                  strokeWidth="1"
                />
                <text x="378" y="218" textAnchor="middle" fill="#f8fafc" fontSize="9.5" fontWeight="700" letterSpacing="0.06em">
                  R3
                </text>
              </g>
            </g>
          </svg>

          {/* Compact Footer Verification Summary */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-white/10 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5 text-slate-200 tabular-nums">
              <CheckCircle2
                className={`w-3.5 h-3.5 ${
                  verifiedCount === ALL_CONTROL_KEYS.length ? 'text-emerald-400' : 'text-sky-400'
                }`}
              />
              <span>
                {verifiedCount} / {ALL_CONTROL_KEYS.length}{' '}
                {tr('controls verified', 'commandes vérifiées')}
              </span>
            </span>
            <span className="tabular-nums">
              {tr('Blue = Active Press · Emerald = Tested', 'Bleu = Appui actif · Émeraude = Testé')}
            </span>
          </div>
        </div>

        {/* Right Side: Precision Analog Drift Scopes + Control Matrix */}
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            {[
              {
                key: 'left',
                title: tr('Left Stick', 'Stick gauche'),
                x: lx,
                y: ly,
                click: active.l3,
                moved: testedControls.leftStickMove,
              },
              {
                key: 'right',
                title: tr('Right Stick', 'Stick droit'),
                x: rx,
                y: ry,
                click: active.r3,
                moved: testedControls.rightStickMove,
              },
            ].map((stick) => {
              const mag = Math.min(1, Math.hypot(stick.x, stick.y));
              const cx = 60 + stick.x * 46;
              const cy = 60 + stick.y * 46;
              return (
                <div
                  key={stick.title}
                  className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 flex flex-col items-center gap-2.5"
                >
                  <div className="w-full flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-white">{stick.title}</span>
                    <span
                      className={`font-mono tabular-nums ${
                        stick.click
                          ? 'text-sky-300'
                          : stick.moved
                            ? 'text-emerald-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {Math.round(mag * 100)}%
                    </span>
                  </div>

                  <svg viewBox="0 0 120 120" className="w-28 h-28 select-none">
                    <circle
                      cx="60"
                      cy="60"
                      r="52"
                      fill="#04060B"
                      stroke="rgba(255,255,255,0.14)"
                      strokeWidth="1.2"
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="30"
                      fill="none"
                      stroke="rgba(255,255,255,0.08)"
                      strokeDasharray="3 3"
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="8"
                      fill="none"
                      stroke="rgba(56,189,248,0.22)"
                    />
                    <line x1="8" y1="60" x2="112" y2="60" stroke="rgba(255,255,255,0.08)" />
                    <line x1="60" y1="8" x2="60" y2="112" stroke="rgba(255,255,255,0.08)" />
                    <line
                      x1="60"
                      y1="60"
                      x2={cx}
                      y2={cy}
                      stroke={stick.click ? '#38bdf8' : 'rgba(56,189,248,0.5)'}
                      strokeWidth="1.6"
                    />
                    <circle
                      cx={cx}
                      cy={cy}
                      r="5.5"
                      fill={stick.click ? '#38bdf8' : mag > 0.08 ? '#34d399' : '#e2e8f0'}
                      stroke="#ffffff"
                      strokeWidth="1.2"
                    />
                  </svg>

                  <div className="w-full grid grid-cols-2 gap-1.5 text-[10px] font-mono text-slate-300 tabular-nums text-center">
                    <span className="py-1 rounded-md bg-white/[0.03] border border-white/10">
                      X {stick.x >= 0 ? `+${stick.x.toFixed(2)}` : stick.x.toFixed(2)}
                    </span>
                    <span className="py-1 rounded-md bg-white/[0.03] border border-white/10">
                      Y {stick.y >= 0 ? `+${stick.y.toFixed(2)}` : stick.y.toFixed(2)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Structured Button Matrix */}
          <div className="flex-1 p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-white">
                {tr('Input Checklist', 'Liste de vérification')}
              </span>
              <span className="font-mono text-slate-400 tabular-nums">
                {verifiedCount}/{ALL_CONTROL_KEYS.length}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {LOGICAL_CONTROL_LABELS.map((item) => {
                const isPressed = active[item.key];
                const isVerified = Boolean(testedControls[item.key]);
                const symbolLabel =
                  item.key === 'south'
                    ? tr('✕ Cross', '✕ Croix')
                    : item.key === 'east'
                      ? tr('○ Circle', '○ Cercle')
                      : item.key === 'west'
                        ? tr('□ Square', '□ Carré')
                        : item.symbols;
                return (
                  <div
                    key={item.key}
                    className={`px-2 py-1.5 rounded-lg border text-[10px] font-medium truncate transition-colors ${
                      isPressed
                        ? 'bg-sky-500/25 border-sky-400 text-sky-100'
                        : isVerified
                          ? 'bg-emerald-500/14 border-emerald-400/45 text-emerald-200'
                          : 'bg-white/[0.025] border-white/10 text-slate-400'
                    }`}
                  >
                    {layout === 'symbols' ? symbolLabel : item.xbox}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Hardware Channel Inspector */}
      {snapshot && (
        <div className="p-3.5 rounded-xl bg-[#070A12] border border-white/10 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-200">
              {tr('Raw Hardware Channels', 'Canaux matériels bruts')}
            </span>
            <span className="font-mono text-slate-400 tabular-nums">
              {snapshot.buttons.filter((b) => b.pressed).length}{' '}
              {tr('active now', 'actifs')}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5">
            {snapshot.buttons.map((btn, idx) => (
              <div
                key={idx}
                className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono tabular-nums truncate transition-colors ${
                  btn.pressed
                    ? 'bg-sky-500/25 border-sky-400 text-sky-100'
                    : 'bg-white/[0.025] border-white/10 text-slate-400'
                }`}
              >
                B{idx} · {getPhysicalButtonLabel(idx, activeProfile)}
                {btn.value > 0 && btn.value < 1 ? ` (${Math.round(btn.value * 100)}%)` : ''}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
