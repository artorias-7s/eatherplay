import React, { useState } from 'react';
import { Check, ShieldAlert, X } from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import { ControllerGlyph } from './ControllerGlyph';

interface TermsModalProps {
  isOpen: boolean;
  onAccept: (acceptedAtIso: string) => void;
  onCancel: () => void;
}

export const TermsModal: React.FC<TermsModalProps> = ({
  isOpen,
  onAccept,
  onCancel,
}) => {
  const [agreed, setAgreed] = useState(false);
  const { layout } = useController();
  const { t, tr } = useLanguage();

  useControllerScopeActions(
    'modal',
    {
      onBack: onCancel,
    },
    isOpen,
  );

  if (!isOpen) return null;

  return (
    <div
      data-controller-scope="modal"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-modal-title"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-[#0B0F18]/95 border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-blue-400" />
            <h2
              id="terms-modal-title"
              className="font-display text-lg font-semibold text-white"
            >
              {t('Terms of Use & Community Safety Policy')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={tr('Close terms dialog', 'Fermer les conditions')}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          tabIndex={0}
          data-controller-focusable="true"
          className="flex-1 overflow-y-auto launcher-scroll p-6 space-y-5 text-xs md:text-sm text-slate-300 leading-relaxed"
        >
          <section className="space-y-1.5">
            <h3 className="font-semibold text-white">
              {t('1. Zero-Tolerance Child Safety & Anti-Grooming Policy')}
            </h3>
            <p>
              {tr(
                'AetherPlay enforces strict zero-tolerance protections against Child Sexual Abuse Material (CSAM), grooming behaviors, and any sexualized content targeting minors. All usernames, bios, search queries, and messages are screened on both the client and database levels. Violations trigger immediate blocking and permanent account suspension.',
                'AetherPlay applique une politique de tolérance zéro contre tout contenu pédopornographique (CSAM), la sollicitation malveillante de mineurs et tout contenu sexualisé visant des mineurs. Les pseudonymes, biographies, recherches et messages sont filtrés côté client et base de données. Toute infraction entraîne un blocage immédiat et une suspension définitive du compte.',
              )}
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-semibold text-white">
              {t('2. Harassment, Illegal Content & Media Lockdown')}
            </h3>
            <p>
              {tr(
                'Sexually explicit material, self-harm encouragement, illegal weapons/drugs, phishing links, and malicious executable downloads are prohibited. Arbitrary file uploads and external URLs are blocked in chat—only G/PG-rated filtered GIFs and in-game overlay screenshots are permitted.',
                'Les contenus sexuellement explicites, l’incitation à l’automutilation, les armes ou drogues illégales, les liens d’hameçonnage et les téléchargements d’exécutables malveillants sont strictement interdits. Les envois de fichiers arbitraires et liens externes sont bloqués dans le chat : seuls les GIF filtrés tout public (G/PG) et les captures d’écran de l’overlay en jeu sont autorisés.',
              )}
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-semibold text-white">
              {t('3. 24-Hour Ephemeral Messaging & Privacy')}
            </h3>
            <p>
              {tr(
                'All chat messages and uploaded overlay screenshots automatically expire and are permanently purged after 24 hours. We never collect or display IP addresses, hardware IDs, browsing history, or local file lists. You may permanently delete your account and all associated data anytime inside Account Settings.',
                'Tous les messages et captures d’écran envoyés expirent automatiquement et sont définitivement supprimés après 24 heures. Nous ne collectons ni n’affichons jamais les adresses IP, identifiants matériels, historiques de navigation ou listes de fichiers locaux. Vous pouvez supprimer définitivement votre compte et vos données à tout moment dans les paramètres du compte.',
              )}
            </p>
          </section>
        </div>

        <div className="px-6 py-4 border-t border-white/10 bg-[#080B12] space-y-4">
          <label className="flex items-center gap-3 cursor-pointer select-none">
            <input
              type="checkbox"
              data-controller-default="true"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="w-4 h-4 rounded border-white/25 bg-[#06080D] accent-blue-500"
            />
            <span className="text-xs md:text-sm text-slate-200">
              {t('I have read and agree to the Terms of Use & Safety Rules')}
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <ControllerGlyph button="confirm" layout={layout} />
                <span>{t('Toggle / Confirm')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ControllerGlyph button="back" layout={layout} />
                <span>{t('Cancel')}</span>
              </span>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 transition-colors"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                disabled={!agreed}
                onClick={() => onAccept(new Date().toISOString())}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none text-xs font-semibold text-[#06080D] transition-colors"
              >
                <Check className="w-4 h-4" />
                <span>{t('Accept & Create Account')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
