import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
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
  const [addingPartyMemberId, setAddingPartyMemberId] = useState<string | null>(null);
  const [partyNameInput, setPartyNameInput] = useState('');
  const [partySelectedIds, setPartySelectedIds] = useState<string[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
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
          setSelectedParty((prev) =>
            prev ? groupList.find((g) => g.id === prev.id) || null : null,
          );
        });
      },
    );
  }, [cloudReady, currentUser.id]);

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
      void runSyncFetch(false);
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(syncIntervalId);
      unsubscribeRoom();
    };
  }, [cloudReady, currentUser.id, activeFriendId]);

  useEffect(() => {
    if (!cloudReady || !activePartyId) {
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
          username: prof?.username || 'Squad Member',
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
      setErrorBanner(err instanceof Error ? err.message : 'Search blocked by safety filter.');
    }
  };

  const handleInvite = async (targetId: string) => {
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
      accept ? 'You can now chat and share overlay screenshots.' : 'Invite removed.',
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
      setErrorBanner(err instanceof Error ? err.message : 'Unable to create party.');
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    if ((!selectedFriend && !selectedParty) || !draftMsg.trim()) return;

    if (containsExternalUrl(draftMsg)) {
      setErrorBanner(
        'External links and file URLs are blocked in chat for community safety.',
      );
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

  const handleSendOverlayScreenshot = async () => {
    if (!selectedFriend && !selectedParty) return;
    let tempId = '';
    try {
      const shot = await captureScreenshotDataUrl();
      onNotify('Screenshot Captured', 'Sending in-game capture...', 'screenshot');
      if (!cloudReady) return;
      tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      if (selectedParty) {
        const optimistic: PartyMessage = {
          id: tempId,
          groupId: selectedParty.id,
          senderId: currentUser.id,
          content: 'In-game screenshot',
          body: 'In-game screenshot',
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
          body: 'In-game screenshot',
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
        body: 'In-game screenshot',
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
        body: 'In-game screenshot',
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
      setErrorBanner(result.error || 'Unable to unsend message.');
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
      setErrorBanner(result.error || 'Unable to unsend message.');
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
              ? 'Configure Supabase (.env) to enable Aether Accounts'
              : 'Sign in with an Aether Account to search players, add friends, and use 24-hour ephemeral chat.'}
          </div>
        )}

        <form onSubmit={handleSearchUsers} className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Gamertag or #00001..."
              disabled={!cloudReady}
              className="w-full bg-black/45 border border-white/10 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500 disabled:opacity-45"
            />
          </div>
          <button
            type="submit"
            disabled={!cloudReady}
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-45 text-xs font-medium text-white"
          >
            Find
          </button>
        </form>

        {searchResults.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wider text-slate-400">
              Search Results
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
                  aria-label={`Add ${u.username}`}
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
              Friend Invites ({pendingIncoming.length})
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
                    aria-label="Accept friend invite"
                    className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRespondInvite(item.friendshipId, false)}
                    aria-label="Decline friend invite"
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
              Friends ({acceptedFriends.length})
            </p>
            {acceptedFriends.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-500 space-y-1">
                <Users className="w-5 h-5 mx-auto text-slate-600" />
                <p>No friends added yet</p>
              </div>
            ) : (
              acceptedFriends.map((f) => {
                const active = selectedFriend?.id === f.profile.id && !selectedParty;
                const unreadCount =
                  unreadByFriend?.[f.profile.id] ?? localUnread[f.profile.id] ?? 0;
                return (
                  <div
                    key={f.friendshipId}
                    className={`flex items-center gap-1 p-1.5 rounded-xl border transition-colors ${
                      active
                        ? 'bg-white/15 border-white/30'
                        : 'bg-black/30 border-white/10 hover:border-white/20'
                    }`}
                  >
                    <button
                      type="button"
                      data-friend-id={f.profile.id}
                      onClick={() => {
                        setSelectedParty(null);
                        setSelectedFriend(f.profile);
                      }}
                      className="flex-1 min-w-0 text-left p-0.5 flex items-center gap-2"
                    >
                      {renderAvatarCircle(f.profile)}
                      <div className="min-w-0 flex-1">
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
                              ? `Playing ${f.profile.currentGame}`
                              : f.profile.status === 'online'
                                ? 'Online'
                                : 'Disconnected / Offline'}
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
                        title={`Voice Call ${f.profile.username}`}
                        aria-label={`Voice Call ${f.profile.username}`}
                        className="shrink-0 p-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/25 border border-emerald-400/25 text-emerald-200 transition-colors"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onViewFriendProfile && (
                      <button
                        type="button"
                        data-focusable="true"
                        onClick={() => onViewFriendProfile(f.profile)}
                        title={`View ${f.profile.username}'s Profile`}
                        aria-label={`View ${f.profile.username} profile`}
                        className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white transition-colors"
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
                Party Groups ({parties.length})
              </p>
              <button
                type="button"
                disabled={!cloudReady}
                onClick={() => setShowPartyCreator((s) => !s)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-white"
              >
                <Plus className="w-3 h-3" />
                <span>New</span>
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
                  placeholder="Party name..."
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
                  Create Party
                </button>
              </form>
            )}

            {parties.map((g) => {
              const active = selectedParty?.id === g.id;
              return (
                <div
                  key={g.id}
                  className={`flex items-center gap-1 p-1.5 rounded-xl border transition-colors ${
                    active
                      ? 'bg-white/15 border-white/30'
                      : 'bg-black/30 border-white/10 hover:border-white/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFriend(null);
                      setSelectedParty(g);
                    }}
                    className="flex-1 min-w-0 text-left p-1"
                  >
                    <p className="text-xs font-semibold text-white truncate">{g.name}</p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {g.members.length} members
                    </p>
                  </button>
                  {onJoinPartyVoice && (
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => onJoinPartyVoice(g)}
                      title={`Join ${g.name} Voice`}
                      className="shrink-0 p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/30 text-emerald-200"
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </button>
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
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/10">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {selectedParty ? selectedParty.name : effectiveSelectedFriend?.username}{' '}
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
                          ? `Playing ${effectiveSelectedFriend.currentGame} · 24h ephemeral chat`
                          : effectiveSelectedFriend.status === 'online'
                            ? 'Online · 24h ephemeral chat'
                            : 'Disconnected / Offline · 24h ephemeral chat'}
                      </span>
                    </>
                  ) : (
                    'Messages & screenshots auto-delete permanently after 24 hours'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {selectedFriend && onStartVoiceCall && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => onStartVoiceCall(selectedFriend)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[11px] font-medium text-emerald-100 transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Voice Call</span>
                  </button>
                )}
                {selectedParty && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => setShowPartyInvitePicker((s) => !s)}
                    title="Add Friend to Party"
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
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
                    onClick={() => onJoinPartyVoice(selectedParty)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[11px] font-medium text-emerald-100 transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Join Voice</span>
                  </button>
                )}
                {selectedParty && (
                  <button
                    type="button"
                    onClick={async () => {
                      await leavePartyGroup(selectedParty.id, currentUser.id);
                      setParties((prev) => prev.filter((p) => p.id !== selectedParty.id));
                      setSelectedParty(null);
                    }}
                    title="Leave Party"
                    className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                )}
                {selectedFriend && onViewFriendProfile && (
                  <button
                    type="button"
                    data-focusable="true"
                    onClick={() => onViewFriendProfile(selectedFriend)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-medium text-white transition-colors"
                  >
                    <User className="w-3.5 h-3.5 text-sky-300" />
                    <span>View Profile</span>
                  </button>
                )}
                <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-emerald-300">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Safety Protected</span>
                </span>
              </div>
            </div>

            {selectedParty && showPartyInvitePicker && (
              <div className="p-2.5 rounded-xl bg-black/55 border border-white/15 space-y-1.5">
                <p className="text-[11px] font-medium text-slate-300">
                  Add friends to {selectedParty.name}:
                </p>
                {acceptedFriends.filter(
                  (f) => !selectedParty.members.some((mem) => mem.id === f.profile.id),
                ).length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    All accepted friends are already in this party.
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
                            {addingPartyMemberId === f.profile.id ? 'Adding...' : '+ Invite'}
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
                  Start a conversation. Messages expire in 24h.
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
                            {senderProf?.username || 'Squad Member'}
                          </span>
                        </div>
                      )}
                      <div
                        className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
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
                                className="rounded-xl max-h-44 object-cover"
                              />
                            )}
                            {msgText && (
                              <p className="leading-relaxed break-words">{msgText}</p>
                            )}
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 mt-1">
                        {mine && !m.isRetracted && !m.id.startsWith('temp-') && (
                          <button
                            type="button"
                            onClick={() => void handleRetractParty(m)}
                            title="Retract for everyone"
                            className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-400 hover:text-amber-300 hover:bg-white/5 inline-flex items-center gap-0.5"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>Unsend</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setHiddenIds(hideMessageForUser(currentUser.id, m.id))
                          }
                          title="Delete for Me"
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
                      <div
                        className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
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
                                className="rounded-xl max-h-44 object-cover"
                              />
                            )}
                            {m.body && (
                              <p className="leading-relaxed break-words">{m.body}</p>
                            )}
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 mt-1">
                        {mine && !m.isRetracted && !m.id.startsWith('temp-') && (
                          <button
                            type="button"
                            onClick={() => void handleRetractDirect(m)}
                            title="Retract for everyone"
                            className="px-1.5 py-0.5 rounded-md text-[10px] text-slate-400 hover:text-amber-300 hover:bg-white/5 inline-flex items-center gap-0.5"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>Unsend</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setHiddenIds(hideMessageForUser(currentUser.id, m.id))
                          }
                          title="Delete for Me"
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
                aria-label="Toggle emoji picker"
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
                aria-label="Pick G/PG rated GIF"
                title="Send GIF"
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
                    ? 'Capture & Send In-Game Screenshot'
                    : 'Capture Viewport Screenshot'
                }
                aria-label="Capture and send screenshot"
                className="p-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200"
              >
                <Camera className="w-4 h-4" />
              </button>

              <input
                type="text"
                value={draftMsg}
                onChange={(e) => setDraftMsg(e.target.value)}
                placeholder="Write a moderated message..."
                maxLength={500}
                className="flex-1 bg-black/45 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-xs font-semibold text-[#06080D]"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </form>
          </>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-center py-12 space-y-2">
            <Users className="w-8 h-8 text-slate-500" />
            <p className="text-sm font-medium text-slate-200">
              Select a Friend or Party to Chat
            </p>
            <p className="text-xs text-slate-400 max-w-sm">
              Zero-tolerance child safety filters and 24-hour automatic deletion protect
              every conversation.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
