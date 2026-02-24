import type { WizardState } from './types';

interface Step4Props {
  state: WizardState;
  onChange: (updates: Partial<WizardState>) => void;
}

export default function Step4SettingsForm({ state, onChange }: Step4Props) {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Optional Settings</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Configure optional settings. All values have sensible defaults.
        </p>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          Initial Admin Telegram ID
        </label>
        <input
          type="text"
          value={state.initialAdminTelegramId}
          onChange={(e) => onChange({ initialAdminTelegramId: e.target.value })}
          placeholder="123456789"
          className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
        />
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
          This user will be automatically promoted to admin when they first join
        </p>
      </div>

      <div className="space-y-4">
        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">Quota Settings</h4>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Weekly Media Req.</label>
            <input
              type="number"
              value={state.weeklyMediaRequirement}
              onChange={(e) => onChange({ weeklyMediaRequirement: parseInt(e.target.value) || 25 })}
              min={0}
              className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Initial Media Req.</label>
            <input
              type="number"
              value={state.initialMediaRequirement}
              onChange={(e) => onChange({ initialMediaRequirement: parseInt(e.target.value) || 5 })}
              min={0}
              className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Window (mins)</label>
            <input
              type="number"
              value={state.initialMediaWindowMinutes}
              onChange={(e) => onChange({ initialMediaWindowMinutes: parseInt(e.target.value) || 30 })}
              min={1}
              className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Health Check Port</label>
        <input
          type="number"
          value={state.healthCheckPort}
          onChange={(e) => onChange({ healthCheckPort: parseInt(e.target.value) || 3100 })}
          min={1024}
          max={65535}
          className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
        />
      </div>

      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={state.maintenanceMode}
          onChange={(e) => onChange({ maintenanceMode: e.target.checked })}
          className="rounded border-gray-300 dark:border-white/20"
        />
        <span className="text-sm text-gray-700 dark:text-gray-300">Start in maintenance mode</span>
      </label>
    </div>
  );
}
