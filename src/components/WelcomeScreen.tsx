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
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { isSupabaseConfigured } from '../config';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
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
import { ControllerGlyph } from './ControllerGlyph';
import { TermsModal } from './TermsModal';
import { ThemeBackdrop } from './ThemeBackdrop';

interface WelcomeScreenProps {
  themeId: ThemeId;
  savedAccounts: UserProfile[];
  welcomeAudioUrl?: string;
  welcomeAudioName?: string;
  onChangeWelcomeAudio?: (url: string, name: string) => void;
  onSelectSavedAccount: (profile: UserProfile) => Promise<boolean>;
  onRemoveSavedAccount: (profileId: string) => void;
  onAuthenticated: (profile: UserProfile, refreshToken?: string) => void;
}

type AccountView = 'list' | 'signin' | 'signup' | 'verify';

type UsernameStatus = 'idle' | 'checking' | 'available' | 'taken' | 'invalid';

interface PendingVerificationState {
  email: string;
  username: string;
  termsAcceptedAt: string;
  redirectUrl: string;
}

function formatTimeGreeting(now: Date): {
  greeting: string;
  clock: string;
  dateStr: string;
} {
  const hour = now.getHours();
  const greeting =
    hour < 12 ? 'Good Morning' : hour < 18 ? 'Good Afternoon' : 'Good Evening';
  const clock = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  return { greeting, clock, dateStr };
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  themeId,
  savedAccounts,
  welcomeAudioUrl = '',
  welcomeAudioName = '',
  onChangeWelcomeAudio,
  onSelectSavedAccount,
  onRemoveSavedAccount,
  onAuthenticated,
}) => {
  const [stage, setStage] = useState<'welcome' | 'accounts'>(() =>
    savedAccounts.length > 0 ? 'accounts' : 'welcome',
  );
  const [now, setNow] = useState(() => new Date());
  const [accountView, setAccountView] = useState<AccountView>('list');

  // Forms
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
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['ps5-white-gold'];

  const signupEmailDomain = React.useMemo(() => {
    const trimmed = email.trim().toLowerCase();
    const at = trimmed.lastIndexOf('@');
    return at > 0 ? trimmed.slice(at + 1) : '';
  }, [email]);

  const signupDisposableError =
    accountView === 'signup' &&
    signupEmailDomain &&
    isDisposableOrFakeEmailDomain(signupEmailDomain)
      ? 'Please use a permanent personal email address (Gmail, Outlook, Yahoo, iCloud, etc.).'
      : null;

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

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
      setNoticeMsg('Confirmation received! Opening your Aether Account...');
      try {
        const res = await completeEmailConfirmationFromSignal(signal, {
          fallbackUsername: pendingVerification?.username,
          fallbackTermsAcceptedAt: pendingVerification?.termsAcceptedAt,
        });
        if (!res.session?.user?.email_confirmed_at) {
          throw new EmailNotConfirmedError(
            'Email confirmation could not be verified yet. Please click Confirm Account in your email.',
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
          err instanceof Error ? err.message : 'Unable to complete email confirmation.',
        );
        // Keep callback server alive so another link click or Resend works cleanly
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

  // Listen strictly for the direct confirmation signal from main.js while waiting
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

  // Web-preview fallback: handle confirmation redirect directly if opened in browser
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

  // Ensure local HTTP callback server is closed if WelcomeScreen unmounts
  useEffect(() => {
    return () => {
      stopEmailCallbackServer().catch(() => undefined);
    };
  }, []);

  // Live case-insensitive Gamertag availability check while signing up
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
      setUsernameFeedback('Gamertag must be at least 2 characters.');
      return;
    }

    const safety = evaluateTextSafety(clean);
    if (!safety.allowed) {
      setUsernameStatus('invalid');
      setUsernameFeedback(safety.reason || 'Gamertag rejected by safety policy.');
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
              res.reason || 'That Gamertag is already taken — choose another',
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

  const enterAccountSwitcher = () => {
    audioEngine.unlockAndStart();
    audioEngine.setMusicScene('welcome');
    audioEngine.playSelect();
    setStage('accounts');
  };

  useControllerScopeActions(
    'welcome',
    {
      onAnyButton: enterAccountSwitcher,
    },
    stage === 'welcome',
  );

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
        } else {
          setStage('welcome');
        }
      },
    },
    stage === 'accounts' && !termsOpen,
  );

  const handleSelectAvatar = async (prof: UserProfile) => {
    if (restoringId || busy) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    if (!cloudReady) {
      setErrorMsg('Configure config.js to enable Aether Accounts.');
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
          `Sign in with your password to continue as ${prof.username} (${prof.tagCode}).`,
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
      setErrorMsg('Configure config.js to enable Aether Accounts.');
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
      setErrorMsg(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenTerms = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    if (!cloudReady) {
      setErrorMsg('Configure config.js to enable Aether Accounts.');
      return;
    }

    const cleanName = username.trim();
    const safety = evaluateTextSafety(cleanName);
    if (!safety.allowed) {
      setErrorMsg(safety.reason || 'Gamertag rejected by safety policy.');
      return;
    }
    if (cleanName.length < 2 || cleanName.length > 24) {
      setErrorMsg('Enter a Gamertag between 2 and 24 characters.');
      return;
    }

    const emailCheck = validateRealEmail(email);
    if (!emailCheck.valid) {
      setErrorMsg(emailCheck.reason || 'Enter a valid email address.');
      return;
    }

    if (password.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }

    setBusy(true);
    try {
      const availability = await checkUsernameAvailability(cleanName);
      if (!availability.available) {
        setUsernameStatus('taken');
        const reason =
          availability.reason || 'That Gamertag is already taken — choose another';
        setUsernameFeedback(reason);
        setErrorMsg(reason);
        return;
      }
      setUsernameStatus('available');
      setUsernameFeedback(null);
      setTermsOpen(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to validate Gamertag.');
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
        err instanceof Error ? err.message : 'Aether Account creation failed.';
      if (/already taken/i.test(message)) {
        setUsernameStatus('taken');
        setUsernameFeedback('That Gamertag is already taken — choose another');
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
      setNoticeMsg(`Confirmation link resent to ${pendingVerification.email}.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to resend confirmation email.',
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

  const { greeting, clock, dateStr } = formatTimeGreeting(now);

  if (stage === 'welcome') {
    return (
      <div
        data-controller-scope="welcome"
        onClick={enterAccountSwitcher}
        className="relative w-screen h-screen overflow-hidden flex flex-col items-center justify-between py-[clamp(32px,6vh,68px)] px-6 cursor-pointer select-none"
      >
        <ThemeBackdrop themeId={themeId} backgroundMode="theme" />

        <div className="relative z-10 text-center space-y-1">
          <p className="text-xs tracking-[0.22em] uppercase text-slate-400">
            {dateStr}
          </p>
          <p className="font-display text-[clamp(2.5rem,5vw,4.5rem)] font-light tracking-tight text-white tabular-nums">
            {clock}
          </p>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
          className="relative z-10 flex flex-col items-center gap-5 text-center"
        >
          <div
            className="w-20 h-20 rounded-3xl backdrop-blur-xl border border-white/20 flex items-center justify-center shadow-2xl"
            style={{ backgroundColor: theme.glassTint }}
          >
            <svg viewBox="0 0 64 64" className="w-10 h-10" fill="none" aria-hidden="true">
              <path
                d="M32 8L54 48H42L32 29L22 48H10L32 8Z"
                fill={theme.accentHex}
              />
              <path d="M25 48L32 36L39 48H25Z" fill="#F8FAFC" fillOpacity="0.92" />
            </svg>
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-[clamp(2rem,3.6vw,3.2rem)] font-semibold tracking-tight text-white">
              {greeting}
            </h1>
            <p className="text-sm text-slate-300/80">Welcome back to AetherPlay</p>
          </div>
        </motion.div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            enterAccountSwitcher();
          }}
          className="relative z-10 inline-flex items-center gap-2.5 px-6 py-3 rounded-full bg-white/10 hover:bg-white/15 backdrop-blur-md border border-white/15 text-xs md:text-sm font-medium text-white transition-all"
        >
          <span>Press</span>
          <ControllerGlyph button="guide" layout={layout} />
          <span>/</span>
          <ControllerGlyph button="confirm" layout={layout} />
          <span>to Start</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-controller-scope="account"
      data-scope-id={accountView}
      onPointerDown={() => audioEngine.unlockAndStart()}
      className="relative w-screen h-screen overflow-hidden flex flex-col justify-between select-none"
    >
      <ThemeBackdrop themeId={themeId} backgroundMode="theme" />

      <header className="relative z-10 flex items-center justify-between px-[clamp(20px,4vw,56px)] pt-[clamp(18px,3vh,36px)]">
        <div className="space-y-1">
          <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
            Aether Account Selection
          </p>
          <h1 className="font-display text-[clamp(1.6rem,2.8vw,2.4rem)] font-semibold text-white">
            Who&apos;s using this controller?
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {onChangeWelcomeAudio && (
            <>
              <button
                type="button"
                onClick={handlePickWelcomeMusic}
                title={
                  welcomeAudioName
                    ? `Current login music: ${welcomeAudioName}`
                    : 'Choose custom Welcome & Account Screen music (.mp3, .wav, .ogg)'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 backdrop-blur-md border border-white/15 text-xs font-medium text-slate-200 transition-colors max-w-[200px]"
              >
                <Music className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span className="truncate">
                  {welcomeAudioName ? welcomeAudioName : 'Login Music'}
                </span>
              </button>
              {welcomeAudioUrl && (
                <button
                  type="button"
                  onClick={() => onChangeWelcomeAudio('', '')}
                  title="Reset to built-in Welcome & Account Screen audio"
                  aria-label="Reset login music"
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/15 backdrop-blur-md border border-white/15 text-slate-300 hover:text-white transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={() => setStage('welcome')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 backdrop-blur-md border border-white/15 text-xs font-medium text-slate-200 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Welcome</span>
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
                    Configure config.js to enable Aether Accounts
                  </div>
                )}

                {errorMsg && (
                  <div className="max-w-lg mx-auto p-3.5 rounded-xl bg-rose-500/15 border border-rose-400/40 text-center text-xs text-rose-200">
                    {errorMsg}
                  </div>
                )}

                {/* PS5-style Horizontal Circular Avatar Picker */}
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
                          <div className="w-full h-full rounded-full overflow-hidden border-2 border-white/30 bg-[#080B12] flex items-center justify-center">
                            {prof.avatarUrl ? (
                              prof.avatarIsVideo ? (
                                <video
                                  src={prof.avatarUrl}
                                  autoPlay
                                  loop
                                  muted
                                  playsInline
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <img
                                  src={prof.avatarUrl}
                                  alt={prof.username}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              )
                            ) : (
                              <span className="font-display text-3xl font-bold text-white">
                                {prof.username.slice(0, 1).toUpperCase()}
                              </span>
                            )}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveSavedAccount(prof.id);
                          }}
                          aria-label={`Remove ${prof.username} from device`}
                          title="Remove from quick sign-in"
                          className="absolute top-0 right-2 w-7 h-7 rounded-full bg-black/75 border border-white/20 flex items-center justify-center text-slate-400 hover:text-rose-300 hover:border-rose-400/50 opacity-80 group-hover:opacity-100 transition-all"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>

                        <div className="text-center min-w-0 w-full space-y-0.5">
                          <p className="text-sm font-semibold text-white truncate">
                            {busyThis ? 'Signing In...' : prof.username}
                          </p>
                          <p className="text-xs font-mono text-slate-300">{prof.tagCode}</p>
                        </div>
                      </div>
                    );
                  })}

                  {/* Circular + Add Aether Account Button */}
                  <div className="flex flex-col items-center gap-3 w-36">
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
                      aria-label="Add Aether Account"
                      className="w-24 h-24 rounded-full border-2 border-dashed border-white/30 hover:border-white/75 bg-white/10 hover:bg-white/15 backdrop-blur-xl flex items-center justify-center text-white transition-all duration-200 hover:scale-105 shadow-xl"
                    >
                      <Plus className="w-8 h-8" />
                    </button>
                    <div className="text-center space-y-0.5">
                      <p className="text-sm font-semibold text-white">Add Aether Account</p>
                      <p className="text-[11px] text-slate-400">Sign In or Register</p>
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
                className="p-7 rounded-2xl border border-white/15 backdrop-blur-xl space-y-4 max-w-lg mx-auto"
                style={{ backgroundColor: theme.glassTint }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-white">
                      {accountView === 'signin'
                        ? 'Aether Account Sign In'
                        : 'Create Aether Account'}
                    </h2>
                    <p className="text-xs text-slate-300 mt-0.5">
                      {cloudReady
                        ? 'Synced Aether Account with sequential #00001 tag'
                        : 'Configure config.js to enable Aether Accounts'}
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
                    Back
                  </button>
                </div>

                {!cloudReady && (
                  <p className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs text-amber-200">
                    Configure config.js to enable Aether Accounts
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
                      Gamertag (Assigned sequential #00001 tag)
                    </label>
                    <input
                      id="aether-gamertag"
                      data-controller-default="true"
                      type="text"
                      required
                      maxLength={24}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Choose a unique Gamertag..."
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
                        Checking Gamertag availability...
                      </p>
                    )}
                    {usernameFeedback && (
                      <p className="text-[11px] text-rose-300">{usernameFeedback}</p>
                    )}
                    {usernameStatus === 'available' && (
                      <p className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Gamertag available</span>
                      </p>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="aether-email" className="block text-xs text-slate-300">
                    Email
                  </label>
                  <input
                    id="aether-email"
                    data-controller-default={accountView === 'signin' ? 'true' : undefined}
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@gmail.com"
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
                    Password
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

                <div className="flex items-center justify-between pt-2">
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
                        <span>Create Aether Account</span>
                      </>
                    ) : (
                      <>
                        <LogIn className="w-3.5 h-3.5" />
                        <span>Already have an Aether Account?</span>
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
                        ? 'Connecting...'
                        : accountView === 'signin'
                          ? 'Sign In'
                          : 'Review Terms & Continue'}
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
                className="p-8 rounded-2xl border border-white/15 backdrop-blur-xl space-y-5 max-w-lg mx-auto text-center"
                style={{ backgroundColor: theme.glassTint }}
              >
                <div className="w-16 h-16 mx-auto rounded-2xl bg-sky-500/20 border border-sky-400/35 flex items-center justify-center shadow-lg">
                  <MailCheck className="w-8 h-8 text-sky-300" />
                </div>

                <div className="space-y-2.5">
                  <h2 className="font-display text-2xl font-semibold text-white">
                    Waiting for Confirmation
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                    We sent a confirmation link to{' '}
                    <span className="font-semibold text-white">
                      {pendingVerification.email}
                    </span>
                    . Open your email and click Confirm Account to continue.
                  </p>
                </div>

                <div className="inline-flex items-center justify-center gap-2.5 px-4 py-2 rounded-full bg-sky-500/10 border border-sky-400/25 text-xs font-medium text-sky-200">
                  <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse shadow-[0_0_8px_rgba(56,189,248,0.85)]" />
                  <span>
                    {busy ? 'Opening your Aether Account...' : 'Waiting for email confirmation...'}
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
                        ? `Resend Email (${resendCooldownSec}s)`
                        : 'Resend Email'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCancelVerification}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-45 border border-white/15 text-xs font-medium text-white transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back / Cancel</span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      <footer className="relative z-10 px-[clamp(20px,4vw,56px)] pb-5 flex items-center justify-between text-xs text-slate-300/80">
        <span>Aether Accounts · Encrypted local vault ready</span>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="dpad" layout={layout} />
            <span>Navigate</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="confirm" layout={layout} />
            <span>Select</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ControllerGlyph button="back" layout={layout} />
            <span>Back</span>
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
