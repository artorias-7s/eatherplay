import { useCallback, useRef } from 'react';

type ExtendedGamepad = Gamepad & {
  vibrationActuator?: {
    playEffect?: (
      type: string,
      params: {
        startDelay: number;
        duration: number;
        weakMagnitude: number;
        strongMagnitude: number;
      },
    ) => Promise<string>;
  };
  hapticActuators?: {
    pulse?: (value: number, duration: number) => Promise<boolean>;
  }[];
};

export function useGamepadHaptics(enabled = true) {
  const enabledRef = useRef(enabled);
  const activePadIndexRef = useRef<number | null>(null);
  enabledRef.current = enabled;

  const triggerRumble = useCallback(
    (durationMs: number, weakMagnitude: number, strongMagnitude: number): boolean => {
      if (!enabledRef.current || typeof navigator === 'undefined') return false;
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];

      // Discover which live slot is connected (preferring last active slot)
      let targetIdx = activePadIndexRef.current;
      if (targetIdx === null || !pads[targetIdx]?.connected) {
        targetIdx = null;
        for (let i = 0; i < pads.length; i++) {
          if (pads[i]?.connected) {
            targetIdx = i;
            activePadIndexRef.current = i;
            break;
          }
        }
      }
      if (targetIdx === null) return false;

      // Always poll a fresh navigator.getGamepads()[index] reference on every trigger
      const gp = navigator.getGamepads()[targetIdx] as ExtendedGamepad | null;
      if (!gp || !gp.connected) return false;

      if (gp.vibrationActuator?.playEffect) {
        gp.vibrationActuator
          .playEffect('dual-rumble', {
            startDelay: 0,
            duration: durationMs,
            weakMagnitude,
            strongMagnitude,
          })
          .catch(() => {});
        return true;
      }

      const fallbackActuator = gp.hapticActuators?.[0];
      if (fallbackActuator?.pulse) {
        const strength = Math.max(weakMagnitude, strongMagnitude);
        fallbackActuator.pulse(strength, durationMs).catch(() => {});
        return true;
      }

      return false;
    },
    [],
  );

  const pulseNav = useCallback(() => {
    triggerRumble(40, 0.18, 0.08);
  }, [triggerRumble]);

  const pulseConfirm = useCallback(() => {
    triggerRumble(120, 0.45, 0.35);
  }, [triggerRumble]);

  const pulseTest = useCallback((): boolean => {
    return triggerRumble(240, 0.78, 0.85);
  }, [triggerRumble]);

  return { pulseNav, pulseConfirm, pulseTest, triggerRumble };
}
