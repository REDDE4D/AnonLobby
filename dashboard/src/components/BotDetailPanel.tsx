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
} from '../api/botClient';
import LogViewer from './LogViewer';
import BotStatsPanel from './BotStatsPanel';

interface BotDetailPanelProps {
  botId: string;
  botStatus: 'connected' | 'disconnected' | 'error' | 'unknown';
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

export default function BotDetailPanel({ botId, botStatus, onDeleted }: BotDetailPanelProps) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'processes' | 'logs' | 'config' | 'stats'>('processes');
  const [logType, setLogType] = useState<LogType>('bot-out');
  const [configUpdates, setConfigUpdates] = useState<Record<string, string>>({});
  const [migrationOutput, setMigrationOutput] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteOptions, setDeleteOptions] = useState({ dropDatabase: true, removeFiles: true });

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
    onSuccess: (output) => setMigrationOutput(output),
  });

  const deleteMutation = useMutation({
    mutationFn: () => fullDeleteBot(botId, deleteOptions),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bots'] });
      onDeleted();
    },
  });

  const processes = processQuery.data;
  const isAnyLoading = startMutation.isPending || stopMutation.isPending || restartMutation.isPending;

  const tabs = [
    { id: 'processes' as const, label: 'Processes' },
    { id: 'logs' as const, label: 'Logs' },
    { id: 'config' as const, label: 'Config' },
    { id: 'stats' as const, label: 'Stats' },
  ];

  return (
    <div className="border-t border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/[0.02]">
      {/* Tabs */}
      <div className="flex overflow-x-auto scrollbar-hide border-b border-gray-200 dark:border-white/10">
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-4 py-2.5 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'text-blue-500 border-b-2 border-blue-500 -mb-px'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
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
            {/* Lifecycle controls */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => startMutation.mutate()}
                disabled={isAnyLoading}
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
            </div>

            {/* Process info */}
            {processQuery.isLoading ? (
              <p className="text-sm text-gray-500 dark:text-gray-400">Loading process info...</p>
            ) : processes ? (
              <div className="space-y-3">
                {/* Bot process */}
                {processes.bot ? (
                  <div className="bg-white dark:bg-white/5 rounded-lg p-3 border border-gray-200 dark:border-white/10">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${processes.bot.status === 'online' ? 'bg-green-500' : 'bg-red-500'}`} />
                        <span className="text-sm font-medium text-gray-900 dark:text-white">{processes.bot.name}</span>
                        <span className="text-xs text-gray-500 dark:text-gray-400">PID {processes.bot.pid}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:gap-4 text-xs text-gray-500 dark:text-gray-400">
                        <span>{formatBytes(processes.bot.memory)}</span>
                        <span>{formatUptime(processes.bot.uptime)}</span>
                        <span>{processes.bot.restarts} restarts</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-gray-500 dark:text-gray-400">Bot process not running</p>
                )}

                {/* Worker processes */}
                {processes.workers.length > 0 ? (
                  processes.workers.map((w, i) => (
                    <div key={i} className="bg-white dark:bg-white/5 rounded-lg p-3 border border-gray-200 dark:border-white/10">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${w.status === 'online' ? 'bg-green-500' : 'bg-red-500'}`} />
                          <span className="text-sm font-medium text-gray-900 dark:text-white">{w.name} #{i}</span>
                          <span className="text-xs text-gray-500 dark:text-gray-400">PID {w.pid}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 sm:gap-4 text-xs text-gray-500 dark:text-gray-400">
                          <span>{formatBytes(w.memory)}</span>
                          <span>{formatUptime(w.uptime)}</span>
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-gray-500 dark:text-gray-400">No worker processes running</p>
                )}
              </div>
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">Could not retrieve process info</p>
            )}

            {/* Migrations */}
            <div className="pt-3 border-t border-gray-200 dark:border-white/10">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => migrationMutation.mutate()}
                  disabled={migrationMutation.isPending}
                  className="px-3 py-1.5 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
                >
                  {migrationMutation.isPending ? 'Running...' : 'Run Migrations'}
                </button>
              </div>
              {migrationOutput && (
                <pre className="mt-2 bg-gray-900 text-gray-100 text-xs font-mono p-3 rounded-lg overflow-auto max-h-40 whitespace-pre-wrap">
                  {migrationOutput}
                </pre>
              )}
            </div>

            {/* Danger zone */}
            <div className="pt-3 border-t border-red-200 dark:border-red-500/20">
              {showDeleteConfirm ? (
                <div className="space-y-3">
                  <p className="text-sm text-red-600 dark:text-red-400 font-medium">
                    This action is irreversible. Type "DELETE" to confirm.
                  </p>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400">
                      <input type="checkbox" checked={deleteOptions.dropDatabase} onChange={(e) => setDeleteOptions(prev => ({ ...prev, dropDatabase: e.target.checked }))} />
                      Drop database
                    </label>
                    <label className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400">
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
                      className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-500/30 bg-white dark:bg-white/5 text-gray-900 dark:text-white text-sm"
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
                      className="px-3 py-1.5 text-gray-600 dark:text-gray-400 text-sm"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setShowDeleteConfirm(true)}
                  className="px-3 py-1.5 text-red-500 hover:text-red-600 border border-red-300 dark:border-red-500/30 hover:bg-red-50 dark:hover:bg-red-500/10 text-sm rounded-lg font-medium transition-colors"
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
                      : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5'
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
              <p className="text-sm text-gray-500 dark:text-gray-400">Loading configuration...</p>
            ) : configQuery.data ? (
              <>
                <div className="space-y-1 max-h-80 overflow-y-auto">
                  {Object.entries(configQuery.data).map(([key, value]) => (
                    <div key={key} className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-sm">
                      <span className="text-gray-500 dark:text-gray-400 font-mono min-w-0 sm:min-w-48 text-xs shrink-0">{key}</span>
                      {value === '***' ? (
                        <span className="text-gray-400 dark:text-gray-500 italic text-xs">***hidden***</span>
                      ) : (
                        <input
                          type="text"
                          defaultValue={value}
                          onChange={(e) => setConfigUpdates(prev => ({ ...prev, [key]: e.target.value }))}
                          className="flex-1 px-2 py-1 rounded border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-900 dark:text-white text-xs font-mono"
                        />
                      )}
                    </div>
                  ))}
                </div>
                {Object.keys(configUpdates).length > 0 && (
                  <div className="flex items-center gap-2 pt-2 border-t border-gray-200 dark:border-white/10">
                    <button
                      onClick={() => configMutation.mutate()}
                      disabled={configMutation.isPending}
                      className="px-3 py-1.5 bg-blue-500 hover:bg-blue-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
                    >
                      {configMutation.isPending ? 'Saving...' : `Save ${Object.keys(configUpdates).length} Change(s)`}
                    </button>
                    <button
                      onClick={() => setConfigUpdates({})}
                      className="px-3 py-1.5 text-gray-600 dark:text-gray-400 text-sm"
                    >
                      Reset
                    </button>
                    <span className="text-xs text-yellow-600 dark:text-yellow-400">
                      Restart bot to apply changes
                    </span>
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">Could not load configuration</p>
            )}
          </div>
        )}

        {/* Stats Tab */}
        {activeTab === 'stats' && (
          <BotStatsPanel botId={botId} botStatus={botStatus} />
        )}
      </div>
    </div>
  );
}
