// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { Navigate } from 'react-router-dom';
import {
 getSystemHealth,
 getSystemInfo,
 getSettings,
 updateSetting,
 refreshSettings,
 cleanQueues,
} from '../api/client';
import { PageHeader } from '../components/ui';

interface ActionCardProps {
 title: string;
 description: string;
 icon: React.ReactNode;
 color: 'blue' | 'green' | 'red' | 'orange' | 'purple' | 'gray';
 onClick?: () => void;
 isLoading?: boolean;
 disabled?: boolean;
 status?: React.ReactNode;
}

const colorMap = {
 blue: 'bg-blue-500/10 text-blue-500',
 green: 'bg-emerald-500/10 text-emerald-500',
 red: 'bg-red-500/10 text-red-500',
 orange: 'bg-orange-500/10 text-orange-500',
 purple: 'bg-purple-500/10 text-purple-500',
 gray: 'bg-gray-500/10 text-[var(--color-text-secondary)]',
};

function ActionCard({ title, description, icon, color, onClick, isLoading, disabled, status }: ActionCardProps) {
 return (
 <button
 onClick={onClick}
 disabled={disabled || isLoading}
 className={`w-full p-5 glass-panel rounded-2xl hover:shadow-[var(--shadow-md)] hover:-translate-y-0.5 transition-all duration-200 text-left disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:hover:shadow-[var(--shadow-sm)]`}
 >
 <div className="flex items-start gap-4">
 <div className={`p-3 rounded-xl ${colorMap[color]}`}>
 {isLoading ? (
 <div className="w-6 h-6 rounded-full border-2 border-current border-t-transparent animate-spin" />
 ) : (
 icon
 )}
 </div>
 <div className="flex-1 min-w-0">
 <div className="flex items-center justify-between gap-2">
 <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)]">{title}</h3>
 {status}
 </div>
 <p className="mt-1 text-[13px] text-[var(--color-text-secondary)]">{description}</p>
 </div>
 </div>
 </button>
 );
}

function ToggleCard({
 title,
 description,
 icon,
 color,
 isEnabled,
 onToggle,
 isLoading,
}: {
 title: string;
 description: string;
 icon: React.ReactNode;
 color: 'blue' | 'green' | 'red' | 'orange' | 'purple' | 'gray';
 isEnabled: boolean;
 onToggle: () => void;
 isLoading?: boolean;
}) {
 return (
 <div className="p-5 glass-panel rounded-2xl">
 <div className="flex items-start gap-4">
 <div className={`p-3 rounded-xl ${colorMap[color]}`}>{icon}</div>
 <div className="flex-1 min-w-0">
 <div className="flex items-center justify-between gap-4">
 <div>
 <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)]">{title}</h3>
 <p className="mt-1 text-[13px] text-[var(--color-text-secondary)]">{description}</p>
 </div>
 <button
 onClick={onToggle}
 disabled={isLoading}
 className={`relative w-[51px] h-[31px] rounded-full transition-colors duration-200 ${
 isEnabled ? 'bg-emerald-500' : 'bg-[var(--color-surface-tertiary)]'
 } ${isLoading ? 'opacity-50' : ''}`}
 >
 <div
 className={`absolute top-[2px] w-[27px] h-[27px] bg-[var(--color-surface-primary)] rounded-full shadow transition-transform duration-200 ${
 isEnabled ? 'left-[22px]' : 'left-[2px]'
 }`}
 />
 </button>
 </div>
 </div>
 </div>
 </div>
 );
}

export default function AdminPage() {
 const { isAdmin } = useAuth();
 const queryClient = useQueryClient();
 const [announcement, setAnnouncement] = useState('');
 const [showAnnouncementModal, setShowAnnouncementModal] = useState(false);
 const [showMaintenanceModal, setShowMaintenanceModal] = useState(false);
 const [maintenanceReason, setMaintenanceReason] = useState('');
 const [maintenanceDuration, setMaintenanceDuration] = useState('');
 const [maintenanceDurationUnit, setMaintenanceDurationUnit] = useState<'minutes' | 'hours'>('minutes');
 const [maintenanceTimeMode, setMaintenanceTimeMode] = useState<'duration' | 'datetime' | 'indefinite'>('duration');
 const [maintenanceEndDatetime, setMaintenanceEndDatetime] = useState('');

 const { data: health } = useQuery({
 queryKey: ['system-health'],
 queryFn: getSystemHealth,
 refetchInterval: 10000,
 });

 const { data: info } = useQuery({
 queryKey: ['system-info'],
 queryFn: getSystemInfo,
 });

 const { data: settingsData } = useQuery({
 queryKey: ['settings'],
 queryFn: getSettings,
 });

 const refreshMutation = useMutation({
 mutationFn: refreshSettings,
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['settings'] });
 },
 });

 const cleanQueuesMutation = useMutation({
 mutationFn: (type: 'completed' | 'failed' | 'all') => cleanQueues(type),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['queue-stats'] });
 },
 });

 const maintenanceMutation = useMutation({
 mutationFn: async ({ enabled, reason, endTime }: { enabled: boolean; reason?: string; endTime?: string | null }) => {
 await updateSetting('maintenance_mode', enabled);
 if (enabled) {
 await updateSetting('maintenance_reason', reason || 'System maintenance');
 await updateSetting('maintenance_end_time', endTime ?? null);
 } else {
 await updateSetting('maintenance_end_time', null);
 await updateSetting('maintenance_message_ids', []);
 }
 },
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['settings'] });
 setShowMaintenanceModal(false);
 setMaintenanceReason('');
 setMaintenanceDuration('');
 setMaintenanceEndDatetime('');
 setMaintenanceTimeMode('duration');
 },
 });

 const registrationMutation = useMutation({
 mutationFn: (open: boolean) => updateSetting('registration_open', open),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['settings'] });
 },
 });

 const mediaRestrictionMutation = useMutation({
 mutationFn: (restricted: boolean) => updateSetting('media_restricted', restricted),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['settings'] });
 },
 });

 const messageRestrictionMutation = useMutation({
 mutationFn: (restricted: boolean) => updateSetting('messages_restricted', restricted),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['settings'] });
 },
 });

 if (!isAdmin) {
 return <Navigate to="/dashboard" replace />;
 }

 // Get settings values
 const allSettings = settingsData?.settings || {};
 const flatSettings = Object.values(allSettings).flat();
 const getSettingValue = (key: string): any => {
 const setting = flatSettings.find((s) => s.key === key);
 return setting?.value;
 };

 const isMaintenanceMode = getSettingValue('maintenance_mode') === true;
 const isRegistrationOpen = getSettingValue('registration_open') !== false;
 const isMediaRestricted = getSettingValue('media_restricted') === true;
 const isMessagesRestricted = getSettingValue('messages_restricted') === true;

 return (
 <div className="space-y-8">
 <PageHeader
 title="Admin Actions"
 description="Quick access to administrative controls and system operations"
 accentColor="var(--color-section-admin)"
 />

 {/* System Status */}
 <div className="p-5 glass-panel rounded-2xl">
 <div className="flex items-center gap-4">
 <div className={`p-3 rounded-xl ${health?.status === 'healthy' ? 'bg-emerald-500/10' : 'bg-orange-500/10'}`}>
 <div className={`w-6 h-6 rounded-full ${health?.status === 'healthy' ? 'bg-emerald-500' : 'bg-orange-500'}`} />
 </div>
 <div className="flex-1">
 <div className="flex items-center gap-3">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)]">System Status</h2>
 <span className={`px-2.5 py-1 text-[12px] font-medium rounded-full ${
 health?.status === 'healthy'
 ? 'bg-emerald-500/10 text-emerald-400'
 : 'bg-orange-500/10 text-orange-400'
 }`}>
 {health?.status === 'healthy' ? 'Healthy' : 'Degraded'}
 </span>
 </div>
 <p className="mt-1 text-[13px] text-[var(--color-text-secondary)]">
 {info?.lobbyName || 'AnonLobby'} • v{info?.version || '?'} • {info?.environment || 'unknown'}
 </p>
 </div>
 </div>
 </div>

 {/* Quick Toggles */}
 <div>
 <h2 className="text-[13px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide mb-4">
 Quick Toggles
 </h2>
 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
 <ToggleCard
 title="Maintenance Mode"
 description={isMaintenanceMode
 ? `Active${getSettingValue('maintenance_reason') ? ` — ${getSettingValue('maintenance_reason')}` : ''}${getSettingValue('maintenance_end_time') ? ` (ends ${new Date(getSettingValue('maintenance_end_time')).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})` : ''}`
 : 'Block all user activity except for admins'}
 icon={
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M11.42 15.17L17.25 21A2.652 2.652 0 0021 17.25l-5.877-5.877M11.42 15.17l2.496-3.03c.317-.384.74-.626 1.208-.766M11.42 15.17l-4.655 5.653a2.548 2.548 0 11-3.586-3.586l6.837-5.63m5.108-.233c.55-.164 1.163-.188 1.743-.14a4.5 4.5 0 004.486-6.336l-3.276 3.277a3.004 3.004 0 01-2.25-2.25l3.276-3.276a4.5 4.5 0 00-6.336 4.486c.091 1.076-.071 2.264-.904 2.95l-.102.085m-1.745 1.437L5.909 7.5H4.5L2.25 3.75l1.5-1.5L7.5 4.5v1.409l4.26 4.26m-1.745 1.437l1.745-1.437m6.615 8.206L15.75 15.75M4.867 19.125h.008v.008h-.008v-.008z" />
 </svg>
 }
 color="orange"
 isEnabled={isMaintenanceMode}
 onToggle={() => {
 if (isMaintenanceMode) {
 maintenanceMutation.mutate({ enabled: false });
 } else {
 setShowMaintenanceModal(true);
 }
 }}
 isLoading={maintenanceMutation.isPending}
 />
 <ToggleCard
 title="Registration Open"
 description="Allow new users to join the lobby"
 icon={
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M19 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zM4 19.235v-.11a6.375 6.375 0 0112.75 0v.109A12.318 12.318 0 0110.374 21c-2.331 0-4.512-.645-6.374-1.766z" />
 </svg>
 }
 color="blue"
 isEnabled={isRegistrationOpen}
 onToggle={() => registrationMutation.mutate(!isRegistrationOpen)}
 isLoading={registrationMutation.isPending}
 />
 <ToggleCard
 title="Restrict Media"
 description="Block photos/videos for non-whitelisted users"
 icon={
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
 </svg>
 }
 color="red"
 isEnabled={isMediaRestricted}
 onToggle={() => mediaRestrictionMutation.mutate(!isMediaRestricted)}
 isLoading={mediaRestrictionMutation.isPending}
 />
 <ToggleCard
 title="Restrict Messages"
 description="Block text messages for non-whitelisted users"
 icon={
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H8.25m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H12m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 01-2.555-.337A5.972 5.972 0 015.41 20.97a5.969 5.969 0 01-.474-.065 4.48 4.48 0 00.978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z" />
 </svg>
 }
 color="purple"
 isEnabled={isMessagesRestricted}
 onToggle={() => messageRestrictionMutation.mutate(!isMessagesRestricted)}
 isLoading={messageRestrictionMutation.isPending}
 />
 </div>
 </div>

 {/* System Actions */}
 <div>
 <h2 className="text-[13px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide mb-4">
 System Actions
 </h2>
 <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
 <ActionCard
 title="Reload Config"
 description="Refresh settings from database without restart"
 icon={
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
 </svg>
 }
 color="blue"
 onClick={() => refreshMutation.mutate()}
 isLoading={refreshMutation.isPending}
 />
 <ActionCard
 title="Clean Completed Jobs"
 description="Remove completed jobs from queues"
 icon={
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 }
 color="green"
 onClick={() => cleanQueuesMutation.mutate('completed')}
 isLoading={cleanQueuesMutation.isPending}
 />
 <ActionCard
 title="Clean Failed Jobs"
 description="Remove failed jobs from queues"
 icon={
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
 </svg>
 }
 color="red"
 onClick={() => cleanQueuesMutation.mutate('failed')}
 isLoading={cleanQueuesMutation.isPending}
 />
 <ActionCard
 title="Clean All Jobs"
 description="Remove all jobs from queues"
 icon={
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
 </svg>
 }
 color="orange"
 onClick={() => cleanQueuesMutation.mutate('all')}
 isLoading={cleanQueuesMutation.isPending}
 />
 <ActionCard
 title="Send Announcement"
 description="Broadcast a message to all active users"
 icon={
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M10.34 15.84c-.688-.06-1.386-.09-2.09-.09H7.5a4.5 4.5 0 110-9h.75c.704 0 1.402-.03 2.09-.09m0 9.18c.253.962.584 1.892.985 2.783.247.55.06 1.21-.463 1.511l-.657.38c-.551.318-1.26.117-1.527-.461a20.845 20.845 0 01-1.44-4.282m3.102.069a18.03 18.03 0 01-.59-4.59c0-1.586.205-3.124.59-4.59m0 9.18a23.848 23.848 0 018.835 2.535M10.34 6.66a23.847 23.847 0 008.835-2.535m0 0A23.74 23.74 0 0018.795 3m.38 1.125a23.91 23.91 0 011.014 5.395m-1.014 8.855c-.118.38-.245.754-.38 1.125m.38-1.125a23.91 23.91 0 001.014-5.395m0-3.46c.495.413.811 1.035.811 1.73 0 .695-.316 1.317-.811 1.73m0-3.46a24.347 24.347 0 010 3.46" />
 </svg>
 }
 color="purple"
 onClick={() => setShowAnnouncementModal(true)}
 />
 </div>
 </div>

 {/* Database Info */}
 <div>
 <h2 className="text-[13px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide mb-4">
 Database
 </h2>
 <div className="glass-panel rounded-2xl overflow-hidden">
 <div className="p-5">
 <div className="flex items-center gap-4">
 <div className={`p-3 rounded-xl ${health?.components.database.status === 'ok' ? 'bg-emerald-500/10' : 'bg-red-500/10'}`}>
 <svg className={`w-6 h-6 ${health?.components.database.status === 'ok' ? 'text-emerald-500' : 'text-red-500'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125" />
 </svg>
 </div>
 <div className="flex-1">
 <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)]">PostgreSQL</h3>
 <p className="text-[13px] text-[var(--color-text-secondary)]">
 {health?.components.database.status === 'ok' ? 'Connected' : 'Disconnected'}
 {health?.components.database.pool && (
 <> • Pool: {health.components.database.pool.idleCount}/{health.components.database.pool.totalCount} idle</>
 )}
 </p>
 </div>
 <span className={`px-2.5 py-1 text-[12px] font-medium rounded-full ${
 health?.components.database.status === 'ok'
 ? 'bg-emerald-500/10 text-emerald-400'
 : 'bg-red-500/10 text-red-400'
 }`}>
 {health?.components.database.status === 'ok' ? 'OK' : 'Error'}
 </span>
 </div>
 </div>
 <div className="border-t border-[var(--color-border-default)] p-5">
 <div className="flex items-center gap-4">
 <div className={`p-3 rounded-xl ${health?.components.redis.status === 'ok' ? 'bg-emerald-500/10' : health?.components.redis.enabled ? 'bg-red-500/10' : 'bg-gray-500/10'}`}>
 <svg className={`w-6 h-6 ${health?.components.redis.status === 'ok' ? 'text-emerald-500' : health?.components.redis.enabled ? 'text-red-500' : 'text-[var(--color-text-secondary)]'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 14.25h13.5m-13.5 0a3 3 0 01-3-3m3 3a3 3 0 100 6h13.5a3 3 0 100-6m-16.5-3a3 3 0 013-3h13.5a3 3 0 013 3m-19.5 0a4.5 4.5 0 01.9-2.7L5.737 5.1a3.375 3.375 0 012.7-1.35h7.126c1.062 0 2.062.5 2.7 1.35l2.587 3.45a4.5 4.5 0 01.9 2.7m0 0a3 3 0 01-3 3m0 3h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008zm-3 6h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008z" />
 </svg>
 </div>
 <div className="flex-1">
 <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)]">Redis</h3>
 <p className="text-[13px] text-[var(--color-text-secondary)]">
 {health?.components.redis.enabled
 ? health?.components.redis.status === 'ok' ? 'Connected' : 'Disconnected'
 : 'Disabled'
 }
 </p>
 </div>
 <span className={`px-2.5 py-1 text-[12px] font-medium rounded-full ${
 health?.components.redis.status === 'ok'
 ? 'bg-emerald-500/10 text-emerald-400'
 : health?.components.redis.enabled
 ? 'bg-red-500/10 text-red-400'
 : 'bg-gray-500/10 text-[var(--color-text-secondary)]'
 }`}>
 {health?.components.redis.status === 'ok' ? 'OK' : health?.components.redis.enabled ? 'Error' : 'Disabled'}
 </span>
 </div>
 </div>
 </div>
 </div>

 {/* Maintenance Modal */}
 {showMaintenanceModal && (
 <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
 <div className="glass-panel rounded-2xl shadow-2xl w-full max-w-md mx-4 animate-fade-in">
 <div className="p-6 border-b border-[var(--color-border-default)]">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">Enable Maintenance Mode</h3>
 <p className="mt-1 text-[13px] text-[var(--color-text-secondary)]">
 All user activity will be blocked. Admins can still use the bot.
 </p>
 </div>
 <div className="p-6 space-y-4">
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-1.5">
 Reason (shown to users)
 </label>
 <textarea
 value={maintenanceReason}
 onChange={(e) => setMaintenanceReason(e.target.value)}
 placeholder="e.g. Scheduled database upgrade"
 rows={2}
 className="w-full px-4 py-3 text-[15px] bg-[var(--color-surface-tertiary)] border-0 rounded-xl focus:ring-2 focus:ring-orange-500 text-[var(--color-text-primary)] placeholder-gray-400 resize-none"
 />
 </div>
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-1.5">
 End time
 </label>
 <div className="flex gap-1 p-1 bg-[var(--color-surface-tertiary)] rounded-xl mb-3">
 {([['duration', 'Duration'], ['datetime', 'Date & Time'], ['indefinite', 'Indefinite']] as const).map(([mode, label]) => (
 <button
 key={mode}
 onClick={() => setMaintenanceTimeMode(mode)}
 className={`flex-1 px-3 py-2 text-[13px] font-medium rounded-lg transition-colors ${
 maintenanceTimeMode === mode
 ? 'bg-[var(--color-surface-primary)] text-[var(--color-text-primary)] shadow-sm'
 : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
 }`}
 >
 {label}
 </button>
 ))}
 </div>
 {maintenanceTimeMode === 'duration' && (
 <div className="flex gap-2">
 <input
 type="number"
 min="1"
 value={maintenanceDuration}
 onChange={(e) => setMaintenanceDuration(e.target.value)}
 placeholder="e.g. 30"
 className="flex-1 px-4 py-3 text-[15px] bg-[var(--color-surface-tertiary)] border-0 rounded-xl focus:ring-2 focus:ring-orange-500 text-[var(--color-text-primary)] placeholder-gray-400"
 />
 <select
 value={maintenanceDurationUnit}
 onChange={(e) => setMaintenanceDurationUnit(e.target.value as 'minutes' | 'hours')}
 className="px-4 py-3 text-[15px] bg-[var(--color-surface-tertiary)] border-0 rounded-xl focus:ring-2 focus:ring-orange-500 text-[var(--color-text-primary)]"
 >
 <option value="minutes">minutes</option>
 <option value="hours">hours</option>
 </select>
 </div>
 )}
 {maintenanceTimeMode === 'datetime' && (
 <input
 type="datetime-local"
 value={maintenanceEndDatetime}
 onChange={(e) => setMaintenanceEndDatetime(e.target.value)}
 min={new Date().toISOString().slice(0, 16)}
 className="w-full px-4 py-3 text-[15px] bg-[var(--color-surface-tertiary)] border-0 rounded-xl focus:ring-2 focus:ring-orange-500 text-[var(--color-text-primary)]"
 />
 )}
 {maintenanceTimeMode === 'indefinite' && (
 <p className="text-[13px] text-[var(--color-text-secondary)] italic">
 Maintenance will continue until manually disabled.
 </p>
 )}
 </div>
 </div>
 <div className="p-6 pt-0 flex gap-3">
 <button
 onClick={() => {
 setShowMaintenanceModal(false);
 setMaintenanceReason('');
 setMaintenanceDuration('');
 setMaintenanceEndDatetime('');
 setMaintenanceTimeMode('duration');
 }}
 className="flex-1 px-4 py-3 text-[15px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={() => {
 let endTime: string | null = null;
 if (maintenanceTimeMode === 'duration') {
 const durationNum = maintenanceDuration ? parseInt(maintenanceDuration, 10) : 0;
 if (durationNum > 0) {
 const durationMs = durationNum * (maintenanceDurationUnit === 'hours' ? 3600000 : 60000);
 endTime = new Date(Date.now() + durationMs).toISOString();
 }
 } else if (maintenanceTimeMode === 'datetime' && maintenanceEndDatetime) {
 endTime = new Date(maintenanceEndDatetime).toISOString();
 }
 maintenanceMutation.mutate({
 enabled: true,
 reason: maintenanceReason.trim() || 'System maintenance',
 endTime,
 });
 }}
 disabled={maintenanceMutation.isPending}
 className="flex-1 px-4 py-3 text-[15px] font-medium text-white bg-orange-500 rounded-xl hover:bg-orange-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
 >
 {maintenanceMutation.isPending ? 'Enabling...' : 'Enable'}
 </button>
 </div>
 </div>
 </div>
 )}

 {/* Announcement Modal */}
 {showAnnouncementModal && (
 <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
 <div className="glass-panel rounded-2xl shadow-2xl w-full max-w-md mx-4 animate-fade-in">
 <div className="p-6 border-b border-[var(--color-border-default)]">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">Send Announcement</h3>
 <p className="mt-1 text-[13px] text-[var(--color-text-secondary)]">
 This message will be sent to all active users
 </p>
 </div>
 <div className="p-6">
 <textarea
 value={announcement}
 onChange={(e) => setAnnouncement(e.target.value)}
 placeholder="Enter your announcement message..."
 rows={4}
 className="w-full px-4 py-3 text-[15px] bg-[var(--color-surface-tertiary)] border-0 rounded-xl focus:ring-2 focus:ring-indigo-500 text-[var(--color-text-primary)] placeholder-gray-400 resize-none"
 />
 </div>
 <div className="p-6 pt-0 flex gap-3">
 <button
 onClick={() => {
 setShowAnnouncementModal(false);
 setAnnouncement('');
 }}
 className="flex-1 px-4 py-3 text-[15px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={() => {
 // TODO: Implement announcement API
 setShowAnnouncementModal(false);
 setAnnouncement('');
 }}
 disabled={!announcement.trim()}
 className="flex-1 px-4 py-3 text-[15px] font-medium text-white bg-blue-500 rounded-xl hover:bg-blue-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
 >
 Send
 </button>
 </div>
 </div>
 </div>
 )}
 </div>
 );
}
