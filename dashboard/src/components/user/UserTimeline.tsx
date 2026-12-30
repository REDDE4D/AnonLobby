// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { User } from '../../types';

interface UserTimelineProps {
 user: User;
}

interface TimelineEvent {
 label: string;
 date: string;
 icon: string;
}

function formatDate(dateStr: string): string {
 const date = new Date(dateStr);
 return date.toLocaleDateString('en-US', {
 month: 'short',
 day: 'numeric',
 year: 'numeric',
 hour: '2-digit',
 minute: '2-digit',
 });
}

function timeAgo(dateStr: string): string {
 const ms = Date.now() - new Date(dateStr).getTime();
 const seconds = Math.floor(ms / 1000);
 const minutes = Math.floor(seconds / 60);
 const hours = Math.floor(minutes / 60);
 const days = Math.floor(hours / 24);

 if (days > 365) return `${Math.floor(days / 365)}y ago`;
 if (days > 30) return `${Math.floor(days / 30)}mo ago`;
 if (days > 0) return `${days}d ago`;
 if (hours > 0) return `${hours}h ago`;
 if (minutes > 0) return `${minutes}m ago`;
 return 'Just now';
}

export default function UserTimeline({ user }: UserTimelineProps) {
 const events: TimelineEvent[] = [];

 if (user.createdAt) {
 events.push({ label: 'First interaction', date: user.createdAt, icon: '👋' });
 }
 if (user.joinedAt) {
 events.push({ label: 'Alias set (joined)', date: user.joinedAt, icon: '🏷️' });
 }
 if (user.aliasChangedAt) {
 events.push({ label: 'Last alias change', date: user.aliasChangedAt, icon: '✏️' });
 }
 if (user.introSubmittedAt) {
 events.push({ label: 'Introduction submitted', date: user.introSubmittedAt, icon: '📝' });
 }
 if (user.lastArchivePurchaseAt) {
 events.push({ label: 'Last archive purchase', date: user.lastArchivePurchaseAt, icon: '🛒' });
 }
 if (user.lastMediaAt) {
 events.push({ label: 'Last media sent', date: user.lastMediaAt, icon: '📸' });
 }
 if (user.lastActiveAt) {
 events.push({ label: 'Last active', date: user.lastActiveAt, icon: '💬' });
 }

 // Sort chronologically, most recent first
 events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

 if (events.length === 0) return null;

 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Timeline</h2>

 <div className="relative">
 <div className="absolute left-[11px] top-2 bottom-2 w-px bg-[var(--color-surface-tertiary)]" />

 <div className="space-y-4">
 {events.map((event, i) => (
 <div key={i} className="flex items-start gap-3 relative">
 <div className="w-6 h-6 rounded-full bg-[var(--color-surface-tertiary)] flex items-center justify-center text-sm z-10 flex-shrink-0">
 {event.icon}
 </div>
 <div className="flex-1 min-w-0 pt-0.5">
 <p className="text-[14px] font-medium text-[var(--color-text-primary)]">{event.label}</p>
 <div className="flex items-center gap-2">
 <p className="text-[12px] text-[var(--color-text-secondary)]">
 {formatDate(event.date)}
 </p>
 <span className="text-[11px] text-[var(--color-text-tertiary)]">
 {timeAgo(event.date)}
 </span>
 </div>
 </div>
 </div>
 ))}
 </div>
 </div>
 </div>
 );
}
