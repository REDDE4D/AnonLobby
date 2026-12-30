// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
 resetUserQuota,
 requireReapproval,
 replaceUserTelegramId,
} from '../api/client';
import { getRoles } from '../api/roleClient';
import { getUserStrikes, resetUserStrikes } from '../api/botClient';
import type { Role } from '../types';
import { useAuth } from '../context/AuthContext';
import { Button, Skeleton, EmptyState } from '../components/ui';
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
import UserDetailHeader from '../components/userDetail/UserDetailHeader';
import UserInfoCard from '../components/userDetail/UserInfoCard';
import UserStatistics from '../components/userDetail/UserStatistics';
import ModerationHistory from '../components/userDetail/ModerationHistory';
import RawDbData from '../components/userDetail/RawDbData';
import RoleStatusCard from '../components/userDetail/RoleStatusCard';
import ModerationActions from '../components/userDetail/ModerationActions';
import DashboardActions from '../components/userDetail/DashboardActions';
import ActionModal from '../components/userDetail/ActionModal';
import CopyToBotModal from '../components/userDetail/CopyToBotModal';
import PermanentDeleteModal from '../components/userDetail/PermanentDeleteModal';
import { useBot } from '../context/BotContext';

export default function UserDetailPage() {
 const { id } = useParams<{ id: string }>();
 const navigate = useNavigate();
 const queryClient = useQueryClient();
 const { isAdmin } = useAuth();
 const { isMultiBot, currentBot } = useBot();

 const [showBanModal, setShowBanModal] = useState(false);
 const [showWarnModal, setShowWarnModal] = useState(false);
 const [showMuteModal, setShowMuteModal] = useState(false);
 const [showMessageModal, setShowMessageModal] = useState(false);
 const [showReplaceTelegramIdModal, setShowReplaceTelegramIdModal] = useState(false);
 const [showRawData, setShowRawData] = useState(false);
 const [showCopyModal, setShowCopyModal] = useState(false);
 const [showPermanentDeleteModal, setShowPermanentDeleteModal] = useState(false);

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

 const requireReapprovalMutation = useMutation({
 mutationFn: () => requireReapproval(Number(id)),
 onSuccess: () => queryClient.invalidateQueries({ queryKey: ['user', id] }),
 });

 const replaceTelegramIdMutation = useMutation({
 mutationFn: ({ newTelegramId }: { newTelegramId: string }) =>
 replaceUserTelegramId(Number(id), newTelegramId),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['user', id] });
 queryClient.invalidateQueries({ queryKey: ['user-raw', id] });
 queryClient.invalidateQueries({ queryKey: ['user-telegram-info', id] });
 setShowReplaceTelegramIdModal(false);
 },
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

 const botId = currentBot?.id ?? '';

 const { data: strikesData } = useQuery({
 queryKey: ['user-strikes', botId, id],
 queryFn: () => getUserStrikes(botId, Number(id)),
 enabled: !!id && !!botId && isAdmin,
 });

 const resetStrikesMutation = useMutation({
 mutationFn: () => resetUserStrikes(botId, Number(id)),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['user-strikes', botId, id] });
 },
 });

 if (isLoading) {
 return (
 <div className="space-y-6">
 <Skeleton width="40%" height={32} rounded="md" />
 <Skeleton width="60%" height={16} rounded="sm" />
 <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
 <div className="lg:col-span-2 space-y-6">
 <Skeleton width="100%" height={200} rounded="lg" />
 <Skeleton width="100%" height={150} rounded="lg" />
 </div>
 <div>
 <Skeleton width="100%" height={300} rounded="lg" />
 </div>
 </div>
 </div>
 );
 }

 if (!user) {
 return (
 <EmptyState
 title="User not found"
 description="The user you are looking for does not exist or has been removed."
 action={
 <Button variant="secondary" onClick={() => navigate('/users')}>
 Back to Users
 </Button>
 }
 />
 );
 }

 const roles: Role[] = rolesData?.roles || [];
 const sortedRoles = [...roles].sort((a, b) => a.hierarchy_level - b.hierarchy_level);
 const userRole = roles.find((r) => r.id === user.roleId) || roles.find((r) => r.name === user.role);

 return (
 <div className="space-y-8">
 {/* Header */}
 <UserDetailHeader
 user={user}
 userRole={userRole}
 telegramInfo={telegramInfo}
 onBack={() => navigate('/users')}
 />

 <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
 {/* Main Content */}
 <div className="lg:col-span-2 space-y-6">
 {/* User Info */}
 <UserInfoCard user={user} />

 {/* Statistics */}
 <UserStatistics user={user} />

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

 {/* Invite Strikes */}
 <div className="glass-panel rounded-2xl p-6">
 <div className="flex items-center justify-between mb-5">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)]">Invite Strikes</h2>
 <button
 onClick={() => {
 if (window.confirm('Reset all invite strikes for this user?')) {
 resetStrikesMutation.mutate();
 }
 }}
 disabled={resetStrikesMutation.isPending || !botId}
 className="px-3 py-1.5 text-[12px] font-medium text-red-600 bg-red-500/10 hover:bg-red-500/20 rounded-lg transition-colors disabled:opacity-50"
 >
 Reset Strikes
 </button>
 </div>
 {!strikesData || strikesData.strikes.length === 0 ? (
 <p className="text-[15px] text-[var(--color-text-secondary)]">No strikes.</p>
 ) : (
 <div className="space-y-3">
 {strikesData.strikes.map((s: any) => (
 <div key={s.id} className="flex items-start gap-4 p-4 bg-white/[0.02] rounded-xl">
 <div className="flex-1 min-w-0">
 <p className="text-[15px] text-[var(--color-text-primary)]">{s.warning_reason ?? '—'}</p>
 <div className="flex items-center gap-2 mt-1 text-[13px] text-[var(--color-text-secondary)]">
 <span>Strike #{s.id}</span>
 {s.created_at && (
 <>
 <span>·</span>
 <span>{new Date(s.created_at).toLocaleString()}</span>
 </>
 )}
 </div>
 </div>
 </div>
 ))}
 </div>
 )}
 </div>
 </>
 )}

 {/* Moderation History */}
 <ModerationHistory
 history={historyData?.history}
 removeWarningMutation={removeWarningMutation}
 clearWarningsMutation={clearWarningsMutation}
 />

 {/* Raw DB Data (Admin Debug) */}
 {isAdmin && (
 <RawDbData
 showRawData={showRawData}
 setShowRawData={setShowRawData}
 rawData={rawData}
 rawDataLoading={rawDataLoading}
 rawUpdateMutation={rawUpdateMutation}
 />
 )}
 </div>

 {/* Actions Sidebar */}
 <div className="space-y-6">
 {/* Role & Status */}
 {isAdmin && (
 <RoleStatusCard
 user={user}
 sortedRoles={sortedRoles}
 roleMutation={roleMutation}
 whitelistMutation={whitelistMutation}
 />
 )}

 {/* Moderation Actions */}
 <ModerationActions
 user={user}
 unbanMutation={unbanMutation}
 unmuteMutation={unmuteMutation}
 onShowWarnModal={() => setShowWarnModal(true)}
 onShowMuteModal={() => setShowMuteModal(true)}
 onShowBanModal={() => setShowBanModal(true)}
 />

 {/* Dashboard Actions */}
 {isAdmin && (
 <DashboardActions
 userId={Number(id)}
 isApproved={user?.isApproved ?? undefined}
 isMultiBot={isMultiBot}
 resetQuotaMutation={resetQuotaMutation}
 requireReapprovalMutation={requireReapprovalMutation}
 onShowMessageModal={() => setShowMessageModal(true)}
 onShowReplaceTelegramIdModal={() => setShowReplaceTelegramIdModal(true)}
 onShowCopyModal={() => setShowCopyModal(true)}
 onShowPermanentDeleteModal={() => setShowPermanentDeleteModal(true)}
 />
 )}
 </div>
 </div>

 {/* Modals */}
 {showBanModal && (
 <ActionModal
 title="Ban User"
 onClose={() => setShowBanModal(false)}
 onConfirm={(data) => banMutation.mutate(data)}
 confirmText="Ban"
 confirmClass="bg-red-500 hover:bg-red-600"
 fields={[
 { name: 'reason', label: 'Reason', type: 'text', required: true },
 { name: 'durationHours', label: 'Duration (hours, 0 = permanent)', type: 'number' },
 ]}
 />
 )}

 {showWarnModal && (
 <ActionModal
 title="Warn User"
 onClose={() => setShowWarnModal(false)}
 onConfirm={(data) => warnMutation.mutate(data as { reason: string })}
 confirmText="Warn"
 confirmClass="bg-orange-500 hover:bg-orange-600"
 fields={[{ name: 'reason', label: 'Reason', type: 'text', required: true }]}
 />
 )}

 {showMuteModal && (
 <ActionModal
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
 <ActionModal
 title="Send Message to User"
 onClose={() => setShowMessageModal(false)}
 onConfirm={(data) => sendMessageMutation.mutate({ message: data.message as string })}
 confirmText={sendMessageMutation.isPending ? 'Sending...' : 'Send'}
 confirmClass="bg-green-500 hover:bg-green-600"
 fields={[{ name: 'message', label: 'Message (HTML supported)', type: 'text', required: true }]}
 />
 )}

 {showReplaceTelegramIdModal && (
 <ActionModal
 title="Replace Telegram ID"
 onClose={() => setShowReplaceTelegramIdModal(false)}
 onConfirm={(data) => replaceTelegramIdMutation.mutate({ newTelegramId: data.newTelegramId as string })}
 confirmText={replaceTelegramIdMutation.isPending ? 'Replacing...' : 'Replace'}
 confirmClass="bg-amber-500 hover:bg-amber-600"
 fields={[{ name: 'newTelegramId', label: 'New Telegram ID', type: 'text', required: true }]}
 />
 )}

 {showCopyModal && user && (
 <CopyToBotModal
 telegramId={Number(user.telegramId)}
 alias={user.alias}
 onClose={() => setShowCopyModal(false)}
 />
 )}

 {showPermanentDeleteModal && user && (
 <PermanentDeleteModal
 userId={Number(id)}
 alias={user.alias}
 onClose={() => setShowPermanentDeleteModal(false)}
 onDeleted={() => navigate('/users')}
 />
 )}
 </div>
 );
}
