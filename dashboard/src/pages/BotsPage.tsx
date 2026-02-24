import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useBot } from '../context/BotContext';
import {
  getBots,
  createBot,
  updateBot,
  deleteBot,
  testBotConnection,
  testNewBotConnection,
  generateInviteKey,
} from '../api/botClient';
import type { Bot, InviteKeyResponse } from '../api/botClient';
import BotStatsPanel from '../components/BotStatsPanel';
import BotDetailPanel from '../components/BotDetailPanel';
import { CreateBotModal } from '../components/createBot';
import ConvertModal from '../components/import/ConvertModal';
import ScanModal from '../components/import/ScanModal';

const statusColors: Record<string, string> = {
  connected: 'bg-green-500',
  disconnected: 'bg-gray-400',
  error: 'bg-red-500',
  unknown: 'bg-yellow-500',
};

const statusTextColors: Record<string, string> = {
  connected: 'text-green-600 dark:text-green-400',
  disconnected: 'text-gray-600 dark:text-gray-400',
  error: 'text-red-600 dark:text-red-400',
  unknown: 'text-yellow-600 dark:text-yellow-400',
};

const statusLabels: Record<string, string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  error: 'Error',
  unknown: 'Unknown',
};

export default function BotsPage() {
  const { refreshBots } = useBot();
  const queryClient = useQueryClient();
  const [showAddForm, setShowAddForm] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showCreateBotModal, setShowCreateBotModal] = useState(false);
  const [inviteKey, setInviteKey] = useState<InviteKeyResponse | null>(null);
  const [formData, setFormData] = useState({ name: '', apiUrl: '', apiKey: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ success: boolean; error?: string } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [expandedBotId, setExpandedBotId] = useState<string | null>(null);
  const [editingBot, setEditingBot] = useState<Bot | null>(null);
  const [editFormData, setEditFormData] = useState({ name: '', apiUrl: '', apiKey: '' });
  const [editFormError, setEditFormError] = useState<string | null>(null);
  const [editTestResult, setEditTestResult] = useState<{ success: boolean; error?: string } | null>(null);
  const [convertingBot, setConvertingBot] = useState<Bot | null>(null);
  const [showScanModal, setShowScanModal] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: ['bots'],
    queryFn: getBots,
  });

  const createMutation = useMutation({
    mutationFn: createBot,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bots'] });
      refreshBots();
      setShowAddForm(false);
      setFormData({ name: '', apiUrl: '', apiKey: '' });
      setFormError(null);
      setTestResult(null);
    },
    onError: (error: any) => {
      setFormError(error.response?.data?.error || error.response?.data?.details || 'Failed to add bot');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteBot,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bots'] });
      refreshBots();
      setDeleteConfirm(null);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: { name?: string; apiUrl?: string; apiKey?: string } }) =>
      updateBot(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bots'] });
      refreshBots();
      setEditingBot(null);
      setEditFormData({ name: '', apiUrl: '', apiKey: '' });
      setEditFormError(null);
      setEditTestResult(null);
    },
    onError: (error: any) => {
      setEditFormError(error.response?.data?.error || error.response?.data?.details || 'Failed to update bot');
    },
  });

  const testMutation = useMutation({
    mutationFn: (id: string) => testBotConnection(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bots'] });
      refreshBots();
    },
  });

  const testNewMutation = useMutation({
    mutationFn: () => testNewBotConnection(formData.apiUrl, formData.apiKey),
    onSuccess: (result) => {
      setTestResult(result);
      if (result.success && result.info?.lobbyName && !formData.name) {
        setFormData(prev => ({ ...prev, name: result.info!.lobbyName! }));
      }
    },
    onError: (error: any) => {
      setTestResult({ success: false, error: error.response?.data?.error || 'Connection test failed' });
    },
  });

  const inviteKeyMutation = useMutation({
    mutationFn: generateInviteKey,
    onSuccess: (key) => {
      setInviteKey(key);
      setShowInviteModal(true);
      setCopied(false);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    createMutation.mutate(formData);
  };

  const handleTestConnection = () => {
    if (!formData.apiUrl || !formData.apiKey) {
      setTestResult({ success: false, error: 'API URL and API Key are required' });
      return;
    }
    setTestResult(null);
    testNewMutation.mutate();
  };

  const handleGenerateInviteKey = () => {
    inviteKeyMutation.mutate({ expiresInHours: 24 });
  };

  const handleEditBot = (bot: Bot) => {
    setEditingBot(bot);
    setEditFormData({ name: bot.name, apiUrl: bot.apiUrl, apiKey: '' });
    setEditFormError(null);
    setEditTestResult(null);
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBot) return;
    setEditFormError(null);

    // Only send fields that have values (apiKey is optional on edit)
    const updateData: { name?: string; apiUrl?: string; apiKey?: string } = {};
    if (editFormData.name && editFormData.name !== editingBot.name) {
      updateData.name = editFormData.name;
    }
    if (editFormData.apiUrl && editFormData.apiUrl !== editingBot.apiUrl) {
      updateData.apiUrl = editFormData.apiUrl;
    }
    if (editFormData.apiKey) {
      updateData.apiKey = editFormData.apiKey;
    }

    if (Object.keys(updateData).length === 0) {
      setEditFormError('No changes to save');
      return;
    }

    updateMutation.mutate({ id: editingBot.id, data: updateData });
  };

  const handleEditTestConnection = () => {
    if (!editFormData.apiUrl) {
      setEditTestResult({ success: false, error: 'API URL is required' });
      return;
    }
    // Use the new API key if provided, otherwise test without (will use stored key on server)
    setEditTestResult(null);
    if (editFormData.apiKey) {
      testNewMutation.mutate();
    } else if (editingBot) {
      // Test existing connection
      testMutation.mutate(editingBot.id);
      setEditTestResult({ success: true, error: undefined });
    }
  };

  const handleCopyCommand = () => {
    if (inviteKey) {
      const command = `/connectdashboard ${inviteKey.key} ${window.location.origin}`;
      navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const formatExpiryTime = (expiresAt: number) => {
    const date = new Date(expiresAt * 1000);
    return date.toLocaleString();
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-gray-500 dark:text-gray-400">Loading bots...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 dark:bg-red-500/10 rounded-xl p-4 text-red-600 dark:text-red-400">
        Failed to load bots: {(error as any).message}
      </div>
    );
  }

  const bots = data?.bots || [];
  const counts = data?.counts || { connected: 0, disconnected: 0, error: 0, unknown: 0 };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Bot Management</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            Manage your registered bot instances
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <button
            onClick={() => setShowCreateBotModal(true)}
            className="flex items-center gap-2 px-4 py-2 bg-green-500 hover:bg-green-600 text-white rounded-xl font-medium transition-colors shadow-sm"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            Create Bot
          </button>
          <button
            onClick={handleGenerateInviteKey}
            disabled={inviteKeyMutation.isPending}
            className="flex items-center gap-2 px-4 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-xl font-medium transition-colors disabled:opacity-50"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
            </svg>
            {inviteKeyMutation.isPending ? 'Generating...' : 'Generate Invite Key'}
          </button>
          <button
            onClick={() => setShowAddForm(true)}
            className="flex items-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-xl font-medium transition-colors"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
            </svg>
            Add Bot Manually
          </button>
          <button
            onClick={() => setShowScanModal(true)}
            className="flex items-center gap-2 px-4 py-2 bg-purple-500 hover:bg-purple-600 text-white rounded-xl font-medium transition-colors"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            Scan Server
          </button>
        </div>
      </div>

      {/* Invite Key Modal */}
      {showInviteModal && inviteKey && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-xl border border-gray-200 dark:border-white/10 p-6 max-w-lg w-full mx-4 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Bot Invite Key Generated</h2>
              <button
                onClick={() => {
                  setShowInviteModal(false);
                  setInviteKey(null);
                }}
                className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="space-y-4">
              <div className="bg-gray-50 dark:bg-white/5 rounded-lg p-4">
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">Run this command in your bot (admin only):</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 bg-gray-100 dark:bg-black/30 px-3 py-2 rounded text-sm font-mono text-gray-900 dark:text-white break-all">
                    /connectdashboard {inviteKey.key} {window.location.origin}
                  </code>
                  <button
                    onClick={handleCopyCommand}
                    className="flex-shrink-0 p-2 text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 rounded-lg transition-colors"
                    title="Copy to clipboard"
                  >
                    {copied ? (
                      <svg className="w-5 h-5 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                    ) : (
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 text-sm text-yellow-600 dark:text-yellow-400 bg-yellow-50 dark:bg-yellow-500/10 rounded-lg p-3">
                <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <span>
                  Key expires: <strong>{formatExpiryTime(inviteKey.expiresAt)}</strong>
                </span>
              </div>

              <div className="text-sm text-gray-600 dark:text-gray-400 space-y-2">
                <p><strong>Instructions:</strong></p>
                <ol className="list-decimal list-inside space-y-1">
                  <li>Copy the command above</li>
                  <li>Send it to your bot in Telegram (you must be an admin)</li>
                  <li>Your bot will automatically register with this dashboard</li>
                  <li>The bot will appear in the list below once connected</li>
                </ol>
              </div>
            </div>

            <div className="flex justify-end mt-6">
              <button
                onClick={() => {
                  setShowInviteModal(false);
                  setInviteKey(null);
                }}
                className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg font-medium transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Bot Modal */}
      {editingBot && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-xl border border-gray-200 dark:border-white/10 p-6 max-w-lg w-full mx-4 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Edit Bot</h2>
              <button
                onClick={() => {
                  setEditingBot(null);
                  setEditFormData({ name: '', apiUrl: '', apiKey: '' });
                  setEditFormError(null);
                  setEditTestResult(null);
                }}
                className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Bot Name
                </label>
                <input
                  type="text"
                  value={editFormData.name}
                  onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                  placeholder="My Lobby Bot"
                  className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  API URL
                </label>
                <input
                  type="url"
                  value={editFormData.apiUrl}
                  onChange={(e) => setEditFormData({ ...editFormData, apiUrl: e.target.value })}
                  placeholder="http://10.25.25.21:5555"
                  className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  Use your server's public IP or hostname, not localhost
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Dashboard API Key (optional)
                </label>
                <input
                  type="password"
                  value={editFormData.apiKey}
                  onChange={(e) => setEditFormData({ ...editFormData, apiKey: e.target.value })}
                  placeholder="Leave blank to keep current key"
                  className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  Only enter a new key if you need to change it
                </p>
              </div>

              {/* Test Result */}
              {editTestResult && (
                <div className={`p-3 rounded-lg ${editTestResult.success ? 'bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400' : 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400'}`}>
                  {editTestResult.success ? 'Connection successful!' : editTestResult.error || 'Connection failed'}
                </div>
              )}

              {/* Form Error */}
              {editFormError && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400">
                  {editFormError}
                </div>
              )}

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleEditTestConnection}
                  disabled={testMutation.isPending || testNewMutation.isPending}
                  className="px-4 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-lg font-medium transition-colors disabled:opacity-50"
                >
                  {testMutation.isPending || testNewMutation.isPending ? 'Testing...' : 'Test Connection'}
                </button>
                <button
                  type="submit"
                  disabled={updateMutation.isPending}
                  className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg font-medium transition-colors disabled:opacity-50"
                >
                  {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingBot(null);
                    setEditFormData({ name: '', apiUrl: '', apiKey: '' });
                    setEditFormError(null);
                    setEditTestResult(null);
                  }}
                  className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Bot Modal */}
      {showCreateBotModal && (
        <CreateBotModal
          isOpen={showCreateBotModal}
          onClose={() => setShowCreateBotModal(false)}
          onSuccess={() => {
            setShowCreateBotModal(false);
            queryClient.invalidateQueries({ queryKey: ['bots'] });
            refreshBots();
          }}
        />
      )}

      {/* Status summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {Object.entries(counts).map(([status, count]) => (
          <div key={status} className="bg-white dark:bg-[#1c1c1e] rounded-xl p-4 border border-gray-200 dark:border-white/10">
            <div className="flex items-center gap-2">
              <span className={`w-3 h-3 rounded-full ${statusColors[status]}`} />
              <span className={`text-sm font-medium ${statusTextColors[status]}`}>
                {statusLabels[status]}
              </span>
            </div>
            <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">{count}</p>
          </div>
        ))}
      </div>

      {/* Add Bot Form */}
      {showAddForm && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-xl border border-gray-200 dark:border-white/10 p-6">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">Add New Bot</h2>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Bot Name
              </label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="My Lobby Bot"
                className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                API URL
              </label>
              <input
                type="url"
                value={formData.apiUrl}
                onChange={(e) => setFormData({ ...formData, apiUrl: e.target.value })}
                placeholder="http://localhost:3000"
                className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                required
              />
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                The URL where the bot's API is running (e.g., http://localhost:3000)
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Dashboard API Key
              </label>
              <input
                type="password"
                value={formData.apiKey}
                onChange={(e) => setFormData({ ...formData, apiKey: e.target.value })}
                placeholder="Enter the bot's DASHBOARD_API_KEY"
                className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                required
              />
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Set DASHBOARD_API_KEY in the bot's environment variables
              </p>
            </div>

            {/* Test Result */}
            {testResult && (
              <div className={`p-3 rounded-lg ${testResult.success ? 'bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400' : 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400'}`}>
                {testResult.success ? 'Connection successful!' : testResult.error || 'Connection failed'}
              </div>
            )}

            {/* Form Error */}
            {formError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400">
                {formError}
              </div>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testNewMutation.isPending}
                className="px-4 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-lg font-medium transition-colors disabled:opacity-50"
              >
                {testNewMutation.isPending ? 'Testing...' : 'Test Connection'}
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg font-medium transition-colors disabled:opacity-50"
              >
                {createMutation.isPending ? 'Adding...' : 'Add Bot'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddForm(false);
                  setFormData({ name: '', apiUrl: '', apiKey: '' });
                  setFormError(null);
                  setTestResult(null);
                }}
                className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bot List */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-xl border border-gray-200 dark:border-white/10 overflow-hidden">
        {bots.length === 0 ? (
          <div className="p-8 text-center">
            <div className="w-16 h-16 mx-auto mb-4 bg-gray-100 dark:bg-white/5 rounded-full flex items-center justify-center">
              <svg className="w-8 h-8 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
            </div>
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">No bots registered</h3>
            <p className="text-gray-500 dark:text-gray-400 mb-4">Add your first bot to get started</p>
            <button
              onClick={() => setShowAddForm(true)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg font-medium transition-colors"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
              </svg>
              Add Bot
            </button>
          </div>
        ) : (
          <div className="divide-y divide-gray-200 dark:divide-white/10">
            {bots.map((bot) => (
              <div key={bot.id}>
                <div
                  className="p-4 flex items-center gap-4 cursor-pointer hover:bg-gray-50 dark:hover:bg-white/5 transition-colors"
                  onClick={() => setExpandedBotId(expandedBotId === bot.id ? null : bot.id)}
                >
                  {/* Expand indicator */}
                  <svg
                    className={`w-4 h-4 text-gray-400 flex-shrink-0 transition-transform ${expandedBotId === bot.id ? 'rotate-90' : ''}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>

                  {/* Status indicator */}
                  <span className={`w-3 h-3 rounded-full flex-shrink-0 ${statusColors[bot.status]}`} />

                  {/* Bot info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-gray-900 dark:text-white truncate">
                        {bot.lobbyName || bot.name}
                      </h3>
                      {bot.managed && (
                        <span className="text-xs px-2 py-0.5 bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400 rounded font-medium">
                          Managed
                        </span>
                      )}
                      {bot.version && (
                        <span className="text-xs px-2 py-0.5 bg-gray-100 dark:bg-white/10 rounded text-gray-600 dark:text-gray-400">
                          v{bot.version}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-sm text-gray-500 dark:text-gray-400">
                      {bot.telegramBotUsername && (
                        <span>@{bot.telegramBotUsername}</span>
                      )}
                      <span className="truncate">{bot.apiUrl}</span>
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-xs">
                      <span className={statusTextColors[bot.status]}>{statusLabels[bot.status]}</span>
                      {bot.lastHealthCheck && (
                        <span className="text-gray-400">
                          Last checked: {new Date(bot.lastHealthCheck * 1000).toLocaleTimeString()}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => testMutation.mutate(bot.id)}
                      disabled={testMutation.isPending}
                      className="p-2 text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 rounded-lg transition-colors"
                      title="Test Connection"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                    </button>
                    <button
                      onClick={() => handleEditBot(bot)}
                      className="p-2 text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 rounded-lg transition-colors"
                      title="Edit Bot"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                    </button>

                    {deleteConfirm === bot.id ? (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => deleteMutation.mutate(bot.id)}
                          className="px-3 py-1.5 bg-red-500 hover:bg-red-600 text-white text-sm rounded-lg font-medium transition-colors"
                        >
                          Confirm
                        </button>
                        <button
                          onClick={() => setDeleteConfirm(null)}
                          className="px-3 py-1.5 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white text-sm transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setDeleteConfirm(bot.id)}
                        className="p-2 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg transition-colors"
                        title="Delete Bot"
                      >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>

                {/* Expandable Panel - Detail for managed, Stats for regular */}
                {expandedBotId === bot.id && (
                  bot.managed ? (
                    <BotDetailPanel
                      botId={bot.id}
                      botStatus={bot.status}
                      onDeleted={() => {
                        queryClient.invalidateQueries({ queryKey: ['bots'] });
                        refreshBots();
                        setExpandedBotId(null);
                      }}
                    />
                  ) : (
                    <div className="border-t border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/[0.02] p-4">
                      {/* Convert to Managed Prompt */}
                      <div className="mb-4 p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                        <h3 className="text-sm font-semibold text-blue-400 mb-2">Convert to Managed Bot</h3>
                        <p className="text-sm text-gray-300 mb-3">
                          This bot is unmanaged. Convert it to managed status to enable full lifecycle control:
                        </p>
                        <ul className="text-sm text-gray-300 space-y-1 ml-4 mb-3">
                          <li>• PM2 process management (start/stop/restart)</li>
                          <li>• Environment variable editing with hot-reload</li>
                          <li>• Database migration management</li>
                          <li>• Real-time logs and metrics</li>
                        </ul>
                        <button
                          onClick={() => setConvertingBot(bot)}
                          className="px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-lg text-white text-sm font-medium transition-colors"
                        >
                          Convert to Managed
                        </button>
                      </div>

                      {/* Stats Panel */}
                      <BotStatsPanel botId={bot.id} botStatus={bot.status} />
                    </div>
                  )
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Convert to Managed Modal */}
      {convertingBot && (
        <ConvertModal
          botId={convertingBot.id}
          botName={convertingBot.name}
          onClose={() => setConvertingBot(null)}
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ['bots'] });
            refreshBots();
          }}
        />
      )}

      {/* Server Scan Modal */}
      {showScanModal && (
        <ScanModal
          onClose={() => setShowScanModal(false)}
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ['bots'] });
            refreshBots();
          }}
        />
      )}
    </div>
  );
}
