import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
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
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { isSupabaseConfigured } from '../config';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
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
  fetchEphemeralMessages,
  fetchFriendsAndInvites,
  fetchPartyGroups,
  fetchPartyMessages,
  getDmChannelName,
  getHiddenMessageIds,
  getPartyChannelName,
  hideMessageForUser,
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
  const [addingPartyMemberId, setAddingPartyMemberId] = useState<string | null>(null);
  const [partyNameInput, setPartyNameInput] = useState('');
  const [partySelectedIds, setPartySelectedIds] = useState<string[]>([]);
  const [creatingParty, setCreatingParty] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [loadingFriends, setLoadingFriends] = useState(false);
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
          setSelectedParty((prev) =>
            prev ? groupList.find((g) => g.id === prev.id) || null : null,
          );
        });
      },
    );
  }, [cloudReady, currentUser.id, isOpen]);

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
            onNotify('Account Removed', 'This user deleted their Aether Account.', 'friend');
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
      void runSyncFetch(false);
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(syncIntervalId);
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
      onMembersChanged: () => {
        if (cancelled) return;
        void fetchPartyGroups(currentUser.id).then((groupList) => {
          if (cancelled) return;
          setParties(groupList);
          setSelectedParty((prev) =>
            prev ? groupList.find((g) => g.id === prev.id) || prev : null,
          );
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
      void runSyncFetch(false);
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(syncIntervalId);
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
    const idx = FRIENDS_TABS.findIndex((t) => t.id === tab);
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
          username: prof?.username || 'Squad Member',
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
      setErrorBanner(err instanceof Error ? err.message : 'Search blocked by safety filter.');
    }
  };

  const handleInvite = async (targetId: string) => {
    setErrorBanner(null);
    try {
      await sendFriendInvite(currentUser.id, targetId);
      onNotify('Friend Request Sent', 'Invitation delivered.', 'friend');
      refreshFriendsAndParties();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to send invite.');
    }
  };

  const handleRespondInvite = async (friendshipId: string, accept: boolean) => {
    await respondFriendInvite(friendshipId, accept);
    onNotify(
      accept ? 'Friend Added' : 'Request Declined',
      accept ? 'Click their card to start chatting right here.' : 'Invite removed.',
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
      onNotify('Party Created', `${created.name} is ready for chat & voice.`, 'friend');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to create party group.');
    } finally {
      setCreatingParty(false);
    }
  };

  const handleLeaveParty = async (groupId: string) => {
    await leavePartyGroup(groupId, currentUser.id);
    setParties((prev) => prev.filter((g) => g.id !== groupId));
    if (selectedParty?.id === groupId) setSelectedParty(null);
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    if ((!selectedFriend && !selectedParty) || !draftMsg.trim()) return;

    if (containsExternalUrl(draftMsg)) {
      setErrorBanner('External links and file URLs are blocked in chat for safety.');
      return;
    }

    const safety = evaluateTextSafety(draftMsg);
    if (!safety.allowed) {
      setErrorBanner(safety.reason || 'Message blocked by child safety protection.');
      onNotify('Message Blocked', safety.reason || 'Safety policy enforced.', 'safety');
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
        setErrorBanner(err instanceof Error ? err.message : 'Unable to send message.');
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
      setErrorBanner(err instanceof Error ? err.message : 'Unable to send message.');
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
        setErrorBanner(err instanceof Error ? err.message : 'GIF blocked.');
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
      setErrorBanner(err instanceof Error ? err.message : 'GIF blocked.');
    }
  };

  const handleSendScreenshot = async () => {
    if (!selectedFriend && !selectedParty) return;
    let tempId = '';
    try {
      const shot = await captureScreenshotDataUrl();
      onNotify('Screenshot Captured', 'Sharing capture to chat...', 'screenshot');
      if (!cloudReady) return;
      tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      if (selectedParty) {
        const optimistic: PartyMessage = {
          id: tempId,
          groupId: selectedParty.id,
          senderId: currentUser.id,
          content: 'Shared screenshot',
          body: 'Shared screenshot',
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
          body: 'Shared screenshot',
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
        body: 'Shared screenshot',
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
        body: 'Shared screenshot',
        messageType: 'screenshot',
        screenshotDataUrl: shot.dataUrl,
      });
      setMessages((prev) => reconcileOptimistic(prev, tempId, sent));
    } catch (err) {
      if (tempId) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setPartyMessages((prev) => prev.filter((m) => m.id !== tempId));
      }
      setErrorBanner(err instanceof Error ? err.message : 'Screenshot capture failed.');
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
      setErrorBanner(result.error || 'Unable to unsend message.');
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
      setErrorBanner(result.error || 'Unable to unsend message.');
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
      onNotify('Added to Party', `${friend.username} joined ${selectedParty.name}.`, 'friend');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to add friend to party.');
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
          inActiveConversation ? 'max-w-xl' : 'max-w-md'
        } h-full bg-[#0A0E18]/95 border-r border-white/15 shadow-2xl flex flex-col transition-[max-width] duration-200`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-5 h-5 text-blue-300 shrink-0" />
            <div className="min-w-0">
              <h2
                id="friends-drawer-title"
                className="font-display text-lg font-semibold text-white truncate"
              >
                {selectedParty
                  ? selectedParty.name
                  : effectiveSelectedFriend
                    ? effectiveSelectedFriend.username
                    : 'Aether Friends'}
              </h2>
              <p className="text-xs text-slate-400 truncate flex items-center gap-1.5">
                {selectedParty ? (
                  `${selectedParty.members.length} members · 24h ephemeral party chat`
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
                        ? `Playing ${effectiveSelectedFriend.currentGame}`
                        : effectiveSelectedFriend.status === 'online'
                          ? `Online · ${effectiveSelectedFriend.tagCode}`
                          : `Disconnected / Offline · ${effectiveSelectedFriend.tagCode}`}
                    </span>
                  </>
                ) : (
                  `${sortedFriends.filter((f) => f.profile.status !== 'offline').length} online · Select a friend or party`
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Friends Sidebar"
            className="p-2 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-white/10 bg-[#070A12]">
          <button
            type="button"
            onClick={() => cycleTab(-1)}
            aria-label="Previous Friends Tab"
            className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10"
            title="Previous Tab (L1 / LB)"
          >
            <ControllerGlyph button="lb" layout={layout} />
          </button>

          <div className="flex items-center justify-center gap-1 flex-1">
            {FRIENDS_TABS.map((t) => {
              const totalUnread = Object.values(unreadByFriend).reduce(
                (sum, n) => sum + n,
                0,
              );
              const badge =
                t.id === 'friends' && sortedFriends.length > 0
                  ? ` (${sortedFriends.length})`
                  : t.id === 'parties' && parties.length > 0
                    ? ` (${parties.length})`
                    : t.id === 'requests' && incomingRequests.length > 0
                      ? ` (${incomingRequests.length})`
                      : '';
              const active = !inActiveConversation && tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-controller-default={active ? 'true' : undefined}
                  onClick={() => {
                    audioEngine.playNavigate();
                    setSelectedFriend(null);
                    setSelectedParty(null);
                    setTab(t.id);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white text-[#06080D] font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <span>
                    {t.label}
                    {badge}
                  </span>
                  {t.id === 'friends' && totalUnread > 0 && (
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
            aria-label="Next Friends Tab"
            className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10"
            title="Next Tab (R1 / RB)"
          >
            <ControllerGlyph button="rb" layout={layout} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto launcher-scroll p-5 flex flex-col gap-4">
          {!cloudConfigured && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-400/30 text-xs text-amber-200 leading-relaxed">
              Configure Supabase (.env) to enable Aether Accounts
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
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFriend(null);
                    setSelectedParty(null);
                    setShowEmojiPicker(false);
                    setShowGifPicker(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>

                <div className="flex items-center gap-1.5">
                  {selectedFriend && onStartVoiceCall && (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => {
                        audioEngine.playSelect();
                        onStartVoiceCall(selectedFriend);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-medium text-emerald-100 transition-colors"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>Call</span>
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
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white transition-colors"
                    >
                      <User className="w-3.5 h-3.5 text-sky-300" />
                      <span>Profile</span>
                    </button>
                  )}

                  {selectedParty && (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => setShowPartyInvitePicker((s) => !s)}
                      title="Add Friend to Party"
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                        showPartyInvitePicker
                          ? 'bg-sky-500/25 border-sky-400/50 text-sky-100'
                          : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                      }`}
                    >
                      <UserPlus className="w-3.5 h-3.5 text-sky-300" />
                      <span>Add</span>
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
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-medium text-emerald-100 transition-colors"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>Join Voice</span>
                    </button>
                  )}

                  {selectedParty && (
                    <button
                      type="button"
                      onClick={() => handleLeaveParty(selectedParty.id)}
                      title="Leave Party"
                      className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {selectedParty && showPartyInvitePicker && (
                <div className="p-2.5 rounded-xl bg-black/55 border border-white/15 space-y-1.5">
                  <p className="text-[11px] font-medium text-slate-300">
                    Add friends to {selectedParty.name}:
                  </p>
                  {sortedFriends.filter(
                    (f) => !selectedParty.members.some((mem) => mem.id === f.profile.id),
                  ).length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      All your accepted friends are already in this party.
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
                              {addingPartyMemberId === f.profile.id ? 'Adding...' : '+ Invite'}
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
                      Say hello to {selectedParty.name}. Group messages expire after 24h.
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
                                {senderProf?.username || 'Squad Member'}
                              </span>
                            </div>
                          )}
                          <div
                            className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
                              m.isRetracted
                                ? 'bg-white/5 border border-white/10 text-slate-400 italic'
                                : mine
                                  ? 'bg-blue-600/35 border border-blue-400/30 text-white'
                                  : 'bg-white/10 border border-white/10 text-slate-100'
                            }`}
                          >
                            {m.isRetracted ? (
                              <p>🚫 Message retracted</p>
                            ) : (
                              <>
                                {msgGif && (
                                  <SmartGifImage
                                    src={msgGif}
                                    alt={msgText || 'Party GIF'}
                                    wrapperClassName="inline-block overflow-hidden rounded-xl max-w-full"
                                    className="block rounded-xl w-auto h-auto max-w-full max-h-72 object-contain"
                                  />
                                )}
                                {msgShot && (
                                  <img
                                    src={msgShot}
                                    alt={msgText || 'Party screenshot'}
                                    referrerPolicy="no-referrer"
                                    className="rounded-xl max-h-40 object-cover"
                                  />
                                )}
                                {msgText && (
                                  <p className="leading-relaxed break-words">{msgText}</p>
                                )}
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-1 mt-1">
                            {mine && !m.isRetracted && !m.id.startsWith('temp-') && (
                              <button
                                type="button"
                                onClick={() => void handleRetractParty(m)}
                                title="Retract message for everyone"
                                className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-400 hover:text-amber-300 hover:bg-white/5 inline-flex items-center gap-0.5"
                              >
                                <RotateCcw className="w-2.5 h-2.5" />
                                <span>Unsend</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteForMe(m.id)}
                              title="Delete for Me"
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
                    Say hello to {selectedFriend?.username}. Messages disappear after 24h.
                  </p>
                ) : (
                  visibleDirectMessages.map((m) => {
                    const mine = m.senderId === currentUser.id;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
                            m.isRetracted
                              ? 'bg-white/5 border border-white/10 text-slate-400 italic'
                              : mine
                                ? 'bg-blue-600/35 border border-blue-400/30 text-white'
                                : 'bg-white/10 border border-white/10 text-slate-100'
                          }`}
                        >
                          {m.isRetracted ? (
                            <p>🚫 Message retracted</p>
                          ) : (
                            <>
                              {m.messageType === 'gif' && m.mediaUrl && (
                                <SmartGifImage
                                  src={m.mediaUrl}
                                  alt={m.body}
                                  wrapperClassName="inline-block overflow-hidden rounded-xl max-w-full"
                                  className="block rounded-xl w-auto h-auto max-w-full max-h-72 object-contain"
                                />
                              )}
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
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-1 mt-1">
                          {mine && !m.isRetracted && !m.id.startsWith('temp-') && (
                            <button
                              type="button"
                              onClick={() => void handleRetractDirect(m)}
                              title="Retract message for everyone"
                              className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-400 hover:text-amber-300 hover:bg-white/5 inline-flex items-center gap-0.5"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              <span>Unsend</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteForMe(m.id)}
                            title="Delete for Me"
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
                  aria-label="Toggle emoji picker"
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
                  aria-label="Pick G/PG rated GIF"
                  title="Send GIF"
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
                      ? 'Capture & Send Screenshot'
                      : 'Capture Viewport Screenshot'
                  }
                  aria-label="Capture and send screenshot"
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
                    selectedParty ? `Message ${selectedParty.name}...` : 'Message...'
                  }
                  maxLength={500}
                  className="flex-1 min-w-0 bg-black/45 border border-white/15 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500"
                />
                <button
                  type="submit"
                  aria-label="Send message"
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
                      Loading Aether Friends...
                    </p>
                  ) : sortedFriends.length === 0 ? (
                    <div className="p-8 rounded-2xl bg-black/35 border border-dashed border-white/10 text-center space-y-2">
                      <Users className="w-7 h-7 mx-auto text-slate-500" />
                      <p className="text-xs font-medium text-slate-200">
                        No Aether Friends Yet
                      </p>
                      <p className="text-xs text-slate-400">
                        Press R1 / RB to switch to Add Friend and search by Gamertag or #00001 tag.
                      </p>
                    </div>
                  ) : (
                    sortedFriends.map((f, idx) => {
                      const online = f.profile.status !== 'offline';
                      const unreadCount = unreadByFriend[f.profile.id] || 0;
                      return (
                        <div
                          key={f.friendshipId}
                          className="w-full p-2 rounded-2xl bg-black/40 hover:bg-white/[0.07] border border-white/10 hover:border-white/25 flex items-center gap-1.5 transition-colors"
                        >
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
                            className="flex-1 min-w-0 p-1 flex items-center justify-between gap-2.5 text-left"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {renderAvatarCircle(f.profile)}

                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">
                                  {f.profile.username}{' '}
                                  <span className="font-mono text-slate-400">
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
                                      ? `Playing ${f.profile.currentGame}`
                                      : online
                                        ? 'Online'
                                        : 'Disconnected / Offline'}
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
                              title={`Start Voice Call with ${f.profile.username}`}
                              aria-label={`Call ${f.profile.username}`}
                              className="shrink-0 p-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/25 border border-emerald-400/25 text-emerald-200 transition-colors"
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
                              title={`View ${f.profile.username}'s Aether Profile (Y / △)`}
                              aria-label={`View ${f.profile.username} profile`}
                              className="shrink-0 p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-200 hover:text-white transition-colors"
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
                      Party Groups ({parties.length})
                    </span>
                    <button
                      type="button"
                      data-focusable="true"
                      disabled={!cloudReady}
                      onClick={() => setShowPartyCreator((s) => !s)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-semibold text-[#06080D]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New Party</span>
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
                        placeholder="Party name (e.g. Squad Night)..."
                        maxLength={40}
                        className="w-full bg-[#06080D] border border-white/15 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500"
                      />
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-slate-400">Invite friends:</p>
                        {sortedFriends.length === 0 ? (
                          <p className="text-[11px] text-slate-500">
                            Add friends first to build a multi-friend squad.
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
                        {creatingParty ? 'Creating...' : 'Create Party Group'}
                      </button>
                    </form>
                  )}

                  {parties.length === 0 ? (
                    <div className="p-8 rounded-2xl bg-black/35 border border-dashed border-white/10 text-center space-y-2">
                      <Users className="w-7 h-7 mx-auto text-slate-500" />
                      <p className="text-xs font-medium text-slate-200">
                        No Party Groups Yet
                      </p>
                      <p className="text-xs text-slate-400">
                        Create a squad to group chat and talk together with WebRTC Opus voice.
                      </p>
                    </div>
                  ) : (
                    parties.map((g) => (
                      <div
                        key={g.id}
                        className="p-3 rounded-2xl bg-black/40 border border-white/10 hover:border-white/25 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {g.name}
                            </p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {g.members.map((m) => m.username).join(', ')}
                            </p>
                          </div>
                          <span className="px-2 py-0.5 rounded-md bg-white/10 text-[10px] text-slate-200 shrink-0 tabular-nums">
                            {g.members.length} in squad
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            data-focusable="true"
                            onClick={() => {
                              audioEngine.playSelect();
                              setSelectedFriend(null);
                              setSelectedParty(g);
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium text-white"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Group Chat</span>
                          </button>
                          {onJoinPartyVoice && (
                            <button
                              type="button"
                              data-focusable="true"
                              onClick={() => {
                                audioEngine.playSelect();
                                onJoinPartyVoice(g);
                              }}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-semibold text-emerald-100"
                            >
                              <Phone className="w-3.5 h-3.5" />
                              <span>Join Voice</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {tab === 'requests' && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-300">
                      Incoming Requests ({incomingRequests.length})
                    </h3>
                    {incomingRequests.length === 0 ? (
                      <p className="text-xs text-slate-400 p-4 rounded-xl bg-black/35 border border-white/10">
                        No pending friend requests.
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
                              aria-label="Accept friend request"
                              className="p-2 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRespondInvite(item.friendshipId, false)}
                              aria-label="Decline friend request"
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
                        Sent Invites ({outgoingRequests.length})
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
                          <span className="text-[11px] text-slate-400">Pending</span>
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
                        placeholder="Gamertag or #00001..."
                        disabled={!cloudReady}
                        className="w-full bg-black/45 border border-white/15 rounded-xl pl-8 pr-3 py-2.5 text-xs text-white placeholder:text-slate-500 disabled:opacity-45"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!cloudReady}
                      className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-45 text-xs font-semibold text-[#06080D]"
                    >
                      Find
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
                            <span>Add</span>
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
              <span>{inActiveConversation ? 'Send / Pick' : 'Chat'}</span>
            </span>
            {(selectedFriend || tab === 'friends') && onViewFriendProfile && (
              <span className="inline-flex items-center gap-1">
                <ControllerGlyph button="y" layout={layout} />
                <span>View Profile</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <ControllerGlyph button="back" layout={layout} />
              <span>{inActiveConversation ? 'Back' : 'Close'}</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <ControllerGlyph button="select" layout={layout} />
            <span>Toggle</span>
          </span>
        </div>
      </div>
    </div>
  );
};
