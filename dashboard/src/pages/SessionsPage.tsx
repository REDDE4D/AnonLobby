// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useEffect } from 'react';
import { getSessions, revokeSession, revokeAllOtherSessions, type SessionInfo } from '../api/client';
import { PageHeader } from '../components/ui';

function formatDate(timestamp: number): string {
 return new Date(timestamp * 1000).toLocaleString();
}

function formatRelativeTime(timestamp: number): string {
 const now = Math.floor(Date.now() / 1000);
 const diff = now - timestamp;

 if (diff < 60) return 'Just now';
 if (diff < 3600) return `${Math.floor(diff / 60)} minutes ago`;
 if (diff < 86400) return `${Math.floor(diff / 3600)} hours ago`;
 return `${Math.floor(diff / 86400)} days ago`;
}

export function SessionsPage() {
 const [sessions, setSessions] = useState<SessionInfo[]>([]);
 const [isLoading, setIsLoading] = useState(true);
 const [error, setError] = useState('');
 const [actionInProgress, setActionInProgress] = useState<string | null>(null);

 useEffect(() => {
 loadSessions();
 }, []);

 const loadSessions = async () => {
 try {
 setIsLoading(true);
 setError('');
 const data = await getSessions();
 setSessions(data.sessions);
 } catch (err: any) {
 setError(err.message || 'Failed to load sessions');
 } finally {
 setIsLoading(false);
 }
 };

 const handleRevoke = async (sessionId: string) => {
 if (!confirm('Are you sure you want to revoke this session? The device will be logged out.')) {
 return;
 }

 try {
 setActionInProgress(sessionId);
 await revokeSession(sessionId);
 setSessions(sessions.filter(s => s.id !== sessionId));
 } catch (err: any) {
 setError(err.message || 'Failed to revoke session');
 } finally {
 setActionInProgress(null);
 }
 };

 const handleRevokeAll = async () => {
 if (!confirm('Are you sure you want to log out all other devices?')) {
 return;
 }

 try {
 setActionInProgress('all');
 const result = await revokeAllOtherSessions();
 setSessions(sessions.filter(s => s.isCurrent));
 if (result.revokedCount > 0) {
 setError(''); // Clear any existing error
 }
 } catch (err: any) {
 setError(err.message || 'Failed to revoke sessions');
 } finally {
 setActionInProgress(null);
 }
 };

 const currentSession = sessions.find(s => s.isCurrent);
 const otherSessions = sessions.filter(s => !s.isCurrent);

 if (isLoading) {
 return (
 <div className="flex items-center justify-center py-24">
 <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
 </div>
 );
 }

 return (
 <div className="space-y-6">
 <PageHeader
 title="Active Sessions"
 description="Manage your active dashboard sessions"
 accentColor="var(--color-section-security)"
 actions={
 otherSessions.length > 0 ? (
 <button
 onClick={handleRevokeAll}
 disabled={actionInProgress === 'all'}
 className="px-4 py-2 text-sm bg-red-500/10 text-red-400 rounded-lg hover:bg-red-500/20 transition-colors disabled:opacity-50"
 >
 {actionInProgress === 'all' ? 'Logging out...' : 'Log out all other devices'}
 </button>
 ) : undefined
 }
 />

 <div className="glass-panel rounded-lg shadow-[var(--shadow-lg)] p-6">

 {error && (
 <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
 {error}
 </div>
 )}

 <p className="text-[var(--color-text-secondary)] mb-6">
 These devices are currently logged in to your account. You can revoke access to any session you don't recognize.
 </p>

 <div className="space-y-4">
 {/* Current Session */}
 {currentSession && (
 <div className="p-4 border-2 border-green-500/30 bg-green-500/10 rounded-lg">
 <div className="flex items-start justify-between">
 <div className="flex items-start gap-3">
 <div className="w-10 h-10 bg-green-500/10 rounded-full flex items-center justify-center flex-shrink-0">
 <svg className="w-5 h-5 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
 </svg>
 </div>
 <div>
 <div className="flex items-center gap-2">
 <p className="font-medium text-[var(--color-text-primary)]">
 {currentSession.deviceName || 'Unknown device'}
 </p>
 <span className="px-2 py-0.5 text-xs bg-green-500/20 text-green-300 rounded">
 Current
 </span>
 </div>
 <p className="text-sm text-[var(--color-text-secondary)] mt-1">
 {currentSession.ipAddress || 'Unknown IP'}
 </p>
 <p className="text-xs text-[var(--color-text-tertiary)] mt-1">
 Last active: {formatRelativeTime(currentSession.lastActiveAt)}
 </p>
 </div>
 </div>
 </div>
 </div>
 )}

 {/* Other Sessions */}
 {otherSessions.length === 0 ? (
 <div className="text-center py-8 text-[var(--color-text-secondary)]">
 No other active sessions
 </div>
 ) : (
 otherSessions.map(session => (
 <div key={session.id} className="p-4 border border-white/[0.06] rounded-lg">
 <div className="flex items-start justify-between">
 <div className="flex items-start gap-3">
 <div className="w-10 h-10 bg-[var(--color-surface-tertiary)] rounded-full flex items-center justify-center flex-shrink-0">
 <svg className="w-5 h-5 text-[var(--color-text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
 </svg>
 </div>
 <div>
 <p className="font-medium text-[var(--color-text-primary)]">
 {session.deviceName || 'Unknown device'}
 </p>
 <p className="text-sm text-[var(--color-text-secondary)] mt-1">
 {session.ipAddress || 'Unknown IP'}
 </p>
 <p className="text-xs text-[var(--color-text-tertiary)] mt-1">
 Last active: {formatRelativeTime(session.lastActiveAt)}
 </p>
 <p className="text-xs text-[var(--color-text-tertiary)]">
 Signed in: {formatDate(session.createdAt)}
 </p>
 </div>
 </div>
 <button
 onClick={() => handleRevoke(session.id)}
 disabled={actionInProgress === session.id}
 className="px-3 py-1 text-sm text-red-400 hover:bg-red-500/10 rounded transition-colors disabled:opacity-50"
 >
 {actionInProgress === session.id ? 'Revoking...' : 'Revoke'}
 </button>
 </div>
 </div>
 ))
 )}
 </div>

 {/* Security Tips */}
 <div className="mt-8 p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
 <h3 className="font-medium text-blue-300 mb-2">
 Security Tips
 </h3>
 <ul className="text-sm text-blue-300 space-y-1">
 <li>Review your active sessions regularly</li>
 <li>Revoke any sessions you don't recognize</li>
 <li>Enable two-factor authentication for added security</li>
 <li>Use a unique, strong password for your Telegram account</li>
 </ul>
 </div>
 </div>
 </div>
 );
}

export default SessionsPage;
