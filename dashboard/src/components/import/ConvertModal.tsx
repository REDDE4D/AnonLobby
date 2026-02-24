/**
 * Convert to Managed Modal
 * UI for converting unmanaged bots to managed status
 */

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { validateBotDirectory, convertToManaged, type DirectoryValidation } from '../../api/importClient';

interface ConvertModalProps {
  botId: string;
  botName: string;
  onClose: () => void;
  onSuccess: () => void;
}

export default function ConvertModal({ botId, botName, onClose, onSuccess }: ConvertModalProps) {
  const [installDir, setInstallDir] = useState('');
  const [validation, setValidation] = useState<DirectoryValidation | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Validation mutation
  const validateMutation = useMutation({
    mutationFn: (dir: string) => validateBotDirectory(botId, dir),
    onSuccess: (data) => {
      setValidation(data);
      setValidationError(null);
    },
    onError: (error: any) => {
      setValidationError(error.response?.data?.error || error.message);
      setValidation(null);
    },
  });

  // Conversion mutation
  const convertMutation = useMutation({
    mutationFn: (dir: string) => convertToManaged(botId, dir),
    onSuccess: (result) => {
      if (result.success) {
        alert(`✅ ${result.message}\n\nFull lifecycle controls are now enabled for this bot.`);
        onSuccess();
        onClose();
      }
    },
    onError: (error: any) => {
      alert(`❌ Conversion failed: ${error.response?.data?.error || error.message}`);
    },
  });

  const handleValidate = () => {
    if (!installDir.trim()) {
      setValidationError('Installation directory is required');
      return;
    }
    validateMutation.mutate(installDir.trim());
  };

  const handleConvert = () => {
    if (!validation?.valid) {
      alert('Please fix validation errors before converting');
      return;
    }

    if (!confirm(`Convert "${botName}" to managed status?\n\nThis will enable full lifecycle control including:\n• PM2 process management\n• Environment variable editing\n• Database migrations\n• Automatic restarts\n\nInstallation directory: ${installDir}`)) {
      return;
    }

    convertMutation.mutate(installDir.trim());
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-gray-800 rounded-lg max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-6 border-b border-gray-700">
          <h2 className="text-xl font-bold text-white">Convert to Managed Bot</h2>
          <p className="text-sm text-gray-400 mt-1">
            Enable full lifecycle control for "{botName}"
          </p>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* Info Box */}
          <div className="mb-6 p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
            <h3 className="text-sm font-semibold text-blue-400 mb-2">What is a Managed Bot?</h3>
            <p className="text-sm text-gray-300 mb-2">
              Managed bots have full lifecycle control through the dashboard:
            </p>
            <ul className="text-sm text-gray-300 space-y-1 ml-4">
              <li>• Start/stop/restart bot processes via PM2</li>
              <li>• Edit environment variables with hot-reload detection</li>
              <li>• Run database migrations</li>
              <li>• View real-time logs and metrics</li>
              <li>• Automatic health monitoring and restarts</li>
            </ul>
          </div>

          {/* Installation Directory Input */}
          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Installation Directory
            </label>
            <p className="text-xs text-gray-400 mb-2">
              Full path to the bot installation (e.g., /home/user/bots/my-lobby)
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={installDir}
                onChange={(e) => setInstallDir(e.target.value)}
                placeholder="/path/to/bot/installation"
                className="flex-1 px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleValidate();
                }}
              />
              <button
                onClick={handleValidate}
                disabled={validateMutation.isPending}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-lg text-white font-medium transition-colors disabled:opacity-50"
              >
                {validateMutation.isPending ? 'Validating...' : 'Validate'}
              </button>
            </div>
          </div>

          {/* Validation Error */}
          {validationError && (
            <div className="mb-4 p-4 bg-red-500/10 border border-red-500/30 rounded-lg">
              <p className="text-sm text-red-400">⚠️ {validationError}</p>
            </div>
          )}

          {/* Validation Results */}
          {validation && (
            <div className="space-y-4">
              {/* Status */}
              <div className={`p-4 rounded-lg border ${
                validation.valid
                  ? 'bg-green-500/10 border-green-500/30'
                  : 'bg-red-500/10 border-red-500/30'
              }`}>
                <h3 className={`text-sm font-semibold mb-2 ${
                  validation.valid ? 'text-green-400' : 'text-red-400'
                }`}>
                  {validation.valid ? '✓ Directory Valid' : '✗ Validation Failed'}
                </h3>

                {/* Errors */}
                {validation.errors.length > 0 && (
                  <div className="mb-3">
                    <p className="text-xs font-semibold text-red-400 mb-1">Errors:</p>
                    <ul className="text-sm text-gray-300 space-y-1 ml-4">
                      {validation.errors.map((error, i) => (
                        <li key={i}>• {error}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Warnings */}
                {validation.warnings.length > 0 && (
                  <div className="mb-3">
                    <p className="text-xs font-semibold text-yellow-400 mb-1">Warnings:</p>
                    <ul className="text-sm text-gray-300 space-y-1 ml-4">
                      {validation.warnings.map((warning, i) => (
                        <li key={i}>• {warning}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Metadata */}
                {validation.metadata && (
                  <div className="mt-3 pt-3 border-t border-gray-600">
                    <p className="text-xs font-semibold text-gray-400 mb-2">Detected:</p>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className={validation.metadata.hasPackageJson ? 'text-green-400' : 'text-red-400'}>
                          {validation.metadata.hasPackageJson ? '✓' : '✗'}
                        </span>
                        <span className="text-gray-300">package.json</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={validation.metadata.hasEnvFile ? 'text-green-400' : 'text-red-400'}>
                          {validation.metadata.hasEnvFile ? '✓' : '✗'}
                        </span>
                        <span className="text-gray-300">.env file</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={validation.metadata.hasEcosystemConfig ? 'text-green-400' : 'text-yellow-400'}>
                          {validation.metadata.hasEcosystemConfig ? '✓' : '⚠'}
                        </span>
                        <span className="text-gray-300">ecosystem.config.cjs</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={validation.metadata.hasTelegrafDependency ? 'text-green-400' : 'text-red-400'}>
                          {validation.metadata.hasTelegrafDependency ? '✓' : '✗'}
                        </span>
                        <span className="text-gray-300">Telegraf dependency</span>
                      </div>
                    </div>
                    {validation.metadata.lobbyName && (
                      <div className="mt-2 text-xs">
                        <span className="text-gray-400">Lobby Name:</span>{' '}
                        <span className="text-white">{validation.metadata.lobbyName}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* PM2 Processes */}
              {validation.pm2Processes && validation.pm2Processes.length > 0 && (
                <div className="p-4 bg-gray-900/50 rounded-lg border border-gray-700">
                  <h3 className="text-sm font-semibold text-gray-300 mb-3">
                    Detected PM2 Processes ({validation.pm2Processes.length})
                  </h3>
                  <div className="space-y-2">
                    {validation.pm2Processes.map((proc, i) => (
                      <div key={i} className="flex items-center justify-between text-sm">
                        <div>
                          <code className="text-blue-400">{proc.name}</code>
                          <span className="text-gray-500 ml-2">({proc.scriptName})</span>
                        </div>
                        <span className={`px-2 py-1 rounded text-xs ${
                          proc.status === 'online' ? 'bg-green-500/20 text-green-400' :
                          proc.status === 'stopped' ? 'bg-gray-500/20 text-gray-400' :
                          'bg-red-500/20 text-red-400'
                        }`}>
                          {proc.status}
                        </span>
                      </div>
                    ))}
                  </div>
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
              disabled={convertMutation.isPending}
              className="flex-1 px-4 py-2 bg-gray-700 hover:bg-gray-600 rounded-lg text-white transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              onClick={handleConvert}
              disabled={!validation?.valid || convertMutation.isPending}
              className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-lg text-white font-medium transition-colors disabled:opacity-50"
            >
              {convertMutation.isPending ? 'Converting...' : 'Convert to Managed'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
