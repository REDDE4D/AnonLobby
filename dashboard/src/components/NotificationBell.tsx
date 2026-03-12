import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useBot } from '../context/BotContext';
import {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  getUnreadCount,
} from '../api/notificationClient';
import type { Notification } from '../api/notificationClient';
import { getNotificationLink } from '../utils/notificationLinks';

// Event type color mapping
const EVENT_COLORS: Record<string, string> = {
  'approval:created': 'bg-blue-500',
  'approval:approved': 'bg-green-500',
  'approval:rejected': 'bg-red-500',
  'approval:blocked': 'bg-red-600',
  'flag:created': 'bg-orange-500',
  'flag:resolved': 'bg-green-500',
  'user:banned': 'bg-red-500',
  'user:warned': 'bg-yellow-500',
  'user:muted': 'bg-yellow-600',
  'user:kicked': 'bg-orange-600',
  'user:unbanned': 'bg-green-500',
  'user:created': 'bg-blue-500',
  'settings:changed': 'bg-purple-500',
};

function formatTimeAgo(timestamp: number): string {
  const now = Math.floor(Date.now() / 1000);
  const diff = now - timestamp;

  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(timestamp * 1000).toLocaleDateString();
}

export default function NotificationBell() {
  const { currentBot } = useBot();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const botId = currentBot?.id;

  // Fetch unread count
  const { data: unreadCount = 0 } = useQuery({
    queryKey: ['notification-unread-count', botId],
    queryFn: () => getUnreadCount(botId || undefined),
    refetchInterval: 30000, // Poll every 30s
    enabled: true,
  });

  // Fetch recent notifications for dropdown
  const { data: recentData } = useQuery({
    queryKey: ['notifications-recent', botId],
    queryFn: () => getNotifications({ botId: botId || undefined, limit: 8 }),
    enabled: isOpen,
  });

  // Mark single as read
  const markReadMutation = useMutation({
    mutationFn: markNotificationRead,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notification-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-recent'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  // Mark all as read
  const markAllReadMutation = useMutation({
    mutationFn: () => markAllNotificationsRead(botId || undefined),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notification-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-recent'] });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleNotificationClick = (notification: Notification) => {
    if (!notification.isRead) {
      markReadMutation.mutate(notification.id);
    }
    setIsOpen(false);

    // Navigate to linked page (use stored link or compute from eventData as fallback)
    const link = notification.link
      || getNotificationLink(notification.eventType, notification.eventData as Record<string, unknown> | null);
    if (link) {
      navigate(link);
    }
  };

  const notifications = recentData?.notifications || [];

  return (
    <div ref={dropdownRef} className="relative">
      {/* Bell button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="relative p-2 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/[0.05] rounded-xl transition-colors"
      >
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
        </svg>

        {/* Unread badge */}
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] flex items-center justify-center px-1 text-[10px] font-bold text-white bg-red-500 rounded-full">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown */}
      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-96 bg-white dark:bg-[#2c2c2e] rounded-2xl border border-black/[0.08] dark:border-white/[0.12] shadow-2xl z-50 overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 dark:border-white/[0.06]">
            <h3 className="text-[15px] font-semibold text-gray-900 dark:text-white">
              Notifications
            </h3>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  onClick={() => markAllReadMutation.mutate()}
                  disabled={markAllReadMutation.isPending}
                  className="text-[12px] text-blue-500 hover:text-blue-600 font-medium transition-colors"
                >
                  Mark all read
                </button>
              )}
            </div>
          </div>

          {/* Notification list */}
          <div className="max-h-96 overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <svg className="w-8 h-8 mx-auto text-gray-300 dark:text-gray-600 mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
                </svg>
                <p className="text-[14px] text-gray-500 dark:text-gray-400">
                  No notifications yet
                </p>
              </div>
            ) : (
              notifications.map((notification) => {
                const navLink = notification.link
                  || getNotificationLink(notification.eventType, notification.eventData as Record<string, unknown> | null);
                return (
                <button
                  key={notification.id}
                  onClick={() => handleNotificationClick(notification)}
                  className={`w-full text-left px-4 py-3 hover:bg-gray-50 dark:hover:bg-white/[0.03] transition-colors border-b border-gray-50 dark:border-white/[0.03] last:border-0 ${
                    !notification.isRead ? 'bg-blue-50/50 dark:bg-blue-500/5' : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Dot indicator */}
                    <div className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                      !notification.isRead
                        ? (EVENT_COLORS[notification.eventType] || 'bg-gray-400')
                        : 'bg-transparent'
                    }`} />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className={`text-[13px] truncate ${
                          !notification.isRead
                            ? 'font-semibold text-gray-900 dark:text-white'
                            : 'font-medium text-gray-600 dark:text-gray-400'
                        }`}>
                          {notification.title}
                        </p>
                        <span className="text-[11px] text-gray-400 dark:text-gray-500 shrink-0">
                          {formatTimeAgo(notification.createdAt)}
                        </span>
                      </div>
                      <p className="text-[12px] text-gray-500 dark:text-gray-400 truncate mt-0.5">
                        {notification.message}
                      </p>
                    </div>

                    {/* Navigate chevron */}
                    {navLink && (
                      <svg className="w-4 h-4 mt-1 shrink-0 text-gray-300 dark:text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                      </svg>
                    )}
                  </div>
                </button>
                );
              }))
            }
          </div>

          {/* Footer */}
          <div className="border-t border-gray-100 dark:border-white/[0.06] px-4 py-2.5">
            <button
              onClick={() => {
                setIsOpen(false);
                navigate('/notifications');
              }}
              className="w-full text-center text-[13px] font-medium text-blue-500 hover:text-blue-600 transition-colors"
            >
              View all notifications
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
