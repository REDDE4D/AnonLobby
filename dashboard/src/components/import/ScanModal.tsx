/**
 * Server Scan Modal
 * Scan server for bot instances and bulk register them
 */

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  scanServerForBots,
  bulkRegisterBots,
  type ScanResult,
  type ScannedBot,
} from '../../api/importClient';

interface ScanModalProps {
  onClose: () => void;
  onSuccess: () => void;
}

export default function ScanModal({ onClose, onSuccess }: ScanModalProps) {
  const [scanResults, setScanResults] = useState<ScanResult | null>(null);
  const [selectedBotIds, setSelectedBotIds] = useState<Set<string>>(new Set());

  // Scan mutation
  const scanMutation = useMutation({
    mutationFn: scanServerForBots,
    onSuccess: (data) => {
      setScanResults(data);

      // Auto-select ready-to-register bots
      const readyBots = data.bots.filter(b => !b.isAlreadyRegistered && b.envVarsComplete);
      setSelectedBotIds(new Set(readyBots.map(b => b.id)));
    },
    onError: (error: any) => {
      alert(`❌ Scan failed: ${error.response?.data?.error || error.message}`);
    },
  });

  // Bulk register mutation
  const registerMutation = useMutation({
    mutationFn: ({ scanId, botIds }: { scanId: string; botIds: string[] }) =>
      bulkRegisterBots(scanId, botIds),
    onSuccess: (result) => {
      alert(
        `✅ Bulk registration complete!\n\n` +
        `• Registered: ${result.registered}\n` +
        `• Skipped: ${result.skipped}\n` +
        `• Failed: ${result.failed}\n\n` +
        (result.errors.length > 0
          ? `Errors:\n${result.errors.map(e => `- ${e.lobbyName}: ${e.error}`).join('\n')}`
          : '')
      );

      if (result.registered > 0) {
        onSuccess();
        onClose();
      }
    },
    onError: (error: any) => {
      alert(`❌ Bulk registration failed: ${error.response?.data?.error || error.message}`);
    },
  });

  const handleScan = () => {
    scanMutation.mutate();
  };

  const handleToggleBot = (botId: string) => {
    const newSelected = new Set(selectedBotIds);
    if (newSelected.has(botId)) {
      newSelected.delete(botId);
    } else {
      newSelected.add(botId);
    }
    setSelectedBotIds(newSelected);
  };

  const handleToggleAll = () => {
    if (!scanResults) return;

    const selectableBots = scanResults.bots.filter(
      b => !b.isAlreadyRegistered && b.envVarsComplete
    );

    if (selectedBotIds.size === selectableBots.length) {
      setSelectedBotIds(new Set());
    } else {
      setSelectedBotIds(new Set(selectableBots.map(b => b.id)));
    }
  };

  const handleRegister = () => {
    if (!scanResults || selectedBotIds.size === 0) return;

    if (!confirm(`Register ${selectedBotIds.size} bot(s)?\n\nThis will:\n• Generate API keys for each bot\n• Create managed bot records\n• Enable full lifecycle control`)) {
      return;
    }

    registerMutation.mutate({
      scanId: scanResults.id,
      botIds: Array.from(selectedBotIds),
    });
  };

  const getBotStatus = (bot: ScannedBot): { label: string; color: string; selectable: boolean } => {
    if (bot.isAlreadyRegistered) {
      return { label: 'Already Registered', color: 'text-gray-400', selectable: false };
    }
    if (!bot.envVarsComplete) {
      return { label: 'Incomplete Config', color: 'text-yellow-400', selectable: false };
    }
    return { label: 'Ready', color: 'text-green-400', selectable: true };
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-gray-800 rounded-lg max-w-6xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-6 border-b border-gray-700">
          <h2 className="text-xl font-bold text-white">Scan Server for Bots</h2>
          <p className="text-sm text-gray-400 mt-1">
            Discover and register bot instances running on this server
          </p>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {!scanResults ? (
            /* Scan Prompt */
            <div>
              <div className="mb-6 p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                <h3 className="text-sm font-semibold text-blue-400 mb-2">How It Works</h3>
                <p className="text-sm text-gray-300 mb-2">
                  This tool will scan your server for bot instances and help you register them:
                </p>
                <ul className="text-sm text-gray-300 space-y-1 ml-4">
                  <li>• Scans PM2 processes for bots (detects Telegraf dependency)</li>
                  <li>• Reads .env files to extract lobby names and configuration</li>
                  <li>• Checks if bots are already registered in the dashboard</li>
                  <li>• Allows bulk registration of discovered bots</li>
                </ul>
              </div>

              <button
                onClick={handleScan}
                disabled={scanMutation.isPending}
                className="w-full px-4 py-3 bg-blue-600 hover:bg-blue-500 rounded-lg text-white font-medium transition-colors disabled:opacity-50"
              >
                {scanMutation.isPending ? 'Scanning Server...' : 'Start Server Scan'}
              </button>
            </div>
          ) : (
            /* Scan Results */
            <div>
              {/* Summary */}
              <div className="mb-6 grid grid-cols-4 gap-4">
                <div className="p-4 bg-gray-900/50 rounded-lg border border-gray-700">
                  <div className="text-2xl font-bold text-white">{scanResults.totalFound}</div>
                  <div className="text-sm text-gray-400">Total Found</div>
                </div>
                <div className="p-4 bg-green-500/10 border border-green-500/30 rounded-lg">
                  <div className="text-2xl font-bold text-green-400">{scanResults.readyToRegister}</div>
                  <div className="text-sm text-gray-400">Ready to Register</div>
                </div>
                <div className="p-4 bg-gray-500/10 border border-gray-500/30 rounded-lg">
                  <div className="text-2xl font-bold text-gray-400">{scanResults.alreadyRegistered}</div>
                  <div className="text-sm text-gray-400">Already Registered</div>
                </div>
                <div className="p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                  <div className="text-2xl font-bold text-blue-400">{selectedBotIds.size}</div>
                  <div className="text-sm text-gray-400">Selected</div>
                </div>
              </div>

              {/* Results Table */}
              {scanResults.bots.length === 0 ? (
                <div className="text-center py-8 text-gray-400">
                  No bot instances found on this server
                </div>
              ) : (
                <div className="border border-gray-700 rounded-lg overflow-hidden">
                  <table className="w-full">
                    <thead className="bg-gray-900/50">
                      <tr>
                        <th className="px-4 py-3 text-left">
                          <input
                            type="checkbox"
                            checked={
                              selectedBotIds.size > 0 &&
                              selectedBotIds.size ===
                                scanResults.bots.filter(b => !b.isAlreadyRegistered && b.envVarsComplete).length
                            }
                            onChange={handleToggleAll}
                            className="rounded"
                          />
                        </th>
                        <th className="px-4 py-3 text-left text-sm font-semibold text-gray-300">
                          Lobby Name
                        </th>
                        <th className="px-4 py-3 text-left text-sm font-semibold text-gray-300">
                          Install Directory
                        </th>
                        <th className="px-4 py-3 text-left text-sm font-semibold text-gray-300">
                          PM2 Process
                        </th>
                        <th className="px-4 py-3 text-left text-sm font-semibold text-gray-300">
                          Status
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-700">
                      {scanResults.bots.map((bot) => {
                        const status = getBotStatus(bot);
                        return (
                          <tr
                            key={bot.id}
                            className={`${
                              status.selectable ? 'hover:bg-gray-700/50' : 'opacity-60'
                            }`}
                          >
                            <td className="px-4 py-3">
                              <input
                                type="checkbox"
                                checked={selectedBotIds.has(bot.id)}
                                onChange={() => handleToggleBot(bot.id)}
                                disabled={!status.selectable}
                                className="rounded disabled:opacity-50"
                              />
                            </td>
                            <td className="px-4 py-3">
                              <div className="text-sm font-medium text-white">
                                {bot.lobbyName}
                              </div>
                              {bot.warnings.length > 0 && (
                                <div className="text-xs text-yellow-400 mt-1">
                                  ⚠ {bot.warnings.join(', ')}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div className="text-xs font-mono text-gray-400">
                                {bot.installDir}
                              </div>
                              {bot.pgDatabase && (
                                <div className="text-xs text-gray-500 mt-1">
                                  DB: {bot.pgDatabase}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div className="text-xs font-mono text-gray-400">
                                {bot.pm2ProcessName}
                              </div>
                              {bot.pm2WorkerName && (
                                <div className="text-xs text-gray-500 mt-1">
                                  {bot.pm2WorkerName}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <span className={`text-xs font-medium ${status.color}`}>
                                {status.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-6 border-t border-gray-700 bg-gray-800/50">
          <div className="flex gap-3">
            <button
              onClick={onClose}
              disabled={scanMutation.isPending || registerMutation.isPending}
              className="flex-1 px-4 py-2 bg-gray-700 hover:bg-gray-600 rounded-lg text-white transition-colors disabled:opacity-50"
            >
              {scanResults ? 'Cancel' : 'Close'}
            </button>

            {scanResults && (
              <>
                <button
                  onClick={() => {
                    setScanResults(null);
                    setSelectedBotIds(new Set());
                  }}
                  disabled={registerMutation.isPending}
                  className="px-4 py-2 border border-gray-600 hover:bg-gray-700 rounded-lg text-gray-300 transition-colors disabled:opacity-50"
                >
                  Scan Again
                </button>
                <button
                  onClick={handleRegister}
                  disabled={selectedBotIds.size === 0 || registerMutation.isPending}
                  className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-lg text-white font-medium transition-colors disabled:opacity-50"
                >
                  {registerMutation.isPending
                    ? 'Registering...'
                    : `Register ${selectedBotIds.size} Bot${selectedBotIds.size !== 1 ? 's' : ''}`}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
