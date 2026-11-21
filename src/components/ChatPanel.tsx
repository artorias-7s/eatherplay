import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Image as ImageIcon,
  Search,
  Send,
  ShieldAlert,
  Smile,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { ChatMessage, FriendRecord, UserProfile } from '../types/launcher';
import { isSupabaseConfigured } from '../config';
import {
  captureScreenshotDataUrl,
  isElectronRuntime,
} from '../utils/platformBridge';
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

interface ChatPanelProps {
  currentUser: UserProfile;
  unreadByFriend?: Record<string, number>;
  onClearUnread?: (friendId: string) => void;
  onActiveFriendChange?: (friendId: string | null) => void;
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

export const ChatPanel: React.FC<ChatPanelProps> = ({
  currentUser,
  unreadByFriend,
  onClearUnread,
  onActiveFriendChange,
  onNotify,
}) => {
  const [friends, setFriends] = useState<FriendRecord[]>([]);
  const [selectedFriend, setSelectedFriend] = useState<UserProfile | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [localUnread, setLocalUnread] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [draftMsg, setDraftMsg] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const selectedFriendRef = useRef<UserProfile | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const onClearUnreadRef = useRef(onClearUnread);
  onClearUnreadRef.current = onClearUnread;

  const cloudReady = isSupabaseConfigured() && currentUser.isCloudAccount;

  useEffect(() => {
    selectedFriendRef.current = selectedFriend;
    onActiveFriendChange?.(selectedFriend?.id ?? null);
    if (selectedFriend) {
      onClearUnreadRef.current?.(selectedFriend.id);
      setLocalUnread((prev) => {
        if (!prev[selectedFriend.id]) return prev;
        const next = { ...prev };
        delete next[selectedFriend.id];
        return next;
      });
    }
    return () => {
      onActiveFriendChange?.(null);
    };
  }, [onActiveFriendChange, selectedFriend]);

  const refreshFriends = async () => {
    if (!cloudReady) return;
    const list = await fetchFriendsAndInvites(currentUser.id);
    setFriends(list);
  };

  useEffect(() => {
    refreshFriends();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser.id, cloudReady]);

  useEffect(() => {
    if (!cloudReady || !selectedFriend) {
      setMessages([]);
      return;
    }
    fetchEphemeralMessages(currentUser.id, selectedFriend.id).then(setMessages);
  }, [cloudReady, currentUser.id, selectedFriend]);

  // Live Supabase Realtime subscription ('chat-live')
  useEffect(() => {
    if (!cloudReady) return;
    return subscribeToChatMessages(currentUser.id, 'chat-live', {
      onInsert: (msg) => {
        const active = selectedFriendRef.current;
        const belongsToOpenChat =
          active &&
          ((msg.senderId === active.id && msg.recipientId === currentUser.id) ||
            (msg.senderId === currentUser.id && msg.recipientId === active.id));

        if (belongsToOpenChat) {
          setMessages((prev) => appendUniqueMessage(prev, msg));
          if (msg.senderId === active.id) {
            onClearUnreadRef.current?.(active.id);
          }
          return;
        }

        if (msg.recipientId === currentUser.id && msg.senderId !== currentUser.id) {
          setLocalUnread((prev) => ({
            ...prev,
            [msg.senderId]: (prev[msg.senderId] || 0) + 1,
          }));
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
  }, [cloudReady, currentUser.id]);

  // Smooth auto-scroll when conversation loads or new messages arrive
  useEffect(() => {
    if (!selectedFriend) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, selectedFriend]);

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
      refreshFriends();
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
    refreshFriends();
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    if (!selectedFriend || !draftMsg.trim()) return;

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

  const handleSendOverlayScreenshot = async () => {
    if (!selectedFriend) return;
    try {
      const shot = await captureScreenshotDataUrl();
      onNotify('Screenshot Captured', 'Sending in-game capture...', 'screenshot');
      if (cloudReady) {
        const sent = await sendModeratedChatMessage({
          senderId: currentUser.id,
          recipientId: selectedFriend.id,
          body: 'In-game screenshot',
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

  const pendingIncoming = friends.filter((f) => f.relationStatus === 'pending_incoming');
  const acceptedFriends = friends.filter((f) => f.relationStatus === 'accepted');

  return (
    <div className="h-full grid grid-cols-1 md:grid-cols-12 gap-4 min-h-[420px]">
      {/* Left Sidebar: Friend Search & Live Status */}
      <div className="md:col-span-4 flex flex-col gap-3 border-r border-white/10 pr-0 md:pr-4">
        {!cloudReady && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200 leading-relaxed">
            {!isSupabaseConfigured()
              ? 'Configure config.js to enable Aether Accounts'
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

        {/* Search Results */}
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

        {/* Pending Invites */}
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

        {/* Accepted Friends */}
        <div className="flex-1 overflow-y-auto launcher-scroll space-y-1.5">
          <p className="text-[11px] uppercase tracking-wider text-slate-400">
            Friends ({acceptedFriends.length})
          </p>
          {acceptedFriends.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 space-y-1.5">
              <Users className="w-6 h-6 mx-auto text-slate-600" />
              <p>No friends added yet</p>
            </div>
          ) : (
            acceptedFriends.map((f) => {
              const active = selectedFriend?.id === f.profile.id;
              const unreadCount =
                unreadByFriend?.[f.profile.id] ?? localUnread[f.profile.id] ?? 0;
              return (
                <button
                  key={f.friendshipId}
                  type="button"
                  onClick={() => setSelectedFriend(f.profile)}
                  className={`w-full text-left p-2.5 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                    active
                      ? 'bg-white/15 border-white/30'
                      : 'bg-black/30 border-white/10 hover:border-white/20'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {f.profile.username}{' '}
                      <span className="font-mono text-slate-400">{f.profile.tagCode}</span>
                    </p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {f.profile.status === 'in_game' && f.profile.currentGame
                        ? `Playing ${f.profile.currentGame}`
                        : f.profile.status === 'online'
                          ? 'Online'
                          : 'Offline'}
                    </p>
                  </div>
                  {unreadCount > 0 && (
                    <span className="min-w-5 h-5 px-1.5 rounded-full bg-sky-500 text-[10px] font-bold text-white flex items-center justify-center tabular-nums shrink-0">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Column: Moderated 24h Ephemeral Chat */}
      <div className="md:col-span-8 flex flex-col justify-between gap-3">
        {selectedFriend ? (
          <>
            <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
              <div>
                <p className="text-sm font-semibold text-white">
                  {selectedFriend.username}{' '}
                  <span className="font-mono text-xs text-slate-400">
                    {selectedFriend.tagCode}
                  </span>
                </p>
                <p className="text-[11px] text-slate-400">
                  Messages & screenshots auto-delete permanently after 24 hours
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Safety Protected</span>
              </span>
            </div>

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
              {messages.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-10">
                  Start a conversation. Messages expire in 24h.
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
                        className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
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
                              className="rounded-xl max-h-44 object-cover"
                            />
                          )}
                        {m.body && <p className="leading-relaxed break-words">{m.body}</p>}
                      </div>

                      <div className="flex items-center gap-1.5 mt-1">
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
              <div className="p-2.5 rounded-xl bg-black/60 border border-white/15 flex flex-wrap gap-1.5">
                {SAFE_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setDraftMsg((prev) => `${prev}${em}`)}
                    className="w-8 h-8 rounded-lg hover:bg-white/15 text-base"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}

            {showGifPicker && (
              <div className="p-2.5 rounded-xl bg-black/60 border border-white/15 grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                      className="w-full h-16 object-cover"
                    />
                    <p className="px-2 py-1 text-[10px] text-slate-200 truncate">
                      {g.title}
                    </p>
                  </button>
                ))}
              </div>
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
                className="p-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200"
              >
                <ImageIcon className="w-4 h-4" />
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
            <p className="text-sm font-medium text-slate-200">Select a Friend to Chat</p>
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
