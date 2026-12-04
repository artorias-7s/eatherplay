import React, { useEffect, useState } from 'react';
import { Check, Delete, Space, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { ControllerGlyph, GamepadLayout } from './ControllerGlyph';

interface ControllerKeyboardModalProps {
  isOpen: boolean;
  label: string;
  initialValue: string;
  isPassword?: boolean;
  maxLength?: number;
  layout: GamepadLayout;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

const ROWS_LOWER = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '-'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', '_', '.', '#'],
];

const ROWS_UPPER = [
  ['!', '@', '#', '$', '%', '^', '&', '*', '(', ')'],
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ':'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M', '/', '\\', '@'],
];

export const ControllerKeyboardModal: React.FC<ControllerKeyboardModalProps> = ({
  isOpen,
  label,
  initialValue,
  isPassword = false,
  maxLength,
  layout,
  onConfirm,
  onCancel,
}) => {
  const { t, tr } = useLanguage();
  const [value, setValue] = useState(initialValue);
  const [shifted, setShifted] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setValue(initialValue);
      setShifted(false);
    }
  }, [isOpen, initialValue]);

  useEffect(() => {
    if (!isOpen) return;
    const onAction = (e: Event) => {
      const detail = (e as CustomEvent<{ action: string }>).detail;
      if (!detail) return;
      if (detail.action === 'vk-backspace') {
        setValue((prev) => prev.slice(0, -1));
      } else if (detail.action === 'vk-space') {
        setValue((prev) =>
          maxLength && prev.length >= maxLength ? prev : `${prev} `,
        );
      } else if (detail.action === 'vk-shift') {
        setShifted((prev) => !prev);
      } else if (detail.action === 'vk-confirm') {
        onConfirm(value);
      }
    };
    window.addEventListener('aetherplay-vk-action', onAction);
    return () => window.removeEventListener('aetherplay-vk-action', onAction);
  }, [isOpen, maxLength, onConfirm, value]);

  if (!isOpen) return null;

  const rows = shifted ? ROWS_UPPER : ROWS_LOWER;

  const appendChar = (char: string) => {
    setValue((prev) => {
      if (maxLength && prev.length >= maxLength) return prev;
      return prev + char;
    });
  };

  const displayPreview = isPassword
    ? '•'.repeat(value.length)
    : value;

  return (
    <div
      data-controller-scope="vk"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="controller-vk-title"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-[#0B0F18] border border-white/15 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <h2
              id="controller-vk-title"
              className="font-display text-base font-semibold text-white"
            >
              {label || tr('Text Input', 'Saisie de texte')}
            </h2>
            <button
              type="button"
              onClick={onCancel}
              aria-label={tr('Close virtual keyboard', 'Fermer le clavier virtuel')}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#06080D] border border-white/15 min-h-[48px]">
            <span className="font-mono text-base text-white break-all">
              {displayPreview || (
                <span className="text-slate-500">
                  {tr(
                    'Use controller or click keys to type...',
                    'Utilisez la manette ou cliquez sur les touches pour écrire...',
                  )}
                </span>
              )}
              <span className="inline-block w-0.5 h-4 bg-blue-400 align-middle ml-1" />
            </span>
            {maxLength && (
              <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                {value.length}/{maxLength}
              </span>
            )}
          </div>
        </div>

        <div className="p-5 space-y-2">
          {rows.map((row, rIdx) => (
            <div key={rIdx} className="grid grid-cols-10 gap-1.5">
              {row.map((keyChar) => (
                <button
                  key={keyChar}
                  type="button"
                  onClick={() => appendChar(keyChar)}
                  className="h-11 rounded-lg bg-[#121826] hover:bg-white/15 border border-white/10 text-sm font-mono font-medium text-white transition-colors focus-visible:outline-none"
                >
                  {keyChar}
                </button>
              ))}
            </div>
          ))}

          <div className="grid grid-cols-12 gap-1.5 pt-2">
            <button
              type="button"
              onClick={() => setShifted((s) => !s)}
              className={`col-span-2 h-11 rounded-lg border text-xs font-medium transition-colors ${
                shifted
                  ? 'bg-blue-600/30 border-blue-400/60 text-white'
                  : 'bg-[#121826] hover:bg-white/15 border-white/10 text-slate-200'
              }`}
            >
              {shifted ? 'abc' : 'ABC / !@'}
            </button>

            <button
              type="button"
              onClick={() => appendChar(' ')}
              className="col-span-4 h-11 rounded-lg bg-[#121826] hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Space className="w-3.5 h-3.5" />
              <span>{t('Space')}</span>
            </button>

            <button
              type="button"
              onClick={() => setValue((prev) => prev.slice(0, -1))}
              className="col-span-2 h-11 rounded-lg bg-[#121826] hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1 transition-colors"
            >
              <Delete className="w-3.5 h-3.5" />
              <span>{tr('Del', 'Suppr.')}</span>
            </button>

            <button
              type="button"
              onClick={() => setValue('')}
              className="col-span-2 h-11 rounded-lg bg-[#121826] hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-300 transition-colors"
            >
              {tr('Clear', 'Vider')}
            </button>

            <button
              type="button"
              onClick={() => onConfirm(value)}
              className="col-span-2 h-11 rounded-lg bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] inline-flex items-center justify-center gap-1 transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{t('Done')}</span>
            </button>
          </div>
        </div>

        <div className="px-6 py-3 border-t border-white/10 bg-[#080B12] flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>{t('Type')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="x" layout={layout} />
              <span>{t('Backspace')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="y" layout={layout} />
              <span>{t('Space')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="lb" layout={layout} />
              <span>{tr('Shift', 'Maj')}</span>
            </span>
          </div>
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="start" layout={layout} />
              <span>{t('Done')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>{t('Cancel')}</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
