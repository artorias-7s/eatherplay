import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Crown,
  LogOut,
  Phone,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Smile,
  Trash2,
  User,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  ChatMessage,
  FriendRecord,
  PartyGroup,
  PartyMessage,
  UserProfile,
} from '../types/launcher';
import { isSupabaseConfigured } from '../config';
import { useLanguage } from '../context/LanguageContext';
import { AvatarMedia } from './AvatarMedia';
import {
  captureScreenshotDataUrl,
  isElectronRuntime,
} from '../utils/platformBridge';
import { containsExternalUrl, evaluateTextSafety } from '../utils/safetyModeration';
import {
  ChatActivityKind,
  LivePresenceSnapshot,
  addPartyGroupMembers,
  applyLivePresenceToProfile,
  broadcastDmActivity,
  broadcastPartyActivity,
  createPartyGroup,
  deletePartyGroup,
  fetchEphemeralMessages,
  fetchFriendsAndInvites,
  fetchPartyGroups,
  fetchPartyMessages,
  getDmChannelName,
  getHiddenMessageIds,
  getPartyChannelName,
  hideMessageForUser,
  kickPartyGroupMember,
  leavePartyGroup,
  respondFriendInvite,
  retractChatMessage,
  retractPartyMessage,
  searchNonDevUsers,
  sendFriendInvite,
  sendModeratedChatMessage,
  sendPartyMessage,
  subscribeToAetherPresence,
  subscribeToChatMessages,
  subscribeToChatRoom,
  subscribeToPartyRoom,
  subscribeToProfilesUpdates,
  subscribeToUserPartiesRealtime,
} from '../utils/supabaseClient';
import {
  SearchableEmojiPicker,
  SearchableGifPicker,
  SmartGifImage,
  TypingDotsBubble,
} from './MediaPickers';
import { DisplayNameText, NameplateBackdrop } from './ProfileCosmetics';
import { ProfileEffectFrame } from './ProfileEffectFrame';
import { useVoiceState } from './VoicePartyBar';

interface ChatPanelProps {
  currentUser: UserProfile;
  unreadByFriend?: Record<string, number>;
  onClearUnread?: (friendId: string) => void;
  onActiveFriendChange?: (friendId: string | null) => void;
  onViewFriendProfile?: (friend: UserProfile) => void;
  onStartVoiceCall?: (friend: UserProfile) => void;
  onJoinPartyVoice?: (group: PartyGroup) => void;
  onNotify: (
    title: string,
    body: string,
    kind: 'friend' | 'message' | 'screenshot' | 'safety',
  ) => void;
}

function mergeDirectInsert(list: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  if (!incoming.id || list.some((m) => m.id === incoming.id)) return list;
  const optimisticIdx = list.findIndex(
    (m) =>
      m.id.startsWith('temp-') &&
      m.senderId === incoming.senderId &&
      m.recipientId === incoming.recipientId &&
      m.messageType === incoming.messageType &&
      m.body === incoming.body,
  );
  if (optimisticIdx >= 0) {
    return list.map((m, idx) => (idx === optimisticIdx ? incoming : m));
  }
  return [...list, incoming];
}

function mergePartyInsert(list: PartyMessage[], incoming: PartyMessage): PartyMessage[] {
  if (!incoming.id) return list;
  const existingIdx = list.findIndex((m) => m.id === incoming.id);
  if (existingIdx >= 0) {
    const current = list[existingIdx];
    if (
      current.content === incoming.content &&
      Boolean(current.isRetracted) === Boolean(incoming.isRetracted) &&
      current.mediaUrl === incoming.mediaUrl
    ) {
      return list;
    }
    return list.map((m, idx) => (idx === existingIdx ? incoming : m));
  }
  const optimisticIdx = list.findIndex(
    (m) =>
      m.id.startsWith('temp-') &&
      m.senderId === incoming.senderId &&
      m.groupId === incoming.groupId &&
      m.messageType === incoming.messageType &&
      (m.content || m.body) === (incoming.content || incoming.body),
  );
  if (optimisticIdx >= 0) {
    return list.map((m, idx) => (idx === optimisticIdx ? incoming : m));
  }
  return [...list, incoming];
}

function reconcileOptimistic<T extends { id: string }>(
  list: T[],
  tempId: string,
  confirmed: T,
): T[] {
  if (list.some((m) => m.id === confirmed.id)) {
    return list.filter((m) => m.id !== tempId);
  }
  if (list.some((m) => m.id === tempId)) {
    return list.map((m) => (m.id === tempId ? confirmed : m));
  }
  return [...list, confirmed];
}

function mergeSyncedDirectMessages(
  prev: ChatMessage[],
  fetched: ChatMessage[],
  currentUserId: string,
  friendId: string,
  retractedIds?: Set<string>,
  deletedIds?: Set<string>,
): { next: ChatMessage[]; changed: boolean; hasNewMessages: boolean } {
  const nowMs = Date.now();
  const prevById = new Map(prev.map((m) => [m.id, m]));
  let merged = fetched
    .filter((m) => !deletedIds?.has(m.id))
    .map((m) => {
      const existing = prevById.get(m.id);
      if (retractedIds?.has(m.id) || existing?.isRetracted) {
        return {
          ...m,
          isRetracted: true,
          body: '',
          mediaUrl: undefined,
          storagePath: undefined,
        };
      }
      return m;
    });

  for (const existing of prev) {
    if (deletedIds?.has(existing.id)) continue;
    const belongs =
      (existing.senderId === friendId && existing.recipientId === currentUserId) ||
      (existing.senderId === currentUserId && existing.recipientId === friendId);
    if (!belongs) continue;
    if (existing.id.startsWith('temp-')) {
      const alreadySaved = merged.some(
        (m) =>
          m.senderId === existing.senderId &&
          m.recipientId === existing.recipientId &&
          m.messageType === existing.messageType &&
          m.body === existing.body,
      );
      if (!alreadySaved) {
        merged = [...merged, existing];
      }
    } else if (!merged.some((m) => m.id === existing.id)) {
      const expiresMs = existing.expiresAt ? Date.parse(existing.expiresAt) : Number.POSITIVE_INFINITY;
      if (Number.isNaN(expiresMs) || expiresMs > nowMs) {
        merged = mergeDirectInsert(merged, existing);
      }
    }
  }

  const prevIds = new Set(prev.map((m) => m.id));
  const hasNewMessages = merged.some(
    (m) => !m.id.startsWith('temp-') && !prevIds.has(m.id),
  );

  if (merged.length === prev.length) {
    let identical = true;
    for (let i = 0; i < merged.length; i += 1) {
      const a = prev[i];
      const b = merged[i];
      if (
        a.id !== b.id ||
        a.body !== b.body ||
        Boolean(a.isRetracted) !== Boolean(b.isRetracted) ||
        a.mediaUrl !== b.mediaUrl
      ) {
        identical = false;
        break;
      }
    }
    if (identical) {
      return { next: prev, changed: false, hasNewMessages: false };
    }
  }

  return { next: merged, changed: true, hasNewMessages };
}

function mergeSyncedPartyMessages(
  prev: PartyMessage[],
  fetched: PartyMessage[],
  groupId: string,
  retractedIds?: Set<string>,
  deletedIds?: Set<string>,
): { next: PartyMessage[]; changed: boolean; hasNewMessages: boolean } {
  const prevById = new Map(prev.map((m) => [m.id, m]));
  let merged = fetched
    .filter((m) => !deletedIds?.has(m.id))
    .map((m) => {
      const existing = prevById.get(m.id);
      if (retractedIds?.has(m.id) || existing?.isRetracted) {
        return {
          ...m,
          isRetracted: true,
          content: '',
          body: '',
          gifUrl: undefined,
          screenshotUrl: undefined,
          mediaUrl: undefined,
        };
      }
      return m;
    });

  for (const existing of prev) {
    if (deletedIds?.has(existing.id)) continue;
    if (existing.groupId !== groupId) continue;
    if (existing.id.startsWith('temp-')) {
      const alreadySaved = merged.some(
        (m) =>
          m.senderId === existing.senderId &&
          m.groupId === existing.groupId &&
          m.messageType === existing.messageType &&
          (m.content || m.body) === (existing.content || existing.body),
      );
      if (!alreadySaved) {
        merged = [...merged, existing];
      }
    } else if (!merged.some((m) => m.id === existing.id)) {
      merged = mergePartyInsert(merged, existing);
    }
  }

  const prevIds = new Set(prev.map((m) => m.id));
  const hasNewMessages = merged.some(
    (m) => !m.id.startsWith('temp-') && !prevIds.has(m.id),
  );

  if (merged.length === prev.length) {
    let identical = true;
    for (let i = 0; i < merged.length; i += 1) {
      const a = prev[i];
      const b = merged[i];
      if (
        a.id !== b.id ||
        (a.content || a.body) !== (b.content || b.body) ||
        Boolean(a.isRetracted) !== Boolean(b.isRetracted) ||
        a.mediaUrl !== b.mediaUrl
      ) {
        identical = false;
        break;
      }
    }
    if (identical) {
      return { next: prev, changed: false, hasNewMessages: false };
    }
  }

  return { next: merged, changed: true, hasNewMessages };
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  currentUser,
  unreadByFriend,
  onClearUnread,
  onActiveFriendChange,
  onViewFriendProfile,
  onStartVoiceCall,
  onJoinPartyVoice,
  onNotify,
}) => {
  const [friends, setFriends] = useState<FriendRecord[]>([]);
  const [parties, setParties] = useState<PartyGroup[]>([]);
  const [selectedFriend, setSelectedFriend] = useState<UserProfile | null>(null);
  const [selectedParty, setSelectedParty] = useState<PartyGroup | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [partyMessages, setPartyMessages] = useState<PartyMessage[]>([]);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() =>
    getHiddenMessageIds(currentUser.id),
  );
  const [localUnread, setLocalUnread] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [draftMsg, setDraftMsg] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [showPartyCreator, setShowPartyCreator] = useState(false);
  const [showPartyInvitePicker, setShowPartyInvitePicker] = useState(false);
  const [showPartyMembers, setShowPartyMembers] = useState(false);
  const [managingPartyCardId, setManagingPartyCardId] = useState<string | null>(null);
  const [kickingMemberId, setKickingMemberId] = useState<string | null>(null);
  const [leavingPartyId, setLeavingPartyId] = useState<string | null>(null);
  const [confirmDisbandPartyId, setConfirmDisbandPartyId] = useState<string | null>(null);
  const [addingPartyMemberId, setAddingPartyMemberId] = useState<string | null>(null);
  const [partyNameInput, setPartyNameInput] = useState('');
  const [partySelectedIds, setPartySelectedIds] = useState<string[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const selfLeftPartyIdsRef = useRef<Set<string>>(new Set());
  const [presenceSnapshot, setPresenceSnapshot] = useState<LivePresenceSnapshot>({
    ready: false,
    map: {},
  });
  const [remoteActivities, setRemoteActivities] = useState<
    Record<string, { kind: Exclude<ChatActivityKind, 'idle'>; expiresAt: number }>
  >({});

  const selectedFriendRef = useRef<UserProfile | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const onClearUnreadRef = useRef(onClearUnread);
  onClearUnreadRef.current = onClearUnread;
  const lastBroadcastActivityRef = useRef<{
    targetKey: string;
    kind: ChatActivityKind;
    sentAt: number;
  }>({ targetKey: '', kind: 'idle', sentAt: 0 });
  const idleBroadcastTimerRef = useRef<number | null>(null);
  const dmMutationSeqRef = useRef(0);
  const partyMutationSeqRef = useRef(0);
  const retractedDirectIdsRef = useRef<Set<string>>(new Set());
  const retractedPartyIdsRef = useRef<Set<string>>(new Set());
  const deletedDirectIdsRef = useRef<Set<string>>(new Set());
  const deletedPartyIdsRef = useRef<Set<string>>(new Set());

  const voice = useVoiceState();
  const { t, tr } = useLanguage();
  const cloudReady = isSupabaseConfigured() && currentUser.isCloudAccount;

  useEffect(() => {
    setHiddenIds(getHiddenMessageIds(currentUser.id));
  }, [currentUser.id]);

  const scrollToBottom = () => {
    window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    });
  };

  const activeFriendId = selectedFriend?.id ?? null;
  const activePartyId = selectedParty?.id ?? null;

  useEffect(() => {
    selectedFriendRef.current = selectedFriend;
  }, [selectedFriend]);

  useEffect(() => {
    setRemoteActivities({});
  }, [activeFriendId, activePartyId]);

  useEffect(() => {
    if (Object.keys(remoteActivities).length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setRemoteActivities((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [uid, entry] of Object.entries(prev)) {
          if (entry.expiresAt > now) {
            next[uid] = entry;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [remoteActivities]);

  const emitOutgoingActivity = React.useCallback(
    (kind: ChatActivityKind, force = false) => {
      if (!cloudReady) return;
      const targetKey = activePartyId
        ? `party:${activePartyId}`
        : activeFriendId
          ? `dm:${activeFriendId}`
          : '';
      if (!targetKey) return;
      const now = Date.now();
      const last = lastBroadcastActivityRef.current;
      if (
        !force &&
        last.targetKey === targetKey &&
        last.kind === kind &&
        (kind === 'idle' || now - last.sentAt < 1800)
      ) {
        return;
      }
      lastBroadcastActivityRef.current = { targetKey, kind, sentAt: now };
      if (activePartyId) {
        void broadcastPartyActivity(currentUser.id, activePartyId, kind);
      } else if (activeFriendId) {
        void broadcastDmActivity(currentUser.id, activeFriendId, kind);
      }
    },
    [activeFriendId, activePartyId, cloudReady, currentUser.id],
  );

  useEffect(() => {
    if (idleBroadcastTimerRef.current) {
      window.clearTimeout(idleBroadcastTimerRef.current);
      idleBroadcastTimerRef.current = null;
    }

    if (!cloudReady || (!activeFriendId && !activePartyId)) {
      return;
    }

    if (showGifPicker) {
      emitOutgoingActivity('choosing_gif', true);
      const keepAlive = window.setInterval(() => {
        emitOutgoingActivity('choosing_gif', true);
      }, 2400);
      return () => {
        window.clearInterval(keepAlive);
        if (lastBroadcastActivityRef.current.kind === 'choosing_gif') {
          emitOutgoingActivity('idle', true);
        }
      };
    }

    if (draftMsg.trim().length > 0) {
      emitOutgoingActivity('typing');
      idleBroadcastTimerRef.current = window.setTimeout(() => {
        emitOutgoingActivity('idle', true);
      }, 3000);
      return () => {
        if (idleBroadcastTimerRef.current) {
          window.clearTimeout(idleBroadcastTimerRef.current);
          idleBroadcastTimerRef.current = null;
        }
      };
    }

    if (lastBroadcastActivityRef.current.kind !== 'idle') {
      emitOutgoingActivity('idle', true);
    }
    return undefined;
  }, [
    activeFriendId,
    activePartyId,
    cloudReady,
    draftMsg,
    emitOutgoingActivity,
    showGifPicker,
  ]);

  useEffect(() => {
    onActiveFriendChange?.(activeFriendId);
    if (activeFriendId) {
      onClearUnreadRef.current?.(activeFriendId);
      setLocalUnread((prev) => {
        if (!prev[activeFriendId]) return prev;
        const next = { ...prev };
        delete next[activeFriendId];
        return next;
      });
    }
    return () => {
      onActiveFriendChange?.(null);
    };
  }, [activeFriendId, onActiveFriendChange]);

  useEffect(() => {
    if (!onViewFriendProfile) return;
    const onOverlayY = () => {
      if (selectedFriendRef.current) {
        onViewFriendProfile(selectedFriendRef.current);
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      const friendCard = activeEl?.closest<HTMLElement>('[data-friend-id]');
      const targetId = friendCard?.dataset.friendId;
      if (targetId) {
        const match = friends.find((f) => f.profile.id === targetId)?.profile;
        if (match) onViewFriendProfile(match);
      }
    };
    window.addEventListener('aetherplay-overlay-y', onOverlayY);
    return () => window.removeEventListener('aetherplay-overlay-y', onOverlayY);
  }, [friends, onViewFriendProfile]);

  const refreshFriendsAndParties = async () => {
    if (!cloudReady) return;
    const [list, groupList] = await Promise.all([
      fetchFriendsAndInvites(currentUser.id),
      fetchPartyGroups(currentUser.id),
    ]);
    setFriends(list);
    setParties(groupList);
  };

  useEffect(() => {
    refreshFriendsAndParties();
  }, [currentUser.id, cloudReady]);

  useEffect(() => {
    if (!cloudReady) return;
    return subscribeToAetherPresence(currentUser.id, setPresenceSnapshot);
  }, [cloudReady, currentUser.id]);

  useEffect(() => {
    if (!cloudReady) return;
    return subscribeToUserPartiesRealtime(
      currentUser.id,
      `overlay-parties-${currentUser.id}`,
      () => {
        void fetchPartyGroups(currentUser.id).then((groupList) => {
          setParties(groupList);
          setSelectedParty((prev) => {
            if (!prev) return null;
            const updated = groupList.find((g) => g.id === prev.id);
            if (!updated) {
              if (!selfLeftPartyIdsRef.current.has(prev.id)) {
                onNotify(
                  tr('Removed from Party', 'Retiré du groupe'),
                  tr(
                    `You are no longer a member of ${prev.name}.`,
                    `Vous ne faites plus partie du groupe ${prev.name}.`,
                  ),
                  'friend',
                );
              }
              setShowPartyMembers(false);
              setShowPartyInvitePicker(false);
              return null;
            }
            return updated;
          });
        });
      },
    );
  }, [cloudReady, currentUser.id, onNotify, tr]);

  useEffect(() => {
    if (!cloudReady) return;
    return subscribeToProfilesUpdates(
      {
        onUpdate: (updated) => {
          setFriends((prev) =>
            prev.map((f) =>
              f.profile.id === updated.id ? { ...f, profile: updated } : f,
            ),
          );
          setSelectedFriend((prev) =>
            prev && prev.id === updated.id ? { ...prev, ...updated } : prev,
          );
          setParties((prev) =>
            prev.map((g) => ({
              ...g,
              members: g.members.map((m) => (m.id === updated.id ? updated : m)),
            })),
          );
          setSelectedParty((prev) =>
            prev
              ? {
                  ...prev,
                  members: prev.members.map((m) => (m.id === updated.id ? updated : m)),
                }
              : null,
          );
        },
        onDelete: (deletedUserId) => {
          setFriends((prev) => prev.filter((f) => f.profile.id !== deletedUserId));
          setSearchResults((prev) => prev.filter((u) => u.id !== deletedUserId));
          setLocalUnread((prev) => {
            if (!prev[deletedUserId]) return prev;
            const next = { ...prev };
            delete next[deletedUserId];
            return next;
          });
          if (selectedFriendRef.current?.id === deletedUserId) {
            setSelectedFriend(null);
            setMessages([]);
            setShowEmojiPicker(false);
            setShowGifPicker(false);
            onNotify(
              tr('Account Removed', 'Compte supprimé'),
              tr('This user deleted their Aether Account.', 'Cet utilisateur a supprimé son compte Aether.'),
              'friend',
            );
          }
          setParties((prev) =>
            prev.map((g) => ({
              ...g,
              members: g.members.filter((m) => m.id !== deletedUserId),
            })),
          );
          setSelectedParty((prev) =>
            prev
              ? {
                  ...prev,
                  members: prev.members.filter((m) => m.id !== deletedUserId),
                }
              : null,
          );
        },
      },
      'overlay-chat-profiles',
    );
  }, [cloudReady, onNotify]);

  useEffect(() => {
    if (!cloudReady || !activeFriendId) {
      setMessages([]);
      return;
    }

    let cancelled = false;
    let syncInFlight = false;
    const friendId = activeFriendId;

    const runSyncFetch = async (initialLoad: boolean) => {
      if (syncInFlight || cancelled) return;
      syncInFlight = true;
      const startMutationSeq = dmMutationSeqRef.current;
      try {
        const fetched = await fetchEphemeralMessages(currentUser.id, friendId);
        if (cancelled || dmMutationSeqRef.current !== startMutationSeq) return;
        let shouldScroll = initialLoad;
        let clearedUnread = false;

        setMessages((prev) => {
          const { next, changed, hasNewMessages } = mergeSyncedDirectMessages(
            prev,
            fetched,
            currentUser.id,
            friendId,
            retractedDirectIdsRef.current,
            deletedDirectIdsRef.current,
          );
          if (hasNewMessages) {
            shouldScroll = true;
            clearedUnread = next.some(
              (m) => m.senderId === friendId && !prev.some((p) => p.id === m.id),
            );
          }
          return changed ? next : prev;
        });

        if (clearedUnread) {
          onClearUnreadRef.current?.(friendId);
        }
        if (shouldScroll) {
          scrollToBottom();
        }
      } finally {
        syncInFlight = false;
      }
    };

    void runSyncFetch(true);

    const unsubscribeRoom = subscribeToChatRoom(
      currentUser.id,
      friendId,
      getDmChannelName(currentUser.id, friendId),
      {
        onInsert: (msg) => {
          if (cancelled) return;
          if (deletedDirectIdsRef.current.has(msg.id)) return;
          setRemoteActivities((prev) => {
            if (!prev[msg.senderId]) return prev;
            const next = { ...prev };
            delete next[msg.senderId];
            return next;
          });
          let added = false;
          setMessages((prev) => {
            const next = mergeDirectInsert(prev, msg);
            added = next !== prev;
            return next;
          });
          if (msg.senderId === friendId) {
            onClearUnreadRef.current?.(friendId);
          }
          if (added) {
            scrollToBottom();
          }
        },
        onUpdate: (msg) => {
          if (cancelled) return;
          if (msg.isRetracted) {
            retractedDirectIdsRef.current.add(msg.id);
          }
          setMessages((prev) => prev.map((m) => (m.id === msg.id ? msg : m)));
        },
        onDelete: (messageId) => {
          if (cancelled) return;
          deletedDirectIdsRef.current.add(messageId);
          retractedDirectIdsRef.current.delete(messageId);
          setMessages((prev) => prev.filter((m) => m.id !== messageId));
        },
        onActivity: (activity) => {
          if (cancelled || activity.userId !== friendId) return;
          setRemoteActivities((prev) => {
            if (activity.kind === 'idle') {
              if (!prev[activity.userId]) return prev;
              const next = { ...prev };
              delete next[activity.userId];
              return next;
            }
            return {
              ...prev,
              [activity.userId]: {
                kind: activity.kind,
                expiresAt: Date.now() + 4500,
              },
            };
          });
        },
      },
    );

    const syncIntervalId = window.setInterval(() => {
      if (!document.hidden) {
        void runSyncFetch(false);
      }
    }, 6000);
    const onVisibility = () => {
      if (!document.hidden) {
        void runSyncFetch(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(syncIntervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribeRoom();
    };
  }, [cloudReady, currentUser.id, activeFriendId]);

  useEffect(() => {
    if (!cloudReady || !activePartyId) {
      setPartyMessages([]);
      setShowPartyInvitePicker(false);
      setShowPartyMembers(false);
      return;
    }

    let cancelled = false;
    let syncInFlight = false;
    const groupId = activePartyId;

    const runSyncFetch = async (initialLoad: boolean) => {
      if (syncInFlight || cancelled) return;
      syncInFlight = true;
      const startMutationSeq = partyMutationSeqRef.current;
      try {
        const fetched = await fetchPartyMessages(groupId);
        if (cancelled || partyMutationSeqRef.current !== startMutationSeq) return;
        let shouldScroll = initialLoad;

        setPartyMessages((prev) => {
          const { next, changed, hasNewMessages } = mergeSyncedPartyMessages(
            prev,
            fetched,
            groupId,
            retractedPartyIdsRef.current,
            deletedPartyIdsRef.current,
          );
          if (hasNewMessages) {
            shouldScroll = true;
          }
          return changed ? next : prev;
        });

        if (shouldScroll) {
          scrollToBottom();
        }
      } finally {
        syncInFlight = false;
      }
    };

    void runSyncFetch(true);

    const unsubParty = subscribeToPartyRoom(groupId, getPartyChannelName(groupId), {
      onInsert: (msg) => {
        if (cancelled) return;
        if (deletedPartyIdsRef.current.has(msg.id)) return;
        setRemoteActivities((prev) => {
          if (!prev[msg.senderId]) return prev;
          const next = { ...prev };
          delete next[msg.senderId];
          return next;
        });
        let added = false;
        setPartyMessages((prev) => {
          const next = mergePartyInsert(prev, msg);
          added = next !== prev;
          return next;
        });
        if (added) {
          scrollToBottom();
        }
      },
      onUpdate: (msg) => {
        if (cancelled) return;
        if (msg.isRetracted) {
          retractedPartyIdsRef.current.add(msg.id);
        }
        setPartyMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? msg : m)),
        );
      },
      onDelete: (messageId) => {
        if (cancelled) return;
        deletedPartyIdsRef.current.add(messageId);
        retractedPartyIdsRef.current.delete(messageId);
        setPartyMessages((prev) => prev.filter((m) => m.id !== messageId));
      },
      onMembersChanged: (info) => {
        if (cancelled) return;
        if (info?.action === 'disbanded' || (info?.action === 'kicked' && info.targetUserId === currentUser.id)) {
          setParties((prev) => prev.filter((g) => g.id !== groupId));
          setSelectedParty((prev) => {
            if (prev?.id === groupId && !selfLeftPartyIdsRef.current.has(groupId)) {
              onNotify(
                info.action === 'disbanded'
                  ? tr('Party Disbanded', 'Groupe dissous')
                  : tr('Removed from Party', 'Exclu du groupe'),
                info.action === 'disbanded'
                  ? tr(`${prev.name} was disbanded by the creator.`, `${prev.name} a été dissous par le créateur.`)
                  : tr(`You were removed from ${prev.name}.`, `Vous avez été exclu de ${prev.name}.`),
                'friend',
              );
              setShowPartyMembers(false);
              setShowPartyInvitePicker(false);
              return null;
            }
            return prev?.id === groupId ? null : prev;
          });
          return;
        }
        void fetchPartyGroups(currentUser.id).then((groupList) => {
          if (cancelled) return;
          setParties(groupList);
          setSelectedParty((prev) => {
            if (!prev) return null;
            const updated = groupList.find((g) => g.id === prev.id);
            if (!updated) {
              if (!selfLeftPartyIdsRef.current.has(prev.id)) {
                onNotify(
                  tr('Removed from Party', 'Retiré du groupe'),
                  tr(
                    `You are no longer a member of ${prev.name}.`,
                    `Vous ne faites plus partie du groupe ${prev.name}.`,
                  ),
                  'friend',
                );
              }
              setShowPartyMembers(false);
              setShowPartyInvitePicker(false);
              return null;
            }
            return updated;
          });
        });
      },
      onActivity: (activity) => {
        if (cancelled || activity.userId === currentUser.id) return;
        setRemoteActivities((prev) => {
          if (activity.kind === 'idle') {
            if (!prev[activity.userId]) return prev;
            const next = { ...prev };
            delete next[activity.userId];
            return next;
          }
          return {
            ...prev,
            [activity.userId]: {
              kind: activity.kind,
              expiresAt: Date.now() + 4500,
            },
          };
        });
      },
    });

    const syncIntervalId = window.setInterval(() => {
      if (!document.hidden) {
        void runSyncFetch(false);
      }
    }, 6000);
    const onVisibility = () => {
      if (!document.hidden) {
        void runSyncFetch(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(syncIntervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubParty();
    };
  }, [cloudReady, currentUser.id, activePartyId]);

  useEffect(() => {
    if (!cloudReady || unreadByFriend) return;
    return subscribeToChatMessages(currentUser.id, 'chat-live-unread', {
      onInsert: (msg) => {
        const active = selectedFriendRef.current;
        if (msg.recipientId === currentUser.id && msg.senderId !== currentUser.id) {
          if (!active || active.id !== msg.senderId) {
            setLocalUnread((prev) => ({
              ...prev,
              [msg.senderId]: (prev[msg.senderId] || 0) + 1,
            }));
          }
        }
      },
    });
  }, [cloudReady, currentUser.id, unreadByFriend]);

  const lastDirectMessageId = messages[messages.length - 1]?.id ?? null;
  const lastPartyMessageId = partyMessages[partyMessages.length - 1]?.id ?? null;

  useEffect(() => {
    if (!activeFriendId && !activePartyId) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeFriendId, activePartyId, lastDirectMessageId, lastPartyMessageId]);

  const visibleDirectMessages = useMemo(
    () => messages.filter((m) => !hiddenIds.has(m.id)),
    [hiddenIds, messages],
  );
  const visiblePartyMessages = useMemo(
    () => partyMessages.filter((m) => !hiddenIds.has(m.id)),
    [hiddenIds, partyMessages],
  );

  const typingParticipants = useMemo(() => {
    const now = Date.now();
    const list: {
      id: string;
      username: string;
      avatarUrl?: string;
      avatarIsVideo?: boolean;
      accentColor?: string;
      kind: Exclude<ChatActivityKind, 'idle'>;
    }[] = [];

    if (selectedParty) {
      for (const [uid, entry] of Object.entries(remoteActivities)) {
        if (entry.expiresAt <= now || uid === currentUser.id) continue;
        const prof =
          selectedParty.members.find((m) => m.id === uid) ||
          friends.find((f) => f.profile.id === uid)?.profile;
        list.push({
          id: uid,
          username: prof?.username || tr('Squad Member', 'Membre du groupe'),
          avatarUrl: prof?.avatarUrl,
          avatarIsVideo: prof?.avatarIsVideo,
          accentColor: prof?.accentColor,
          kind: entry.kind,
        });
      }
    } else if (selectedFriend) {
      const entry = remoteActivities[selectedFriend.id];
      if (entry && entry.expiresAt > now) {
        list.push({
          id: selectedFriend.id,
          username: selectedFriend.username,
          avatarUrl: selectedFriend.avatarUrl,
          avatarIsVideo: selectedFriend.avatarIsVideo,
          accentColor: selectedFriend.accentColor,
          kind: entry.kind,
        });
      }
    }
    return list;
  }, [currentUser.id, friends, remoteActivities, selectedFriend, selectedParty]);

  useEffect(() => {
    if (typingParticipants.length === 0) return;
    scrollToBottom();
  }, [typingParticipants.length]);

  const handleSearchUsers = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    if (!cloudReady) return;
    try {
      const results = await searchNonDevUsers(searchQuery);
      setSearchResults(results.filter((u) => u.id !== currentUser.id));
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Search blocked by safety filter.', 'Recherche bloquée par le filtre de sécurité.'),
      );
    }
  };

  const handleInvite = async (targetId: string) => {
    try {
      await sendFriendInvite(currentUser.id, targetId);
      onNotify(
        tr('Friend Request Sent', 'Demande d’ami envoyée'),
        tr('Invitation delivered.', 'Invitation envoyée.'),
        'friend',
      );
      refreshFriendsAndParties();
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Unable to send invite.', 'Impossible d’envoyer l’invitation.'),
      );
    }
  };

  const handleRespondInvite = async (friendshipId: string, accept: boolean) => {
    await respondFriendInvite(friendshipId, accept);
    onNotify(
      accept ? tr('Friend Added', 'Ami ajouté') : tr('Request Declined', 'Demande refusée'),
      accept
        ? tr(
            'You can now chat and share overlay screenshots.',
            'Vous pouvez maintenant discuter et partager des captures.',
          )
        : tr('Invite removed.', 'Invitation supprimée.'),
      'friend',
    );
    refreshFriendsAndParties();
  };

  const handleCreateParty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudReady || !partyNameInput.trim()) return;
    try {
      const created = await createPartyGroup(
        partyNameInput,
        currentUser.id,
        partySelectedIds,
      );
      setParties((prev) => [created, ...prev]);
      setPartyNameInput('');
      setPartySelectedIds([]);
      setShowPartyCreator(false);
      setSelectedFriend(null);
      setSelectedParty(created);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Unable to create party.', 'Impossible de créer le groupe.'),
      );
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    if ((!selectedFriend && !selectedParty) || !draftMsg.trim()) return;

    if (containsExternalUrl(draftMsg)) {
      setErrorBanner(
        tr(
          'External links and file URLs are blocked in chat for community safety.',
          'Les liens externes et URL de fichiers sont bloqués dans le chat par mesure de sécurité.',
        ),
      );
      return;
    }

    const safety = evaluateTextSafety(draftMsg);
    if (!safety.allowed) {
      setErrorBanner(
        safety.reason ||
          tr(
            'Message blocked by child safety protection.',
            'Message bloqué par la protection des mineurs.',
          ),
      );
      onNotify(
        tr('Message Blocked', 'Message bloqué'),
        safety.reason || tr('Safety policy enforced.', 'Règle de sécurité appliquée.'),
        'safety',
      );
      return;
    }

    if (!cloudReady) return;
    const rawDraft = draftMsg;
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setDraftMsg('');
    setShowEmojiPicker(false);
    emitOutgoingActivity('idle', true);

    if (selectedParty) {
      const optimistic: PartyMessage = {
        id: tempId,
        groupId: selectedParty.id,
        senderId: currentUser.id,
        content: safety.sanitizedText,
        body: safety.sanitizedText,
        messageType: 'text',
        reactions: {},
        isRetracted: false,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      };
      setPartyMessages((prev) => [...prev, optimistic]);
      scrollToBottom();
      try {
        const sent = await sendPartyMessage({
          groupId: selectedParty.id,
          senderId: currentUser.id,
          body: safety.sanitizedText,
          messageType: 'text',
        });
        setPartyMessages((prev) => reconcileOptimistic(prev, tempId, sent));
      } catch (err) {
        setPartyMessages((prev) => prev.filter((m) => m.id !== tempId));
        setDraftMsg((prev) => prev || rawDraft);
        setErrorBanner(
          err instanceof Error
            ? err.message
            : tr('Unable to send message.', 'Impossible d’envoyer le message.'),
        );
      }
      return;
    }

    if (!selectedFriend) return;
    const optimistic: ChatMessage = {
      id: tempId,
      senderId: currentUser.id,
      recipientId: selectedFriend.id,
      body: safety.sanitizedText,
      messageType: 'text',
      reactions: {},
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    };

    setMessages((prev) => [...prev, optimistic]);
    scrollToBottom();

    try {
      const sent = await sendModeratedChatMessage({
        senderId: currentUser.id,
        recipientId: selectedFriend.id,
        body: safety.sanitizedText,
        messageType: 'text',
      });
      setMessages((prev) => reconcileOptimistic(prev, tempId, sent));
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setDraftMsg((prev) => prev || rawDraft);
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Unable to send message.', 'Impossible d’envoyer le message.'),
      );
    }
  };

  const handleSendGif = async (gifUrl: string, title: string) => {
    if ((!selectedFriend && !selectedParty) || !cloudReady) return;
    setShowGifPicker(false);
    emitOutgoingActivity('idle', true);
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    if (selectedParty) {
      const optimistic: PartyMessage = {
        id: tempId,
        groupId: selectedParty.id,
        senderId: currentUser.id,
        content: title,
        body: title,
        messageType: 'gif',
        gifUrl,
        mediaUrl: gifUrl,
        reactions: {},
        isRetracted: false,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      };
      setPartyMessages((prev) => [...prev, optimistic]);
      scrollToBottom();
      try {
        const sent = await sendPartyMessage({
          groupId: selectedParty.id,
          senderId: currentUser.id,
          body: title,
          messageType: 'gif',
          mediaUrl: gifUrl,
        });
        setPartyMessages((prev) => reconcileOptimistic(prev, tempId, sent));
      } catch (err) {
        setPartyMessages((prev) => prev.filter((m) => m.id !== tempId));
        setErrorBanner(err instanceof Error ? err.message : tr('GIF blocked.', 'GIF bloqué.'));
      }
      return;
    }

    if (!selectedFriend) return;
    const optimistic: ChatMessage = {
      id: tempId,
      senderId: currentUser.id,
      recipientId: selectedFriend.id,
      body: title,
      messageType: 'gif',
      mediaUrl: gifUrl,
      reactions: {},
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    };

    setMessages((prev) => [...prev, optimistic]);
    scrollToBottom();

    try {
      const sent = await sendModeratedChatMessage({
        senderId: currentUser.id,
        recipientId: selectedFriend.id,
        body: title,
        messageType: 'gif',
        mediaUrl: gifUrl,
      });
      setMessages((prev) => reconcileOptimistic(prev, tempId, sent));
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setErrorBanner(err instanceof Error ? err.message : tr('GIF blocked.', 'GIF bloqué.'));
    }
  };

  const handleSendOverlayScreenshot = async () => {
    if (!selectedFriend && !selectedParty) return;
    let tempId = '';
    try {
      const shot = await captureScreenshotDataUrl();
      onNotify(
        tr('Screenshot Captured', 'Capture enregistrée'),
        tr('Sending in-game capture...', 'Envoi de la capture en jeu...'),
        'screenshot',
      );
      if (!cloudReady) return;
      tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      if (selectedParty) {
        const optimistic: PartyMessage = {
          id: tempId,
          groupId: selectedParty.id,
          senderId: currentUser.id,
          content: tr('In-game screenshot', 'Capture d’écran en jeu'),
          body: tr('In-game screenshot', 'Capture d’écran en jeu'),
          messageType: 'screenshot',
          screenshotUrl: shot.dataUrl,
          mediaUrl: shot.dataUrl,
          reactions: {},
          isRetracted: false,
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        };
        setPartyMessages((prev) => [...prev, optimistic]);
        scrollToBottom();
        const sent = await sendPartyMessage({
          groupId: selectedParty.id,
          senderId: currentUser.id,
          body: tr('In-game screenshot', 'Capture d’écran en jeu'),
          messageType: 'screenshot',
          screenshotDataUrl: shot.dataUrl,
        });
        setPartyMessages((prev) => reconcileOptimistic(prev, tempId, sent));
        return;
      }

      if (!selectedFriend) return;
      const optimistic: ChatMessage = {
        id: tempId,
        senderId: currentUser.id,
        recipientId: selectedFriend.id,
        body: tr('In-game screenshot', 'Capture d’écran en jeu'),
        messageType: 'screenshot',
        mediaUrl: shot.dataUrl,
        reactions: {},
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      };
      setMessages((prev) => [...prev, optimistic]);
      scrollToBottom();

      const sent = await sendModeratedChatMessage({
        senderId: currentUser.id,
        recipientId: selectedFriend.id,
        body: tr('In-game screenshot', 'Capture d’écran en jeu'),
        messageType: 'screenshot',
        screenshotDataUrl: shot.dataUrl,
      });
      setMessages((prev) => reconcileOptimistic(prev, tempId, sent));
    } catch (err) {
      if (tempId) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setPartyMessages((prev) => prev.filter((m) => m.id !== tempId));
      }
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Screenshot capture failed.', 'Échec de la capture d’écran.'),
      );
    }
  };

  const handleRetractDirect = async (m: ChatMessage) => {
    if (!cloudReady || m.id.startsWith('temp-')) return;
    dmMutationSeqRef.current += 1;
    retractedDirectIdsRef.current.add(m.id);
    const snapshot = m;
    setMessages((prev) =>
      prev.map((it) =>
        it.id === m.id
          ? { ...it, isRetracted: true, body: '', mediaUrl: undefined, storagePath: undefined }
          : it,
      ),
    );
    const result = await retractChatMessage(m.id, m.storagePath, {
      senderId: m.senderId,
      recipientId: m.recipientId,
    });
    if (!result.ok) {
      retractedDirectIdsRef.current.delete(m.id);
      setMessages((prev) => prev.map((it) => (it.id === m.id ? snapshot : it)));
      setErrorBanner(
        result.error || tr('Unable to unsend message.', 'Impossible d’annuler l’envoi du message.'),
      );
      return;
    }
    if (result.mode === 'deleted') {
      retractedDirectIdsRef.current.delete(m.id);
      deletedDirectIdsRef.current.add(m.id);
      setMessages((prev) => prev.filter((it) => it.id !== m.id));
    }
  };

  const handleRetractParty = async (m: PartyMessage) => {
    if (!cloudReady || m.id.startsWith('temp-')) return;
    partyMutationSeqRef.current += 1;
    retractedPartyIdsRef.current.add(m.id);
    const snapshot = m;
    setPartyMessages((prev) =>
      prev.map((it) =>
        it.id === m.id
          ? {
              ...it,
              isRetracted: true,
              content: '',
              body: '',
              gifUrl: undefined,
              screenshotUrl: undefined,
              mediaUrl: undefined,
            }
          : it,
      ),
    );
    const result = await retractPartyMessage(
      m.id,
      m.groupId,
      m.screenshotUrl || m.mediaUrl,
    );
    if (!result.ok) {
      retractedPartyIdsRef.current.delete(m.id);
      setPartyMessages((prev) => prev.map((it) => (it.id === m.id ? snapshot : it)));
      setErrorBanner(
        result.error || tr('Unable to unsend message.', 'Impossible d’annuler l’envoi du message.'),
      );
      return;
    }
    if (result.mode === 'deleted') {
      retractedPartyIdsRef.current.delete(m.id);
      deletedPartyIdsRef.current.add(m.id);
      setPartyMessages((prev) => prev.filter((it) => it.id !== m.id));
    }
  };

  const pendingIncoming = friends.filter((f) => f.relationStatus === 'pending_incoming');
  const acceptedFriends = useMemo(() => {
    const rank = (s: UserProfile['status']) =>
      s === 'in_game' ? 0 : s === 'online' ? 1 : 2;
    return friends
      .filter((f) => f.relationStatus === 'accepted')
      .map((f) => ({
        ...f,
        profile: applyLivePresenceToProfile(f.profile, presenceSnapshot),
      }))
      .sort((a, b) => rank(a.profile.status) - rank(b.profile.status));
  }, [friends, presenceSnapshot]);

  const effectiveSelectedFriend = useMemo(
    () =>
      selectedFriend
        ? applyLivePresenceToProfile(selectedFriend, presenceSnapshot)
        : null,
    [presenceSnapshot, selectedFriend],
  );

  const handleLeaveParty = async (group: PartyGroup) => {
    if (leavingPartyId === group.id) return;
    setErrorBanner(null);
    setLeavingPartyId(group.id);
    selfLeftPartyIdsRef.current.add(group.id);
    try {
      await leavePartyGroup(group.id, currentUser.id);
      setParties((prev) => prev.filter((g) => g.id !== group.id));
      if (selectedParty?.id === group.id) {
        setSelectedParty(null);
        setShowPartyMembers(false);
        setShowPartyInvitePicker(false);
      }
      if (managingPartyCardId === group.id) {
        setManagingPartyCardId(null);
      }
      setConfirmDisbandPartyId(null);
      onNotify(
        tr('Left Party Group', 'Groupe quitté'),
        tr(`You left ${group.name}.`, `Vous avez quitté ${group.name}.`),
        'friend',
      );
    } catch (err) {
      selfLeftPartyIdsRef.current.delete(group.id);
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Unable to leave party group.', 'Impossible de quitter le groupe.'),
      );
    } finally {
      setLeavingPartyId(null);
    }
  };

  const handleKickMember = async (group: PartyGroup, member: UserProfile) => {
    if (group.creatorId !== currentUser.id || member.id === currentUser.id) return;
    if (kickingMemberId) return;
    setErrorBanner(null);
    setKickingMemberId(member.id);
    try {
      await kickPartyGroupMember(group.id, currentUser.id, member.id);
      setParties((prev) =>
        prev.map((g) =>
          g.id === group.id
            ? { ...g, members: g.members.filter((m) => m.id !== member.id) }
            : g,
        ),
      );
      setSelectedParty((prev) =>
        prev && prev.id === group.id
          ? { ...prev, members: prev.members.filter((m) => m.id !== member.id) }
          : prev,
      );
      onNotify(
        tr('Member Kicked', 'Membre exclu'),
        tr(`${member.username} was removed from ${group.name}.`, `${member.username} a été exclu de ${group.name}.`),
        'friend',
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Unable to kick member from party.', 'Impossible d’exclure ce membre du groupe.'),
      );
    } finally {
      setKickingMemberId(null);
    }
  };

  const handleDisbandParty = async (group: PartyGroup) => {
    if (group.creatorId !== currentUser.id || leavingPartyId === group.id) return;
    setErrorBanner(null);
    setLeavingPartyId(group.id);
    selfLeftPartyIdsRef.current.add(group.id);
    try {
      await deletePartyGroup(group.id);
      setParties((prev) => prev.filter((g) => g.id !== group.id));
      if (selectedParty?.id === group.id) {
        setSelectedParty(null);
        setShowPartyMembers(false);
        setShowPartyInvitePicker(false);
      }
      if (managingPartyCardId === group.id) {
        setManagingPartyCardId(null);
      }
      setConfirmDisbandPartyId(null);
      onNotify(
        tr('Party Disbanded', 'Groupe dissous'),
        tr(`${group.name} has been deleted.`, `${group.name} a été supprimé.`),
        'friend',
      );
    } catch (err) {
      selfLeftPartyIdsRef.current.delete(group.id);
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Unable to disband party group.', 'Impossible de dissoudre le groupe.'),
      );
    } finally {
      setLeavingPartyId(null);
    }
  };

  const handleAddFriendToParty = async (friend: UserProfile) => {
    if (!selectedParty || !cloudReady || addingPartyMemberId) return;
    setAddingPartyMemberId(friend.id);
    setErrorBanner(null);
    try {
      const addedProfiles = await addPartyGroupMembers(selectedParty.id, [friend.id]);
      const addedUser = addedProfiles[0] || friend;
      setParties((prev) =>
        prev.map((g) =>
          g.id === selectedParty.id && !g.members.some((m) => m.id === addedUser.id)
            ? { ...g, members: [...g.members, addedUser] }
            : g,
        ),
      );
      setSelectedParty((prev) =>
        prev && prev.id === selectedParty.id && !prev.members.some((m) => m.id === addedUser.id)
          ? { ...prev, members: [...prev.members, addedUser] }
          : prev,
      );
      setShowPartyInvitePicker(false);
      onNotify(
        tr('Added to Party', 'Ajouté au groupe'),
        tr(`${friend.username} joined ${selectedParty.name}.`, `${friend.username} a rejoint ${selectedParty.name}.`),
        'friend',
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Unable to add friend to party.', 'Impossible d’ajouter l’ami au groupe.'),
      );
    } finally {
      setAddingPartyMemberId(null);
    }
  };

  const renderAvatarCircle = (u: UserProfile, sizeClass = 'w-8 h-8') => {
    const speaking = Boolean(voice.speakingMap[u.id]);
    return (
      <ProfileEffectFrame effect={u.profileEffect} className={sizeClass}>
        <div
          className={`relative w-full h-full rounded-full overflow-hidden bg-[#06080D] shrink-0 flex items-center justify-center ${
            speaking
              ? 'ring-2 ring-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
              : 'border border-white/20'
          }`}
        >
          <AvatarMedia
            src={u.avatarUrl}
            isVideo={u.avatarIsVideo}
            alt={u.username}
            fallbackText={u.username}
            accentColor={u.accentColor}
            fallbackClassName="w-full h-full flex items-center justify-center text-xs font-bold text-white"
          />
        </div>
      </ProfileEffectFrame>
    );
  };

  return (
    <div className="h-full grid grid-cols-1 md:grid-cols-12 gap-4 min-h-[420px]">
      <div className="md:col-span-4 flex flex-col gap-3 border-r border-white/10 pr-0 md:pr-4">
        {!cloudReady && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200 leading-relaxed">
            {!isSupabaseConfigured()
              ? t('Configure Supabase (.env) to enable Aether Accounts')
              : tr(
                  'Sign in with an Aether Account to search players, add friends, and use 24-hour ephemeral chat.',
                  'Connectez-vous avec un compte Aether pour rechercher des joueurs, ajouter des amis et utiliser le chat éphémère 24 h.',
                )}
          </div>
        )}

        <form onSubmit={handleSearchUsers} className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tr('Gamertag or #00001...', 'Gamertag ou #00001...')}
              disabled={!cloudReady}
              className="w-full bg-black/45 border border-white/10 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 disabled:opacity-45"
            />
          </div>
          <button
            type="submit"
            disabled={!cloudReady}
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 text-xs font-medium text-white"
          >
            {tr('Find', 'Chercher')}
          </button>
        </form>

        {searchResults.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">
              {tr('Search Results', 'Résultats de recherche')}
            </p>
            {searchResults.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/35 border border-white/10"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{u.username}</p>
                  <p className="text-[11px] font-mono text-slate-400">{u.tagCode}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleInvite(u.id)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
                  aria-label={tr(`Add ${u.username}`, `Ajouter ${u.username}`)}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {pendingIncoming.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wider text-blue-300">
              {tr('Friend Invites', 'Demandes d’amis')} ({pendingIncoming.length})
            </p>
            {pendingIncoming.map((item) => (
              <div
                key={item.friendshipId}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-blue-500/10 border border-blue-400/25"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">
                    {item.profile.username}
                  </p>
                  <p className="text-[11px] font-mono text-slate-300">
                    {item.profile.tagCode}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleRespondInvite(item.friendshipId, true)}
                    aria-label={tr('Accept friend invite', 'Accepter la demande d’ami')}
                    className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRespondInvite(item.friendshipId, false)}
                    aria-label={tr('Decline friend invite', 'Refuser la demande d’ami')}
                    className="p-1.5 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto launcher-scroll space-y-3">
          <div className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">
              {t('Friends')} ({acceptedFriends.length})
            </p>
            {acceptedFriends.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-500 space-y-1">
                <Users className="w-5 h-5 mx-auto text-slate-600" />
                <p>{tr('No friends added yet', 'Aucun ami ajouté pour le moment')}</p>
              </div>
            ) : (
              acceptedFriends.map((f) => {
                const active = selectedFriend?.id === f.profile.id && !selectedParty;
                const unreadCount =
                  unreadByFriend?.[f.profile.id] ?? localUnread[f.profile.id] ?? 0;
                return (
                  <div
                    key={f.friendshipId}
                    className={`relative overflow-hidden flex items-center gap-1 p-1.5 rounded-xl border transition-colors ${
                      active
                        ? 'bg-white/15 border-white/30'
                        : 'bg-black/30 border-white/10 hover:border-white/20'
                    }`}
                  >
                    <NameplateBackdrop
                      nameplate={f.profile.nameplate}
                      accentColor={f.profile.accentColor}
                      compact
                    />
                    <button
                      type="button"
                      data-friend-id={f.profile.id}
                      onClick={() => {
                        setSelectedParty(null);
                        setSelectedFriend(f.profile);
                      }}
                      className="relative z-10 flex-1 min-w-0 text-left p-0.5 flex items-center gap-2"
                    >
                      {renderAvatarCircle(f.profile)}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-white truncate">
                          <DisplayNameText
                            username={f.profile.username}
                            fontId={f.profile.displayNameFont}
                            nameplate={f.profile.nameplate}
                          />{' '}
                          <span className="font-mono text-slate-300">
                            {f.profile.tagCode}
                          </span>
                        </p>
                        <p
                          className={`text-[11px] truncate flex items-center gap-1.5 ${
                            f.profile.status === 'in_game'
                              ? 'text-sky-300'
                              : f.profile.status === 'online'
                                ? 'text-emerald-300'
                                : 'text-slate-500'
                          }`}
                        >
                          <span
                            className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${
                              f.profile.status === 'in_game'
                                ? 'bg-sky-400'
                                : f.profile.status === 'online'
                                  ? 'bg-emerald-400'
                                  : 'bg-slate-500'
                            }`}
                          />
                          <span className="truncate">
                            {f.profile.status === 'in_game' && f.profile.currentGame
                              ? tr(`Playing ${f.profile.currentGame}`, `Joue à ${f.profile.currentGame}`)
                              : f.profile.status === 'online'
                                ? tr('Online', 'En ligne')
                                : tr('Disconnected / Offline', 'Déconnecté / Hors ligne')}
                          </span>
                        </p>
                      </div>
                      {unreadCount > 0 && (
                        <span className="min-w-5 h-5 px-1.5 rounded-full bg-sky-500 text-[10px] font-bold text-white flex items-center justify-center tabular-nums shrink-0">
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                      )}
                    </button>
                    {onStartVoiceCall && (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => onStartVoiceCall(f.profile)}
                        title={tr(`Voice Call ${f.profile.username}`, `Appeler ${f.profile.username}`)}
                        aria-label={tr(`Voice Call ${f.profile.username}`, `Appeler ${f.profile.username}`)}
                        className="relative z-10 shrink-0 p-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/25 border border-emerald-400/25 text-emerald-200 transition-colors"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onViewFriendProfile && (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => onViewFriendProfile(f.profile)}
                        title={tr(`View ${f.profile.username}'s Profile`, `Voir le profil de ${f.profile.username}`)}
                        aria-label={tr(`View ${f.profile.username} profile`, `Voir le profil de ${f.profile.username}`)}
                        className="relative z-10 shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white transition-colors"
                      >
                        <User className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="space-y-1.5 pt-2 border-t border-white/10">
            <div className="flex items-center justify-between">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                {tr('Party Groups', 'Groupes')} ({parties.length})
              </p>
              <button
                type="button"
                disabled={!cloudReady}
                onClick={() => setShowPartyCreator((s) => !s)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-white"
              >
                <Plus className="w-3 h-3" />
                <span>{tr('New', 'Nouveau')}</span>
              </button>
            </div>

            {showPartyCreator && (
              <form
                onSubmit={handleCreateParty}
                className="p-2.5 rounded-xl bg-black/50 border border-white/15 space-y-2"
              >
                <input
                  type="text"
                  value={partyNameInput}
                  onChange={(e) => setPartyNameInput(e.target.value)}
                  placeholder={tr('Party name...', 'Nom du groupe...')}
                  maxLength={40}
                  className="w-full bg-[#06080D] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
                {acceptedFriends.map((f) => {
                  const checked = partySelectedIds.includes(f.profile.id);
                  return (
                    <button
                      key={`ov-p-${f.profile.id}`}
                      type="button"
                      onClick={() =>
                        setPartySelectedIds((prev) =>
                          checked
                            ? prev.filter((id) => id !== f.profile.id)
                            : [...prev, f.profile.id],
                        )
                      }
                      className={`w-full flex items-center justify-between px-2 py-1 rounded-md border text-[11px] ${
                        checked
                          ? 'bg-sky-500/20 border-sky-400/45 text-white'
                          : 'bg-[#06080D] border-white/10 text-slate-300'
                      }`}
                    >
                      <span className="truncate">{f.profile.username}</span>
                      {checked && <Check className="w-3 h-3 text-sky-300" />}
                    </button>
                  );
                })}
                <button
                  type="submit"
                  disabled={partyNameInput.trim().length < 2}
                  className="w-full py-1.5 rounded-lg bg-white text-[#06080D] text-[11px] font-semibold disabled:opacity-45"
                >
                  {tr('Create Party', 'Créer le groupe')}
                </button>
              </form>
            )}

            {parties.map((g) => {
              const active = selectedParty?.id === g.id;
              const isCreator = g.creatorId === currentUser.id;
              const membersOpen = managingPartyCardId === g.id;
              return (
                <div
                  key={g.id}
                  className={`p-1.5 rounded-xl border transition-colors space-y-1.5 ${
                    active
                      ? 'bg-white/15 border-white/30'
                      : 'bg-black/30 border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFriend(null);
                        setSelectedParty(g);
                        setShowPartyMembers(false);
                      }}
                      className="flex-1 min-w-0 text-left p-1"
                    >
                      <div className="flex items-center gap-1">
                        <p className="text-xs font-semibold text-white truncate">{g.name}</p>
                        {isCreator && (
                          <Crown className="w-3 h-3 text-amber-300 shrink-0" />
                        )}
                      </div>
                      <p className="text-[10px] text-slate-400 truncate">
                        {g.members.length} {tr('members', 'membres')}
                      </p>
                    </button>
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        setManagingPartyCardId((prev) => (prev === g.id ? null : g.id));
                        void fetchPartyGroups(currentUser.id).then((groupList) => {
                          setParties(groupList);
                        });
                      }}
                      title={tr('View & Manage Members', 'Voir et gérer les membres')}
                      className={`shrink-0 p-1.5 rounded-lg border transition-colors ${
                        membersOpen
                          ? 'bg-amber-500/20 border-amber-400/45 text-amber-100'
                          : 'bg-white/5 hover:bg-white/15 border-white/10 text-slate-300'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                    </button>
                    {onJoinPartyVoice && (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => onJoinPartyVoice(g)}
                        title={tr(`Join ${g.name} Voice`, `Rejoindre le vocal ${g.name}`)}
                        className="shrink-0 p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/30 text-emerald-200"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={leavingPartyId === g.id}
                      onClick={() => void handleLeaveParty(g)}
                      title={tr(`Quit ${g.name}`, `Quitter ${g.name}`)}
                      className="shrink-0 p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-400/30 text-rose-200"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {membersOpen && (
                    <div className="pt-1.5 border-t border-white/10 space-y-1">
                      {g.members.map((rawMember) => {
                        const member = applyLivePresenceToProfile(rawMember, presenceSnapshot);
                        const memberIsCreator = member.id === g.creatorId;
                        const isSelf = member.id === currentUser.id;
                        const canKick = isCreator && !isSelf;
                        return (
                          <div
                            key={`ov-card-mem-${g.id}-${member.id}`}
                            className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-[#06080D] border border-white/10"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              {renderAvatarCircle(member, 'w-5 h-5')}
                              <DisplayNameText
                                username={member.username}
                                fontId={member.displayNameFont}
                                nameplate={member.nameplate}
                                className="text-[11px] font-medium text-white truncate"
                              />
                              {memberIsCreator && (
                                <Crown className="w-2.5 h-2.5 text-amber-300 shrink-0" />
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {onViewFriendProfile && !isSelf && (
                                <button
                                  type="button"
                                  onClick={() => onViewFriendProfile(member)}
                                  className="p-1 rounded bg-white/5 hover:bg-white/15 text-slate-300"
                                  title={tr(`View ${member.username}'s Profile`, `Voir le profil de ${member.username}`)}
                                >
                                  <User className="w-3 h-3" />
                                </button>
                              )}
                              {canKick && (
                                <button
                                  type="button"
                                  disabled={kickingMemberId === member.id}
                                  onClick={() => void handleKickMember(g, member)}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 disabled:opacity-45 border border-rose-400/35 text-[10px] font-semibold text-rose-200"
                                >
                                  <UserMinus className="w-2.5 h-2.5" />
                                  <span>{tr('Kick', 'Exclure')}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="md:col-span-8 flex flex-col justify-between gap-3">
        {selectedFriend || selectedParty ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/10">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {selectedParty ? (
                    selectedParty.name
                  ) : effectiveSelectedFriend ? (
                    <DisplayNameText
                      username={effectiveSelectedFriend.username}
                      fontId={effectiveSelectedFriend.displayNameFont}
                      nameplate={effectiveSelectedFriend.nameplate}
                    />
                  ) : null}{' '}
                  {effectiveSelectedFriend && (
                    <span className="font-mono text-xs text-slate-400">
                      {effectiveSelectedFriend.tagCode}
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-slate-400 truncate flex items-center gap-1.5">
                  {effectiveSelectedFriend ? (
                    <>
                      <span
                        className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${
                          effectiveSelectedFriend.status === 'in_game'
                            ? 'bg-sky-400'
                            : effectiveSelectedFriend.status === 'online'
                              ? 'bg-emerald-400'
                              : 'bg-slate-500'
                        }`}
                      />
                      <span className="truncate">
                        {effectiveSelectedFriend.status === 'in_game' &&
                        effectiveSelectedFriend.currentGame
                          ? tr(
                              `Playing ${effectiveSelectedFriend.currentGame} · 24h ephemeral chat`,
                              `Joue à ${effectiveSelectedFriend.currentGame} · chat éphémère 24 h`,
                            )
                          : effectiveSelectedFriend.status === 'online'
                            ? tr('Online · 24h ephemeral chat', 'En ligne · chat éphémère 24 h')
                            : tr(
                                'Disconnected / Offline · 24h ephemeral chat',
                                'Déconnecté / Hors ligne · chat éphémère 24 h',
                              )}
                      </span>
                    </>
                  ) : (
                    tr(
                      'Messages & screenshots auto-delete permanently after 24 hours',
                      'Les messages et captures disparaissent définitivement après 24 heures',
                    )
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {selectedFriend && onStartVoiceCall && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => onStartVoiceCall(selectedFriend)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[11px] font-medium text-emerald-100 whitespace-nowrap transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>{tr('Voice Call', 'Appel vocal')}</span>
                  </button>
                )}
                {selectedParty && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => {
                      setShowPartyMembers((s) => {
                        const next = !s;
                        if (next) {
                          setShowPartyInvitePicker(false);
                          void fetchPartyGroups(currentUser.id).then((groupList) => {
                            setParties(groupList);
                            setSelectedParty((prev) =>
                              prev ? groupList.find((g) => g.id === prev.id) || null : null,
                            );
                          });
                        }
                        return next;
                      });
                    }}
                    title={tr('View & Manage Party Members', 'Voir et gérer les membres du groupe')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors ${
                      showPartyMembers
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                        : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5 text-amber-300" />
                    <span>
                      {tr('Members', 'Membres')} ({selectedParty.members.length})
                    </span>
                  </button>
                )}
                {selectedParty && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => {
                      setShowPartyInvitePicker((s) => !s);
                      setShowPartyMembers(false);
                    }}
                    title={tr('Add Friend to Party', 'Ajouter un ami au groupe')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors ${
                      showPartyInvitePicker
                        ? 'bg-sky-500/25 border-sky-400/50 text-sky-100'
                        : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5 text-sky-300" />
                    <span>{t('Add')}</span>
                  </button>
                )}
                {selectedParty && onJoinPartyVoice && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => onJoinPartyVoice(selectedParty)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[11px] font-medium text-emerald-100 whitespace-nowrap transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>{t('Join Voice')}</span>
                  </button>
                )}
                {selectedParty && (
                  <button
                    type="button"
                    data-focusable="true"
                    disabled={leavingPartyId === selectedParty.id}
                    onClick={() => void handleLeaveParty(selectedParty)}
                    title={tr('Quit Group', 'Quitter le groupe')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-400/30 text-[11px] font-medium text-rose-200 whitespace-nowrap transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{tr('Quit', 'Quitter')}</span>
                  </button>
                )}
                {selectedFriend && onViewFriendProfile && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => onViewFriendProfile(selectedFriend)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-medium text-white whitespace-nowrap transition-colors"
                  >
                    <User className="w-3.5 h-3.5 text-sky-300" />
                    <span>{t('View Profile')}</span>
                  </button>
                )}
                <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-emerald-300 whitespace-nowrap">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>{tr('Safety Protected', 'Sécurité protégée')}</span>
                </span>
              </div>
            </div>

            {selectedParty && showPartyMembers && (
              <div className="p-3 rounded-xl bg-black/60 border border-white/15 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-white">
                      {tr('Party Members', 'Membres du groupe')} ({selectedParty.members.length})
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {selectedParty.creatorId === currentUser.id
                        ? tr(
                            'You are the creator. You can kick members or disband this group.',
                            'Vous êtes le créateur. Vous pouvez exclure des membres ou dissoudre le groupe.',
                          )
                        : tr(
                            'View group members or quit anytime.',
                            'Consultez les membres du groupe ou quittez à tout moment.',
                          )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPartyMembers(false)}
                    className="p-1 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="max-h-36 overflow-y-auto launcher-scroll space-y-1.5 pr-0.5">
                  {selectedParty.members.map((rawMember) => {
                    const member = applyLivePresenceToProfile(rawMember, presenceSnapshot);
                    const isCreator = member.id === selectedParty.creatorId;
                    const isSelf = member.id === currentUser.id;
                    const canKick = selectedParty.creatorId === currentUser.id && !isSelf;

                    return (
                      <div
                        key={`ov-member-${member.id}`}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#06080D] border border-white/10"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {renderAvatarCircle(member, 'w-6 h-6')}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold text-white truncate">
                                {member.username}
                              </span>
                              {isCreator && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/35 text-[9px] font-bold uppercase text-amber-200">
                                  <Crown className="w-2.5 h-2.5" />
                                  <span>{tr('Creator', 'Créateur')}</span>
                                </span>
                              )}
                              {isSelf && (
                                <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-medium text-slate-300">
                                  {tr('You', 'Vous')}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {onViewFriendProfile && !isSelf && (
                            <button
                              type="button"
                              data-focusable="true"
                              onClick={() => onViewFriendProfile(member)}
                              title={tr(`View ${member.username}'s Profile`, `Voir le profil de ${member.username}`)}
                              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white"
                            >
                              <User className="w-3 h-3" />
                            </button>
                          )}
                          {canKick && (
                            <button
                              type="button"
                              data-focusable="true"
                              disabled={kickingMemberId === member.id}
                              onClick={() => void handleKickMember(selectedParty, member)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 disabled:opacity-45 border border-rose-400/35 text-[11px] font-medium text-rose-200"
                            >
                              <UserMinus className="w-3 h-3" />
                              <span>
                                {kickingMemberId === member.id
                                  ? tr('Kicking...', 'Exclusion...')
                                  : tr('Kick', 'Exclure')}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/10">
                  <button
                    type="button"
                    data-focusable="true"
                    disabled={leavingPartyId === selectedParty.id}
                    onClick={() => void handleLeaveParty(selectedParty)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-400/35 text-[11px] font-semibold text-rose-200"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>
                      {leavingPartyId === selectedParty.id
                        ? tr('Quitting...', 'Départ...')
                        : tr('Quit Group', 'Quitter le groupe')}
                    </span>
                  </button>

                  {selectedParty.creatorId === currentUser.id &&
                    (confirmDisbandPartyId === selectedParty.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={leavingPartyId === selectedParty.id}
                          onClick={() => void handleDisbandParty(selectedParty)}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-[11px] font-semibold text-white"
                        >
                          {tr('Confirm Disband', 'Confirmer')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDisbandPartyId(null)}
                          className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-slate-200"
                        >
                          {t('Cancel')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => setConfirmDisbandPartyId(selectedParty.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/35 text-[11px] text-slate-300 hover:text-rose-200"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{tr('Disband Group', 'Dissoudre le groupe')}</span>
                      </button>
                    ))}
                </div>
              </div>
            )}

            {selectedParty && showPartyInvitePicker && (
              <div className="p-2.5 rounded-xl bg-black/55 border border-white/15 space-y-1.5">
                <p className="text-[11px] font-medium text-slate-300">
                  {tr(`Add friends to ${selectedParty.name}:`, `Ajouter des amis à ${selectedParty.name} :`)}
                </p>
                {acceptedFriends.filter(
                  (f) => !selectedParty.members.some((mem) => mem.id === f.profile.id),
                ).length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    {tr(
                      'All accepted friends are already in this party.',
                      'Tous vos amis sont déjà dans ce groupe.',
                    )}
                  </p>
                ) : (
                  <div className="max-h-24 overflow-y-auto launcher-scroll space-y-1">
                    {acceptedFriends
                      .filter(
                        (f) => !selectedParty.members.some((mem) => mem.id === f.profile.id),
                      )
                      .map((f) => (
                        <button
                          key={`ov-add-party-${f.profile.id}`}
                          type="button"
                          disabled={addingPartyMemberId === f.profile.id}
                          onClick={() => handleAddFriendToParty(f.profile)}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-[#06080D] hover:bg-white/10 border border-white/10 text-xs text-white transition-colors"
                        >
                          <span className="truncate">{f.profile.username}</span>
                          <span className="text-[10px] text-sky-300">
                            {addingPartyMemberId === f.profile.id
                              ? tr('Adding...', 'Ajout...')
                              : tr('+ Invite', '+ Inviter')}
                          </span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}

            {errorBanner && (
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs text-rose-200 flex items-center justify-between gap-2">
                <span>{errorBanner}</span>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  className="text-rose-200 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto launcher-scroll space-y-3 pr-1 max-h-72">
              {(selectedParty ? visiblePartyMessages : visibleDirectMessages).length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-10">
                  {tr(
                    'Start a conversation. Messages expire in 24h.',
                    'Démarrez une discussion. Les messages expirent après 24 h.',
                  )}
                </p>
              ) : selectedParty ? (
                visiblePartyMessages.map((m) => {
                  const mine = m.senderId === currentUser.id;
                  const senderProf =
                    selectedParty.members.find((mem) => mem.id === m.senderId) ||
                    friends.find((f) => f.profile.id === m.senderId)?.profile ||
                    (mine ? currentUser : undefined);
                  const msgText = m.content || m.body;
                  const msgGif = m.gifUrl || (m.messageType === 'gif' ? m.mediaUrl : undefined);
                  const msgShot =
                    m.screenshotUrl || (m.messageType === 'screenshot' ? m.mediaUrl : undefined);
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      {!mine && (
                        <div className="flex items-center gap-1.5 mb-1 px-0.5">
                          {senderProf ? (
                            renderAvatarCircle(senderProf, 'w-5 h-5')
                          ) : (
                            <div className="w-5 h-5 rounded-full bg-white/15 flex items-center justify-center text-[9px] font-bold text-slate-200">
                              ?
                            </div>
                          )}
                          <span className="text-[10px] font-semibold text-slate-300">
                            {senderProf?.username || tr('Squad Member', 'Membre du groupe')}
                          </span>
                        </div>
                      )}
                      {m.isRetracted ? (
                        <div className="max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs bg-white/5 border border-white/10 text-slate-400 italic">
                          <p>{t('🚫 Message retracted')}</p>
                        </div>
                      ) : msgGif ? (
                        <div className="w-56 sm:w-64 max-w-[82%]">
                          <SmartGifImage
                            src={msgGif}
                            alt={msgText || 'Party GIF'}
                            wrapperClassName="w-full overflow-hidden rounded-xl flex items-center justify-center"
                            className="w-full h-auto block"
                          />
                        </div>
                      ) : (
                        <div
                          className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
                            mine
                              ? 'bg-blue-600/35 border border-blue-400/30 text-white'
                              : 'bg-white/10 border border-white/10 text-slate-100'
                          }`}
                        >
                          {msgShot && (
                            <img
                              src={msgShot}
                              alt={msgText || tr('Party screenshot', 'Capture du groupe')}
                              referrerPolicy="no-referrer"
                              className="rounded-xl max-h-44 object-cover"
                            />
                          )}
                          {msgText && (
                            <p className="leading-relaxed break-words">{msgText}</p>
                          )}
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 mt-1">
                        {mine && !m.isRetracted && !m.id.startsWith('temp-') && (
                          <button
                            type="button"
                            onClick={() => void handleRetractParty(m)}
                            title={tr('Retract for everyone', 'Retirer pour tout le monde')}
                            className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-400 hover:text-amber-300 hover:bg-white/5 inline-flex items-center gap-0.5"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>{t('Unsend')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setHiddenIds(hideMessageForUser(currentUser.id, m.id))
                          }
                          title={t('Delete for Me')}
                          className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-500 hover:text-rose-300 hover:bg-white/5"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              ) : (
                visibleDirectMessages.map((m) => {
                  const mine = m.senderId === currentUser.id;
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      {m.isRetracted ? (
                        <div className="max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs bg-white/5 border border-white/10 text-slate-400 italic">
                          <p>{t('🚫 Message retracted')}</p>
                        </div>
                      ) : m.messageType === 'gif' && m.mediaUrl ? (
                        <div className="w-56 sm:w-64 max-w-[82%]">
                          <SmartGifImage
                            src={m.mediaUrl}
                            alt={m.body || 'GIF'}
                            wrapperClassName="w-full overflow-hidden rounded-xl flex items-center justify-center"
                            className="w-full h-auto block"
                          />
                        </div>
                      ) : (
                        <div
                          className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
                            mine
                              ? 'bg-blue-600/35 border border-blue-400/30 text-white'
                              : 'bg-white/10 border border-white/10 text-slate-100'
                          }`}
                        >
                          {m.messageType === 'screenshot' && m.mediaUrl && (
                            <img
                              src={m.mediaUrl}
                              alt={m.body}
                              referrerPolicy="no-referrer"
                              className="rounded-xl max-h-44 object-cover"
                            />
                          )}
                          {m.body && (
                            <p className="leading-relaxed break-words">{m.body}</p>
                          )}
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 mt-1">
                        {mine && !m.isRetracted && !m.id.startsWith('temp-') && (
                          <button
                            type="button"
                            onClick={() => void handleRetractDirect(m)}
                            title={tr('Retract for everyone', 'Retirer pour tout le monde')}
                            className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-400 hover:text-amber-300 hover:bg-white/5 inline-flex items-center gap-0.5"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>{t('Unsend')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setHiddenIds(hideMessageForUser(currentUser.id, m.id))
                          }
                          title={t('Delete for Me')}
                          className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-500 hover:text-rose-300 hover:bg-white/5"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
              <TypingDotsBubble participants={typingParticipants} />
              <div ref={messagesEndRef} />
            </div>

            {showEmojiPicker && (
              <SearchableEmojiPicker
                onSelectEmoji={(em) => setDraftMsg((prev) => `${prev}${em}`)}
              />
            )}

            {showGifPicker && (
              <SearchableGifPicker
                variant="modal"
                columns={2}
                onClose={() => setShowGifPicker(false)}
                onSelectGif={(url, title) => handleSendGif(url, title)}
              />
            )}

            <form onSubmit={handleSendText} className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowEmojiPicker((s) => !s);
                  setShowGifPicker(false);
                }}
                aria-label={tr('Toggle emoji picker', 'Afficher le sélecteur d’emojis')}
                className="p-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200"
              >
                <Smile className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowGifPicker((s) => !s);
                  setShowEmojiPicker(false);
                }}
                aria-label={tr('Pick G/PG rated GIF', 'Choisir un GIF tout public')}
                title={tr('Send GIF', 'Envoyer un GIF')}
                className={`px-3 py-2.5 rounded-xl border text-[11px] font-bold tracking-wider leading-none transition-colors ${
                  showGifPicker
                    ? 'bg-sky-500/25 border-sky-400/50 text-sky-200'
                    : 'bg-white/10 hover:bg-white/15 border-transparent text-slate-200'
                }`}
              >
                GIF
              </button>
              <button
                type="button"
                onClick={handleSendOverlayScreenshot}
                title={
                  isElectronRuntime()
                    ? tr('Capture & Send In-Game Screenshot', 'Capturer et envoyer une capture en jeu')
                    : tr('Capture Viewport Screenshot', 'Capturer l’écran actuel')
                }
                aria-label={tr('Capture and send screenshot', 'Capturer et envoyer une capture')}
                className="p-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200"
              >
                <Camera className="w-4 h-4" />
              </button>

              <input
                type="text"
                value={draftMsg}
                onChange={(e) => setDraftMsg(e.target.value)}
                placeholder={tr('Write a moderated message...', 'Écrire un message modéré...')}
                maxLength={500}
                className="flex-1 bg-black/45 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{tr('Send', 'Envoyer')}</span>
              </button>
            </form>
          </>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-center py-12 space-y-2">
            <Users className="w-8 h-8 text-slate-500" />
            <p className="text-sm font-medium text-slate-200">
              {tr('Select a Friend or Party to Chat', 'Sélectionnez un ami ou un groupe pour discuter')}
            </p>
            <p className="text-xs text-slate-400 max-w-sm">
              {tr(
                'Zero-tolerance child safety filters and 24-hour automatic deletion protect every conversation.',
                'Un filtrage strict de protection des mineurs et une suppression automatique après 24 h protègent chaque discussion.',
              )}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
