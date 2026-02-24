import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { validateBotToken } from '../../api/botClient';
import type { WizardState } from './types';

interface Step1Props {
  state: WizardState;
  onChange: (updates: Partial<WizardState>) => void;
}

export default function Step1TokenForm({ state, onChange }: Step1Props) {
  const [validationError, setValidationError] = useState<string | null>(null);

  const validateMutation = useMutation({
    mutationFn: () => validateBotToken(state.botToken),
    onSuccess: (result) => {
      if (result.valid && result.botInfo) {
        onChange({
          tokenValidated: true,
          botUsername: result.botInfo.username,
          botFirstName: result.botInfo.first_name,
        });
        setValidationError(null);
      } else {
        onChange({ tokenValidated: false, botUsername: '', botFirstName: '' });
        setValidationError(result.error || 'Invalid token');
      }
    },
    onError: () => {
      setValidationError('Failed to validate token');
      onChange({ tokenValidated: false });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Bot Token & Basic Info</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Enter your bot token from @BotFather and choose a lobby name.
        </p>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          Bot Token *
        </label>
        <div className="flex gap-2">
          <input
            type="password"
            value={state.botToken}
            onChange={(e) => {
              onChange({ botToken: e.target.value, tokenValidated: false, botUsername: '', botFirstName: '' });
              setValidationError(null);
            }}
            placeholder="123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
            className="flex-1 px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
          <button
            type="button"
            onClick={() => validateMutation.mutate()}
            disabled={!state.botToken || validateMutation.isPending}
            className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg font-medium transition-colors disabled:opacity-50"
          >
            {validateMutation.isPending ? 'Validating...' : 'Validate'}
          </button>
        </div>

        {state.tokenValidated && (
          <div className="mt-2 p-3 rounded-lg bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400 flex items-center gap-2">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
            <span>@{state.botUsername} ({state.botFirstName})</span>
          </div>
        )}

        {validationError && (
          <div className="mt-2 p-3 rounded-lg bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400">
            {validationError}
          </div>
        )}
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          Lobby Name *
        </label>
        <input
          type="text"
          value={state.lobbyName}
          onChange={(e) => onChange({ lobbyName: e.target.value })}
          placeholder="My Anonymous Lobby"
          className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
        />
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
          Display name shown to users in the lobby
        </p>
      </div>
    </div>
  );
}
