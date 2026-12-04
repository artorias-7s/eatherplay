import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Crown,
  LogOut,
  MessageSquare,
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
import { isSupabaseConfigured } from '../config';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { useLanguage } from '../context/LanguageContext';
import { AvatarMedia } from './AvatarMedia';
import {
  ChatMessage,
  FriendRecord,
  PartyGroup,
  PartyMessage,
  UserProfile,
} from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import { captureScreenshotDataUrl, isElectronRuntime } from '../utils/platformBridge';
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
  subscribeToChatRoom,
  subscribeToPartyRoom,
  subscribeToProfilesUpdates,
  subscribeToUserPartiesRealtime,
} from '../utils/supabaseClient';
import { ControllerGlyph } from './ControllerGlyph';
import { DisplayNameText, NameplateBackdrop } from './ProfileCosmetics';
import { ProfileEffectFrame } from './ProfileEffectFrame';
import {
  SearchableEmojiPicker,
  SearchableGifPicker,
  SmartGifImage,
  TypingDotsBubble,
} from './MediaPickers';
import { useVoiceState } from './VoicePartyBar';

type FriendsTab = 'friends' | 'parties' | 'requests' | 'add';

interface FriendsSidebarProps {
  isOpen: boolean;
  currentUser: UserProfile;
  unreadByFriend?: Record<string, number>;
  initialFriend?: UserProfile | null;
  initialTab?: FriendsTab | null;
  onClearUnread?: (friendId: string) => void;
  onActiveFriendChange?: (friendId: string | null) => void;
  onViewFriendProfile?: (friend: UserProfile) => void;
  onStartVoiceCall?: (friend: UserProfile) => void;
  onJoinPartyVoice?: (group: PartyGroup) => void;
  onClose: () => void;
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

const FRIENDS_TABS: { id: FriendsTab; label: string }[] = [
  { id: 'friends', label: 'Friends' },
  { id: 'parties', label: 'Parties' },
  { id: 'requests', label: 'Requests' },
  { id: 'add', label: 'Add' },
];

export const FriendsSidebar: React.FC<FriendsSidebarProps> = ({
  isOpen,
  currentUser,
  unreadByFriend = {},
  initialFriend = null,
  initialTab = null,
  onClearUnread,
  onActiveFriendChange,
  onViewFriendProfile,
  onStartVoiceCall,
  onJoinPartyVoice,
  onClose,
  onNotify,
}) => {
  const [tab, setTab] = useState<FriendsTab>('friends');
  const [friends, setFriends] = useState<FriendRecord[]>([]);
  const [parties, setParties] = useState<PartyGroup[]>([]);
  const [selectedFriend, setSelectedFriend] = useState<UserProfile | null>(null);
  const [selectedParty, setSelectedParty] = useState<PartyGroup | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [partyMessages, setPartyMessages] = useState<PartyMessage[]>([]);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() =>
    getHiddenMessageIds(currentUser.id),
  );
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
  const [creatingParty, setCreatingParty] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [loadingFriends, setLoadingFriends] = useState(false);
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

  const { layout } = useController();
  const { t, tr } = useLanguage();
  const voice = useVoiceState();
  const cloudConfigured = isSupabaseConfigured();
  const cloudReady = cloudConfigured && currentUser.isCloudAccount;

  useEffect(() => {
    setHiddenIds(getHiddenMessageIds(currentUser.id));
  }, [currentUser.id]);

  const scrollToBottom = () => {
    window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    });
  };

  useEffect(() => {
    if (isOpen && initialFriend) {
      setTab('friends');
      setSelectedParty(null);
      setSelectedFriend(initialFriend);
    } else if (isOpen && initialTab) {
      setTab(initialTab);
      setSelectedFriend(null);
      setSelectedParty(null);
    }
  }, [initialFriend, initialTab, isOpen]);

  const activeFriendId = selectedFriend?.id ?? null;
  const activePartyId = selectedParty?.id ?? null;

  useEffect(() => {
    selectedFriendRef.current = isOpen ? selectedFriend : null;
  }, [isOpen, selectedFriend]);

  useEffect(() => {
    onActiveFriendChange?.(isOpen ? activeFriendId : null);
    if (isOpen && activeFriendId) {
      onClearUnreadRef.current?.(activeFriendId);
    }
    return () => {
      onActiveFriendChange?.(null);
    };
  }, [activeFriendId, isOpen, onActiveFriendChange]);

  const refreshFriendsAndParties = useCallback(async () => {
    if (!cloudReady) return;
    setLoadingFriends(true);
    try {
      const [list, groupList] = await Promise.all([
        fetchFriendsAndInvites(currentUser.id),
        fetchPartyGroups(currentUser.id),
      ]);
      setFriends(list);
      setParties(groupList);
    } finally {
      setLoadingFriends(false);
    }
  }, [cloudReady, currentUser.id]);

  useEffect(() => {
    if (!isOpen) {
      setSelectedFriend(null);
      setSelectedParty(null);
      setShowEmojiPicker(false);
      setShowGifPicker(false);
      setShowPartyCreator(false);
      setShowPartyInvitePicker(false);
      setShowPartyMembers(false);
      setManagingPartyCardId(null);
      setConfirmDisbandPartyId(null);
      setRemoteActivities({});
      return;
    }
    refreshFriendsAndParties();
  }, [isOpen, refreshFriendsAndParties]);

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

  const emitOutgoingActivity = useCallback(
    (kind: ChatActivityKind, force = false) => {
      if (!isOpen || !cloudReady) return;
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
    [activeFriendId, activePartyId, cloudReady, currentUser.id, isOpen],
  );

  useEffect(() => {
    if (idleBroadcastTimerRef.current) {
      window.clearTimeout(idleBroadcastTimerRef.current);
      idleBroadcastTimerRef.current = null;
    }

    if (!isOpen || !cloudReady || (!activeFriendId && !activePartyId)) {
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
    isOpen,
    showGifPicker,
  ]);

  useEffect(() => {
    if (!isOpen || !cloudReady) return;
    return subscribeToAetherPresence(currentUser.id, setPresenceSnapshot);
  }, [cloudReady, currentUser.id, isOpen]);

  useEffect(() => {
    if (!isOpen || !cloudReady) return;
    return subscribeToUserPartiesRealtime(
      currentUser.id,
      `friends-sidebar-parties-${currentUser.id}`,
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
  }, [cloudReady, currentUser.id, isOpen, onNotify, tr]);

  useEffect(() => {
    if (!isOpen || !cloudReady) return;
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
      'friends-sidebar-profiles',
    );
  }, [cloudReady, isOpen, onNotify]);

  useEffect(() => {
    if (!isOpen || !cloudReady || !activeFriendId) {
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
  }, [isOpen, cloudReady, currentUser.id, activeFriendId]);

  useEffect(() => {
    if (!isOpen || !cloudReady || !activePartyId) {
      setPartyMessages([]);
      setShowPartyInvitePicker(false);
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
  }, [cloudReady, isOpen, currentUser.id, activePartyId]);

  const lastDirectMessageId = messages[messages.length - 1]?.id ?? null;
  const lastPartyMessageId = partyMessages[partyMessages.length - 1]?.id ?? null;

  useEffect(() => {
    if (!isOpen || (!activeFriendId && !activePartyId)) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [isOpen, activeFriendId, activePartyId, lastDirectMessageId, lastPartyMessageId]);

  const cycleTab = (dir: -1 | 1) => {
    const idx = FRIENDS_TABS.findIndex((tabItem) => tabItem.id === tab);
    const nextIdx = (idx + dir + FRIENDS_TABS.length) % FRIENDS_TABS.length;
    audioEngine.playNavigate();
    setSelectedFriend(null);
    setSelectedParty(null);
    setTab(FRIENDS_TABS[nextIdx].id);
  };

  useControllerScopeActions(
    'modal',
    {
      onBack: () => {
        if (selectedFriend || selectedParty) {
          setSelectedFriend(null);
          setSelectedParty(null);
          setShowEmojiPicker(false);
          setShowGifPicker(false);
        } else {
          onClose();
        }
      },
      onY: () => {
        if (!onViewFriendProfile) return;
        if (selectedFriend) {
          audioEngine.playSelect();
          onViewFriendProfile(selectedFriend);
          return;
        }
        const activeEl = document.activeElement as HTMLElement | null;
        const friendEl = activeEl?.closest<HTMLElement>('[data-friend-id]');
        const targetId = friendEl?.dataset.friendId;
        if (targetId) {
          const match = friends.find((f) => f.profile.id === targetId)?.profile;
          if (match) {
            audioEngine.playSelect();
            onViewFriendProfile(match);
          }
        }
      },
      onSelect: onClose,
      onLb: () => cycleTab(-1),
      onRb: () => cycleTab(1),
    },
    isOpen,
  );

  const sortedFriends = useMemo(() => {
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

  const incomingRequests = useMemo(
    () => friends.filter((f) => f.relationStatus === 'pending_incoming'),
    [friends],
  );
  const outgoingRequests = useMemo(
    () => friends.filter((f) => f.relationStatus === 'pending_outgoing'),
    [friends],
  );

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
    } else if (effectiveSelectedFriend) {
      const entry = remoteActivities[effectiveSelectedFriend.id];
      if (entry && entry.expiresAt > now) {
        list.push({
          id: effectiveSelectedFriend.id,
          username: effectiveSelectedFriend.username,
          avatarUrl: effectiveSelectedFriend.avatarUrl,
          avatarIsVideo: effectiveSelectedFriend.avatarIsVideo,
          accentColor: effectiveSelectedFriend.accentColor,
          kind: entry.kind,
        });
      }
    }
    return list;
  }, [currentUser.id, effectiveSelectedFriend, friends, remoteActivities, selectedParty]);

  useEffect(() => {
    if (!isOpen || typingParticipants.length === 0) return;
    scrollToBottom();
  }, [isOpen, typingParticipants.length]);

  if (!isOpen) return null;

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
    setErrorBanner(null);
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
            'Click their card to start chatting right here.',
            'Cliquez sur sa carte pour démarrer la discussion ici.',
          )
        : tr('Invite removed.', 'Invitation supprimée.'),
      'friend',
    );
    refreshFriendsAndParties();
  };

  const handleCreateParty = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    if (!cloudReady || !partyNameInput.trim() || creatingParty) return;
    setCreatingParty(true);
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
      onNotify(
        tr('Party Created', 'Groupe créé'),
        tr(`${created.name} is ready for chat & voice.`, `${created.name} est prêt pour le chat et le vocal.`),
        'friend',
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : tr('Unable to create party group.', 'Impossible de créer le groupe.'),
      );
    } finally {
      setCreatingParty(false);
    }
  };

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

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    if ((!selectedFriend && !selectedParty) || !draftMsg.trim()) return;

    if (containsExternalUrl(draftMsg)) {
      setErrorBanner(
        tr(
          'External links and file URLs are blocked in chat for safety.',
          'Les liens externes et URL de fichiers sont bloqués dans le chat pour votre sécurité.',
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

  const handleSendScreenshot = async () => {
    if (!selectedFriend && !selectedParty) return;
    let tempId = '';
    try {
      const shot = await captureScreenshotDataUrl();
      onNotify(
        tr('Screenshot Captured', 'Capture enregistrée'),
        tr('Sharing capture to chat...', 'Partage de la capture dans le chat...'),
        'screenshot',
      );
      if (!cloudReady) return;
      tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      if (selectedParty) {
        const optimistic: PartyMessage = {
          id: tempId,
          groupId: selectedParty.id,
          senderId: currentUser.id,
          content: tr('Shared screenshot', 'Capture partagée'),
          body: tr('Shared screenshot', 'Capture partagée'),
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
          body: tr('Shared screenshot', 'Capture partagée'),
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
        body: tr('Shared screenshot', 'Capture partagée'),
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
        body: tr('Shared screenshot', 'Capture partagée'),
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
      prev.map((item) =>
        item.id === m.id
          ? { ...item, isRetracted: true, body: '', mediaUrl: undefined, storagePath: undefined }
          : item,
      ),
    );
    const result = await retractChatMessage(m.id, m.storagePath, {
      senderId: m.senderId,
      recipientId: m.recipientId,
    });
    if (!result.ok) {
      retractedDirectIdsRef.current.delete(m.id);
      setMessages((prev) => prev.map((item) => (item.id === m.id ? snapshot : item)));
      setErrorBanner(
        result.error || tr('Unable to unsend message.', 'Impossible d’annuler l’envoi du message.'),
      );
      return;
    }
    if (result.mode === 'deleted') {
      retractedDirectIdsRef.current.delete(m.id);
      deletedDirectIdsRef.current.add(m.id);
      setMessages((prev) => prev.filter((item) => item.id !== m.id));
    }
  };

  const handleRetractParty = async (m: PartyMessage) => {
    if (!cloudReady || m.id.startsWith('temp-')) return;
    partyMutationSeqRef.current += 1;
    retractedPartyIdsRef.current.add(m.id);
    const snapshot = m;
    setPartyMessages((prev) =>
      prev.map((item) =>
        item.id === m.id
          ? {
              ...item,
              isRetracted: true,
              content: '',
              body: '',
              gifUrl: undefined,
              screenshotUrl: undefined,
              mediaUrl: undefined,
            }
          : item,
      ),
    );
    const result = await retractPartyMessage(
      m.id,
      m.groupId,
      m.screenshotUrl || m.mediaUrl,
    );
    if (!result.ok) {
      retractedPartyIdsRef.current.delete(m.id);
      setPartyMessages((prev) => prev.map((item) => (item.id === m.id ? snapshot : item)));
      setErrorBanner(
        result.error || tr('Unable to unsend message.', 'Impossible d’annuler l’envoi du message.'),
      );
      return;
    }
    if (result.mode === 'deleted') {
      retractedPartyIdsRef.current.delete(m.id);
      deletedPartyIdsRef.current.add(m.id);
      setPartyMessages((prev) => prev.filter((item) => item.id !== m.id));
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

  const handleDeleteForMe = (messageId: string) => {
    setHiddenIds(hideMessageForUser(currentUser.id, messageId));
  };

  const renderAvatarCircle = (user: UserProfile, sizeClass = 'w-10 h-10') => {
    const speaking = Boolean(voice.speakingMap[user.id]);
    return (
      <ProfileEffectFrame effect={user.profileEffect} className={sizeClass}>
        <div
          className={`relative w-full h-full rounded-full overflow-hidden bg-[#06080D] shrink-0 flex items-center justify-center transition-all ${
            speaking
              ? 'ring-2 ring-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.85)]'
              : 'border border-white/20'
          }`}
        >
          <AvatarMedia
            src={user.avatarUrl}
            isVideo={user.avatarIsVideo}
            alt={user.username}
            fallbackText={user.username}
            accentColor={user.accentColor}
            fallbackClassName="w-full h-full flex items-center justify-center text-sm font-bold text-white"
          />
        </div>
      </ProfileEffectFrame>
    );
  };

  const inActiveConversation = Boolean(selectedFriend || selectedParty);

  return (
    <div
      data-controller-scope="modal"
      data-scope-id={`friends-${selectedParty ? 'party-chat' : selectedFriend ? 'chat' : tab}`}
      className="fixed inset-0 z-50 flex justify-start bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="friends-drawer-title"
    >
      <div
        className={`w-full ${
          inActiveConversation ? 'max-w-xl' : 'max-w-[476px]'
        } h-full bg-[#0A0E18]/95 border-r border-white/15 shadow-2xl flex flex-col transition-[max-width] duration-200`}
      >
        <div className="relative overflow-hidden flex items-center justify-between px-5 py-4 border-b border-white/10">
          {effectiveSelectedFriend && !selectedParty && (
            <NameplateBackdrop
              nameplate={effectiveSelectedFriend.nameplate}
              accentColor={effectiveSelectedFriend.accentColor}
              compact
            />
          )}
          <div className="relative z-10 flex items-center gap-2.5 min-w-0">
            <Users className="w-5 h-5 text-blue-300 shrink-0" />
            <div className="min-w-0">
              <h2
                id="friends-drawer-title"
                className="font-display text-lg font-semibold text-white truncate"
              >
                {selectedParty ? (
                  selectedParty.name
                ) : effectiveSelectedFriend ? (
                  <DisplayNameText
                    username={effectiveSelectedFriend.username}
                    fontId={effectiveSelectedFriend.displayNameFont}
                    nameplate={effectiveSelectedFriend.nameplate}
                  />
                ) : (
                  t('Aether Friends')
                )}
              </h2>
              <p className="text-xs text-slate-400 truncate flex items-center gap-1.5">
                {selectedParty ? (
                  tr(
                    `${selectedParty.members.length} members · 24h ephemeral party chat`,
                    `${selectedParty.members.length} membres · chat de groupe éphémère 24 h`,
                  )
                ) : effectiveSelectedFriend ? (
                  <>
                    <span
                      className={`inline-block w-2 h-2 rounded-full shrink-0 ${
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
                        ? tr(`Playing ${effectiveSelectedFriend.currentGame}`, `Joue à ${effectiveSelectedFriend.currentGame}`)
                        : effectiveSelectedFriend.status === 'online'
                          ? `${tr('Online', 'En ligne')} · ${effectiveSelectedFriend.tagCode}`
                          : `${tr('Disconnected / Offline', 'Déconnecté / Hors ligne')} · ${effectiveSelectedFriend.tagCode}`}
                    </span>
                  </>
                ) : (
                  tr(
                    `${sortedFriends.filter((f) => f.profile.status !== 'offline').length} online · Select a friend or party`,
                    `${sortedFriends.filter((f) => f.profile.status !== 'offline').length} en ligne · Choisissez un ami ou groupe`,
                  )
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Close Friends Sidebar', 'Fermer le panneau Amis')}
            className="relative z-10 p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-white/10 bg-[#070A12]">
          <button
            type="button"
            onClick={() => cycleTab(-1)}
            aria-label={tr('Previous Friends Tab', 'Onglet Amis précédent')}
            className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10"
            title={tr('Previous Tab (L1 / LB)', 'Onglet précédent (L1 / LB)')}
          >
            <ControllerGlyph button="lb" layout={layout} />
          </button>

          <div className="flex items-center justify-start sm:justify-center gap-1 flex-1 min-w-0 overflow-x-auto launcher-scroll">
            {FRIENDS_TABS.map((tabItem) => {
              const totalUnread = Object.values(unreadByFriend).reduce(
                (sum, n) => sum + n,
                0,
              );
              const badge =
                tabItem.id === 'friends' && sortedFriends.length > 0
                  ? ` (${sortedFriends.length})`
                  : tabItem.id === 'parties' && parties.length > 0
                    ? ` (${parties.length})`
                    : tabItem.id === 'requests' && incomingRequests.length > 0
                      ? ` (${incomingRequests.length})`
                      : '';
              const active = !inActiveConversation && tab === tabItem.id;
              return (
                <button
                  key={tabItem.id}
                  type="button"
                  data-controller-default={active ? 'true' : undefined}
                  onClick={() => {
                    audioEngine.playNavigate();
                    setSelectedFriend(null);
                    setSelectedParty(null);
                    setTab(tabItem.id);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-white text-[#06080D] font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <span>
                    {t(tabItem.label)}
                    {badge}
                  </span>
                  {tabItem.id === 'friends' && totalUnread > 0 && (
                    <span className="min-w-4 h-4 px-1 rounded-full bg-sky-500 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                      {totalUnread > 99 ? '99+' : totalUnread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => cycleTab(1)}
            aria-label={tr('Next Friends Tab', 'Onglet Amis suivant')}
            className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10"
            title={tr('Next Tab (R1 / RB)', 'Onglet suivant (R1 / RB)')}
          >
            <ControllerGlyph button="rb" layout={layout} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto launcher-scroll p-5 flex flex-col gap-4">
          {!cloudConfigured && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-400/30 text-xs text-amber-200 leading-relaxed">
              {t('Configure Supabase (.env) to enable Aether Accounts')}
            </div>
          )}

          {errorBanner && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs text-rose-200 flex items-center justify-between gap-2">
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

          {inActiveConversation ? (
            <div className="flex-1 flex flex-col gap-3 min-h-0">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFriend(null);
                    setSelectedParty(null);
                    setShowEmojiPicker(false);
                    setShowGifPicker(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t('Back')}</span>
                </button>

                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {selectedFriend && onStartVoiceCall && (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        audioEngine.playSelect();
                        onStartVoiceCall(selectedFriend);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-medium text-emerald-100 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>{t('Call')}</span>
                    </button>
                  )}

                  {selectedFriend && onViewFriendProfile && (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        audioEngine.playSelect();
                        onViewFriendProfile(selectedFriend);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors"
                    >
                      <User className="w-3.5 h-3.5 text-sky-300" />
                      <span>{t('Profile')}</span>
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
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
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
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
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
                      onClick={() => {
                        audioEngine.playSelect();
                        onJoinPartyVoice(selectedParty);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-medium text-emerald-100 whitespace-nowrap shrink-0 transition-colors"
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
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-400/30 text-xs font-medium text-rose-200 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{tr('Quit', 'Quitter')}</span>
                    </button>
                  )}
                </div>
              </div>

              {selectedParty && showPartyMembers && (
                <div className="p-3 rounded-xl bg-black/60 border border-white/15 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-white">
                        {tr('Party Members', 'Membres du groupe')} ({selectedParty.members.length})
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {selectedParty.creatorId === currentUser.id
                          ? tr(
                              'You created this group. You can kick members or disband the party.',
                              'Vous êtes le créateur du groupe. Vous pouvez exclure des membres ou dissoudre le groupe.',
                            )
                          : tr(
                              'You can view members or quit the group anytime.',
                              'Vous pouvez voir les membres ou quitter le groupe à tout moment.',
                            )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowPartyMembers(false)}
                      aria-label={tr('Close members panel', 'Fermer la liste des membres')}
                      className="p-1 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="max-h-44 overflow-y-auto launcher-scroll space-y-1.5 pr-0.5">
                    {selectedParty.members.map((rawMember) => {
                      const member = applyLivePresenceToProfile(rawMember, presenceSnapshot);
                      const isCreator = member.id === selectedParty.creatorId;
                      const isSelf = member.id === currentUser.id;
                      const canKick =
                        selectedParty.creatorId === currentUser.id && !isSelf;

                      return (
                        <div
                          key={`party-member-${member.id}`}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#06080D] border border-white/10"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {renderAvatarCircle(member, 'w-7 h-7')}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <DisplayNameText
                                  username={member.username}
                                  fontId={member.displayNameFont}
                                  nameplate={member.nameplate}
                                  className="text-xs font-semibold text-white truncate"
                                />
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
                              <p className="text-[10px] text-slate-400 truncate flex items-center gap-1">
                                <span
                                  className={`inline-block w-1.5 h-1.5 rounded-full ${
                                    member.status === 'in_game'
                                      ? 'bg-sky-400'
                                      : member.status === 'online'
                                        ? 'bg-emerald-400'
                                        : 'bg-slate-500'
                                  }`}
                                />
                                <span className="font-mono">{member.tagCode}</span>
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {onViewFriendProfile && !isSelf && (
                              <button
                                type="button"
                                data-focusable="true"
                                onClick={() => onViewFriendProfile(member)}
                                title={tr(`View ${member.username}'s Profile`, `Voir le profil de ${member.username}`)}
                                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white transition-colors"
                              >
                                <User className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canKick && (
                              <button
                                type="button"
                                data-focusable="true"
                                disabled={kickingMemberId === member.id}
                                onClick={() => void handleKickMember(selectedParty, member)}
                                title={tr(`Kick ${member.username}`, `Exclure ${member.username}`)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 disabled:opacity-45 border border-rose-400/35 text-[11px] font-medium text-rose-200 transition-colors"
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

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={leavingPartyId === selectedParty.id}
                      onClick={() => void handleLeaveParty(selectedParty)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-400/35 text-[11px] font-semibold text-rose-200 transition-colors"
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
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-[11px] font-semibold text-white"
                          >
                            {tr('Confirm Disband', 'Confirmer')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDisbandPartyId(null)}
                            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-slate-200"
                          >
                            {t('Cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => setConfirmDisbandPartyId(selectedParty.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/35 text-[11px] font-medium text-slate-300 hover:text-rose-200 transition-colors"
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
                  {sortedFriends.filter(
                    (f) => !selectedParty.members.some((mem) => mem.id === f.profile.id),
                  ).length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      {tr(
                        'All your accepted friends are already in this party.',
                        'Tous vos amis sont déjà dans ce groupe.',
                      )}
                    </p>
                  ) : (
                    <div className="max-h-28 overflow-y-auto launcher-scroll space-y-1">
                      {sortedFriends
                        .filter(
                          (f) => !selectedParty.members.some((mem) => mem.id === f.profile.id),
                        )
                        .map((f) => (
                          <button
                            key={`add-party-${f.profile.id}`}
                            type="button"
                            disabled={addingPartyMemberId === f.profile.id}
                            onClick={() => handleAddFriendToParty(f.profile)}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#06080D] hover:bg-white/10 border border-white/10 text-xs text-white transition-colors"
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

              <div className="flex-1 overflow-y-auto launcher-scroll space-y-3 pr-1">
                {selectedParty ? (
                  visiblePartyMessages.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-12">
                      {tr(
                        `Say hello to ${selectedParty.name}. Group messages expire after 24h.`,
                        `Dites bonjour à ${selectedParty.name}. Les messages de groupe expirent après 24 h.`,
                      )}
                    </p>
                  ) : (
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
                            <div className="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs bg-white/5 border border-white/10 text-slate-400 italic">
                              <p>{t('🚫 Message retracted')}</p>
                            </div>
                          ) : msgGif ? (
                            <div className="w-48 sm:w-56 max-w-[85%]">
                              <SmartGifImage
                                src={msgGif}
                                alt={msgText || 'Party GIF'}
                                wrapperClassName="w-full overflow-hidden rounded-xl flex items-center justify-center"
                                className="w-full h-auto block"
                              />
                            </div>
                          ) : (
                            <div
                              className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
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
                                  className="rounded-xl max-h-40 object-cover"
                                />
                              )}
                              {msgText && (
                                <p className="leading-relaxed break-words">{msgText}</p>
                              )}
                            </div>
                          )}

                          <div className="flex items-center gap-1 mt-1">
                            {mine && !m.isRetracted && !m.id.startsWith('temp-') && (
                              <button
                                type="button"
                                onClick={() => void handleRetractParty(m)}
                                title={tr('Retract message for everyone', 'Retirer le message pour tout le monde')}
                                className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-400 hover:text-amber-300 hover:bg-white/5 inline-flex items-center gap-0.5"
                              >
                                <RotateCcw className="w-2.5 h-2.5" />
                                <span>{t('Unsend')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteForMe(m.id)}
                              title={t('Delete for Me')}
                              className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-500 hover:text-rose-300 hover:bg-white/5 inline-flex items-center gap-0.5"
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )
                ) : visibleDirectMessages.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-12">
                    {tr(
                      `Say hello to ${selectedFriend?.username}. Messages disappear after 24h.`,
                      `Dites bonjour à ${selectedFriend?.username}. Les messages disparaissent après 24 h.`,
                    )}
                  </p>
                ) : (
                  visibleDirectMessages.map((m) => {
                    const mine = m.senderId === currentUser.id;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                      >
                        {m.isRetracted ? (
                          <div className="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs bg-white/5 border border-white/10 text-slate-400 italic">
                            <p>{t('🚫 Message retracted')}</p>
                          </div>
                        ) : m.messageType === 'gif' && m.mediaUrl ? (
                          <div className="w-48 sm:w-56 max-w-[85%]">
                            <SmartGifImage
                              src={m.mediaUrl}
                              alt={m.body || 'GIF'}
                              wrapperClassName="w-full overflow-hidden rounded-xl flex items-center justify-center"
                              className="w-full h-auto block"
                            />
                          </div>
                        ) : (
                          <div
                            className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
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
                                className="rounded-xl max-h-40 object-cover"
                              />
                            )}
                            {m.body && (
                              <p className="leading-relaxed break-words">{m.body}</p>
                            )}
                          </div>
                        )}

                        <div className="flex items-center gap-1 mt-1">
                          {mine && !m.isRetracted && !m.id.startsWith('temp-') && (
                            <button
                              type="button"
                              onClick={() => void handleRetractDirect(m)}
                              title={tr('Retract message for everyone', 'Retirer le message pour tout le monde')}
                              className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-400 hover:text-amber-300 hover:bg-white/5 inline-flex items-center gap-0.5"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              <span>{t('Unsend')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteForMe(m.id)}
                            title={t('Delete for Me')}
                            className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-500 hover:text-rose-300 hover:bg-white/5 inline-flex items-center gap-0.5"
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
                  compact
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

              <form onSubmit={handleSendText} className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowEmojiPicker((s) => !s);
                    setShowGifPicker(false);
                  }}
                  aria-label={tr('Toggle emoji picker', 'Afficher le sélecteur d’emojis')}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200"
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
                  className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold tracking-wider leading-none transition-colors ${
                    showGifPicker
                      ? 'bg-sky-500/25 border-sky-400/50 text-sky-200'
                      : 'bg-white/10 hover:bg-white/15 border-transparent text-slate-200'
                  }`}
                >
                  GIF
                </button>
                <button
                  type="button"
                  onClick={handleSendScreenshot}
                  title={
                    isElectronRuntime()
                      ? tr('Capture & Send Screenshot', 'Capturer et envoyer une capture')
                      : tr('Capture Viewport Screenshot', 'Capturer l’écran actuel')
                  }
                  aria-label={tr('Capture and send screenshot', 'Capturer et envoyer une capture')}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200"
                >
                  <Camera className="w-4 h-4" />
                </button>

                <input
                  type="text"
                  data-controller-default="true"
                  value={draftMsg}
                  onChange={(e) => setDraftMsg(e.target.value)}
                  placeholder={
                    selectedParty
                      ? tr(`Message ${selectedParty.name}...`, `Message à ${selectedParty.name}...`)
                      : tr('Message...', 'Message...')
                  }
                  maxLength={500}
                  className="flex-1 min-w-0 bg-black/45 border border-white/15 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500"
                />
                <button
                  type="submit"
                  aria-label={tr('Send message', 'Envoyer le message')}
                  className="p-2 rounded-xl bg-white hover:bg-slate-100 text-[#06080D]"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          ) : (
            <>
              {tab === 'friends' && (
                <div className="space-y-2.5">
                  {loadingFriends && sortedFriends.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-10">
                      {tr('Loading Aether Friends...', 'Chargement des amis Aether...')}
                    </p>
                  ) : sortedFriends.length === 0 ? (
                    <div className="p-8 rounded-2xl bg-black/35 border border-dashed border-white/10 text-center space-y-2">
                      <Users className="w-7 h-7 mx-auto text-slate-500" />
                      <p className="text-xs font-medium text-slate-200">
                        {tr('No Aether Friends Yet', 'Aucun ami Aether pour le moment')}
                      </p>
                      <p className="text-xs text-slate-400">
                        {tr(
                          'Press R1 / RB to switch to Add Friend and search by Gamertag or #00001 tag.',
                          'Appuyez sur R1 / RB pour passer à Ajouter et rechercher par Gamertag ou #00001.',
                        )}
                      </p>
                    </div>
                  ) : (
                    sortedFriends.map((f, idx) => {
                      const online = f.profile.status !== 'offline';
                      const unreadCount = unreadByFriend[f.profile.id] || 0;
                      return (
                        <div
                          key={f.friendshipId}
                          className="relative overflow-hidden w-full p-2 rounded-2xl bg-black/40 hover:bg-white/[0.07] border border-white/10 hover:border-white/25 flex items-center gap-1.5 transition-colors"
                        >
                          <NameplateBackdrop
                            nameplate={f.profile.nameplate}
                            accentColor={f.profile.accentColor}
                            compact
                          />
                          <button
                            type="button"
                            data-friend-id={f.profile.id}
                            data-controller-default={idx === 0 ? 'true' : undefined}
                            onClick={() => {
                              audioEngine.playSelect();
                              onClearUnread?.(f.profile.id);
                              setSelectedParty(null);
                              setSelectedFriend(f.profile);
                            }}
                            className="relative z-10 flex-1 min-w-0 p-1 flex items-center justify-between gap-2.5 text-left"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {renderAvatarCircle(f.profile)}

                              <div className="min-w-0">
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
                                      : online
                                        ? 'text-emerald-300'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  <span
                                    className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${
                                      f.profile.status === 'in_game'
                                        ? 'bg-sky-400'
                                        : online
                                          ? 'bg-emerald-400'
                                          : 'bg-slate-500'
                                    }`}
                                  />
                                  <span className="truncate">
                                    {f.profile.status === 'in_game' && f.profile.currentGame
                                      ? tr(`Playing ${f.profile.currentGame}`, `Joue à ${f.profile.currentGame}`)
                                      : online
                                        ? tr('Online', 'En ligne')
                                        : tr('Disconnected / Offline', 'Déconnecté / Hors ligne')}
                                  </span>
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {unreadCount > 0 && (
                                <span className="min-w-5 h-5 px-1.5 rounded-full bg-sky-500 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                                  {unreadCount > 99 ? '99+' : unreadCount}
                                </span>
                              )}
                              <MessageSquare className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            </div>
                          </button>

                          {onStartVoiceCall && (
                            <button
                              type="button"
                              data-focusable="true"
                              onClick={() => {
                                audioEngine.playSelect();
                                onStartVoiceCall(f.profile);
                              }}
                              title={tr(
                                `Start Voice Call with ${f.profile.username}`,
                                `Démarrer un appel vocal avec ${f.profile.username}`,
                              )}
                              aria-label={tr(`Call ${f.profile.username}`, `Appeler ${f.profile.username}`)}
                              className="relative z-10 shrink-0 p-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/25 border border-emerald-400/25 text-emerald-200 transition-colors"
                            >
                              <Phone className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {onViewFriendProfile && (
                            <button
                              type="button"
                              data-focusable="true"
                              data-friend-id={f.profile.id}
                              onClick={() => {
                                audioEngine.playSelect();
                                onViewFriendProfile(f.profile);
                              }}
                              title={tr(
                                `View ${f.profile.username}'s Aether Profile (Y / △)`,
                                `Voir le profil Aether de ${f.profile.username} (Y / △)`,
                              )}
                              aria-label={tr(`View ${f.profile.username} profile`, `Voir le profil de ${f.profile.username}`)}
                              className="relative z-10 shrink-0 p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-200 hover:text-white transition-colors"
                            >
                              <User className="w-3.5 h-3.5 text-sky-300" />
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {tab === 'parties' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      {tr('Party Groups', 'Groupes')} ({parties.length})
                    </span>
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={!cloudReady}
                      onClick={() => setShowPartyCreator((s) => !s)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-semibold text-[#06080D]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{tr('New Party', 'Nouveau groupe')}</span>
                    </button>
                  </div>

                  {showPartyCreator && (
                    <form
                      onSubmit={handleCreateParty}
                      className="p-3.5 rounded-2xl bg-black/55 border border-white/15 space-y-3"
                    >
                      <input
                        type="text"
                        value={partyNameInput}
                        onChange={(e) => setPartyNameInput(e.target.value)}
                        placeholder={tr(
                          'Party name (e.g. Squad Night)...',
                          'Nom du groupe (ex. Soirée Squad)...',
                        )}
                        maxLength={40}
                        className="w-full bg-[#06080D] border border-white/15 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500"
                      />
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-slate-400">
                          {tr('Invite friends:', 'Inviter des amis :')}
                        </p>
                        {sortedFriends.length === 0 ? (
                          <p className="text-[11px] text-slate-500">
                            {tr(
                              'Add friends first to build a multi-friend squad.',
                              'Ajoutez d’abord des amis pour former un groupe.',
                            )}
                          </p>
                        ) : (
                          <div className="max-h-36 overflow-y-auto launcher-scroll space-y-1">
                            {sortedFriends.map((f) => {
                              const checked = partySelectedIds.includes(f.profile.id);
                              return (
                                <button
                                  key={f.profile.id}
                                  type="button"
                                  onClick={() =>
                                    setPartySelectedIds((prev) =>
                                      checked
                                        ? prev.filter((id) => id !== f.profile.id)
                                        : [...prev, f.profile.id],
                                    )
                                  }
                                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
                                    checked
                                      ? 'bg-sky-500/20 border-sky-400/45 text-white'
                                      : 'bg-[#06080D] border-white/10 text-slate-300'
                                  }`}
                                >
                                  <span className="truncate">{f.profile.username}</span>
                                  {checked && <Check className="w-3.5 h-3.5 text-sky-300" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={creatingParty || partyNameInput.trim().length < 2}
                        className="w-full py-2 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-semibold text-[#06080D]"
                      >
                        {creatingParty
                          ? tr('Creating...', 'Création...')
                          : tr('Create Party Group', 'Créer le groupe')}
                      </button>
                    </form>
                  )}

                  {parties.length === 0 ? (
                    <div className="p-8 rounded-2xl bg-black/35 border border-dashed border-white/10 text-center space-y-2">
                      <Users className="w-7 h-7 mx-auto text-slate-500" />
                      <p className="text-xs font-medium text-slate-200">
                        {tr('No Party Groups Yet', 'Aucun groupe pour le moment')}
                      </p>
                      <p className="text-xs text-slate-400">
                        {tr(
                          'Create a squad to group chat and talk together with WebRTC Opus voice.',
                          'Créez un groupe pour discuter et parler ensemble en audio Opus WebRTC.',
                        )}
                      </p>
                    </div>
                  ) : (
                    parties.map((g) => {
                      const isCreator = g.creatorId === currentUser.id;
                      const membersOpen = managingPartyCardId === g.id;
                      return (
                        <div
                          key={g.id}
                          className="p-3 rounded-2xl bg-black/40 border border-white/10 hover:border-white/25 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="text-xs font-semibold text-white truncate">
                                  {g.name}
                                </p>
                                {isCreator && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/35 text-[9px] font-bold uppercase text-amber-200 shrink-0">
                                    <Crown className="w-2.5 h-2.5" />
                                    <span>{tr('Creator', 'Créateur')}</span>
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-400 truncate">
                                {g.members.map((m) => m.username).join(', ')}
                              </p>
                            </div>
                            <span className="px-2 py-0.5 rounded-md bg-white/10 text-[10px] text-slate-200 shrink-0 tabular-nums">
                              {g.members.length} {tr('in squad', 'membres')}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              data-focusable="true"
                              onClick={() => {
                                audioEngine.playSelect();
                                setSelectedFriend(null);
                                setSelectedParty(g);
                                setShowPartyMembers(false);
                              }}
                              className="flex-1 min-w-[110px] inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium text-white"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>{tr('Group Chat', 'Chat de groupe')}</span>
                            </button>
                            {onJoinPartyVoice && (
                              <button
                                type="button"
                                data-focusable="true"
                                onClick={() => {
                                  audioEngine.playSelect();
                                  onJoinPartyVoice(g);
                                }}
                                className="flex-1 min-w-[105px] inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-semibold text-emerald-100"
                              >
                                <Phone className="w-3.5 h-3.5" />
                                <span>{t('Join Voice')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              data-focusable="true"
                              onClick={() => {
                                audioEngine.playSelect();
                                setManagingPartyCardId((prev) => (prev === g.id ? null : g.id));
                                void fetchPartyGroups(currentUser.id).then((groupList) => {
                                  setParties(groupList);
                                });
                              }}
                              className={`inline-flex items-center justify-center gap-1 py-2 px-2.5 rounded-xl border text-xs font-medium transition-colors ${
                                membersOpen
                                  ? 'bg-amber-500/20 border-amber-400/45 text-amber-100'
                                  : 'bg-white/5 hover:bg-white/15 border-white/15 text-slate-200'
                              }`}
                              title={tr('View or manage members', 'Voir ou gérer les membres')}
                            >
                              <Users className="w-3.5 h-3.5 text-amber-300" />
                              <span>{tr('Members', 'Membres')}</span>
                            </button>
                            <button
                              type="button"
                              data-focusable="true"
                              disabled={leavingPartyId === g.id}
                              onClick={() => void handleLeaveParty(g)}
                              className="inline-flex items-center justify-center gap-1 py-2 px-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-50 border border-rose-400/30 text-xs font-medium text-rose-200 transition-colors"
                              title={tr('Quit Group', 'Quitter le groupe')}
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>{tr('Quit', 'Quitter')}</span>
                            </button>
                          </div>

                          {membersOpen && (
                            <div className="pt-2 border-t border-white/10 space-y-1.5">
                              {g.members.map((rawMember) => {
                                const member = applyLivePresenceToProfile(rawMember, presenceSnapshot);
                                const memberIsCreator = member.id === g.creatorId;
                                const isSelf = member.id === currentUser.id;
                                const canKick = isCreator && !isSelf;

                                return (
                                  <div
                                    key={`card-mem-${g.id}-${member.id}`}
                                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#06080D] border border-white/10"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      {renderAvatarCircle(member, 'w-6 h-6')}
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1">
                                          <DisplayNameText
                                            username={member.username}
                                            fontId={member.displayNameFont}
                                            nameplate={member.nameplate}
                                            className="text-xs font-medium text-white truncate"
                                          />
                                          {memberIsCreator && (
                                            <Crown className="w-3 h-3 text-amber-300 shrink-0" />
                                          )}
                                          {isSelf && (
                                            <span className="text-[10px] text-slate-400">
                                              ({tr('You', 'Vous')})
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      {onViewFriendProfile && !isSelf && (
                                        <button
                                          type="button"
                                          onClick={() => onViewFriendProfile(member)}
                                          title={tr(`View ${member.username}'s Profile`, `Voir le profil de ${member.username}`)}
                                          className="p-1 rounded-md bg-white/5 hover:bg-white/15 text-slate-300"
                                        >
                                          <User className="w-3 h-3" />
                                        </button>
                                      )}
                                      {canKick && (
                                        <button
                                          type="button"
                                          disabled={kickingMemberId === member.id}
                                          onClick={() => void handleKickMember(g, member)}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 hover:bg-rose-500/30 disabled:opacity-45 border border-rose-400/35 text-[10px] font-semibold text-rose-200"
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

                              {isCreator &&
                                (confirmDisbandPartyId === g.id ? (
                                  <div className="flex items-center justify-end gap-1.5 pt-1">
                                    <button
                                      type="button"
                                      disabled={leavingPartyId === g.id}
                                      onClick={() => void handleDisbandParty(g)}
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
                                  <div className="flex justify-end pt-1">
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDisbandPartyId(g.id)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/35 text-[11px] text-slate-300 hover:text-rose-200"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>{tr('Disband Group', 'Dissoudre le groupe')}</span>
                                    </button>
                                  </div>
                                ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {tab === 'requests' && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-300">
                      {tr('Incoming Requests', 'Demandes reçues')} ({incomingRequests.length})
                    </h3>
                    {incomingRequests.length === 0 ? (
                      <p className="text-xs text-slate-400 p-4 rounded-xl bg-black/35 border border-white/10">
                        {tr('No pending friend requests.', 'Aucune demande d’ami en attente.')}
                      </p>
                    ) : (
                      incomingRequests.map((item) => (
                        <div
                          key={item.friendshipId}
                          className="flex items-center justify-between gap-2 p-3 rounded-xl bg-blue-500/10 border border-blue-400/25"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {item.profile.username}
                            </p>
                            <p className="text-[11px] font-mono text-slate-300">
                              {item.profile.tagCode}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRespondInvite(item.friendshipId, true)}
                              aria-label={tr('Accept friend request', 'Accepter la demande d’ami')}
                              className="p-2 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRespondInvite(item.friendshipId, false)}
                              aria-label={tr('Decline friend request', 'Refuser la demande d’ami')}
                              className="p-2 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {outgoingRequests.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                        {tr('Sent Invites', 'Demandes envoyées')} ({outgoingRequests.length})
                      </h3>
                      {outgoingRequests.map((item) => (
                        <div
                          key={item.friendshipId}
                          className="flex items-center justify-between gap-2 p-3 rounded-xl bg-black/35 border border-white/10"
                        >
                          <span className="text-xs text-slate-200 truncate">
                            {item.profile.username}{' '}
                            <span className="font-mono text-slate-400">
                              {item.profile.tagCode}
                            </span>
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {tr('Pending', 'En attente')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'add' && (
                <div className="space-y-4">
                  <form onSubmit={handleSearchUsers} className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        data-controller-default="true"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={tr('Gamertag or #00001...', 'Gamertag ou #00001...')}
                        disabled={!cloudReady}
                        className="w-full bg-black/45 border border-white/15 rounded-xl pl-8 pr-3 py-2.5 text-xs text-white placeholder:text-slate-500 disabled:opacity-45"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!cloudReady}
                      className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-semibold text-[#06080D]"
                    >
                      {tr('Find', 'Chercher')}
                    </button>
                  </form>

                  {searchResults.length > 0 && (
                    <div className="space-y-2">
                      {searchResults.map((u) => (
                        <div
                          key={u.id}
                          className="flex items-center justify-between gap-2 p-3 rounded-xl bg-black/40 border border-white/10"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {renderAvatarCircle(u, 'w-8 h-8')}
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white truncate">
                                {u.username}
                              </p>
                              <p className="text-[11px] font-mono text-slate-400">
                                {u.tagCode}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleInvite(u.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>{t('Add')}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-white/10 bg-[#070A12] flex items-center justify-between text-xs text-slate-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>
                {inActiveConversation
                  ? tr('Send / Pick', 'Envoyer / Choisir')
                  : tr('Chat', 'Discuter')}
              </span>
            </span>
            {(selectedFriend || tab === 'friends') && onViewFriendProfile && (
              <span className="inline-flex items-center gap-1">
                <ControllerGlyph button="y" layout={layout} />
                <span>{t('View Profile')}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <ControllerGlyph button="back" layout={layout} />
              <span>{inActiveConversation ? t('Back') : t('Close')}</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <ControllerGlyph button="select" layout={layout} />
            <span>{tr('Toggle', 'Basculer')}</span>
          </span>
        </div>
      </div>
    </div>
  );
};
