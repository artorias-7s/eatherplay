import React from 'react';
import { ArrowRight, Clock, Gamepad2, Heart, Trash2, UserPlus, X } from 'lucide-react';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { UserProfile } from '../types/launcher';
import { ControllerGlyph } from './ControllerGlyph';
import { ProfileAvatar } from './StartupFlow';

interface ProfileSwitchModalProps {
  isOpen: boolean;
  profiles: UserProfile[];
  activeProfile: UserProfile | null;
  onClose: () => void;
  onSwitchProfile: (profile: UserProfile) => void;
  onDeleteProfile: (profileId: string) => void;
  onCreateNewProfile: () => void;
  onSwitchPlatform: () => void;
}

export const ProfileSwitchModal: React.FC<ProfileSwitchModalProps> = ({
  isOpen,
  profiles,
  activeProfile,
  onClose,
  onSwitchProfile,
  onDeleteProfile,
  onCreateNewProfile,
  onSwitchPlatform,
}) => {
  const { layout } = useController();

  useControllerScopeActions(
    'modal',
    {
      onBack: onClose,
    },
    isOpen,
  );

  if (!isOpen) return null;

  return (
    <div
      data-controller-scope="modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-switch-title"
    >
      <div className="w-full max-w-xl rounded-2xl bg-[#0B0F18] border border-white/10 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2
              id="profile-switch-title"
              className="font-display text-lg font-semibold text-white"
            >
              Player Profile
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              View player statistics, switch profiles, or change console platform
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile dialog"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto launcher-scroll">
          {/* Active Profile Spotlight & Stats */}
          {activeProfile && (
            <div className="p-4 rounded-xl bg-[#06080D] border border-white/10 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <ProfileAvatar profile={activeProfile} size="md" />
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-white truncate">
                      {activeProfile.name}
                    </p>
                    <p className="text-xs font-mono text-slate-400">
                      {activeProfile.tag}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  data-controller-default="true"
                  onClick={onSwitchPlatform}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors shrink-0"
                >
                  <Gamepad2 className="w-3.5 h-3.5" />
                  <span>Change Console</span>
                </button>
              </div>

              {/* Clean Unboxed Stats Grid */}
              <div className="grid grid-cols-2 gap-4 pt-3 border-t border-white/10">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <Clock className="w-3.5 h-3.5 text-blue-400" />
                    <span>Total Playtime</span>
                  </div>
                  <p className="font-display text-xl font-semibold text-white tabular-nums">
                    {activeProfile.totalPlaytime.toFixed(1)} hrs
                  </p>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <Heart className="w-3.5 h-3.5 text-blue-400" />
                    <span>Favorite Genre</span>
                  </div>
                  <p className="font-display text-xl font-semibold text-white truncate">
                    {activeProfile.favoriteGenre}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Saved Profiles List */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Switch Profile ({profiles.length})
            </h3>

            <div className="space-y-2">
              {profiles.map((prof) => {
                const isCurrent = activeProfile?.id === prof.id;
                return (
                  <div
                    key={prof.id}
                    className={`flex items-center justify-between gap-4 p-3 rounded-xl border transition-colors ${
                      isCurrent
                        ? 'bg-white/[0.06] border-white/25'
                        : 'bg-[#06080D] border-white/10 hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ProfileAvatar profile={prof} size="md" />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-white truncate">
                            {prof.name}
                          </span>
                          <span className="text-xs font-mono text-slate-400">
                            {prof.tag}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 tabular-nums truncate">
                          {prof.totalPlaytime.toFixed(1)} hrs played · {prof.favoriteGenre}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!isCurrent && (
                        <>
                          <button
                            type="button"
                            onClick={() => onDeleteProfile(prof.id)}
                            aria-label={`Delete ${prof.name}`}
                            className="p-2 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-white/5 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onSwitchProfile(prof)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D] transition-colors"
                          >
                            <span>Switch</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      {isCurrent && (
                        <span className="text-xs font-medium text-blue-400 pr-2">
                          Active
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-white/10 bg-[#080B12]">
          <div className="flex items-center gap-4 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>Select</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ControllerGlyph button="back" layout={layout} />
              <span>Close</span>
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onCreateNewProfile}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create New Profile</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
