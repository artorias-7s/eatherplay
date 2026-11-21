import React, { useEffect, useState } from 'react';
import { Ban, CheckCircle, Search, ShieldCheck, Users } from 'lucide-react';
import {
  adminSearchUsers,
  adminSetUserBan,
  fetchAdminAggregateStats,
} from '../utils/supabaseClient';

interface AdminUserRow {
  id: string;
  username: string;
  tag_code: string;
  status: string;
  is_banned: boolean;
  ban_reason: string | null;
}

export const AdminPanel: React.FC = () => {
  const [stats, setStats] = useState({ totalUsers: 0, onlineUsers: 0 });
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AdminUserRow[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadStats = async () => {
    const s = await fetchAdminAggregateStats();
    setStats(s);
  };

  useEffect(() => {
    loadStats();
  }, []);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const list = await adminSearchUsers(query);
    setResults(list);
  };

  const handleToggleBan = async (user: AdminUserRow) => {
    try {
      await adminSetUserBan(user.id, !user.is_banned);
      setStatusMsg(
        `${user.username} ${user.tag_code} ${!user.is_banned ? 'banned' : 'unbanned'}.`,
      );
      const list = await adminSearchUsers(query);
      setResults(list);
      loadStats();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Moderation update failed.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="p-4 rounded-xl bg-blue-500/10 border border-blue-400/25 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="text-xs font-semibold text-white">
            Privacy-First Dev & Safety Console
          </p>
          <p className="text-xs text-slate-300">
            Displays only aggregate account totals and moderation actions. IP addresses,
            hardware IDs, browsing history, local files, and private messages are never
            collected or shown.
          </p>
        </div>
      </div>

      {/* Aggregate Counters */}
      <div className="grid grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-[#06080D] border border-white/10 space-y-1">
          <p className="text-xs text-slate-400">Total Registered Accounts</p>
          <p className="font-display text-2xl font-semibold text-white tabular-nums">
            {stats.totalUsers}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#06080D] border border-white/10 space-y-1">
          <p className="text-xs text-slate-400">Currently Online</p>
          <p className="font-display text-2xl font-semibold text-emerald-400 tabular-nums">
            {stats.onlineUsers}
          </p>
        </div>
      </div>

      {statusMsg && (
        <p className="p-2.5 rounded-xl bg-white/10 text-xs text-slate-200">{statusMsg}</p>
      )}

      {/* Search & Ban / Unban */}
      <form onSubmit={handleSearch} className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search user by Gamertag or #00001..."
            className="w-full bg-[#06080D] border border-white/10 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder:text-slate-500"
          />
        </div>
        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white"
        >
          Search
        </button>
      </form>

      <div className="space-y-2">
        {results.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 space-y-1">
            <Users className="w-5 h-5 mx-auto text-slate-600" />
            <p>Search regular accounts to review moderation status</p>
          </div>
        ) : (
          results.map((u) => (
            <div
              key={u.id}
              className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#06080D] border border-white/10"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  {u.username}{' '}
                  <span className="font-mono text-slate-400">{u.tag_code}</span>
                </p>
                <p className="text-[11px] text-slate-400">
                  {u.is_banned ? `Banned (${u.ban_reason || 'Policy'})` : u.status}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleToggleBan(u)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                  u.is_banned
                    ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                    : 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                }`}
              >
                {u.is_banned ? (
                  <>
                    <CheckCircle className="w-3.5 h-3.5" />
                    <span>Unban</span>
                  </>
                ) : (
                  <>
                    <Ban className="w-3.5 h-3.5" />
                    <span>Ban</span>
                  </>
                )}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
