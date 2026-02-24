import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getArchivedUser,
  restoreArchivedUser,
  getArchivedUserCooldown,
  updateArchivedUserCooldown,
  getArchivedUserMediaActivity,
} from '../api/client';
import { getRoles } from '../api/roleClient';
import type { Role } from '../types';
import MediaActivityChart from '../components/user/MediaActivityChart';

const REASON_LABELS: Record<string, string> = {
  quota_weekly: 'Weekly Quota Failed',
  quota_initial: 'Initial Quota Failed',
  incomplete: 'Incomplete Registration',
  admin_manual: 'Manual Removal',
  account_blocked_bot: 'Blocked Bot',
  account_deactivated: 'Deactivated Account',
  bot_migration: 'Bot Migration',
  other: 'Other',
};

const RANK_THRESHOLDS = [
  { name: 'Diamond', emoji: '\u{1F48E}', min: 1000 },
  { name: 'Platinum', emoji: '\u{1F3C6}', min: 500 },
  { name: 'Gold', emoji: '\u{1F947}', min: 200 },
  { name: 'Silver', emoji: '\u{1F948}', min: 50 },
  { name: 'Bronze', emoji: '\u{1F949}', min: 0 },
];

function getRank(reputation: number) {
  for (const rank of RANK_THRESHOLDS) {
    if (reputation >= rank.min) return rank;
  }
  return RANK_THRESHOLDS[RANK_THRESHOLDS.length - 1];
}

function getAccountAge(joinedAt: string): string {
  const joined = new Date(joinedAt);
  const now = new Date();
  const diffMs = now.getTime() - joined.getTime();
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (days < 1) return 'Today';
  if (days === 1) return '1 day';
  if (days < 30) return `${days} days`;
  const months = Math.floor(days / 30);
  if (months === 1) return '1 month';
  if (months < 12) return `${months} months`;
  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  if (remainingMonths === 0) return `${years} year${years > 1 ? 's' : ''}`;
  return `${years}y ${remainingMonths}m`;
}

function formatTimeRemaining(targetDate: Date): string {
  const now = new Date();
  const diffMs = targetDate.getTime() - now.getTime();
  if (diffMs <= 0) return 'Expired';
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  if (days > 0) return `${days}d ${hours}h remaining`;
  if (hours > 0) return `${hours}h ${minutes}m remaining`;
  return `${minutes}m remaining`;
}

/** Convert a Date to a local datetime-local input value */
function toDatetimeLocal(date: Date): string {
  const offset = date.getTimezoneOffset();
  const local = new Date(date.getTime() - offset * 60000);
  return local.toISOString().slice(0, 16);
}

const COOLDOWN_REASONS = ['quota_weekly', 'quota_initial', 'rejected', 'kicked', 'banned'];

export default function ArchivedUserDetailPage() {
  const { archiveId } = useParams<{ archiveId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [editingCooldown, setEditingCooldown] = useState(false);
  const [cooldownInput, setCooldownInput] = useState('');

  const { data: user, isLoading } = useQuery({
    queryKey: ['archived-user', archiveId],
    queryFn: () => getArchivedUser(Number(archiveId)),
    enabled: !!archiveId,
  });

  const { data: cooldownData } = useQuery({
    queryKey: ['archived-user-cooldown', archiveId],
    queryFn: () => getArchivedUserCooldown(Number(archiveId)),
    enabled: !!archiveId,
  });

  const { data: mediaActivity, isLoading: mediaActivityLoading } = useQuery({
    queryKey: ['archived-user-media-activity', archiveId],
    queryFn: () => getArchivedUserMediaActivity(Number(archiveId)),
    enabled: !!archiveId,
  });

  const { data: rolesData } = useQuery({
    queryKey: ['roles'],
    queryFn: getRoles,
  });

  const allRoles: Role[] = rolesData?.roles || [];
  const rolesByName = new Map(allRoles.map((r) => [r.name, r]));

  const restoreMutation = useMutation({
    mutationFn: (id: number) => restoreArchivedUser(id),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['archived-users'] });
      queryClient.invalidateQueries({ queryKey: ['archived-user', archiveId] });
      setShowRestoreConfirm(false);
      navigate(`/users/${result.user.id}`);
    },
  });

  const cooldownMutation = useMutation({
    mutationFn: (canReapplyAt: string | null) =>
      updateArchivedUserCooldown(Number(archiveId), canReapplyAt),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['archived-user-cooldown', archiveId] });
      setEditingCooldown(false);
    },
  });

  const removal = cooldownData?.removal;
  const hasCooldown = COOLDOWN_REASONS.includes(user?.deletionReason || '') && removal;
  const canReapplyAt = removal?.canReapplyAt ? new Date(removal.canReapplyAt) : null;
  const cooldownActive = canReapplyAt && canReapplyAt > new Date();

  const handleStartEdit = () => {
    setCooldownInput(canReapplyAt ? toDatetimeLocal(canReapplyAt) : '');
    setEditingCooldown(true);
  };

  const handleSaveCooldown = () => {
    if (!cooldownInput) {
      cooldownMutation.mutate(null);
    } else {
      const date = new Date(cooldownInput);
      cooldownMutation.mutate(date.toISOString());
    }
  };

  const handleSetPreset = (minutes: number) => {
    if (minutes === 0) {
      cooldownMutation.mutate(null);
    } else {
      const date = new Date(Date.now() + minutes * 60 * 1000);
      cooldownMutation.mutate(date.toISOString());
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="text-center py-12">
        <p className="text-[15px] text-gray-500 dark:text-gray-400">Archived user not found</p>
        <button
          onClick={() => navigate('/users?tab=archived')}
          className="mt-4 text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 text-[15px] font-medium"
        >
          Back to Archived Users
        </button>
      </div>
    );
  }

  const rank = getRank(user.reputation);
  const archivedUserRole = rolesByName.get(user.role);
  const reasonLabel = REASON_LABELS[user.deletionReason] || user.deletionReason;
  const reasonColorClass = {
    quota_weekly: 'bg-orange-100 dark:bg-orange-500/20 text-orange-700 dark:text-orange-400',
    quota_initial: 'bg-yellow-100 dark:bg-yellow-500/20 text-yellow-700 dark:text-yellow-400',
    incomplete: 'bg-gray-100 dark:bg-gray-500/20 text-gray-700 dark:text-gray-400',
    admin_manual: 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400',
    account_blocked_bot: 'bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-400',
    account_deactivated: 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400',
    bot_migration: 'bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-400',
  }[user.deletionReason] || 'bg-gray-100 dark:bg-gray-500/20 text-gray-700 dark:text-gray-400';

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center gap-3 sm:gap-6">
        <button
          onClick={() => navigate('/users?tab=archived')}
          className="p-2 -ml-2 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="flex items-center gap-4 flex-1">
          <div className="w-16 h-16 bg-gradient-to-br from-gray-400 to-gray-600 rounded-2xl flex items-center justify-center text-white text-2xl font-semibold shadow-lg">
            {user.alias?.charAt(0).toUpperCase() || '?'}
          </div>
          <div className="flex-1">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
                {rank.emoji} {user.alias || 'No alias'}
              </h1>
              <span
                className={`px-2.5 py-0.5 text-[12px] font-semibold rounded-lg ${
                  archivedUserRole?.color
                    ? ''
                    : user.role === 'admin'
                    ? 'bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-400'
                    : user.role === 'mod'
                    ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400'
                    : 'bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400'
                }`}
                style={archivedUserRole?.color ? {
                  backgroundColor: `${archivedUserRole.color}1A`,
                  color: archivedUserRole.color,
                } : undefined}
              >
                {archivedUserRole?.emoji && `${archivedUserRole.emoji} `}
                {archivedUserRole?.display_tag || archivedUserRole?.name || user.role}
              </span>
              <span className="px-2.5 py-0.5 text-[12px] font-semibold rounded-lg bg-gray-500/10 text-gray-600 dark:text-gray-400">
                Archived
              </span>
              {user.isWhitelisted && (
                <span className="px-2.5 py-0.5 text-[12px] font-semibold rounded-lg bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400">
                  Was Whitelisted
                </span>
              )}
            </div>
            <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-0.5">
              {user.joinedAt ? `Was member for ${getAccountAge(user.joinedAt)}` : 'Join date unknown'}
              {user.lastActiveAt && ` · Last active ${new Date(user.lastActiveAt).toLocaleDateString()}`}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Content */}
        <div className="lg:col-span-2 space-y-6">
          {/* User Info */}
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">User Information</h2>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Alias</dt>
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">{user.alias || 'No alias'}</dd>
              </div>
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Telegram ID</dt>
                <dd className="text-[15px] font-medium font-mono text-gray-900 dark:text-white">{user.telegramId}</dd>
              </div>
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Username</dt>
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
                  {user.username ? `@${user.username}` : 'Not set'}
                </dd>
              </div>
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Name</dt>
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
                  {[user.firstName, user.lastName].filter(Boolean).join(' ') || 'Not available'}
                </dd>
              </div>
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Joined</dt>
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
                  {user.joinedAt
                    ? `${new Date(user.joinedAt).toLocaleDateString()} (${getAccountAge(user.joinedAt)})`
                    : 'Unknown'}
                </dd>
              </div>
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Last Active</dt>
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
                  {user.lastActiveAt
                    ? new Date(user.lastActiveAt).toLocaleString()
                    : 'Never'}
                </dd>
              </div>
            </dl>
          </div>

          {/* Stats Summary */}
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Statistics at Archive Time</h2>
            <dl className="grid grid-cols-2 md:grid-cols-3 gap-5">
              <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Reputation</dt>
                <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{user.reputation.toLocaleString()}</dd>
              </div>
              <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Rank</dt>
                <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{rank.emoji} {rank.name}</dd>
              </div>
              <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Role</dt>
                <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white capitalize">{user.role}</dd>
              </div>
              <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Initial Media</dt>
                <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{user.initialMediaCount}</dd>
              </div>
              <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Weekly Media</dt>
                <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{user.weeklyMediaCount}</dd>
              </div>
              <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Last Media</dt>
                <dd className="text-[15px] font-semibold tracking-tight text-gray-900 dark:text-white">
                  {user.lastMediaAt ? new Date(user.lastMediaAt).toLocaleDateString() : 'Never'}
                </dd>
              </div>
            </dl>
          </div>

          {/* Account Status */}
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Account Status</h2>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Ban Status</dt>
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
                  {user.isBanned ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[13px] font-medium rounded-full bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400">
                      Banned{user.bannedUntil ? ` until ${new Date(user.bannedUntil).toLocaleDateString()}` : ''}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[13px] font-medium rounded-full bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400">
                      Not banned
                    </span>
                  )}
                </dd>
              </div>
              {user.banReason && (
                <div>
                  <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Ban Reason</dt>
                  <dd className="text-[15px] font-medium text-gray-900 dark:text-white">{user.banReason}</dd>
                </div>
              )}
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Intro Submitted</dt>
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
                  {user.hasSubmittedIntro ? (
                    <>Yes{user.introSubmittedAt && ` on ${new Date(user.introSubmittedAt).toLocaleDateString()}`}</>
                  ) : 'No'}
                </dd>
              </div>
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Language</dt>
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">{user.languageCode || 'Unknown'}</dd>
              </div>
              <div>
                <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Account Created</dt>
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
                  {new Date(user.createdAt).toLocaleDateString()}
                </dd>
              </div>
              {user.aliasChangedAt && (
                <div>
                  <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Last Alias Change</dt>
                  <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
                    {new Date(user.aliasChangedAt).toLocaleDateString()}
                  </dd>
                </div>
              )}
              {(user.pinnedMessagesUsedThisWeek ?? 0) > 0 && (
                <div>
                  <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Pinned Messages (Week)</dt>
                  <dd className="text-[15px] font-medium text-gray-900 dark:text-white">{user.pinnedMessagesUsedThisWeek}</dd>
                </div>
              )}
            </dl>
          </div>

          {/* Bio & Custom Reactions */}
          {(user.profileBio || (user.customReactions && user.customReactions.length > 0)) && (
            <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
              <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Profile</h2>
              <div className="space-y-4">
                {user.profileBio && (
                  <div>
                    <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Bio</p>
                    <p className="text-[15px] text-gray-900 dark:text-white whitespace-pre-wrap">{user.profileBio}</p>
                  </div>
                )}
                {user.customReactions && user.customReactions.length > 0 && (
                  <div>
                    <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-2">Custom Reactions</p>
                    <div className="flex flex-wrap gap-2">
                      {user.customReactions.map((reaction: string, i: number) => (
                        <span key={i} className="px-3 py-1.5 text-[15px] bg-gray-100 dark:bg-white/[0.06] rounded-lg">
                          {reaction}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Daily Activity Chart */}
          <MediaActivityChart activity={mediaActivity || []} isLoading={mediaActivityLoading} />
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Archive Details */}
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Archive Details</h2>
            <div className="space-y-4">
              <div>
                <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Deletion Reason</p>
                <span className={`inline-block px-3 py-1.5 text-[13px] font-medium rounded-full ${reasonColorClass}`}>
                  {reasonLabel}
                </span>
              </div>
              <div>
                <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Archived At</p>
                <p className="text-[15px] font-medium text-gray-900 dark:text-white">
                  {new Date(user.archivedAt).toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Archive ID</p>
                <p className="text-[15px] font-medium font-mono text-gray-900 dark:text-white">
                  {user.archiveId}
                </p>
              </div>
              {user.originalId && (
                <div>
                  <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Original User ID</p>
                  <p className="text-[15px] font-medium font-mono text-gray-900 dark:text-white">
                    {user.originalId}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Cooldown Management - shown for quota/rejection removals with a removal record */}
          {hasCooldown && (
            <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
              <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Reapply Cooldown</h2>

              {/* Current status */}
              <div className="space-y-4">
                <div>
                  <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Status</p>
                  {canReapplyAt ? (
                    cooldownActive ? (
                      <div>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[13px] font-medium rounded-full bg-orange-100 dark:bg-orange-500/20 text-orange-700 dark:text-orange-400">
                          <span className="w-1.5 h-1.5 rounded-full bg-orange-500 animate-pulse"></span>
                          On Cooldown
                        </span>
                        <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-2">
                          {formatTimeRemaining(canReapplyAt)}
                        </p>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[13px] font-medium rounded-full bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400">
                        <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
                        Cooldown Expired
                      </span>
                    )
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[13px] font-medium rounded-full bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
                      No Cooldown
                    </span>
                  )}
                </div>

                {canReapplyAt && (
                  <div>
                    <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Can Reapply At</p>
                    <p className="text-[15px] font-medium text-gray-900 dark:text-white">
                      {canReapplyAt.toLocaleString()}
                    </p>
                  </div>
                )}

                {removal.removedAt && (
                  <div>
                    <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Removed At</p>
                    <p className="text-[15px] font-medium text-gray-900 dark:text-white">
                      {new Date(removal.removedAt).toLocaleString()}
                    </p>
                  </div>
                )}

                {removal.removedByAdminAlias && (
                  <div>
                    <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Removed By</p>
                    <p className="text-[15px] font-medium text-gray-900 dark:text-white">
                      {removal.removedByAdminAlias}
                    </p>
                  </div>
                )}

                {/* Edit controls */}
                {!editingCooldown ? (
                  <button
                    onClick={handleStartEdit}
                    className="w-full mt-2 flex items-center justify-center gap-2 px-4 py-2.5 text-[14px] font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-white/5 rounded-xl hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                    </svg>
                    Edit Cooldown
                  </button>
                ) : (
                  <div className="mt-2 space-y-3">
                    {/* Quick presets */}
                    <div>
                      <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-2">Quick Set</p>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          onClick={() => handleSetPreset(0)}
                          disabled={cooldownMutation.isPending}
                          className="px-3 py-1.5 text-[12px] font-medium rounded-lg bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400 hover:bg-green-200 dark:hover:bg-green-500/30 transition-colors disabled:opacity-50"
                        >
                          Remove
                        </button>
                        <button
                          onClick={() => handleSetPreset(60)}
                          disabled={cooldownMutation.isPending}
                          className="px-3 py-1.5 text-[12px] font-medium rounded-lg bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/10 transition-colors disabled:opacity-50"
                        >
                          1h
                        </button>
                        <button
                          onClick={() => handleSetPreset(60 * 24)}
                          disabled={cooldownMutation.isPending}
                          className="px-3 py-1.5 text-[12px] font-medium rounded-lg bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/10 transition-colors disabled:opacity-50"
                        >
                          1d
                        </button>
                        <button
                          onClick={() => handleSetPreset(60 * 24 * 3)}
                          disabled={cooldownMutation.isPending}
                          className="px-3 py-1.5 text-[12px] font-medium rounded-lg bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/10 transition-colors disabled:opacity-50"
                        >
                          3d
                        </button>
                        <button
                          onClick={() => handleSetPreset(60 * 24 * 7)}
                          disabled={cooldownMutation.isPending}
                          className="px-3 py-1.5 text-[12px] font-medium rounded-lg bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/10 transition-colors disabled:opacity-50"
                        >
                          7d
                        </button>
                        <button
                          onClick={() => handleSetPreset(60 * 24 * 14)}
                          disabled={cooldownMutation.isPending}
                          className="px-3 py-1.5 text-[12px] font-medium rounded-lg bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/10 transition-colors disabled:opacity-50"
                        >
                          14d
                        </button>
                        <button
                          onClick={() => handleSetPreset(60 * 24 * 30)}
                          disabled={cooldownMutation.isPending}
                          className="px-3 py-1.5 text-[12px] font-medium rounded-lg bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/10 transition-colors disabled:opacity-50"
                        >
                          30d
                        </button>
                      </div>
                    </div>

                    {/* Custom date picker */}
                    <div>
                      <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-2">Custom Date</p>
                      <input
                        type="datetime-local"
                        value={cooldownInput}
                        onChange={(e) => setCooldownInput(e.target.value)}
                        className="w-full px-3 py-2 text-[14px] bg-gray-100 dark:bg-white/5 border-0 rounded-lg focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
                      />
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={handleSaveCooldown}
                        disabled={cooldownMutation.isPending}
                        className="flex-1 px-4 py-2 text-[14px] font-medium bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-colors disabled:opacity-50"
                      >
                        {cooldownMutation.isPending ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        onClick={() => setEditingCooldown(false)}
                        className="px-4 py-2 text-[14px] font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-white/5 rounded-xl hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Actions</h2>
            <button
              onClick={() => setShowRestoreConfirm(true)}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-colors text-[15px] font-medium"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Restore User
            </button>
          </div>
        </div>
      </div>

      {/* Restore Confirmation Modal */}
      {showRestoreConfirm && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-2xl max-w-md w-full mx-4 p-4 md:p-6">
            <h3 className="text-[20px] font-semibold mb-3 text-gray-900 dark:text-white">
              Restore User
            </h3>
            <p className="text-[15px] text-gray-600 dark:text-gray-400 mb-4">
              Are you sure you want to restore <strong>{user.alias}</strong>?
              They will be added back to the lobby with their previous reputation ({user.reputation.toLocaleString()}).
            </p>
            <div className="bg-yellow-50 dark:bg-yellow-500/10 rounded-lg p-3 mb-5">
              <p className="text-sm text-yellow-700 dark:text-yellow-400">
                <strong>Note:</strong> The user will be immediately approved and can start using the lobby again.
              </p>
            </div>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setShowRestoreConfirm(false)}
                className="px-5 py-2.5 text-[15px] font-medium text-gray-600 dark:text-gray-300 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => restoreMutation.mutate(user.archiveId)}
                disabled={restoreMutation.isPending}
                className="px-5 py-2.5 text-[15px] font-medium bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-colors disabled:opacity-50"
              >
                {restoreMutation.isPending ? 'Restoring...' : 'Restore User'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
