// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
 startManagedBot,
 stopManagedBot,
 restartManagedBot,
 getBotProcesses,
 getBotLogsApi,
 getBotEnvConfigApi,
 updateBotEnvConfigApi,
 runBotMigrationsApi,
 fullDeleteBot,
 deactivateManagedBot,
 activateManagedBot,
} from '../api/botClient';
import LogViewer from './LogViewer';
import BotStatsPanel from './BotStatsPanel';
import DatabaseMigrationModal from './DatabaseMigrationModal';
import ReplaceTokenModal from './ReplaceTokenModal';
import ApplyProfileModal from './ApplyProfileModal';

interface BotDetailPanelProps {
 botId: string;
 botStatus: 'connected' | 'disconnected' | 'error' | 'unknown';
 deactivated?: boolean;
 onDeleted: () => void;
}

type LogType = 'bot-out' | 'bot-error' | 'worker-out' | 'worker-error';

function formatBytes(bytes: number): string {
 if (bytes === 0) return '0 B';
 const k = 1024;
 const sizes = ['B', 'KB', 'MB', 'GB'];
 const i = Math.floor(Math.log(bytes) / Math.log(k));
 return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatUptime(ms: number): string {
 const seconds = Math.floor(ms / 1000);
 const minutes = Math.floor(seconds / 60);
 const hours = Math.floor(minutes / 60);
 const days = Math.floor(hours / 24);
 if (days > 0) return `${days}d ${hours % 24}h`;
 if (hours > 0) return `${hours}h ${minutes % 60}m`;
 if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
 return `${seconds}s`;
}

export default function BotDetailPanel({ botId, botStatus, deactivated, onDeleted }: BotDetailPanelProps) {
 const queryClient = useQueryClient();
 const [activeTab, setActiveTab] = useState<'processes' | 'logs' | 'config' | 'stats'>('processes');
 const [logType, setLogType] = useState<LogType>('bot-out');
 const [configUpdates, setConfigUpdates] = useState<Record<string, string>>({});
 const [migrationOutput, setMigrationOutput] = useState<string | null>(null);
 const [migrationStatus, setMigrationStatus] = useState<'idle' | 'success' | 'error'>('idle');
 const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
 const [deleteConfirmText, setDeleteConfirmText] = useState('');
 const [deleteOptions, setDeleteOptions] = useState({ dropDatabase: true, removeFiles: true });
 const [showDbMigration, setShowDbMigration] = useState(false);
 const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);
 const [showReplaceToken, setShowReplaceToken] = useState(false);
 const [showApplyProfile, setShowApplyProfile] = useState(false);

 // Process status query
 const processQuery = useQuery({
 queryKey: ['bot-processes', botId],
 queryFn: () => getBotProcesses(botId),
 refetchInterval: activeTab === 'processes' ? 5000 : false,
 });

 // Logs query
 const logsQuery = useQuery({
 queryKey: ['bot-logs', botId, logType],
 queryFn: () => getBotLogsApi(botId, logType),
 enabled: activeTab === 'logs',
 });

 // Config query
 const configQuery = useQuery({
 queryKey: ['bot-env-config', botId],
 queryFn: () => getBotEnvConfigApi(botId),
 enabled: activeTab === 'config',
 });

 // Mutations
 const startMutation = useMutation({
 mutationFn: () => startManagedBot(botId),
 onSuccess: () => queryClient.invalidateQueries({ queryKey: ['bot-processes', botId] }),
 });

 const stopMutation = useMutation({
 mutationFn: () => stopManagedBot(botId),
 onSuccess: () => queryClient.invalidateQueries({ queryKey: ['bot-processes', botId] }),
 });

 const restartMutation = useMutation({
 mutationFn: () => restartManagedBot(botId),
 onSuccess: () => queryClient.invalidateQueries({ queryKey: ['bot-processes', botId] }),
 });

 const configMutation = useMutation({
 mutationFn: () => updateBotEnvConfigApi(botId, configUpdates),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['bot-env-config', botId] });
 setConfigUpdates({});
 },
 });

 const migrationMutation = useMutation({
 mutationFn: () => runBotMigrationsApi(botId),
 onMutate: () => {
   setMigrationOutput(null);
   setMigrationStatus('idle');
 },
 onSuccess: (output) => {
   setMigrationOutput(output);
   setMigrationStatus('success');
 },
 onError: (error: any) => {
   const message = error?.response?.data?.error || error?.message || 'Migration failed';
   setMigrationOutput(message);
   setMigrationStatus('error');
 },
 });

 const deleteMutation = useMutation({
 mutationFn: () => fullDeleteBot(botId, deleteOptions),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['bots'] });
 onDeleted();
 },
 });

 const deactivateMutation = useMutation({
   mutationFn: () => deactivateManagedBot(botId),
   onSuccess: () => {
     queryClient.invalidateQueries({ queryKey: ['bots'] });
     queryClient.invalidateQueries({ queryKey: ['bot-processes', botId] });
     setShowDeactivateConfirm(false);
   },
 });

 const activateMutation = useMutation({
   mutationFn: () => activateManagedBot(botId),
   onSuccess: () => {
     queryClient.invalidateQueries({ queryKey: ['bots'] });
   },
 });

 const processes = processQuery.data;
 const isAnyLoading = startMutation.isPending || stopMutation.isPending || restartMutation.isPending || deactivateMutation.isPending || activateMutation.isPending;

 const tabs = [
 { id: 'processes' as const, label: 'Processes' },
 { id: 'logs' as const, label: 'Logs' },
 { id: 'config' as const, label: 'Config' },
 { id: 'stats' as const, label: 'Stats' },
 ];

 return (
 <div className="border-t border-[var(--color-border-default)] bg-[var(--color-surface-secondary)]">
 {/* Tabs */}
 <div className="flex overflow-x-auto scrollbar-hide border-b border-[var(--color-border-default)]">
 {tabs.map(tab => (
 <button
 key={tab.id}
 onClick={() => setActiveTab(tab.id)}
 className={`px-4 py-2.5 text-sm font-medium transition-colors ${
 activeTab === tab.id
 ? 'text-blue-500 border-b-2 border-blue-500 -mb-px'
 : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:text-slate-300'
 }`}
 >
 {tab.label}
 </button>
 ))}
 </div>

 <div className="p-4">
 {/* Processes Tab */}
 {activeTab === 'processes' && (
 <div className="space-y-4">
   {/* Deactivation banner */}
   {deactivated && (
     <div className="flex items-center justify-between p-3 bg-red-500/10 border border-red-500/30 rounded-lg">
       <div className="flex items-center gap-2">
         <svg className="w-5 h-5 text-red-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
           <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
         </svg>
         <span className="text-sm font-medium text-red-400">Bot is deactivated</span>
       </div>
       <button
         onClick={() => activateMutation.mutate()}
         disabled={isAnyLoading}
         className="px-3 py-1.5 bg-green-500 hover:bg-green-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
       >
         {activateMutation.isPending ? 'Activating...' : 'Activate'}
       </button>
     </div>
   )}
 {/* Lifecycle controls */}
 <div className="flex items-center gap-2">
 <button
 onClick={() => startMutation.mutate()}
 disabled={isAnyLoading || deactivated}
 title={deactivated ? 'Bot is deactivated. Activate it first.' : undefined}
 className="px-3 py-1.5 bg-green-500 hover:bg-green-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 >
 Start
 </button>
 <button
 onClick={() => stopMutation.mutate()}
 disabled={isAnyLoading}
 className="px-3 py-1.5 bg-yellow-500 hover:bg-yellow-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 >
 Stop
 </button>
 <button
 onClick={() => restartMutation.mutate()}
 disabled={isAnyLoading}
 className="px-3 py-1.5 bg-blue-500 hover:bg-blue-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 >
 Restart
 </button>
 <button
 onClick={() => setShowReplaceToken(true)}
 disabled={isAnyLoading}
 className="px-3 py-1.5 bg-purple-500/20 border border-purple-500/40 text-purple-200 hover:bg-purple-500/30 text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 title="Talk to @BotFather as a saved Telegram account, revoke this bot's token, and rotate it."
 >
 Replace Token
 </button>
 <button
 onClick={() => setShowApplyProfile(true)}
 disabled={isAnyLoading}
 className="px-3 py-1.5 bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 hover:bg-indigo-500/30 text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 title="Apply a saved bot profile (name, description, commands, picture)."
 >
 Apply Profile
 </button>
 </div>

 {/* Process info */}
 {processQuery.isLoading ? (
 <p className="text-sm text-[var(--color-text-secondary)]">Loading process info...</p>
 ) : processes ? (
 <div className="space-y-3">
 {/* Bot process */}
 {processes.bot ? (
 <div className="bg-[var(--color-surface-primary)] rounded-lg p-3 border border-[var(--color-border-default)]">
 <div className="flex items-center justify-between">
 <div className="flex items-center gap-2">
 <span className={`w-2 h-2 rounded-full ${processes.bot.status === 'online' ? 'bg-green-500' : 'bg-red-500'}`} />
 <span className="text-sm font-medium text-[var(--color-text-primary)]">{processes.bot.name}</span>
 <span className="text-xs text-[var(--color-text-secondary)]">PID {processes.bot.pid}</span>
 </div>
 <div className="flex flex-wrap items-center gap-2 sm:gap-4 text-xs text-[var(--color-text-secondary)]">
 <span>{formatBytes(processes.bot.memory)}</span>
 <span>{formatUptime(processes.bot.uptime)}</span>
 <span>{processes.bot.restarts} restarts</span>
 </div>
 </div>
 </div>
 ) : (
 <p className="text-sm text-[var(--color-text-secondary)]">Bot process not running</p>
 )}

 {/* Worker processes */}
 {processes.workers.length > 0 ? (
 processes.workers.map((w, i) => (
 <div key={i} className="bg-[var(--color-surface-primary)] rounded-lg p-3 border border-[var(--color-border-default)]">
 <div className="flex items-center justify-between">
 <div className="flex items-center gap-2">
 <span className={`w-2 h-2 rounded-full ${w.status === 'online' ? 'bg-green-500' : 'bg-red-500'}`} />
 <span className="text-sm font-medium text-[var(--color-text-primary)]">{w.name} #{i}</span>
 <span className="text-xs text-[var(--color-text-secondary)]">PID {w.pid}</span>
 </div>
 <div className="flex flex-wrap items-center gap-2 sm:gap-4 text-xs text-[var(--color-text-secondary)]">
 <span>{formatBytes(w.memory)}</span>
 <span>{formatUptime(w.uptime)}</span>
 </div>
 </div>
 </div>
 ))
 ) : (
 <p className="text-sm text-[var(--color-text-secondary)]">No worker processes running</p>
 )}
 </div>
 ) : (
 <p className="text-sm text-[var(--color-text-secondary)]">Could not retrieve process info</p>
 )}

 {/* Migrations */}
 <div className="pt-3 border-t border-[var(--color-border-default)]">
 <div className="flex items-center gap-2">
 <button
 onClick={() => migrationMutation.mutate()}
 disabled={migrationMutation.isPending}
 className="px-3 py-1.5 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-secondary)] text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 >
 {migrationMutation.isPending ? 'Running...' : 'Run Migrations'}
 </button>
 <button
 onClick={() => setShowDbMigration(true)}
 className="px-3 py-1.5 border border-orange-300 text-orange-400 hover:bg-orange-500/10 text-sm rounded-lg font-medium transition-colors"
 >
 Migrate Database Server
 </button>
 </div>
 {migrationStatus === 'success' && (
 <div className="mt-2 flex items-center gap-2 text-sm text-green-400 font-medium">
   <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
   Migrations completed successfully
 </div>
 )}
 {migrationStatus === 'error' && (
 <div className="mt-2 flex items-center gap-2 text-sm text-red-400 font-medium">
   <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
   Migration failed
 </div>
 )}
 {migrationOutput && (
 <pre className={`mt-2 text-xs font-mono p-3 rounded-lg overflow-auto max-h-40 whitespace-pre-wrap ${
   migrationStatus === 'error'
     ? 'bg-red-950 text-red-200 border border-red-500/30'
     : 'bg-gray-900 text-gray-100'
 }`}>
 {migrationOutput}
 </pre>
 )}
 </div>

 {/* Danger zone */}
 <div className="pt-3 border-t border-red-200 border-red-500/20">
     {/* Deactivate */}
     {!deactivated && !showDeleteConfirm && (
       showDeactivateConfirm ? (
         <div className="flex items-center gap-2 mb-3">
           <span className="text-sm text-yellow-400">This will stop the bot and prevent it from starting.</span>
           <button
             onClick={() => deactivateMutation.mutate()}
             disabled={deactivateMutation.isPending}
             className="px-3 py-1.5 bg-yellow-500 hover:bg-yellow-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
           >
             {deactivateMutation.isPending ? 'Deactivating...' : 'Confirm'}
           </button>
           <button
             onClick={() => setShowDeactivateConfirm(false)}
             className="px-3 py-1.5 text-[var(--color-text-secondary)] text-sm"
           >
             Cancel
           </button>
         </div>
       ) : (
         <button
           onClick={() => setShowDeactivateConfirm(true)}
           className="px-3 py-1.5 text-yellow-500 hover:text-yellow-600 border border-yellow-300 hover:bg-yellow-500/10 text-sm rounded-lg font-medium transition-colors mb-3"
         >
           Deactivate Bot
         </button>
       )
     )}
 {showDeleteConfirm ? (
 <div className="space-y-3">
 <p className="text-sm text-red-400 font-medium">
 This action is irreversible. Type "DELETE" to confirm.
 </p>
 <div className="flex items-center gap-2">
 <label className="flex items-center gap-1 text-sm text-[var(--color-text-secondary)]">
 <input type="checkbox" checked={deleteOptions.dropDatabase} onChange={(e) => setDeleteOptions(prev => ({ ...prev, dropDatabase: e.target.checked }))} />
 Drop database
 </label>
 <label className="flex items-center gap-1 text-sm text-[var(--color-text-secondary)]">
 <input type="checkbox" checked={deleteOptions.removeFiles} onChange={(e) => setDeleteOptions(prev => ({ ...prev, removeFiles: e.target.checked }))} />
 Remove files
 </label>
 </div>
 <div className="flex items-center gap-2">
 <input
 type="text"
 value={deleteConfirmText}
 onChange={(e) => setDeleteConfirmText(e.target.value)}
 placeholder="Type DELETE"
 className="px-3 py-1.5 rounded-lg border border-red-300 bg-[var(--color-surface-primary)] text-[var(--color-text-primary)] text-sm"
 />
 <button
 onClick={() => deleteMutation.mutate()}
 disabled={deleteConfirmText !== 'DELETE' || deleteMutation.isPending}
 className="px-3 py-1.5 bg-red-500 hover:bg-red-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 >
 {deleteMutation.isPending ? 'Deleting...' : 'Confirm Delete'}
 </button>
 <button
 onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(''); }}
 className="px-3 py-1.5 text-[var(--color-text-secondary)] text-sm"
 >
 Cancel
 </button>
 </div>
 </div>
 ) : (
 <button
 onClick={() => setShowDeleteConfirm(true)}
 className="px-3 py-1.5 text-red-500 hover:text-red-600 border border-red-300 hover:bg-red-500/10 text-sm rounded-lg font-medium transition-colors"
 >
 Delete Bot
 </button>
 )}
 </div>
 </div>
 )}

 {/* Logs Tab */}
 {activeTab === 'logs' && (
 <div className="space-y-3">
 <div className="flex gap-1">
 {(['bot-out', 'bot-error', 'worker-out', 'worker-error'] as LogType[]).map(type => (
 <button
 key={type}
 onClick={() => setLogType(type)}
 className={`px-3 py-1 text-xs rounded-lg transition-colors ${
 logType === type
 ? 'bg-blue-500 text-white'
 : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 {type}
 </button>
 ))}
 </div>
 <LogViewer
 logs={logsQuery.data || ''}
 isLoading={logsQuery.isLoading}
 onRefresh={() => queryClient.invalidateQueries({ queryKey: ['bot-logs', botId, logType] })}
 />
 </div>
 )}

 {/* Config Tab */}
 {activeTab === 'config' && (
 <div className="space-y-3">
 {configQuery.isLoading ? (
 <p className="text-sm text-[var(--color-text-secondary)]">Loading configuration...</p>
 ) : configQuery.data ? (
 <>
 <div className="space-y-1 max-h-80 overflow-y-auto">
 {Object.entries(configQuery.data).map(([key, value]) => (
 <div key={key} className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-sm">
 <span className="text-[var(--color-text-secondary)] font-mono min-w-0 sm:min-w-48 text-xs shrink-0">{key}</span>
 {value === '***' ? (
 <span className="text-[var(--color-text-tertiary)] italic text-xs">***hidden***</span>
 ) : (
 <input
 type="text"
 defaultValue={value}
 onChange={(e) => setConfigUpdates(prev => ({ ...prev, [key]: e.target.value }))}
 className="flex-1 px-2 py-1 rounded border border-white/[0.06] bg-white/[0.04] text-[var(--color-text-primary)] text-xs font-mono"
 />
 )}
 </div>
 ))}
 </div>
 {Object.keys(configUpdates).length > 0 && (
 <div className="flex items-center gap-2 pt-2 border-t border-[var(--color-border-default)]">
 <button
 onClick={() => configMutation.mutate()}
 disabled={configMutation.isPending}
 className="px-3 py-1.5 bg-blue-500 hover:bg-blue-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 >
 {configMutation.isPending ? 'Saving...' : `Save ${Object.keys(configUpdates).length} Change(s)`}
 </button>
 <button
 onClick={() => setConfigUpdates({})}
 className="px-3 py-1.5 text-[var(--color-text-secondary)] text-sm"
 >
 Reset
 </button>
 <span className="text-xs text-yellow-400">
 Restart bot to apply changes
 </span>
 </div>
 )}
 </>
 ) : (
 <p className="text-sm text-[var(--color-text-secondary)]">Could not load configuration</p>
 )}
 </div>
 )}

 {/* Stats Tab */}
 {activeTab === 'stats' && (
 <BotStatsPanel botId={botId} botStatus={botStatus} />
 )}
 </div>

 {/* Database Migration Modal */}
 {showDbMigration && (
 <DatabaseMigrationModal
 botId={botId}
 onClose={() => {
 setShowDbMigration(false);
 queryClient.invalidateQueries({ queryKey: ['bot-processes', botId] });
 }}
 />
 )}

 {/* Replace Token Modal */}
 {showReplaceToken && (
 <ReplaceTokenModal
 botId={botId}
 onClose={() => setShowReplaceToken(false)}
 onReplaced={() => {
 setShowReplaceToken(false);
 queryClient.invalidateQueries({ queryKey: ['bot-processes', botId] });
 queryClient.invalidateQueries({ queryKey: ['bots'] });
 }}
 />
 )}

 {/* Apply Profile Modal */}
 {showApplyProfile && (
 <ApplyProfileModal botId={botId} onClose={() => setShowApplyProfile(false)} />
 )}
 </div>
 );
}
