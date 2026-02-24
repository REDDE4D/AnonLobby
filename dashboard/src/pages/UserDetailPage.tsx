import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getUser,
  getUserHistory,
  getUserRawData,
  getUserTelegramInfo,
  getUserMediaActivity,
  updateUserRawColumn,
  updateUserRole,
  updateUserWhitelist,
  banUser,
  unbanUser,
  warnUser,
  removeWarning,
  clearWarnings,
  muteUser,
  unmuteUser,
  sendMessageToUser,
  checkUserStatus,
  resetUserQuota,
} from '../api/client';
import { getRoles } from '../api/roleClient';
import type { AccountStatus, Role } from '../types';
import { useAuth } from '../context/AuthContext';
import QuotaProgress from '../components/user/QuotaProgress';
import RankProgress from '../components/user/RankProgress';
import BlockList from '../components/user/BlockList';
import UserFlags from '../components/user/UserFlags';
import ApprovalHistory from '../components/user/ApprovalHistory';
import TelegramProfile from '../components/user/TelegramProfile';
import ActivityEngagement from '../components/user/ActivityEngagement';
import SocialStats from '../components/user/SocialStats';
import UserTimeline from '../components/user/UserTimeline';
import IntroductionCard from '../components/user/IntroductionCard';
import PastHistory from '../components/user/PastHistory';
import UserNotes from '../components/user/UserNotes';
import MediaActivityChart from '../components/user/MediaActivityChart';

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

export default function UserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();

  const [showBanModal, setShowBanModal] = useState(false);
  const [showWarnModal, setShowWarnModal] = useState(false);
  const [showMuteModal, setShowMuteModal] = useState(false);
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [showRawData, setShowRawData] = useState(false);
  const [editingColumn, setEditingColumn] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [accountStatus, setAccountStatus] = useState<AccountStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);

  const { data: user, isLoading } = useQuery({
    queryKey: ['user', id],
    queryFn: () => getUser(Number(id)),
    enabled: !!id,
  });

  const { data: historyData } = useQuery({
    queryKey: ['user-history', id],
    queryFn: () => getUserHistory(Number(id)),
    enabled: !!id,
  });

  const { data: rolesData } = useQuery({
    queryKey: ['roles'],
    queryFn: getRoles,
  });

  const { data: rawData, isLoading: rawDataLoading } = useQuery({
    queryKey: ['user-raw', id],
    queryFn: () => getUserRawData(Number(id)),
    enabled: !!id && showRawData && isAdmin,
  });

  const rawUpdateMutation = useMutation({
    mutationFn: ({ column, value }: { column: string; value: unknown }) =>
      updateUserRawColumn(Number(id), column, value),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user-raw', id] });
      queryClient.invalidateQueries({ queryKey: ['user', id] });
      setEditingColumn(null);
    },
  });

  const roleMutation = useMutation({
    mutationFn: ({ roleId }: { roleId: number }) => updateUserRole(Number(id), roleId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['user', id] }),
  });

  const whitelistMutation = useMutation({
    mutationFn: ({ whitelisted }: { whitelisted: boolean }) =>
      updateUserWhitelist(Number(id), whitelisted),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['user', id] }),
  });

  const banMutation = useMutation({
    mutationFn: ({ reason, durationHours }: { reason?: string; durationHours?: number }) =>
      banUser(Number(id), reason, durationHours),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user', id] });
      setShowBanModal(false);
    },
  });

  const unbanMutation = useMutation({
    mutationFn: () => unbanUser(Number(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['user', id] }),
  });

  const warnMutation = useMutation({
    mutationFn: ({ reason }: { reason: string }) => warnUser(Number(id), reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user-history', id] });
      queryClient.invalidateQueries({ queryKey: ['user', id] });
      setShowWarnModal(false);
    },
  });

  const removeWarningMutation = useMutation({
    mutationFn: ({ warningId }: { warningId: number }) => removeWarning(Number(id), warningId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user-history', id] });
      queryClient.invalidateQueries({ queryKey: ['user', id] });
    },
  });

  const clearWarningsMutation = useMutation({
    mutationFn: () => clearWarnings(Number(id)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user-history', id] });
      queryClient.invalidateQueries({ queryKey: ['user', id] });
    },
  });

  const muteMutation = useMutation({
    mutationFn: ({ reason, duration }: { reason: string; duration: string }) =>
      muteUser(Number(id), reason, duration),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user', id] });
      setShowMuteModal(false);
    },
  });

  const unmuteMutation = useMutation({
    mutationFn: () => unmuteUser(Number(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['user', id] }),
  });

  const sendMessageMutation = useMutation({
    mutationFn: ({ message }: { message: string }) => sendMessageToUser(Number(id), message),
    onSuccess: () => setShowMessageModal(false),
  });

  const resetQuotaMutation = useMutation({
    mutationFn: () => resetUserQuota(Number(id)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['user', id] }),
  });

  const { data: mediaActivity, isLoading: mediaActivityLoading } = useQuery({
    queryKey: ['user-media-activity', id],
    queryFn: () => getUserMediaActivity(Number(id)),
    enabled: !!id,
  });

  const { data: telegramInfo } = useQuery({
    queryKey: ['user-telegram-info', id],
    queryFn: () => getUserTelegramInfo(Number(id)),
    enabled: !!id,
    staleTime: 5 * 60 * 1000,
  });

  const handleCheckStatus = async () => {
    setCheckingStatus(true);
    try {
      const status = await checkUserStatus(Number(id));
      setAccountStatus(status);
    } catch {
      setAccountStatus({ status: 'unknown', message: 'Failed to check status' });
    } finally {
      setCheckingStatus(false);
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
        <p className="text-[15px] text-gray-500 dark:text-gray-400">User not found</p>
        <button
          onClick={() => navigate('/users')}
          className="mt-4 text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 text-[15px] font-medium"
        >
          Back to Users
        </button>
      </div>
    );
  }

  const roles: Role[] = rolesData?.roles || [];
  const sortedRoles = [...roles].sort((a, b) => a.hierarchy_level - b.hierarchy_level);
  const userRole = roles.find((r) => r.id === user.roleId) || roles.find((r) => r.name === user.role);

  const mediaByType = user.stats?.mediaByType || {};
  const mediaTypes = Object.entries(mediaByType).filter(([, count]) => count > 0);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center gap-3 sm:gap-6">
        <button
          onClick={() => navigate('/users')}
          className="p-2 -ml-2 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="flex items-center gap-4 flex-1">
          {telegramInfo?.profilePhotoUrl ? (
            <img
              src={telegramInfo.profilePhotoUrl}
              alt={user.alias || 'User'}
              className="w-16 h-16 rounded-2xl object-cover shadow-lg"
            />
          ) : (
            <div className="w-16 h-16 bg-gradient-to-br from-indigo-400 to-purple-500 rounded-2xl flex items-center justify-center text-white text-2xl font-semibold shadow-lg">
              {user.alias?.charAt(0).toUpperCase() || '?'}
            </div>
          )}
          <div className="flex-1">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
                {user.stats?.rankEmoji} {user.alias}
              </h1>
              {/* Role badge */}
              <span
                className={`px-2.5 py-0.5 text-[12px] font-semibold rounded-lg ${
                  userRole?.color
                    ? ''
                    : user.role === 'admin'
                    ? 'bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-400'
                    : user.role === 'mod'
                    ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400'
                    : 'bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400'
                }`}
                style={userRole?.color ? {
                  backgroundColor: `${userRole.color}1A`,
                  color: userRole.color,
                } : undefined}
              >
                {userRole?.emoji && `${userRole.emoji} `}
                {userRole?.display_tag || userRole?.name || user.role}
              </span>
              {user.isWhitelisted && (
                <span className="px-2.5 py-0.5 text-[12px] font-semibold rounded-lg bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400">
                  Whitelisted
                </span>
              )}
              {user.isBanned && (
                <span className="px-2.5 py-0.5 text-[12px] font-semibold rounded-lg bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400">
                  Banned
                </span>
              )}
              {user.activeMute && (
                <span className="px-2.5 py-0.5 text-[12px] font-semibold rounded-lg bg-orange-100 dark:bg-orange-500/20 text-orange-700 dark:text-orange-400">
                  Muted
                </span>
              )}
            </div>
            <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-0.5">
              {user.joinedAt ? `Member for ${getAccountAge(user.joinedAt)}` : 'Join date unknown'}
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
                <dd className="text-[15px] font-medium text-gray-900 dark:text-white">{user.alias}</dd>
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

          {/* Statistics */}
          {user.stats && (
            <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
              <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Statistics</h2>
              <dl className="grid grid-cols-2 md:grid-cols-4 gap-5">
                <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
                  <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Total Messages</dt>
                  <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{user.stats.totalMessages}</dd>
                </div>
                <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
                  <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Total Media</dt>
                  <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{user.stats.totalMedia}</dd>
                </div>
                <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
                  <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Reputation</dt>
                  <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{user.reputation}</dd>
                </div>
                <div className="bg-orange-50 dark:bg-orange-500/10 rounded-xl p-4">
                  <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Warnings</dt>
                  <dd className="text-[24px] font-semibold tracking-tight text-orange-600 dark:text-orange-400">
                    {user.stats.warningsCount}
                  </dd>
                </div>
              </dl>

              {/* Media Breakdown */}
              {mediaTypes.length > 0 && (
                <div className="mt-5 pt-5 border-t border-gray-100 dark:border-white/[0.06]">
                  <h3 className="text-[13px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">Media Breakdown</h3>
                  <div className="flex flex-wrap gap-2">
                    {mediaTypes.map(([type, count]) => (
                      <div key={type} className="flex items-center gap-2 px-3 py-2 bg-gray-50 dark:bg-white/[0.04] rounded-lg">
                        <span className="text-[13px] text-gray-500 dark:text-gray-400 capitalize">{type}</span>
                        <span className="text-[14px] font-semibold text-gray-900 dark:text-white">{count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Quota & Rank */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <QuotaProgress
              weeklyMediaCount={user.weeklyMediaCount}
              weeklyMediaRequired={user.stats?.weeklyMediaRequired || 0}
              isWhitelisted={user.isWhitelisted}
            />
            <RankProgress
              reputation={user.reputation}
              rankName={user.stats?.rankName}
              rankEmoji={user.stats?.rankEmoji}
            />
          </div>

          {/* Telegram Account & Social */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <TelegramProfile user={user} />
            <SocialStats extendedStats={user.extendedStats} />
          </div>

          {/* Activity & Engagement */}
          <ActivityEngagement user={user} />

          {/* Daily Activity Chart */}
          <MediaActivityChart activity={mediaActivity || []} isLoading={mediaActivityLoading} />

          {/* Timeline */}
          <UserTimeline user={user} />

          {/* Introduction (if available) */}
          <IntroductionCard userId={Number(id)} />

          {/* Internal Notes */}
          <UserNotes userId={Number(id)} />

          {/* Admin-only: Blocks, Flags, Approval History, Past History */}
          {isAdmin && (
            <>
              <BlockList userId={Number(id)} />
              <UserFlags userId={Number(id)} />
              <ApprovalHistory userId={Number(id)} />
              <PastHistory userId={Number(id)} />
            </>
          )}

          {/* Moderation History */}
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-[17px] font-semibold text-gray-900 dark:text-white">Moderation History</h2>
              {historyData?.history?.some((a) => a.type === 'warning') && (
                <button
                  onClick={() => {
                    if (confirm('Are you sure you want to clear all warnings for this user?')) {
                      clearWarningsMutation.mutate();
                    }
                  }}
                  disabled={clearWarningsMutation.isPending}
                  className="px-3 py-1.5 text-[12px] font-medium text-orange-600 dark:text-orange-400 bg-orange-500/10 hover:bg-orange-500/20 rounded-lg transition-colors disabled:opacity-50"
                >
                  {clearWarningsMutation.isPending ? 'Clearing...' : 'Clear All Warnings'}
                </button>
              )}
            </div>
            {!historyData?.history?.length ? (
              <p className="text-[15px] text-gray-500 dark:text-gray-400">No moderation history</p>
            ) : (
              <div className="space-y-3">
                {historyData.history.map((action, index) => (
                  <div
                    key={`${action.type}-${action.id}-${index}`}
                    className="flex items-start gap-4 p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl"
                  >
                    <span
                      className={`px-2.5 py-1 text-[12px] font-medium rounded-lg ${
                        action.type === 'ban'
                          ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                          : action.type === 'warning'
                          ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400'
                          : action.type === 'kick'
                          ? 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400'
                          : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                      }`}
                    >
                      {action.type}
                    </span>
                    <div className="flex-1">
                      <p className="text-[15px] text-gray-900 dark:text-white">{action.reason}</p>
                      <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-1">
                        {new Date(action.createdAt).toLocaleString()}
                      </p>
                    </div>
                    {action.type === 'warning' && (
                      <button
                        onClick={() => {
                          if (confirm('Remove this warning?')) {
                            removeWarningMutation.mutate({ warningId: action.id });
                          }
                        }}
                        disabled={removeWarningMutation.isPending}
                        className="shrink-0 p-1.5 text-gray-400 hover:text-red-500 dark:text-gray-500 dark:hover:text-red-400 rounded-lg hover:bg-red-500/10 transition-colors disabled:opacity-50"
                        title="Remove warning"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                        </svg>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Raw DB Data (Admin Debug) */}
          {isAdmin && (
            <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-[17px] font-semibold text-gray-900 dark:text-white">Raw DB Data</h2>
                <button
                  onClick={() => setShowRawData(!showRawData)}
                  className="px-3 py-1.5 text-[13px] font-medium text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-white/[0.08] hover:bg-gray-200 dark:hover:bg-white/[0.12] rounded-lg transition-colors"
                >
                  {showRawData ? 'Hide' : 'Show'}
                </button>
              </div>
              {showRawData && (
                rawDataLoading ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
                  </div>
                ) : rawData ? (
                  <div className="overflow-x-auto mt-3">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-gray-100 dark:border-white/[0.06]">
                          <th className="text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider py-2 pr-4">Column</th>
                          <th className="text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider py-2">Value</th>
                          <th className="text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider py-2 w-16"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(rawData).map(([key, value]) => {
                          const isReadOnly = key === 'id' || key === 'telegram_id' || key === 'created_at' || key === 'last_active_at' || key === 'joined_at' || key === 'custom_reactions';
                          const isEditing = editingColumn === key;
                          return (
                            <tr key={key} className="border-b border-gray-50 dark:border-white/[0.03]">
                              <td className="py-2 pr-4 text-[13px] font-mono text-gray-600 dark:text-gray-400 whitespace-nowrap">{key}</td>
                              <td className="py-2 text-[13px] font-mono text-gray-900 dark:text-white break-all">
                                {isEditing ? (
                                  <form
                                    className="flex items-center gap-2"
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      let parsedValue: unknown = editValue;
                                      if (editValue === 'null' || editValue === '') parsedValue = null;
                                      else if (editValue === 'true') parsedValue = true;
                                      else if (editValue === 'false') parsedValue = false;
                                      else if (/^\d+$/.test(editValue)) parsedValue = parseInt(editValue);
                                      rawUpdateMutation.mutate({ column: key, value: parsedValue });
                                    }}
                                  >
                                    <input
                                      type="text"
                                      value={editValue}
                                      onChange={(e) => setEditValue(e.target.value)}
                                      autoFocus
                                      className="flex-1 px-2 py-1 text-[13px] font-mono border border-blue-400 dark:border-blue-500 rounded bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500"
                                      onKeyDown={(e) => { if (e.key === 'Escape') setEditingColumn(null); }}
                                    />
                                    <button
                                      type="submit"
                                      disabled={rawUpdateMutation.isPending}
                                      className="px-2 py-1 text-[12px] font-medium text-white bg-blue-500 hover:bg-blue-600 rounded transition-colors disabled:opacity-50"
                                    >
                                      {rawUpdateMutation.isPending ? '...' : 'Save'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingColumn(null)}
                                      className="px-2 py-1 text-[12px] font-medium text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/[0.08] rounded transition-colors"
                                    >
                                      Cancel
                                    </button>
                                  </form>
                                ) : value === null ? (
                                  <span className="text-gray-400 dark:text-gray-500 italic">null</span>
                                ) : value === true ? (
                                  <span className="text-green-600 dark:text-green-400">true</span>
                                ) : value === false ? (
                                  <span className="text-red-600 dark:text-red-400">false</span>
                                ) : (
                                  String(value)
                                )}
                              </td>
                              <td className="py-2 text-right">
                                {!isReadOnly && !isEditing && (
                                  <button
                                    onClick={() => {
                                      setEditingColumn(key);
                                      setEditValue(value === null ? '' : String(value));
                                    }}
                                    className="px-2 py-1 text-[11px] font-medium text-gray-400 hover:text-blue-500 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded transition-colors"
                                  >
                                    Edit
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {rawUpdateMutation.isError && (
                      <p className="mt-2 text-[13px] text-red-500">
                        Failed to update: {(rawUpdateMutation.error as Error)?.message || 'Unknown error'}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-[15px] text-gray-500 dark:text-gray-400">Failed to load raw data</p>
                )
              )}
            </div>
          )}
        </div>

        {/* Actions Sidebar */}
        <div className="space-y-6">
          {/* Role & Status */}
          {isAdmin && (
            <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
              <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Role & Status</h2>
              <div className="space-y-5">
                <div>
                  <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Role</label>
                  <select
                    value={user.roleId ?? ''}
                    onChange={(e) => roleMutation.mutate({ roleId: Number(e.target.value) })}
                    className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    disabled={roleMutation.isPending}
                  >
                    {sortedRoles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.emoji ? `${r.emoji} ` : ''}{r.name}
                        {r.display_tag ? ` [${r.display_tag}]` : ''}
                        {` (lvl ${r.hierarchy_level})`}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[15px] text-gray-600 dark:text-gray-300">Whitelisted</span>
                  <button
                    onClick={() =>
                      whitelistMutation.mutate({ whitelisted: !user.isWhitelisted })
                    }
                    className={`px-4 py-2 rounded-xl text-[14px] font-medium transition-colors ${
                      user.isWhitelisted
                        ? 'bg-green-500/10 text-green-600 dark:text-green-400'
                        : 'bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400'
                    }`}
                    disabled={whitelistMutation.isPending}
                  >
                    {user.isWhitelisted ? 'Yes' : 'No'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Moderation Actions */}
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Actions</h2>
            <div className="space-y-3">
              {user.isBanned ? (
                <button
                  onClick={() => unbanMutation.mutate()}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-green-500 text-white rounded-xl hover:bg-green-600 transition-colors text-[15px] font-medium"
                  disabled={unbanMutation.isPending}
                >
                  <div className="w-8 h-8 bg-green-500/10 rounded-lg flex items-center justify-center">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  Unban User
                </button>
              ) : (
                <>
                  <button
                    onClick={() => setShowWarnModal(true)}
                    className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                  >
                    <div className="w-8 h-8 bg-orange-500/10 rounded-lg flex items-center justify-center">
                      <svg className="w-4 h-4 text-orange-600 dark:text-orange-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                      </svg>
                    </div>
                    <span className="text-[15px] font-medium text-gray-900 dark:text-white">Warn</span>
                  </button>
                  {user.activeMute ? (
                    <button
                      onClick={() => unmuteMutation.mutate()}
                      className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                      disabled={unmuteMutation.isPending}
                    >
                      <div className="w-8 h-8 bg-blue-500/10 rounded-lg flex items-center justify-center">
                        <svg className="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                        </svg>
                      </div>
                      <span className="text-[15px] font-medium text-gray-900 dark:text-white">Unmute</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => setShowMuteModal(true)}
                      className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                    >
                      <div className="w-8 h-8 bg-blue-500/10 rounded-lg flex items-center justify-center">
                        <svg className="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
                        </svg>
                      </div>
                      <span className="text-[15px] font-medium text-gray-900 dark:text-white">Mute</span>
                    </button>
                  )}
                  <button
                    onClick={() => setShowBanModal(true)}
                    className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                  >
                    <div className="w-8 h-8 bg-red-500/10 rounded-lg flex items-center justify-center">
                      <svg className="w-4 h-4 text-red-600 dark:text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
                      </svg>
                    </div>
                    <span className="text-[15px] font-medium text-gray-900 dark:text-white">Ban</span>
                  </button>
                </>
              )}
            </div>
            {user.activeMute && (
              <div className="mt-5 p-4 bg-blue-500/10 rounded-xl">
                <p className="text-[14px] text-blue-600 dark:text-blue-400 font-medium">
                  Muted until: {new Date(user.activeMute.mutedUntil).toLocaleString()}
                </p>
                <p className="text-[13px] text-blue-500 dark:text-blue-400/80 mt-1">{user.activeMute.reason}</p>
              </div>
            )}
          </div>

          {/* Dashboard Actions */}
          {isAdmin && (
            <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
              <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Dashboard Actions</h2>
              <div className="space-y-3">
                {/* Send Message */}
                <button
                  onClick={() => setShowMessageModal(true)}
                  className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                >
                  <div className="w-8 h-8 bg-green-500/10 rounded-lg flex items-center justify-center">
                    <svg className="w-4 h-4 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                    </svg>
                  </div>
                  <span className="text-[15px] font-medium text-gray-900 dark:text-white">Send Message</span>
                </button>

                {/* Check Account Status */}
                <button
                  onClick={handleCheckStatus}
                  disabled={checkingStatus}
                  className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                >
                  <div className="w-8 h-8 bg-indigo-500/10 rounded-lg flex items-center justify-center">
                    {checkingStatus ? (
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-indigo-600" />
                    ) : (
                      <svg className="w-4 h-4 text-indigo-600 dark:text-indigo-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                    )}
                  </div>
                  <span className="text-[15px] font-medium text-gray-900 dark:text-white">
                    {checkingStatus ? 'Checking...' : 'Check Account Status'}
                  </span>
                </button>

                {/* Account Status Result */}
                {accountStatus && (
                  <div className={`p-3 rounded-xl text-[13px] font-medium ${
                    accountStatus.status === 'active'
                      ? 'bg-green-50 dark:bg-green-500/10 text-green-700 dark:text-green-400'
                      : accountStatus.status === 'blocked'
                      ? 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400'
                      : accountStatus.status === 'deactivated'
                      ? 'bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400'
                      : 'bg-yellow-50 dark:bg-yellow-500/10 text-yellow-700 dark:text-yellow-400'
                  }`}>
                    {accountStatus.message}
                  </div>
                )}

                {/* Reset Quota */}
                <button
                  onClick={() => resetQuotaMutation.mutate()}
                  disabled={resetQuotaMutation.isPending}
                  className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                >
                  <div className="w-8 h-8 bg-purple-500/10 rounded-lg flex items-center justify-center">
                    <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                  </div>
                  <span className="text-[15px] font-medium text-gray-900 dark:text-white">
                    {resetQuotaMutation.isPending ? 'Resetting...' : 'Reset Weekly Quota'}
                  </span>
                </button>
                {resetQuotaMutation.isSuccess && (
                  <p className="text-[12px] text-green-600 dark:text-green-400 text-center">Quota reset successfully</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      {showBanModal && (
        <Modal
          title="Ban User"
          onClose={() => setShowBanModal(false)}
          onConfirm={(data) => banMutation.mutate(data)}
          confirmText="Ban"
          confirmClass="bg-red-500 hover:bg-red-600"
          fields={[
            { name: 'reason', label: 'Reason', type: 'text' },
            { name: 'durationHours', label: 'Duration (hours, 0 = permanent)', type: 'number' },
          ]}
        />
      )}

      {showWarnModal && (
        <Modal
          title="Warn User"
          onClose={() => setShowWarnModal(false)}
          onConfirm={(data) => warnMutation.mutate(data as { reason: string })}
          confirmText="Warn"
          confirmClass="bg-orange-500 hover:bg-orange-600"
          fields={[{ name: 'reason', label: 'Reason', type: 'text', required: true }]}
        />
      )}

      {showMuteModal && (
        <Modal
          title="Mute User"
          onClose={() => setShowMuteModal(false)}
          onConfirm={(data) =>
            muteMutation.mutate(data as { reason: string; duration: string })
          }
          confirmText="Mute"
          confirmClass="bg-blue-500 hover:bg-blue-600"
          fields={[
            { name: 'reason', label: 'Reason', type: 'text', required: true },
            {
              name: 'duration',
              label: 'Duration',
              type: 'select',
              options: [
                { value: '5m', label: '5 minutes' },
                { value: '30m', label: '30 minutes' },
                { value: '2h', label: '2 hours' },
                { value: '1d', label: '1 day' },
                { value: '1w', label: '1 week' },
              ],
            },
          ]}
        />
      )}

      {showMessageModal && (
        <Modal
          title="Send Message to User"
          onClose={() => setShowMessageModal(false)}
          onConfirm={(data) => sendMessageMutation.mutate({ message: data.message as string })}
          confirmText={sendMessageMutation.isPending ? 'Sending...' : 'Send'}
          confirmClass="bg-green-500 hover:bg-green-600"
          fields={[{ name: 'message', label: 'Message (HTML supported)', type: 'text', required: true }]}
        />
      )}
    </div>
  );
}

// Simple Modal Component
function Modal({
  title,
  onClose,
  onConfirm,
  confirmText,
  confirmClass,
  fields,
}: {
  title: string;
  onClose: () => void;
  onConfirm: (data: Record<string, any>) => void;
  confirmText: string;
  confirmClass: string;
  fields: {
    name: string;
    label: string;
    type: string;
    required?: boolean;
    options?: { value: string; label: string }[];
  }[];
}) {
  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const data: Record<string, any> = {};
    fields.forEach((field) => {
      const value = formData.get(field.name);
      if (field.type === 'number') {
        data[field.name] = value ? Number(value) : undefined;
      } else {
        data[field.name] = value || undefined;
      }
    });
    onConfirm(data);
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-2xl max-w-md w-full mx-4 p-4 md:p-6">
        <h3 className="text-[20px] font-semibold mb-5 text-gray-900 dark:text-white">{title}</h3>
        <form onSubmit={handleSubmit} className="space-y-5">
          {fields.map((field) => (
            <div key={field.name}>
              <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">
                {field.label}
              </label>
              {field.type === 'select' && field.options ? (
                <select
                  name={field.name}
                  required={field.required}
                  className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                >
                  {field.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type={field.type}
                  name={field.name}
                  required={field.required}
                  className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              )}
            </div>
          ))}
          <div className="flex gap-3 justify-end pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 text-[15px] font-medium text-gray-600 dark:text-gray-300 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`px-5 py-2.5 text-[15px] font-medium text-white rounded-xl transition-colors ${confirmClass}`}
            >
              {confirmText}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
