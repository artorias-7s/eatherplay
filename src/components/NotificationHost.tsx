import React from 'react';
import {
  Bell,
  Camera,
  Download,
  MessageSquare,
  ShieldAlert,
  Trophy,
  UserPlus,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { LauncherNotification } from '../types/launcher';

interface NotificationHostProps {
  notifications: LauncherNotification[];
  onDismiss: (id: string) => void;
}

function renderIcon(kind: LauncherNotification['kind']) {
  switch (kind) {
    case 'friend':
      return <UserPlus className="w-4 h-4 text-blue-400" />;
    case 'message':
      return <MessageSquare className="w-4 h-4 text-sky-400" />;
    case 'download':
      return <Download className="w-4 h-4 text-emerald-400" />;
    case 'screenshot':
      return <Camera className="w-4 h-4 text-amber-400" />;
    case 'trophy':
      return <Trophy className="w-4 h-4 text-yellow-400" />;
    case 'safety':
      return <ShieldAlert className="w-4 h-4 text-rose-400" />;
    default:
      return <Bell className="w-4 h-4 text-slate-300" />;
  }
}

export const NotificationHost: React.FC<NotificationHostProps> = ({
  notifications,
  onDismiss,
}) => {
  return (
    <div className="pointer-events-none fixed top-6 right-6 z-[80] flex flex-col gap-2.5 w-full max-w-sm">
      <AnimatePresence>
        {notifications.map((n) => (
          <motion.div
            key={n.id}
            initial={{ opacity: 0, x: 40, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 40, scale: 0.96 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            onClick={() => onDismiss(n.id)}
            className="pointer-events-auto cursor-pointer flex items-start gap-3 p-3.5 rounded-2xl bg-[#0D1322]/90 backdrop-blur-xl border border-white/15 shadow-2xl"
          >
            <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
              {renderIcon(n.kind)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">{n.title}</p>
              <p className="text-xs text-slate-300 mt-0.5 line-clamp-2">{n.body}</p>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};
