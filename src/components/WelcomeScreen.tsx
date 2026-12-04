import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  LogIn,
  MailCheck,
  Music,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { isSupabaseConfigured } from '../config';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import { ThemeId, UserProfile } from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import {
  EmailConfirmedSignalPayload,
  pickLocalMediaFile,
  startEmailCallbackServer,
  stopEmailCallbackServer,
  subscribeToAuthConfirmedSignal,
} from '../utils/platformBridge';
import {
  evaluateTextSafety,
  isDisposableOrFakeEmailDomain,
  validateRealEmail,
} from '../utils/safetyModeration';
import {
  checkUsernameAvailability,
  completeEmailConfirmationFromSignal,
  EmailNotConfirmedError,
  resendSignupVerificationEmail,
  signInCloudAccount,
  signUpCloudAccount,
} from '../utils/supabaseClient';
import { CONSOLE_THEMES } from '../utils/themes';
import { AvatarMedia } from './AvatarMedia';
import { ControllerGlyph } from './ControllerGlyph';
import { DisplayNameText, NameplateBackdrop } from './ProfileCosmetics';
import { ProfileEffectFrame } from './ProfileEffectFrame';
import { TermsModal } from './TermsModal';
import { ThemeBackdrop } from './ThemeBackdrop';

interface WelcomeScreenProps {
  themeId: ThemeId;
  savedAccounts: UserProfile[];
  welcomeAudioUrl?: string;
  welcomeAudioName?: string;
  introActive?: boolean;
  onChangeWelcomeAudio?: (url: string, name: string) => void;
  onSelectSavedAccount: (profile: UserProfile) => Promise<boolean>;
  onRemoveSavedAccount: (profileId: string) => void;
  onAuthenticated: (profile: UserProfile, refreshToken?: string) => void;
  onExitApp?: () => void | Promise<void>;
}

type AccountView = 'list' | 'signin' | 'signup' | 'verify';

type UsernameStatus = 'idle' | 'checking' | 'available' | 'taken' | 'invalid';

interface PendingVerificationState {
  email: string;
  username: string;
  termsAcceptedAt: string;
  redirectUrl: string;
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  themeId,
  savedAccounts,
  welcomeAudioUrl = '',
  welcomeAudioName = '',
  introActive = false,
  onChangeWelcomeAudio,
  onSelectSavedAccount,
  onRemoveSavedAccount,
  onAuthenticated,
  onExitApp,
}) => {
  const [accountView, setAccountView] = useState<AccountView>('list');

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [termsOpen, setTermsOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [usernameStatus, setUsernameStatus] = useState<UsernameStatus>('idle');
  const [usernameFeedback, setUsernameFeedback] = useState<string | null>(null);
  const [pendingVerification, setPendingVerification] =
    useState<PendingVerificationState | null>(null);
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const completingSignalRef = useRef(false);

  const cloudReady = isSupabaseConfigured();
  const { layout } = useController();
  const { language, setLanguage, t, tr } = useLanguage();
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['aether-white-gold'];

  const signupEmailDomain = React.useMemo(() => {
    const trimmed = email.trim().toLowerCase();
    const at = trimmed.lastIndexOf('@');
    return at > 0 ? trimmed.slice(at + 1) : '';
  }, [email]);

  const signupDisposableError =
    accountView === 'signup' &&
    signupEmailDomain &&
    isDisposableOrFakeEmailDomain(signupEmailDomain)
      ? tr(
          'Please use a permanent personal email address (Gmail, Outlook, Yahoo, iCloud, etc.).',
          'Veuillez utiliser une adresse e-mail personnelle permanente (Gmail, Outlook, Yahoo, iCloud, etc.).',
        )
      : null;

  useEffect(() => {
    audioEngine.setMusicScene('welcome');
  }, []);

  useEffect(() => {
    if (resendCooldownSec <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldownSec((sec) => Math.max(0, sec - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldownSec]);

  const handleConfirmationSignal = React.useCallback(
    async (signal: EmailConfirmedSignalPayload) => {
      if (completingSignalRef.current) return;
      completingSignalRef.current = true;
      setBusy(true);
      setErrorMsg(null);
      setNoticeMsg(
        tr(
          'Confirmation received! Opening your Aether Account...',
          'Confirmation reçue ! Ouverture de votre compte Aether...',
        ),
      );
      try {
        const res = await completeEmailConfirmationFromSignal(signal, {
          fallbackUsername: pendingVerification?.username,
          fallbackTermsAcceptedAt: pendingVerification?.termsAcceptedAt,
        });
        if (!res.session?.user?.email_confirmed_at) {
          throw new EmailNotConfirmedError(
            tr(
              'Email confirmation could not be verified yet. Please click Confirm Account in your email.',
              'La confirmation de l’e-mail n’a pas encore été vérifiée. Cliquez sur Confirmer le compte dans votre e-mail.',
            ),
          );
        }
        await stopEmailCallbackServer();
        setPendingVerification(null);
        setPassword('');
        onAuthenticated(res.profile, res.refreshToken);
      } catch (err) {
        completingSignalRef.current = false;
        setNoticeMsg(null);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : tr('Unable to complete email confirmation.', 'Impossible de finaliser la confirmation de l’e-mail.'),
        );
        startEmailCallbackServer().catch(() => undefined);
      } finally {
        setBusy(false);
      }
    },
    [
      onAuthenticated,
      pendingVerification?.termsAcceptedAt,
      pendingVerification?.username,
    ],
  );

  useEffect(() => {
    if (accountView !== 'verify') return;
    completingSignalRef.current = false;
    const unsubscribe = subscribeToAuthConfirmedSignal((signal) => {
      handleConfirmationSignal(signal).catch(() => undefined);
    });
    return () => {
      unsubscribe();
    };
  }, [accountView, handleConfirmationSignal]);

  useEffect(() => {
    if (!cloudReady || typeof window === 'undefined') return;
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const searchParams = new URLSearchParams(window.location.search);
    const accessToken = hashParams.get('access_token') || searchParams.get('access_token') || '';
    const refreshToken =
      hashParams.get('refresh_token') || searchParams.get('refresh_token') || '';
    const code = searchParams.get('code') || hashParams.get('code') || '';
    const tokenHash = searchParams.get('token_hash') || hashParams.get('token_hash') || '';
    if (!accessToken && !code && !tokenHash) return;

    const signal: EmailConfirmedSignalPayload = {
      access_token: accessToken,
      refresh_token: refreshToken,
      code,
      token_hash: tokenHash,
      type: hashParams.get('type') || searchParams.get('type') || 'signup',
      error: hashParams.get('error') || searchParams.get('error') || '',
      error_description:
        hashParams.get('error_description') || searchParams.get('error_description') || '',
    };
    window.history.replaceState(null, '', window.location.pathname || '/');
    handleConfirmationSignal(signal).catch(() => undefined);
  }, [cloudReady, handleConfirmationSignal]);

  useEffect(() => {
    return () => {
      stopEmailCallbackServer().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (accountView !== 'signup' || !cloudReady) {
      setUsernameStatus('idle');
      setUsernameFeedback(null);
      return;
    }

    const clean = username.trim();
    if (!clean) {
      setUsernameStatus('idle');
      setUsernameFeedback(null);
      return;
    }

    if (clean.length < 2) {
      setUsernameStatus('invalid');
      setUsernameFeedback(
        tr(
          'Gamertag must be at least 2 characters.',
          'Le Gamertag doit contenir au moins 2 caractères.',
        ),
      );
      return;
    }

    const safety = evaluateTextSafety(clean);
    if (!safety.allowed) {
      setUsernameStatus('invalid');
      setUsernameFeedback(
        safety.reason ||
          tr('Gamertag rejected by safety policy.', 'Gamertag refusé par les règles de sécurité.'),
      );
      return;
    }

    let cancelled = false;
    setUsernameStatus('checking');
    setUsernameFeedback(null);

    const timer = window.setTimeout(() => {
      checkUsernameAvailability(clean)
        .then((res) => {
          if (cancelled) return;
          if (res.available) {
            setUsernameStatus('available');
            setUsernameFeedback(null);
          } else {
            setUsernameStatus('taken');
            setUsernameFeedback(
              res.reason ||
                tr(
                  'That Gamertag is already taken — choose another',
                  'Ce Gamertag est déjà pris — choisissez-en un autre',
                ),
            );
          }
        })
        .catch(() => {
          if (cancelled) return;
          setUsernameStatus('idle');
          setUsernameFeedback(null);
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [accountView, cloudReady, username]);

  const handlePickWelcomeMusic = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    audioEngine.unlockAndStart();
    if (!onChangeWelcomeAudio) return;
    const picked = await pickLocalMediaFile('audio', welcomeAudioUrl);
    if (!picked) return;
    onChangeWelcomeAudio(picked.mediaUrl, picked.fileName);
    audioEngine.setWelcomeCustomAudio(picked.mediaUrl, true);
  };

  useControllerScopeActions(
    'account',
    {
      onBack: () => {
        if (termsOpen) return;
        if (accountView === 'verify') {
          stopEmailCallbackServer().catch(() => undefined);
          setPendingVerification(null);
          setAccountView('signup');
          setErrorMsg(null);
          setNoticeMsg(null);
        } else if (accountView !== 'list') {
          setAccountView('list');
          setErrorMsg(null);
          setNoticeMsg(null);
        }
      },
    },
    !introActive && !termsOpen,
  );

  const handleSelectAvatar = async (prof: UserProfile) => {
    if (restoringId || busy) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    if (!cloudReady) {
      setErrorMsg(t('Configure Supabase (.env) to enable Aether Accounts'));
      return;
    }

    audioEngine.playSelect();
    setRestoringId(prof.id);
    try {
      const ok = await onSelectSavedAccount(prof);
      if (!ok) {
        setEmail(prof.email || '');
        setPassword('');
        setNoticeMsg(
          tr(
            `Sign in with your password to continue as ${prof.username} (${prof.tagCode}).`,
            `Connectez-vous avec votre mot de passe pour continuer en tant que ${prof.username} (${prof.tagCode}).`,
          ),
        );
        setAccountView('signin');
      }
    } finally {
      setRestoringId(null);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    if (!cloudReady) {
      setErrorMsg(t('Configure Supabase (.env) to enable Aether Accounts'));
      return;
    }
    setBusy(true);
    try {
      const res = await signInCloudAccount(email, password);
      if (!res.session?.user?.email_confirmed_at) {
        const cb = await startEmailCallbackServer();
        setPendingVerification({
          email: email.trim().toLowerCase(),
          username: res.profile.username,
          termsAcceptedAt: res.profile.termsAcceptedAt || new Date().toISOString(),
          redirectUrl: cb.redirectUrl || 'http://127.0.0.1:54321',
        });
        setAccountView('verify');
        return;
      }
      onAuthenticated(res.profile, res.refreshToken);
    } catch (err) {
      if (err instanceof EmailNotConfirmedError) {
        const cb = await startEmailCallbackServer();
        setPendingVerification({
          email: email.trim().toLowerCase(),
          username: username.trim() || 'Player',
          termsAcceptedAt: new Date().toISOString(),
          redirectUrl: cb.redirectUrl || 'http://127.0.0.1:54321',
        });
        setAccountView('verify');
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : tr('Sign in failed.', 'Échec de la connexion.'));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenTerms = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    if (!cloudReady) {
      setErrorMsg(t('Configure Supabase (.env) to enable Aether Accounts'));
      return;
    }

    const cleanName = username.trim();
    const safety = evaluateTextSafety(cleanName);
    if (!safety.allowed) {
      setErrorMsg(
        safety.reason ||
          tr('Gamertag rejected by safety policy.', 'Gamertag refusé par les règles de sécurité.'),
      );
      return;
    }
    if (cleanName.length < 2 || cleanName.length > 24) {
      setErrorMsg(
        tr(
          'Enter a Gamertag between 2 and 24 characters.',
          'Entrez un Gamertag entre 2 et 24 caractères.',
        ),
      );
      return;
    }

    const emailCheck = validateRealEmail(email);
    if (!emailCheck.valid) {
      setErrorMsg(
        emailCheck.reason || tr('Enter a valid email address.', 'Entrez une adresse e-mail valide.'),
      );
      return;
    }

    if (password.length < 6) {
      setErrorMsg(
        tr(
          'Password must be at least 6 characters.',
          'Le mot de passe doit contenir au moins 6 caractères.',
        ),
      );
      return;
    }

    setBusy(true);
    try {
      const availability = await checkUsernameAvailability(cleanName);
      if (!availability.available) {
        setUsernameStatus('taken');
        const reason =
          availability.reason ||
          tr(
            'That Gamertag is already taken — choose another',
            'Ce Gamertag est déjà pris — choisissez-en un autre',
          );
        setUsernameFeedback(reason);
        setErrorMsg(reason);
        return;
      }
      setUsernameStatus('available');
      setUsernameFeedback(null);
      setTermsOpen(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : tr('Unable to validate Gamertag.', 'Impossible de vérifier le Gamertag.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmTermsAndSignUp = async (acceptedAtIso: string) => {
    setTermsOpen(false);
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const cb = await startEmailCallbackServer();
      const redirectUrl = cb.redirectUrl || 'http://127.0.0.1:54321';

      const res = await signUpCloudAccount({
        email,
        password,
        username: username.trim(),
        termsAcceptedAt: acceptedAtIso,
        emailRedirectTo: redirectUrl,
      });

      if (res.requiresEmailVerification || !res.session?.user?.email_confirmed_at) {
        setPendingVerification({
          email: 'email' in res ? res.email : email.trim().toLowerCase(),
          username: 'username' in res ? res.username : username.trim(),
          termsAcceptedAt: acceptedAtIso,
          redirectUrl,
        });
        setPassword('');
        setResendCooldownSec(30);
        setAccountView('verify');
        return;
      }

      await stopEmailCallbackServer();
      onAuthenticated(res.profile, res.refreshToken);
    } catch (err) {
      await stopEmailCallbackServer().catch(() => undefined);
      const message =
        err instanceof Error
          ? err.message
          : tr('Aether Account creation failed.', 'Échec de la création du compte Aether.');
      if (/already taken/i.test(message)) {
        setUsernameStatus('taken');
        setUsernameFeedback(
          tr(
            'That Gamertag is already taken — choose another',
            'Ce Gamertag est déjà pris — choisissez-en un autre',
          ),
        );
      }
      setErrorMsg(message);
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!pendingVerification || busy || resendCooldownSec > 0) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const cb = await startEmailCallbackServer();
      const redirectUrl = cb.redirectUrl || pendingVerification.redirectUrl;
      await resendSignupVerificationEmail(pendingVerification.email, redirectUrl);
      setResendCooldownSec(30);
      setNoticeMsg(
        tr(
          `Confirmation link resent to ${pendingVerification.email}.`,
          `Lien de confirmation renvoyé à ${pendingVerification.email}.`,
        ),
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : tr('Unable to resend confirmation email.', 'Impossible de renvoyer l’e-mail de confirmation.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCancelVerification = () => {
    stopEmailCallbackServer().catch(() => undefined);
    setPendingVerification(null);
    setErrorMsg(null);
    setNoticeMsg(null);
    setAccountView('signup');
  };

  return (
    <div
      data-controller-scope={introActive ? undefined : 'account'}
      data-scope-id={accountView}
      onPointerDown={() => audioEngine.unlockAndStart()}
      className={`relative w-screen h-screen overflow-hidden flex flex-col justify-between select-none transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        introActive
          ? 'opacity-0 scale-[0.985] pointer-events-none'
          : 'opacity-100 scale-100'
      }`}
    >
      <ThemeBackdrop themeId={themeId} backgroundMode="theme" paused={introActive} />

      <header className="relative z-10 flex flex-wrap items-center justify-between gap-4 px-[clamp(20px,4vw,56px)] pt-[clamp(18px,3vh,36px)]">
        <div className="space-y-1">
          <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
            {t('Aether Account Selection')}
          </p>
          <h1 className="font-display text-[clamp(1.6rem,2.8vw,2.4rem)] font-semibold text-white">
            {t("Who's using this controller?")}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={t('Language & Region')}
            className="inline-flex items-center p-1 rounded-xl bg-[#0B101B]/85 border border-white/15"
          >
            <button
              type="button"
              onClick={() => {
                audioEngine.playConfirm();
                setLanguage('en');
              }}
              aria-pressed={language === 'en'}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                language === 'en'
                  ? 'bg-white text-[#06080D]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => {
                audioEngine.playConfirm();
                setLanguage('fr');
              }}
              aria-pressed={language === 'fr'}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                language === 'fr'
                  ? 'bg-white text-[#06080D]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              FR
            </button>
          </div>

          {onChangeWelcomeAudio && (
            <>
              <button
                type="button"
                onClick={handlePickWelcomeMusic}
                title={
                  welcomeAudioName
                    ? tr(`Current login music: ${welcomeAudioName}`, `Musique d’accueil actuelle : ${welcomeAudioName}`)
                    : tr(
                        'Choose custom Welcome & Account Screen music (.mp3, .wav, .ogg)',
                        'Choisir une musique personnalisée pour l’écran d’accueil (.mp3, .wav, .ogg)',
                      )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-xs font-medium text-slate-200 transition-colors max-w-[200px]"
              >
                <Music className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span className="truncate">
                  {welcomeAudioName ? welcomeAudioName : t('Login Music')}
                </span>
              </button>
              {welcomeAudioUrl && (
                <button
                  type="button"
                  onClick={() => onChangeWelcomeAudio('', '')}
                  title={t('Reset login music')}
                  aria-label={t('Reset login music')}
                  className="p-2 rounded-xl bg-[#0B101B]/80 hover:bg-white/15 border border-white/15 text-slate-300 hover:text-white transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}

          <button
            type="button"
            data-focusable="true"
            data-controller-focusable="true"
            onClick={() => {
              audioEngine.playBack();
              if (onExitApp) {
                void onExitApp();
              } else {
                void window.electronAPI?.quitApp?.();
              }
            }}
            title={t('Close AetherPlay (Exit to Windows)')}
            aria-label={t('Close AetherPlay (Exit to Windows)')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B101B]/80 hover:bg-rose-500/25 border border-white/15 hover:border-rose-400/40 text-xs font-medium text-slate-200 hover:text-rose-100 transition-colors"
          >
            <X className="w-3.5 h-3.5 text-rose-300 shrink-0" />
            <span>{t('Close')}</span>
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 overflow-y-auto launcher-scroll px-[clamp(20px,4vw,56px)] py-6 flex items-center justify-center">
        <div className="w-full max-w-4xl">
          <AnimatePresence mode="wait">
            {accountView === 'list' && (
              <motion.div
                key="acct-list"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                className="space-y-8"
              >
                {!cloudReady && (
                  <div className="max-w-lg mx-auto p-4 rounded-2xl bg-amber-500/10 border border-amber-400/35 text-center text-xs text-amber-200 leading-relaxed">
                    {t('Configure Supabase (.env) to enable Aether Accounts')}
                  </div>
                )}

                {errorMsg && (
                  <div className="max-w-lg mx-auto p-3.5 rounded-xl bg-rose-500/15 border border-rose-400/40 text-center text-xs text-rose-200">
                    {errorMsg}
                  </div>
                )}

                <div className="flex flex-wrap items-start justify-center gap-8 sm:gap-10 py-4">
                  {savedAccounts.map((prof, idx) => {
                    const accent = prof.accentColor || theme.accentHex;
                    const busyThis = restoringId === prof.id;
                    return (
                      <div key={prof.id} className="relative flex flex-col items-center gap-3 w-32 group">
                        <button
                          type="button"
                          data-controller-default={idx === 0 ? 'true' : undefined}
                          disabled={Boolean(restoringId)}
                          onClick={() => handleSelectAvatar(prof)}
                          aria-label={`Sign in as ${prof.username} ${prof.tagCode}`}
                          className="relative w-24 h-24 rounded-full p-1 transition-transform duration-200 hover:scale-105 focus:outline-none disabled:opacity-60"
                          style={{
                            boxShadow: `0 0 28px ${accent}55, inset 0 0 0 2px rgba(255,255,255,0.22)`,
                            background: `radial-gradient(circle at 30% 30%, ${accent}66, rgba(10,14,24,0.9))`,
                          }}
                        >
                          <ProfileEffectFrame effect={prof.profileEffect} className="w-full h-full">
                            <div className="w-full h-full rounded-full overflow-hidden border-2 border-white/30 bg-[#080B12] flex items-center justify-center">
                              <AvatarMedia
                                src={prof.avatarUrl}
                                isVideo={prof.avatarIsVideo}
                                alt={prof.username}
                                fallbackText={prof.username}
                                accentColor={prof.accentColor}
                                fallbackClassName="w-full h-full flex items-center justify-center font-display text-3xl font-bold text-white"
                              />
                            </div>
                          </ProfileEffectFrame>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveSavedAccount(prof.id);
                          }}
                          aria-label={tr(
                            `Remove ${prof.username} from device`,
                            `Retirer ${prof.username} de l’appareil`,
                          )}
                          title={t('Remove from quick sign-in')}
                          className="absolute top-0 right-2 w-7 h-7 rounded-full bg-black/75 border border-white/20 flex items-center justify-center text-slate-400 hover:text-rose-300 hover:border-rose-400/50 opacity-80 group-hover:opacity-100 transition-all"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>

                        <div className="relative overflow-hidden text-center min-w-0 w-full rounded-xl px-2 py-1.5 space-y-0.5">
                          <NameplateBackdrop
                            nameplate={prof.nameplate}
                            accentColor={prof.accentColor}
                            compact
                          />
                          <div className="relative z-10 min-w-0">
                            <p className="text-sm font-semibold text-white truncate">
                              {busyThis ? (
                                t('Signing In...')
                              ) : (
                                <DisplayNameText
                                  username={prof.username}
                                  fontId={prof.displayNameFont}
                                  nameplate={prof.nameplate}
                                />
                              )}
                            </p>
                            <p className="text-xs font-mono text-slate-300">{prof.tagCode}</p>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  <div className="flex flex-col items-center gap-3 w-40">
                    <button
                      type="button"
                      data-controller-default={savedAccounts.length === 0 ? 'true' : undefined}
                      onClick={() => {
                        audioEngine.playSelect();
                        setErrorMsg(null);
                        setNoticeMsg(null);
                        setEmail('');
                        setPassword('');
                        setAccountView('signin');
                      }}
                      aria-label={t('Add Aether Account')}
                      className="w-24 h-24 rounded-full border-2 border-dashed border-white/30 hover:border-white/75 bg-[#0B101B]/75 hover:bg-white/15 flex items-center justify-center text-white transition-all duration-200 hover:scale-105 shadow-xl"
                    >
                      <Plus className="w-8 h-8" />
                    </button>
                    <div className="text-center space-y-0.5">
                      <p className="text-sm font-semibold text-white">{t('Add Aether Account')}</p>
                      <p className="text-[11px] text-slate-400">{t('Sign In or Register')}</p>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {(accountView === 'signin' || accountView === 'signup') && (
              <motion.form
                key={accountView}
                onSubmit={accountView === 'signin' ? handleSignIn : handleOpenTerms}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="p-7 rounded-2xl border border-white/15 space-y-4 max-w-lg mx-auto shadow-2xl"
                style={{ backgroundColor: theme.glassTint }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-white">
                      {accountView === 'signin'
                        ? t('Aether Account Sign In')
                        : t('Create Aether Account')}
                    </h2>
                    <p className="text-xs text-slate-300 mt-0.5">
                      {cloudReady
                        ? t('Synced Aether Account with sequential #00001 tag')
                        : t('Configure Supabase (.env) to enable Aether Accounts')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setNoticeMsg(null);
                      setAccountView('list');
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    {t('Back')}
                  </button>
                </div>

                {!cloudReady && (
                  <p className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs text-amber-200">
                    {t('Configure Supabase (.env) to enable Aether Accounts')}
                  </p>
                )}

                {noticeMsg && (
                  <p className="p-3 rounded-xl bg-sky-500/15 border border-sky-400/35 text-xs text-sky-200">
                    {noticeMsg}
                  </p>
                )}

                {errorMsg && (
                  <p className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs text-rose-200">
                    {errorMsg}
                  </p>
                )}

                {accountView === 'signup' && (
                  <div className="space-y-1.5">
                    <label htmlFor="aether-gamertag" className="block text-xs text-slate-300">
                      {t('Gamertag (Assigned sequential #00001 tag)')}
                    </label>
                    <input
                      id="aether-gamertag"
                      data-controller-default="true"
                      type="text"
                      required
                      maxLength={24}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={t('Choose a unique Gamertag...')}
                      className={`w-full bg-black/45 border rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none ${
                        usernameStatus === 'taken' || usernameStatus === 'invalid'
                          ? 'border-rose-400/70'
                          : usernameStatus === 'available'
                            ? 'border-emerald-400/60'
                            : 'border-white/15'
                      }`}
                    />
                    {usernameStatus === 'checking' && (
                      <p className="text-[11px] text-slate-400">
                        {t('Checking Gamertag availability...')}
                      </p>
                    )}
                    {usernameFeedback && (
                      <p className="text-[11px] text-rose-300">{usernameFeedback}</p>
                    )}
                    {usernameStatus === 'available' && (
                      <p className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{t('Gamertag available')}</span>
                      </p>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="aether-email" className="block text-xs text-slate-300">
                    {t('Email')}
                  </label>
                  <input
                    id="aether-email"
                    data-controller-default={accountView === 'signin' ? 'true' : undefined}
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={tr('you@gmail.com', 'vous@gmail.com')}
                    className={`w-full bg-black/45 border rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none ${
                      signupDisposableError ? 'border-rose-400/70' : 'border-white/15'
                    }`}
                  />
                  {signupDisposableError && (
                    <p className="text-[11px] text-rose-300">{signupDisposableError}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="aether-pass" className="block text-xs text-slate-300">
                    {t('Password')}
                  </label>
                  <input
                    id="aether-pass"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-black/45 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setNoticeMsg(null);
                      setAccountView(accountView === 'signin' ? 'signup' : 'signin');
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white underline underline-offset-4"
                  >
                    {accountView === 'signin' ? (
                      <>
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{t('Create Aether Account')}</span>
                      </>
                    ) : (
                      <>
                        <LogIn className="w-3.5 h-3.5" />
                        <span>{t('Already have an Aether Account?')}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="submit"
                    disabled={
                      busy ||
                      !cloudReady ||
                      (accountView === 'signup' &&
                        (Boolean(signupDisposableError) ||
                          usernameStatus === 'taken' ||
                          usernameStatus === 'invalid' ||
                          usernameStatus === 'checking'))
                    }
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-40 text-xs font-semibold text-[#06080D] transition-colors"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      {busy
                        ? t('Connecting...')
                        : accountView === 'signin'
                          ? t('Sign In')
                          : t('Review Terms & Continue')}
                    </span>
                  </button>
                </div>
              </motion.form>
            )}

            {accountView === 'verify' && pendingVerification && (
              <motion.div
                key="acct-verify"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="p-8 rounded-2xl border border-white/15 space-y-5 max-w-lg mx-auto text-center shadow-2xl"
                style={{ backgroundColor: theme.glassTint }}
              >
                <div className="w-16 h-16 mx-auto rounded-2xl bg-sky-500/20 border border-sky-400/35 flex items-center justify-center shadow-lg">
                  <MailCheck className="w-8 h-8 text-sky-300" />
                </div>

                <div className="space-y-2.5">
                  <h2 className="font-display text-2xl font-semibold text-white">
                    {t('Waiting for Confirmation')}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                    {tr('We sent a confirmation link to ', 'Nous avons envoyé un lien de confirmation à ')}
                    <span className="font-semibold text-white">
                      {pendingVerification.email}
                    </span>
                    {tr(
                      '. Open your email and click Confirm Account to continue.',
                      '. Ouvrez votre boîte mail et cliquez sur Confirmer le compte pour continuer.',
                    )}
                  </p>
                </div>

                <div className="inline-flex items-center justify-center gap-2.5 px-4 py-2 rounded-full bg-sky-500/10 border border-sky-400/25 text-xs font-medium text-sky-200">
                  <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse shadow-[0_0_8px_rgba(56,189,248,0.85)]" />
                  <span>
                    {busy
                      ? tr('Opening your Aether Account...', 'Ouverture de votre compte Aether...')
                      : tr('Waiting for email confirmation...', 'En attente de confirmation par e-mail...')}
                  </span>
                </div>

                {noticeMsg && (
                  <p className="p-3 rounded-xl bg-sky-500/15 border border-sky-400/35 text-xs text-sky-200">
                    {noticeMsg}
                  </p>
                )}

                {errorMsg && (
                  <p className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs text-rose-200">
                    {errorMsg}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    data-controller-default="true"
                    disabled={busy || resendCooldownSec > 0}
                    onClick={handleResendVerification}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-semibold text-[#06080D] shadow-lg transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>
                      {resendCooldownSec > 0
                        ? tr(`Resend Email (${resendCooldownSec}s)`, `Renvoyer l’e-mail (${resendCooldownSec}s)`)
                        : tr('Resend Email', 'Renvoyer l’e-mail')}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCancelVerification}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-45 border border-white/15 text-xs font-medium text-white transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{tr('Back / Cancel', 'Retour / Annuler')}</span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      <footer className="relative z-10 px-[clamp(20px,4vw,56px)] pb-5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300/80">
        <span>
          {tr(
            'Aether Accounts · Encrypted local vault ready',
            'Comptes Aether · Coffre local chiffré prêt',
          )}
        </span>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="dpad" layout={layout} />
            <span>{t('Navigate')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="confirm" layout={layout} />
            <span>{t('Select')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="back" layout={layout} />
            <span>{t('Back')}</span>
          </span>
        </div>
      </footer>

      <TermsModal
        isOpen={termsOpen}
        onAccept={handleConfirmTermsAndSignUp}
        onCancel={() => setTermsOpen(false)}
      />
    </div>
  );
};
