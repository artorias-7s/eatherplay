import { useCallback, useEffect } from 'react';
import { hapticsEngine } from '../utils/hapticsEngine';

export function useGamepadHaptics(enabled = true) {
  useEffect(() => {
    hapticsEngine.setEnabled(enabled);
  }, [enabled]);

  const triggerRumble = useCallback(
    (durationMs: number, weakMagnitude: number, strongMagnitude: number): boolean => {
      return hapticsEngine.triggerRumble(durationMs, weakMagnitude, strongMagnitude);
    },
    [],
  );

  const pulseNav = useCallback(() => {
    hapticsEngine.pulseNav();
  }, []);

  const pulseConfirm = useCallback(() => {
    hapticsEngine.pulseConfirm();
  }, []);

  const pulseNotification = useCallback(() => {
    hapticsEngine.pulseNotification();
  }, []);

  const pulseTest = useCallback((): boolean => {
    return hapticsEngine.pulseTest();
  }, []);

  const pulseTestDetailed = useCallback(() => {
    return hapticsEngine.pulseTestDetailed();
  }, []);

  const pairBluetoothController = useCallback(() => {
    return hapticsEngine.pairBluetoothController();
  }, []);

  return {
    pulseNav,
    pulseConfirm,
    pulseNotification,
    pulseTest,
    pulseTestDetailed,
    pairBluetoothController,
    triggerRumble,
  };
}
