import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getSessions, revokeSession, revokeAllOtherSessions, type SessionInfo } from '../api/client';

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
  const navigate = useNavigate();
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
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 py-12 px-4">
      <div className="max-w-2xl mx-auto">
        <button
          onClick={() => navigate(-1)}
          className="mb-6 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white flex items-center gap-2"
        >
          <span>&larr;</span> Back
        </button>

        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6">
          <div className="flex items-center justify-between mb-6">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
              Active Sessions
            </h1>
            {otherSessions.length > 0 && (
              <button
                onClick={handleRevokeAll}
                disabled={actionInProgress === 'all'}
                className="px-4 py-2 text-sm bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors disabled:opacity-50"
              >
                {actionInProgress === 'all' ? 'Logging out...' : 'Log out all other devices'}
              </button>
            )}
          </div>

          {error && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg text-red-600 dark:text-red-400 text-sm">
              {error}
            </div>
          )}

          <p className="text-gray-600 dark:text-gray-400 mb-6">
            These devices are currently logged in to your account. You can revoke access to any session you don't recognize.
          </p>

          <div className="space-y-4">
            {/* Current Session */}
            {currentSession && (
              <div className="p-4 border-2 border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/20 rounded-lg">
                <div className="flex items-start justify-between">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center flex-shrink-0">
                      <svg className="w-5 h-5 text-green-600 dark:text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                      </svg>
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-gray-900 dark:text-white">
                          {currentSession.deviceName || 'Unknown device'}
                        </p>
                        <span className="px-2 py-0.5 text-xs bg-green-200 dark:bg-green-800 text-green-800 dark:text-green-200 rounded">
                          Current
                        </span>
                      </div>
                      <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                        {currentSession.ipAddress || 'Unknown IP'}
                      </p>
                      <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                        Last active: {formatRelativeTime(currentSession.lastActiveAt)}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Other Sessions */}
            {otherSessions.length === 0 ? (
              <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                No other active sessions
              </div>
            ) : (
              otherSessions.map(session => (
                <div key={session.id} className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg">
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 bg-gray-100 dark:bg-gray-700 rounded-full flex items-center justify-center flex-shrink-0">
                        <svg className="w-5 h-5 text-gray-600 dark:text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                        </svg>
                      </div>
                      <div>
                        <p className="font-medium text-gray-900 dark:text-white">
                          {session.deviceName || 'Unknown device'}
                        </p>
                        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                          {session.ipAddress || 'Unknown IP'}
                        </p>
                        <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                          Last active: {formatRelativeTime(session.lastActiveAt)}
                        </p>
                        <p className="text-xs text-gray-400 dark:text-gray-500">
                          Signed in: {formatDate(session.createdAt)}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => handleRevoke(session.id)}
                      disabled={actionInProgress === session.id}
                      className="px-3 py-1 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-colors disabled:opacity-50"
                    >
                      {actionInProgress === session.id ? 'Revoking...' : 'Revoke'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Security Tips */}
          <div className="mt-8 p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg">
            <h3 className="font-medium text-blue-800 dark:text-blue-200 mb-2">
              Security Tips
            </h3>
            <ul className="text-sm text-blue-700 dark:text-blue-300 space-y-1">
              <li>Review your active sessions regularly</li>
              <li>Revoke any sessions you don't recognize</li>
              <li>Enable two-factor authentication for added security</li>
              <li>Use a unique, strong password for your Telegram account</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

export default SessionsPage;
