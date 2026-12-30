// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useQuery } from '@tanstack/react-query';
import * as federationApi from '../../api/federationApi';
import { getBots } from '../../api/botClient';
import type { WizardState } from './types';

interface Step4Props {
 state: WizardState;
 onChange: (updates: Partial<WizardState>) => void;
}

export default function Step4SettingsForm({ state, onChange }: Step4Props) {
 const { data: federations } = useQuery({
   queryKey: ['federations'],
   queryFn: federationApi.getFederationGroups,
 });

 const { data: botList } = useQuery({
   queryKey: ['bots'],
   queryFn: getBots,
 });

 const COPY_SAFE_CATEGORIES = ['quotas', 'moderation', 'relay', 'aliases', 'rate_limits', 'appeals'];

 const toggleCategory = (cat: string) => {
   const next = state.settingsCategories.includes(cat)
     ? state.settingsCategories.filter((c) => c !== cat)
     : [...state.settingsCategories, cat];
   onChange({ settingsCategories: next });
 };

 return (
 <div className="space-y-6">
 <div>
 <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-1">Optional Settings</h3>
 <p className="text-sm text-[var(--color-text-secondary)]">
 Configure optional settings. All values have sensible defaults.
 </p>
 </div>

 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Initial Admin Telegram ID
 </label>
 <input
 type="text"
 value={state.initialAdminTelegramId}
 onChange={(e) => onChange({ initialAdminTelegramId: e.target.value })}
 placeholder="123456789"
 className="w-full px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 <p className="text-xs text-[var(--color-text-secondary)] mt-1">
 This user will be automatically promoted to admin when they first join
 </p>
 </div>

 <div className="space-y-4">
 <h4 className="text-sm font-medium text-[var(--color-text-primary)]">Quota Settings</h4>

 <div className="grid grid-cols-3 gap-4">
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">Weekly Media Req.</label>
 <input
 type="number"
 value={state.weeklyMediaRequirement}
 onChange={(e) => onChange({ weeklyMediaRequirement: parseInt(e.target.value) || 25 })}
 min={0}
 className="w-full px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 </div>
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">Initial Media Req.</label>
 <input
 type="number"
 value={state.initialMediaRequirement}
 onChange={(e) => onChange({ initialMediaRequirement: parseInt(e.target.value) || 5 })}
 min={0}
 className="w-full px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 </div>
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">Window (mins)</label>
 <input
 type="number"
 value={state.initialMediaWindowMinutes}
 onChange={(e) => onChange({ initialMediaWindowMinutes: parseInt(e.target.value) || 30 })}
 min={1}
 className="w-full px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 </div>
 </div>
 </div>

 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">Health Check Port</label>
 <input
 type="number"
 value={state.healthCheckPort}
 onChange={(e) => onChange({ healthCheckPort: parseInt(e.target.value) || 3100 })}
 min={1024}
 max={65535}
 className="w-full px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 </div>

 {federations && federations.length > 0 && (
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Join Federation
 </label>
 <select
 value={state.federationId}
 onChange={(e) => onChange({ federationId: e.target.value })}
 className="w-full px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 >
 <option value="">None</option>
 {federations.map((f) => (
   <option key={f._id} value={f._id}>{f.name} ({f.bots.length} bots)</option>
 ))}
 </select>
 <p className="text-xs text-[var(--color-text-secondary)] mt-1">
 Automatically add this bot to an existing federation after deployment
 </p>
 </div>
 )}

 {botList && botList.bots.length > 0 && (
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Copy Settings From Bot
 </label>
 <select
 value={state.templateBotId}
 onChange={(e) => onChange({ templateBotId: e.target.value })}
 className="w-full px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 >
 <option value="">None (use defaults)</option>
 {botList.bots.map((b) => (
   <option key={b.id} value={b.id}>{b.lobbyName || b.name}</option>
 ))}
 </select>
 <p className="text-xs text-[var(--color-text-secondary)] mt-1">
 Copy tuned settings from an existing bot. Group/topic IDs, tokens, and other identity settings are never copied.
 </p>

 {state.templateBotId && (
 <div className="mt-3 grid grid-cols-2 gap-2">
 {COPY_SAFE_CATEGORIES.map((cat) => (
   <label key={cat} className="flex items-center gap-2">
     <input
       type="checkbox"
       checked={state.settingsCategories.includes(cat)}
       onChange={() => toggleCategory(cat)}
       className="rounded border-[var(--color-border-strong)]"
     />
     <span className="text-sm text-[var(--color-text-primary)] capitalize">{cat.replace('_', ' ')}</span>
   </label>
 ))}
 </div>
 )}
 </div>
 )}

 <label className="flex items-center gap-2">
 <input
 type="checkbox"
 checked={state.maintenanceMode}
 onChange={(e) => onChange({ maintenanceMode: e.target.checked })}
 className="rounded border-[var(--color-border-strong)]"
 />
 <span className="text-sm text-[var(--color-text-primary)]">Start in maintenance mode</span>
 </label>
 </div>
 );
}
