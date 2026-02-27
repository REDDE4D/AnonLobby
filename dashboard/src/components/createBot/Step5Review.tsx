import type { WizardState } from './types';

interface Step5Props {
  state: WizardState;
  onGoToStep: (step: 1 | 2 | 3 | 4) => void;
}

function Section({ title, step, onEdit, children }: { title: string; step: 1 | 2 | 3 | 4; onEdit: (step: 1 | 2 | 3 | 4) => void; children: React.ReactNode }) {
  return (
    <div className="bg-gray-50 dark:bg-white/5 rounded-lg p-4">
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">{title}</h4>
        <button
          type="button"
          onClick={() => onEdit(step)}
          className="text-xs text-blue-500 hover:text-blue-600"
        >
          Edit
        </button>
      </div>
      <div className="space-y-1 text-sm text-gray-600 dark:text-gray-400">
        {children}
      </div>
    </div>
  );
}

function Item({ label, value }: { label: string; value: string | number | undefined }) {
  if (!value && value !== 0) return null;
  return (
    <div className="flex justify-between">
      <span>{label}</span>
      <span className="text-gray-900 dark:text-white font-mono text-xs">{value}</span>
    </div>
  );
}

export default function Step5Review({ state, onGoToStep }: Step5Props) {
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Review & Deploy</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Review your configuration before deploying. Click "Edit" to go back to any section.
        </p>
      </div>

      <Section title="Bot & Identity" step={1} onEdit={onGoToStep}>
        <Item label="Bot" value={`@${state.botUsername}`} />
        <Item label="Lobby Name" value={state.lobbyName} />
      </Section>

      <Section title="Notifications & Groups" step={2} onEdit={onGoToStep}>
        <Item label="Mode" value={
          state.notificationMode === 'admin_group' ? 'Admin Group' :
          state.notificationMode === 'topics' ? 'Private Topics (DM)' :
          'Both'
        } />
        {state.adminGroupChatId && <Item label="Admin Group" value={state.adminGroupChatId} />}
        {state.notificationMode !== 'topics' && (
          <Item label="Mod Group" value={state.modSameAsAdmin ? '(same as admin)' : state.modGroupChatId} />
        )}
        {state.backupGroupChatId && <Item label="Backup Group" value={state.backupGroupChatId} />}
      </Section>

      <Section title="Database & Redis" step={3} onEdit={onGoToStep}>
        <Item label="Database" value={state.dbName} />
        <Item label="User" value={state.dbUser} />
        <Item label="Queue Prefix" value={state.queuePrefix} />
        <Item label="Redis" value={`${state.redisHost}:${state.redisPort}`} />
      </Section>

      <Section title="Settings" step={4} onEdit={onGoToStep}>
        <Item label="Health Port" value={state.healthCheckPort} />
        <Item label="Weekly Quota" value={state.weeklyMediaRequirement} />
        <Item label="Initial Quota" value={`${state.initialMediaRequirement} in ${state.initialMediaWindowMinutes}m`} />
        {state.initialAdminTelegramId && <Item label="Initial Admin" value={state.initialAdminTelegramId} />}
        {state.maintenanceMode && <Item label="Maintenance Mode" value="Enabled" />}
      </Section>
    </div>
  );
}
