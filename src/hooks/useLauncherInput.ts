import { useEffect, useRef } from 'react';
import { useController } from '../context/ControllerContext';

interface UseLauncherInputOptions {
  disabled?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onLaunch: () => void;
  onPrevCategory: () => void;
  onNextCategory: () => void;
  onResetInspect: () => void;
  onCloseTopModal: () => void;
}

export function useLauncherInput({
  disabled = false,
  onPrev,
  onNext,
  onLaunch,
  onPrevCategory,
  onNextCategory,
  onResetInspect,
  onCloseTopModal,
}: UseLauncherInputOptions) {
  const { gamepadConnected, gamepadName } = useController();

  const callbacksRef = useRef({
    disabled,
    onPrev,
    onNext,
    onLaunch,
    onPrevCategory,
    onNextCategory,
    onResetInspect,
    onCloseTopModal,
  });

  callbacksRef.current = {
    disabled,
    onPrev,
    onNext,
    onLaunch,
    onPrevCategory,
    onNextCategory,
    onResetInspect,
    onCloseTopModal,
  };

  // Keyboard bindings (controller polling is handled globally by ControllerProvider)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const cb = callbacksRef.current;
      const target = e.target as HTMLElement | null;
      const isFormField =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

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
        case 'q':
        case 'Q':
          e.preventDefault();
          cb.onPrevCategory();
          break;
        case 'e':
        case 'E':
          e.preventDefault();
          cb.onNextCategory();
          break;
        case 'r':
        case 'R':
          e.preventDefault();
          cb.onResetInspect();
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
