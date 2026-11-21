import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Image as ImageIcon,
  MessageSquare,
  Search,
  Send,
  ShieldAlert,
  Smile,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { isSupabaseConfigured } from '../config';
import { useController, useControllerScopeActions } from '../context/ControllerContext';
import { ChatMessage, FriendRecord, UserProfile } from '../types/launcher';
import { audioEngine } from '../utils/audioEngine';
import { captureScreenshotDataUrl, isElectronRuntime } from '../utils/platformBridge';
import {
  containsExternalUrl,
  evaluateTextSafety,
  SAFE_EMOJIS,
  SAFE_PG_GIFS,
} from '../utils/safetyModeration';
import {
  fetchEphemeralMessages,
  fetchFriendsAndInvites,
  respondFriendInvite,
  searchNonDevUsers,
  sendFriendInvite,
  sendModeratedChatMessage,
  subscribeToChatMessages,
  toggleChatReaction,
} from '../utils/supabaseClient';
import { ControllerGlyph } from './ControllerGlyph';

type FriendsTab = 'friends' | 'requests' | 'add';

interface FriendsSidebarProps {
  isOpen: boolean;
  currentUser: UserProfile;
  unreadByFriend?: Record<string, number>;
  onClearUnread?: (friendId: string) => void;
  onActiveFriendChange?: (friendId: string | null) => void;
  onClose: () => void;
  onNotify: (
    title: string,
    body: string,
    kind: 'friend' | 'message' | 'screenshot' | 'safety',
  ) => void;
}

function appendUniqueMessage(list: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  if (!incoming.id || list.some((m) => m.id === incoming.id)) return list;
  return [...list, incoming];
}

const FRIENDS_TABS: { id: FriendsTab; label: string }[] = [
  { id: 'friends', label: 'Friends' },
  { id: 'requests', label: 'Requests' },
  { id: 'add', label: 'Add Friend' },
];

export const FriendsSidebar: React.FC<FriendsSidebarProps> = ({
  isOpen,
  currentUser,
  unreadByFriend = {},
  onClearUnread,
  onActiveFriendChange,
  onClose,
  onNotify,
}) => {
  const [tab, setTab] = useState<FriendsTab>('friends');
  const [friends, setFriends] = useState<FriendRecord[]>([]);
  const [selectedFriend, setSelectedFriend] = useState<UserProfile | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [draftMsg, setDraftMsg] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [loadingFriends, setLoadingFriends] = useState(false);

  const selectedFriendRef = useRef<UserProfile | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const onClearUnreadRef = useRef(onClearUnread);
  onClearUnreadRef.current = onClearUnread;

  const { layout, pulseNav } = useController();
  const cloudConfigured = isSupabaseConfigured();
  const cloudReady = cloudConfigured && currentUser.isCloudAccount;

  useEffect(() => {
    const active = isOpen ? selectedFriend : null;
    selectedFriendRef.current = active;
    onActiveFriendChange?.(active?.id ?? null);
    if (active) {
      onClearUnreadRef.current?.(active.id);
    }
    return () => {
      onActiveFriendChange?.(null);
    };
  }, [isOpen, onActiveFriendChange, selectedFriend]);

  const refreshFriends = useCallback(async () => {
    if (!cloudReady) return;
    setLoadingFriends(true);
    try {
      const list = await fetchFriendsAndInvites(currentUser.id);
      setFriends(list);
    } finally {
      setLoadingFriends(false);
    }
  }, [cloudReady, currentUser.id]);

  useEffect(() => {
    if (!isOpen) {
      setSelectedFriend(null);
      setShowEmojiPicker(false);
      setShowGifPicker(false);
      return;
    }
    refreshFriends();
  }, [isOpen, refreshFriends]);

  useEffect(() => {
    if (!isOpen || !cloudReady || !selectedFriend) {
      setMessages([]);
      return;
    }
    fetchEphemeralMessages(currentUser.id, selectedFriend.id).then(setMessages);
  }, [isOpen, cloudReady, currentUser.id, selectedFriend]);

  // Live Supabase Realtime subscription for the active drawer chat
  useEffect(() => {
    if (!isOpen || !cloudReady) return;
    return subscribeToChatMessages(currentUser.id, 'friends-chat-live', {
      onInsert: (msg) => {
        const active = selectedFriendRef.current;
        const belongsToOpenChat =
          active &&
          ((msg.senderId === active.id && msg.recipientId === currentUser.id) ||
            (msg.senderId === currentUser.id && msg.recipientId === active.id));
        if (!belongsToOpenChat) return;
        setMessages((prev) => appendUniqueMessage(prev, msg));
        if (msg.senderId === active.id) {
          onClearUnreadRef.current?.(active.id);
        }
      },
      onUpdate: (msg) => {
        const active = selectedFriendRef.current;
        const belongsToOpenChat =
          active &&
          ((msg.senderId === active.id && msg.recipientId === currentUser.id) ||
            (msg.senderId === currentUser.id && msg.recipientId === active.id));
        if (!belongsToOpenChat) return;
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? msg : m)));
      },
    });
  }, [isOpen, cloudReady, currentUser.id]);

  // Smooth auto-scroll to newest message
  useEffect(() => {
    if (!isOpen || !selectedFriend) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [isOpen, messages, selectedFriend]);

  const cycleTab = (dir: -1 | 1) => {
    const idx = FRIENDS_TABS.findIndex((t) => t.id === tab);
    const nextIdx = (idx + dir + FRIENDS_TABS.length) % FRIENDS_TABS.length;
    audioEngine.playNavigate();
    pulseNav();
    setSelectedFriend(null);
    setTab(FRIENDS_TABS[nextIdx].id);
  };

  useControllerScopeActions(
    'modal',
    {
      onBack: () => {
        if (selectedFriend) {
          setSelectedFriend(null);
          setShowEmojiPicker(false);
          setShowGifPicker(false);
        } else {
          onClose();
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
      .sort((a, b) => rank(a.profile.status) - rank(b.profile.status));
  }, [friends]);

  const incomingRequests = useMemo(
    () => friends.filter((f) => f.relationStatus === 'pending_incoming'),
    [friends],
  );
  const outgoingRequests = useMemo(
    () => friends.filter((f) => f.relationStatus === 'pending_outgoing'),
    [friends],
  );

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
      refreshFriends();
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
    refreshFriends();
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    if (!selectedFriend || !draftMsg.trim()) return;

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
    try {
      const sent = await sendModeratedChatMessage({
        senderId: currentUser.id,
        recipientId: selectedFriend.id,
        body: safety.sanitizedText,
        messageType: 'text',
      });
      setMessages((prev) => appendUniqueMessage(prev, sent));
      setDraftMsg('');
      setShowEmojiPicker(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to send message.');
    }
  };

  const handleSendGif = async (gifUrl: string, title: string) => {
    if (!selectedFriend || !cloudReady) return;
    setShowGifPicker(false);
    try {
      const sent = await sendModeratedChatMessage({
        senderId: currentUser.id,
        recipientId: selectedFriend.id,
        body: title,
        messageType: 'gif',
        mediaUrl: gifUrl,
      });
      setMessages((prev) => appendUniqueMessage(prev, sent));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'GIF blocked.');
    }
  };

  const handleSendScreenshot = async () => {
    if (!selectedFriend) return;
    try {
      const shot = await captureScreenshotDataUrl();
      onNotify('Screenshot Captured', 'Sharing capture to chat...', 'screenshot');
      if (cloudReady) {
        const sent = await sendModeratedChatMessage({
          senderId: currentUser.id,
          recipientId: selectedFriend.id,
          body: 'Shared screenshot',
          messageType: 'screenshot',
          screenshotDataUrl: shot.dataUrl,
        });
        setMessages((prev) => appendUniqueMessage(prev, sent));
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Screenshot capture failed.');
    }
  };

  const handleReaction = async (msg: ChatMessage, emoji: string) => {
    if (!cloudReady) return;
    const next = await toggleChatReaction(msg.id, currentUser.id, emoji, msg.reactions);
    setMessages((prev) =>
      prev.map((m) => (m.id === msg.id ? { ...m, reactions: next } : m)),
    );
  };

  return (
    <div
      data-controller-scope="modal"
      data-scope-id={`friends-${selectedFriend ? 'chat' : tab}`}
      className="fixed inset-0 z-50 flex justify-start bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="friends-drawer-title"
    >
      <div className="w-full max-w-md h-full bg-[#0A0E18]/95 border-r border-white/15 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-5 h-5 text-blue-300 shrink-0" />
            <div className="min-w-0">
              <h2
                id="friends-drawer-title"
                className="font-display text-lg font-semibold text-white truncate"
              >
                {selectedFriend ? selectedFriend.username : 'Aether Friends'}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {selectedFriend
                  ? `${selectedFriend.tagCode} · 24h ephemeral safety-moderated chat`
                  : `${sortedFriends.filter((f) => f.profile.status !== 'offline').length} online · Select any friend to chat`}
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

        {/* L1 / R1 Bumper Navigation Tabs */}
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
                  : t.id === 'requests' && incomingRequests.length > 0
                    ? ` (${incomingRequests.length})`
                    : '';
              const active = !selectedFriend && tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-controller-default={active ? 'true' : undefined}
                  onClick={() => {
                    audioEngine.playNavigate();
                    setSelectedFriend(null);
                    setTab(t.id);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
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

        {/* Content Body */}
        <div className="flex-1 min-h-0 overflow-y-auto launcher-scroll p-5 flex flex-col gap-4">
          {!cloudConfigured && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-400/30 text-xs text-amber-200 leading-relaxed">
              Configure config.js to enable Aether Accounts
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

          {/* Direct 1-on-1 Chat View inside Drawer */}
          {selectedFriend ? (
            <div className="flex-1 flex flex-col gap-3 min-h-0">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                <button
                  type="button"
                  onClick={() => setSelectedFriend(null)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Friends List</span>
                </button>
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>24h Safety Chat</span>
                </span>
              </div>

              <div className="flex-1 overflow-y-auto launcher-scroll space-y-3 pr-1">
                {messages.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-12">
                    Say hello to {selectedFriend.username}. Messages disappear after 24h.
                  </p>
                ) : (
                  messages.map((m) => {
                    const mine = m.senderId === currentUser.id;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
                            mine
                              ? 'bg-blue-600/35 border border-blue-400/30 text-white'
                              : 'bg-white/10 border border-white/10 text-slate-100'
                          }`}
                        >
                          {(m.messageType === 'gif' || m.messageType === 'screenshot') &&
                            m.mediaUrl && (
                              <img
                                src={m.mediaUrl}
                                alt={m.body}
                                referrerPolicy="no-referrer"
                                className="rounded-xl max-h-40 object-cover"
                              />
                            )}
                          {m.body && <p className="leading-relaxed break-words">{m.body}</p>}
                        </div>

                        <div className="flex items-center gap-1 mt-1">
                          {['👍', '❤️', '🔥'].map((em) => {
                            const count = m.reactions?.[em]?.length || 0;
                            return (
                              <button
                                key={em}
                                type="button"
                                onClick={() => handleReaction(m, em)}
                                className={`px-1.5 py-0.5 rounded-md text-[11px] transition-colors ${
                                  count > 0
                                    ? 'bg-white/15 text-white'
                                    : 'text-slate-500 hover:text-slate-200 hover:bg-white/5'
                                }`}
                              >
                                {em} {count > 0 ? count : ''}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {showEmojiPicker && (
                <div className="p-2 rounded-xl bg-black/60 border border-white/15 flex flex-wrap gap-1">
                  {SAFE_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setDraftMsg((prev) => `${prev}${em}`)}
                      className="w-7 h-7 rounded-lg hover:bg-white/15 text-sm"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}

              {showGifPicker && (
                <div className="p-2 rounded-xl bg-black/60 border border-white/15 grid grid-cols-2 gap-2">
                  {SAFE_PG_GIFS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleSendGif(g.url, g.title)}
                      className="rounded-lg overflow-hidden border border-white/10 hover:border-white/40 text-left"
                    >
                      <img
                        src={g.url}
                        alt={g.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-14 object-cover"
                      />
                      <p className="px-2 py-1 text-[10px] text-slate-200 truncate">
                        {g.title}
                      </p>
                    </button>
                  ))}
                </div>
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
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200"
                >
                  <ImageIcon className="w-4 h-4" />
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
                  placeholder="Message..."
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
                        <button
                          key={f.friendshipId}
                          type="button"
                          data-controller-default={idx === 0 ? 'true' : undefined}
                          onClick={() => {
                            audioEngine.playSelect();
                            onClearUnread?.(f.profile.id);
                            setSelectedFriend(f.profile);
                          }}
                          className="w-full p-3 rounded-2xl bg-black/40 hover:bg-white/10 border border-white/10 hover:border-white/25 flex items-center justify-between gap-3 text-left transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="relative w-10 h-10 rounded-full overflow-hidden border border-white/20 bg-[#06080D] shrink-0 flex items-center justify-center">
                              {f.profile.avatarUrl && !f.profile.avatarIsVideo ? (
                                <img
                                  src={f.profile.avatarUrl}
                                  alt={f.profile.username}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span
                                  className="w-full h-full flex items-center justify-center text-sm font-bold text-white"
                                  style={{
                                    backgroundColor: `${f.profile.accentColor || '#3B82F6'}44`,
                                  }}
                                >
                                  {f.profile.username.slice(0, 1).toUpperCase()}
                                </span>
                              )}
                            </div>

                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white truncate">
                                {f.profile.username}{' '}
                                <span className="font-mono text-slate-400">
                                  {f.profile.tagCode}
                                </span>
                              </p>
                              <p
                                className={`text-[11px] truncate ${
                                  f.profile.status === 'in_game'
                                    ? 'text-sky-300'
                                    : online
                                      ? 'text-emerald-300'
                                      : 'text-slate-500'
                                }`}
                              >
                                {f.profile.status === 'in_game' && f.profile.currentGame
                                  ? `Playing ${f.profile.currentGame}`
                                  : online
                                    ? 'Online'
                                    : 'Offline'}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {unreadCount > 0 && (
                              <span className="min-w-5 h-5 px-1.5 rounded-full bg-sky-500 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                                {unreadCount > 99 ? '99+' : unreadCount}
                              </span>
                            )}
                            <MessageSquare className="w-4 h-4 text-slate-400 shrink-0" />
                          </div>
                        </button>
                      );
                    })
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
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {u.username}
                            </p>
                            <p className="text-[11px] font-mono text-slate-400">
                              {u.tagCode}
                            </p>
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

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/10 bg-[#070A12] flex items-center justify-between text-xs text-slate-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <ControllerGlyph button="confirm" layout={layout} />
              <span>{selectedFriend ? 'Send / Pick' : 'Chat'}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <ControllerGlyph button="back" layout={layout} />
              <span>{selectedFriend ? 'Back' : 'Close'}</span>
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
