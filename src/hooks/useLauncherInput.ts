import { useEffect, useRef } from 'react';
import { useController } from '../context/ControllerContext';

interface UseLauncherInputOptions {
  disabled?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onLaunch: () => void;
  onResetInspect?: () => void;
  onCloseTopModal: () => void;
  onToggleOverlay: () => void;
}

export function useLauncherInput({
  disabled = false,
  onPrev,
  onNext,
  onLaunch,
  onResetInspect,
  onCloseTopModal,
  onToggleOverlay,
}: UseLauncherInputOptions) {
  const { gamepadConnected, gamepadName } = useController();

  const callbacksRef = useRef({
    disabled,
    onPrev,
    onNext,
    onLaunch,
    onResetInspect,
    onCloseTopModal,
    onToggleOverlay,
  });

  callbacksRef.current = {
    disabled,
    onPrev,
    onNext,
    onLaunch,
    onResetInspect,
    onCloseTopModal,
    onToggleOverlay,
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const cb = callbacksRef.current;
      const target = e.target as HTMLElement | null;
      const isFormField =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (e.shiftKey && e.key === 'Tab') {
        e.preventDefault();
        cb.onToggleOverlay();
        return;
      }

      if (e.key === 'Escape' && cb.disabled) {
        cb.onCloseTopModal();
        return;
      }

      if (isFormField || cb.disabled) return;

      switch (e.key) {
        case 'ArrowLeft':
        case 'a':
        case 'A':
          e.preventDefault();
          cb.onPrev();
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          e.preventDefault();
          cb.onNext();
          break;
        case 'Enter':
          e.preventDefault();
          cb.onLaunch();
          break;
        case 'r':
        case 'R':
          if (cb.onResetInspect) {
            e.preventDefault();
            cb.onResetInspect();
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return { gamepadConnected, gamepadName };
}
