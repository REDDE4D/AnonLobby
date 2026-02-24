import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { suggestNames } from '../../api/botClient';
import type { WizardState } from './types';

interface Step3Props {
  state: WizardState;
  onChange: (updates: Partial<WizardState>) => void;
}

function generatePassword(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = '';
  for (let i = 0; i < 24; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export default function Step3DatabaseForm({ state, onChange }: Step3Props) {
  const [suggestionsLoaded, setSuggestionsLoaded] = useState(false);

  const suggestMutation = useMutation({
    mutationFn: () => suggestNames(state.lobbyName),
    onSuccess: (result) => {
      onChange({
        dbName: result.dbName,
        dbUser: result.dbUser,
        queuePrefix: result.queuePrefix,
        dbPassword: state.dbPassword || generatePassword(),
        healthCheckPort: result.healthCheckPort,
      });
      setSuggestionsLoaded(true);
    },
  });

  useEffect(() => {
    if (state.lobbyName && !suggestionsLoaded) {
      suggestMutation.mutate();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Database & Redis</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Configure the PostgreSQL database and Redis connection for this bot instance.
        </p>
      </div>

      {/* Database Settings */}
      <div className="space-y-4">
        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">PostgreSQL Database</h4>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Database Name *</label>
            <input
              type="text"
              value={state.dbName}
              onChange={(e) => onChange({ dbName: e.target.value })}
              placeholder="lobby_mylobby"
              className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Database User *</label>
            <input
              type="text"
              value={state.dbUser}
              onChange={(e) => onChange({ dbUser: e.target.value })}
              placeholder="lobby_mylobby_user"
              className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Database Password *</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={state.dbPassword}
              onChange={(e) => onChange({ dbPassword: e.target.value })}
              className="flex-1 px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent font-mono text-sm"
            />
            <button
              type="button"
              onClick={() => onChange({ dbPassword: generatePassword() })}
              className="px-3 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-lg text-sm transition-colors"
            >
              Regenerate
            </button>
          </div>
        </div>
      </div>

      {/* Redis Settings */}
      <div className="space-y-4">
        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">Redis (Shared)</h4>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Redis Host</label>
            <input
              type="text"
              value={state.redisHost}
              onChange={(e) => onChange({ redisHost: e.target.value })}
              className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Redis Port</label>
            <input
              type="number"
              value={state.redisPort}
              onChange={(e) => onChange({ redisPort: parseInt(e.target.value) || 6379 })}
              className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Queue Prefix *</label>
          <input
            type="text"
            value={state.queuePrefix}
            onChange={(e) => onChange({ queuePrefix: e.target.value })}
            placeholder="mylobby"
            className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Must be unique per bot instance to prevent queue interference
          </p>
        </div>
      </div>
    </div>
  );
}
