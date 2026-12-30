// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Database Migration Modal
 * Allows migrating a bot's database to a new PostgreSQL server
 * Supports both "Local Server" (quick) and "Custom Server" modes
 */

import { useState, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
 testDbConnection,
 startDbMigration,
 startLocalDbMigration,
 getDbMigrationJob,
 getLocalDbInfo,
} from '../api/botClient';
import type { DbMigrationConfig } from '../api/botClient';

interface DatabaseMigrationModalProps {
 botId: string;
 onClose: () => void;
}

const STEP_NAMES = [
 'Validating new database connection',
 'Stopping bot processes',
 'Dumping current database',
 'Creating new database',
 'Restoring data to new database',
 'Updating bot configuration',
 'Starting bot processes',
];

type ModalView = 'form' | 'confirm' | 'progress';
type MigrationMode = 'local' | 'custom';

export default function DatabaseMigrationModal({ botId, onClose }: DatabaseMigrationModalProps) {
 const queryClient = useQueryClient();
 const [view, setView] = useState<ModalView>('form');
 const [mode, setMode] = useState<MigrationMode>('local');
 const [jobId, setJobId] = useState<string | null>(null);

 // Form state
 const [newSuperuserUrl, setNewSuperuserUrl] = useState('');
 const [newDbName, setNewDbName] = useState('');
 const [newDbUser, setNewDbUser] = useState('');
 const [newDbPassword, setNewDbPassword] = useState('');
 const [createNewDatabase, setCreateNewDatabase] = useState(true);
 const [formError, setFormError] = useState<string | null>(null);

 // Check if local DB server is available
 const localDbQuery = useQuery({
 queryKey: ['local-db-info', botId],
 queryFn: () => getLocalDbInfo(botId),
 retry: false,
 });

 // If local DB not available, default to custom mode
 useEffect(() => {
 if (localDbQuery.isError || (localDbQuery.data && !localDbQuery.data.available)) {
 setMode('custom');
 }
 }, [localDbQuery.isError, localDbQuery.data]);

 // Connection test (custom mode only)
 const testMutation = useMutation({
 mutationFn: () => testDbConnection(botId, newSuperuserUrl),
 });

 // Start migration (custom server)
 const migrateMutation = useMutation({
 mutationFn: (config: DbMigrationConfig) => startDbMigration(botId, config),
 onSuccess: (data) => {
 setJobId(data.jobId);
 setView('progress');
 },
 onError: (error: any) => {
 const status = error.response?.status ? ` (HTTP ${error.response.status})` : '';
 setFormError(error.response?.data?.error || error.message || `Failed to start migration${status}`);
 },
 });

 // Start local migration
 const localMigrateMutation = useMutation({
 mutationFn: (config: { newDbName?: string; newDbUser?: string; newDbPassword: string }) =>
 startLocalDbMigration(botId, config),
 onSuccess: (data) => {
 setJobId(data.jobId);
 setView('progress');
 },
 onError: (error: any) => {
 const status = error.response?.status ? ` (HTTP ${error.response.status})` : '';
 setFormError(error.response?.data?.error || error.message || `Failed to start migration${status}`);
 },
 });

 // Poll job status when migrating
 const { data: job } = useQuery({
 queryKey: ['db-migration-job', botId, jobId],
 queryFn: () => getDbMigrationJob(botId, jobId!),
 enabled: !!jobId && view === 'progress',
 refetchInterval: (query) => {
 const status = query.state.data?.status;
 if (status === 'completed' || status === 'failed') return false;
 return 1500;
 },
 });

 // Invalidate bot queries on completion
 useEffect(() => {
 if (job?.status === 'completed') {
 queryClient.invalidateQueries({ queryKey: ['bots'] });
 queryClient.invalidateQueries({ queryKey: ['bot-processes', botId] });
 }
 }, [job?.status, botId, queryClient]);

 const handleTestConnection = () => {
 if (!newSuperuserUrl) {
 setFormError('Connection URL is required');
 return;
 }
 setFormError(null);
 testMutation.mutate();
 };

 const handleProceedToConfirm = () => {
 if (mode === 'custom') {
 if (!newSuperuserUrl) {
 setFormError('Connection URL is required');
 return;
 }
 if (!testMutation.data?.success) {
 setFormError('Please test the connection first');
 return;
 }
 }
 if (!newDbPassword) {
 setFormError('Database password is required');
 return;
 }
 setFormError(null);
 setView('confirm');
 };

 const handleStartMigration = () => {
 if (mode === 'local') {
 localMigrateMutation.mutate({
 newDbName: newDbName || undefined,
 newDbUser: newDbUser || undefined,
 newDbPassword,
 });
 } else {
 migrateMutation.mutate({
 newSuperuserUrl,
 newDbName: newDbName || undefined,
 newDbUser: newDbUser || undefined,
 newDbPassword,
 createNewDatabase,
 });
 }
 };

 const isPending = migrateMutation.isPending || localMigrateMutation.isPending;
 const isComplete = job?.status === 'completed';
 const isFailed = job?.status === 'failed';
 const currentStepNumber = job?.currentStepNumber || 0;
 const localDbAvailable = localDbQuery.data?.available && !localDbQuery.isError;

 return (
 <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={(e) => { if (e.target === e.currentTarget && (view === 'form' || isComplete || isFailed)) onClose(); }}>
 <div className="bg-[var(--color-surface-primary)] rounded-xl shadow-2xl w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto">
 {/* Header */}
 <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--color-border-default)]">
 <h2 className="text-lg font-semibold text-[var(--color-text-primary)]">
 {view === 'progress' ? 'Database Migration' : 'Migrate Database Server'}
 </h2>
 {(view === 'form' || isComplete || isFailed) && (
 <button onClick={onClose} className="text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)]">
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 )}
 </div>

 <div className="px-6 py-5 space-y-5">
 {/* Form View */}
 {view === 'form' && (
 <>
 <div className="p-3 rounded-lg bg-yellow-500/10 border border-yellow-200">
 <p className="text-sm text-yellow-400">
 This will stop the bot, transfer all data to the new database server, update the configuration, and restart the bot. The bot will be offline during the migration.
 </p>
 </div>

 {/* Mode selector */}
 <div className="flex gap-2">
 <button
 onClick={() => { setMode('local'); setFormError(null); }}
 disabled={!localDbAvailable}
 className={`flex-1 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors border ${
 mode === 'local'
 ? 'bg-blue-500/10 border-blue-300 text-blue-400'
 : 'bg-[var(--color-surface-primary)] border-[var(--color-border-default)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-secondary)]'
 } disabled:opacity-40 disabled:cursor-not-allowed`}
 >
 <div className="font-medium">Local Server</div>
 <div className="text-xs mt-0.5 opacity-75">
 {localDbAvailable
 ? `${localDbQuery.data?.host}:${localDbQuery.data?.port}`
 : 'Not configured'}
 </div>
 </button>
 <button
 onClick={() => { setMode('custom'); setFormError(null); }}
 className={`flex-1 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors border ${
 mode === 'custom'
 ? 'bg-blue-500/10 border-blue-300 text-blue-400'
 : 'bg-[var(--color-surface-primary)] border-[var(--color-border-default)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-secondary)]'
 }`}
 >
 <div className="font-medium">Custom Server</div>
 <div className="text-xs mt-0.5 opacity-75">Enter connection URL</div>
 </button>
 </div>

 {/* Custom Server URL (only in custom mode) */}
 {mode === 'custom' && (
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Server Connection URL <span className="text-red-500">*</span>
 </label>
 <p className="text-xs text-[var(--color-text-secondary)] mb-2">
 Superuser/admin PostgreSQL URL for creating databases on the target server
 </p>
 <div className="flex gap-2">
 <input
 type="password"
 value={newSuperuserUrl}
 onChange={(e) => { setNewSuperuserUrl(e.target.value); testMutation.reset(); }}
 placeholder="postgresql://postgres:password@host:5432/postgres"
 className="flex-1 px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] text-sm font-mono"
 />
 <button
 onClick={handleTestConnection}
 disabled={testMutation.isPending || !newSuperuserUrl}
 className="px-3 py-2 bg-[var(--color-surface-tertiary)] hover:bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)] text-sm rounded-lg font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
 >
 {testMutation.isPending ? 'Testing...' : 'Test'}
 </button>
 </div>
 {testMutation.data && (
 <p className={`text-xs mt-1 ${testMutation.data.success ? 'text-green-400' : 'text-red-400'}`}>
 {testMutation.data.success
 ? `Connected successfully (${testMutation.data.version?.split(' ').slice(0, 2).join(' ')})`
 : `Connection failed: ${testMutation.data.error}`}
 </p>
 )}
 </div>
 )}

 {/* Create new database toggle (custom mode only) */}
 {mode === 'custom' && (
 <label className="flex items-center gap-2 cursor-pointer">
 <input
 type="checkbox"
 checked={createNewDatabase}
 onChange={(e) => setCreateNewDatabase(e.target.checked)}
 className="rounded border-[var(--color-border-strong)]"
 />
 <span className="text-sm text-[var(--color-text-primary)]">Create new database on target server</span>
 </label>
 )}

 {/* Database name */}
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Database Name <span className="text-xs text-[var(--color-text-tertiary)]">(leave empty to keep current)</span>
 </label>
 <input
 type="text"
 value={newDbName}
 onChange={(e) => setNewDbName(e.target.value)}
 placeholder="Same as current"
 className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] text-sm font-mono"
 />
 </div>

 {/* Database user */}
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Database User <span className="text-xs text-[var(--color-text-tertiary)]">(leave empty to keep current)</span>
 </label>
 <input
 type="text"
 value={newDbUser}
 onChange={(e) => setNewDbUser(e.target.value)}
 placeholder="Same as current"
 className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] text-sm font-mono"
 />
 </div>

 {/* Database password */}
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Database Password <span className="text-red-500">*</span>
 </label>
 <input
 type="password"
 value={newDbPassword}
 onChange={(e) => setNewDbPassword(e.target.value)}
 placeholder="Password for the bot's database user"
 className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] text-sm font-mono"
 />
 </div>

 {/* Error */}
 {formError && (
 <p className="text-sm text-red-400">{formError}</p>
 )}

 {/* Actions */}
 <div className="flex justify-end gap-3 pt-2">
 <button
 onClick={onClose}
 className="px-4 py-2 text-[var(--color-text-secondary)] text-sm font-medium hover:text-[var(--color-text-primary)]"
 >
 Cancel
 </button>
 <button
 onClick={handleProceedToConfirm}
 disabled={
 !newDbPassword ||
 (mode === 'custom' && !testMutation.data?.success)
 }
 className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 >
 Continue
 </button>
 </div>
 </>
 )}

 {/* Confirmation View */}
 {view === 'confirm' && (
 <>
 <div className="p-4 rounded-lg bg-red-500/10 border border-red-200 border-red-500/20">
 <p className="text-sm font-medium text-red-400 mb-2">
 Are you sure you want to proceed?
 </p>
 <ul className="text-sm text-red-400 space-y-1 list-disc pl-4">
 <li>The bot will be stopped during migration</li>
 <li>All data will be transferred to the new server</li>
 <li>The bot's DATABASE_URL will be updated</li>
 <li>If migration fails, the bot will be restarted with the old configuration</li>
 </ul>
 </div>

 <div className="space-y-2 text-sm">
 <div className="flex justify-between">
 <span className="text-[var(--color-text-secondary)]">Target server:</span>
 <span className="text-[var(--color-text-primary)] font-mono text-xs">
 {mode === 'local'
 ? `${localDbQuery.data?.host}:${localDbQuery.data?.port} (local)`
 : (() => { try { const u = new URL(newSuperuserUrl); return `${u.hostname}:${u.port || '5432'}`; } catch { return 'Unknown'; } })()}
 </span>
 </div>
 {newDbName && (
 <div className="flex justify-between">
 <span className="text-[var(--color-text-secondary)]">New database name:</span>
 <span className="text-[var(--color-text-primary)] font-mono text-xs">{newDbName}</span>
 </div>
 )}
 {newDbUser && (
 <div className="flex justify-between">
 <span className="text-[var(--color-text-secondary)]">New database user:</span>
 <span className="text-[var(--color-text-primary)] font-mono text-xs">{newDbUser}</span>
 </div>
 )}
 <div className="flex justify-between">
 <span className="text-[var(--color-text-secondary)]">Create new database:</span>
 <span className="text-[var(--color-text-primary)]">
 {mode === 'local' ? 'Yes' : createNewDatabase ? 'Yes' : 'No (restore into existing)'}
 </span>
 </div>
 </div>

 {formError && (
 <p className="text-sm text-red-400">{formError}</p>
 )}

 <div className="flex justify-end gap-3 pt-2">
 <button
 onClick={() => setView('form')}
 className="px-4 py-2 text-[var(--color-text-secondary)] text-sm font-medium hover:text-[var(--color-text-primary)]"
 >
 Back
 </button>
 <button
 onClick={handleStartMigration}
 disabled={isPending}
 className="px-4 py-2 bg-red-500 hover:bg-red-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
 >
 {isPending ? 'Starting...' : 'Start Migration'}
 </button>
 </div>
 </>
 )}

 {/* Progress View */}
 {view === 'progress' && (
 <>
 <div>
 <h3 className="text-base font-semibold text-[var(--color-text-primary)] mb-1">
 {isComplete ? 'Migration Complete' : isFailed ? 'Migration Failed' : 'Migrating...'}
 </h3>
 {!isComplete && !isFailed && (
 <p className="text-sm text-[var(--color-text-secondary)]">
 Step {currentStepNumber} of {STEP_NAMES.length}: {job?.currentStep || 'Preparing...'}
 </p>
 )}
 </div>

 {/* Progress bar */}
 <div className="w-full bg-[var(--color-surface-tertiary)] rounded-full h-2.5">
 <div
 className={`h-2.5 rounded-full transition-all duration-500 ${
 isFailed ? 'bg-red-500' : isComplete ? 'bg-green-500' : 'bg-blue-500'
 }`}
 style={{ width: `${isComplete ? 100 : (currentStepNumber / STEP_NAMES.length) * 100}%` }}
 />
 </div>

 {/* Step list */}
 <div className="space-y-2">
 {STEP_NAMES.map((name, index) => {
 const stepNum = index + 1;
 const isCurrentStep = stepNum === currentStepNumber && !isComplete && !isFailed;
 const isCompletedStep = stepNum < currentStepNumber || isComplete;
 const isFailedStep = stepNum === currentStepNumber && isFailed;

 return (
 <div key={stepNum} className="flex items-center gap-3">
 <div className="w-6 h-6 flex items-center justify-center flex-shrink-0">
 {isCompletedStep ? (
 <svg className="w-5 h-5 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 ) : isFailedStep ? (
 <svg className="w-5 h-5 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
 </svg>
 ) : isCurrentStep ? (
 <div className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
 ) : (
 <div className="w-4 h-4 rounded-full border-2 border-[var(--color-border-strong)]" />
 )}
 </div>
 <span
 className={`text-sm ${
 isCurrentStep
 ? 'text-blue-500 font-medium'
 : isCompletedStep
 ? 'text-[var(--color-text-secondary)]'
 : isFailedStep
 ? 'text-red-500 font-medium'
 : 'text-[var(--color-text-tertiary)]'
 }`}
 >
 {name}
 </span>
 </div>
 );
 })}
 </div>

 {/* Error message */}
 {isFailed && job?.errorMessage && (
 <div className="p-4 rounded-lg bg-red-500/10 text-red-400">
 <p className="font-medium mb-1">Error</p>
 <p className="text-sm">{job.errorMessage}</p>
 <p className="text-xs mt-2 text-red-500 text-red-400/70">
 The bot has been restarted with the previous database configuration.
 </p>
 </div>
 )}

 {/* Success message */}
 {isComplete && (
 <div className="p-4 rounded-lg bg-green-500/10 text-green-400">
 <p className="font-medium">Database migrated successfully!</p>
 <p className="text-sm mt-1">The bot is now running with the new database server.</p>
 </div>
 )}

 {/* Close button when done */}
 {(isComplete || isFailed) && (
 <div className="flex justify-end pt-2">
 <button
 onClick={onClose}
 className="px-4 py-2 bg-[var(--color-surface-tertiary)] hover:bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)] text-sm rounded-lg font-medium transition-colors"
 >
 Close
 </button>
 </div>
 )}
 </>
 )}
 </div>
 </div>
 </div>
 );
}
