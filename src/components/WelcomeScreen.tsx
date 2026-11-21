import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  LogIn,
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
import { pickLocalMediaFile } from '../utils/platformBridge';
import { evaluateTextSafety } from '../utils/safetyModeration';
import { signInCloudAccount, signUpCloudAccount } from '../utils/supabaseClient';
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

type AccountView = 'list' | 'signin' | 'signup';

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

  const cloudReady = isSupabaseConfigured();
  const { layout } = useController();
  const theme = CONSOLE_THEMES[themeId] || CONSOLE_THEMES['ps5-white-gold'];

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    audioEngine.setMusicScene('welcome');
  }, []);

  const handlePickWelcomeMusic = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    audioEngine.unlockAndStart();
    if (!onChangeWelcomeAudio) return;
    const picked = await pickLocalMediaFile('audio', welcomeAudioUrl);
    if (!picked) return;
    onChangeWelcomeAudio(picked.mediaUrl, picked.fileName);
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
        if (accountView !== 'list') {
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
      onAuthenticated(res.profile, res.refreshToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenTerms = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    if (!cloudReady) {
      setErrorMsg('Configure config.js to enable Aether Accounts.');
      return;
    }
    const safety = evaluateTextSafety(username.trim());
    if (!safety.allowed) {
      setErrorMsg(safety.reason || 'Gamertag rejected by safety policy.');
      return;
    }
    if (username.trim().length < 2 || !email.trim() || password.length < 6) {
      setErrorMsg('Enter a valid Gamertag (2+ chars), email, and password (6+ chars).');
      return;
    }
    setTermsOpen(true);
  };

  const handleConfirmTermsAndSignUp = async (acceptedAtIso: string) => {
    setTermsOpen(false);
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await signUpCloudAccount({
        email,
        password,
        username: username.trim(),
        termsAcceptedAt: acceptedAtIso,
      });
      onAuthenticated(res.profile, res.refreshToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Aether Account creation failed.');
    } finally {
      setBusy(false);
    }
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
                      placeholder="Choose a Gamertag..."
                      className="w-full bg-black/45 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none"
                    />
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
                    placeholder="player@example.com"
                    className="w-full bg-black/45 border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none"
                  />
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
                    disabled={busy || !cloudReady}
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
