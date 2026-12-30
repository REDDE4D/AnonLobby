// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { validateBotToken } from '../../api/botClient';
import {
  listTelegramAccounts,
  mintBotToken,
  type TelegramAccount,
} from '../../api/telegramAccountApi';
import { listBotProfiles } from '../../api/botProfileApi';
import type { WizardState } from './types';

interface Step1Props {
 state: WizardState;
 onChange: (updates: Partial<WizardState>) => void;
}

export default function Step1TokenForm({ state, onChange }: Step1Props) {
 const [validationError, setValidationError] = useState<string | null>(null);
 const [tokenSource, setTokenSource] = useState<'manual' | 'auto'>('manual');
 const [autoAccountId, setAutoAccountId] = useState('');
 const [autoDisplayName, setAutoDisplayName] = useState('');
 const [autoUsername, setAutoUsername] = useState('');
 const [autoError, setAutoError] = useState<string | null>(null);

 const accountsQuery = useQuery({
   queryKey: ['telegram-accounts'],
   queryFn: listTelegramAccounts,
   enabled: tokenSource === 'auto',
 });
 const profilesQuery = useQuery({
   queryKey: ['bot-profiles'],
   queryFn: listBotProfiles,
 });
 const selectedProfile = (profilesQuery.data || []).find((p) => p.id === state.profileId) || null;
 const eligibleAccounts: TelegramAccount[] = (accountsQuery.data || []).filter(
   (a) => a.status === 'active' && a.botsCreatedCount < a.botCap,
 );

 const mintMutation = useMutation({
   mutationFn: () => mintBotToken({
     telegramAccountId: autoAccountId,
     botName: autoDisplayName.trim(),
     botUsername: autoUsername.trim(),
     commands: selectedProfile?.commands,
     profileId: state.profileId || undefined,
   }),
   onSuccess: (res) => {
     if (res.ok && res.token && res.botUsername) {
       onChange({
         botToken: res.token,
         botUsername: res.botUsername,
         botFirstName: autoDisplayName.trim(),
         tokenValidated: true,
         mintedByAccountId: autoAccountId,
       });
       setAutoError(null);
     } else {
       setAutoError(res.message || res.error || 'Failed to mint token');
     }
   },
   onError: (err: any) => setAutoError(err.response?.data?.error || 'Failed to mint token'),
 });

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
 <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-1">Bot Token & Basic Info</h3>
 <p className="text-sm text-[var(--color-text-secondary)]">
 Enter your bot token from @BotFather and choose a lobby name.
 </p>
 </div>

 {/* Saved profile picker (optional, applies to either token source) */}
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Saved profile (optional)
 </label>
 <select
 value={state.profileId || ''}
 onChange={(e) => {
 const id = e.target.value || null;
 const p = (profilesQuery.data || []).find((x) => x.id === id);
 onChange({ profileId: id });
 if (p?.name) setAutoDisplayName(p.name);
 if (p?.suggestedUsername) setAutoUsername(p.suggestedUsername);
 }}
 className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 >
 <option value="">— No profile (configure manually later) —</option>
 {(profilesQuery.data || []).map((p) => (
 <option key={p.id} value={p.id}>
 {p.label}{p.name ? ` — ${p.name}` : ''}{p.suggestedUsername ? ` (next: @${p.suggestedUsername})` : ''}
 </option>
 ))}
 </select>
 {selectedProfile && (
 <p className="text-[12px] text-slate-500 mt-1">
 Will be applied to the bot after deployment (name, description, commands{selectedProfile.hasPicture ? ', profile picture' : ''}).
 {selectedProfile.suggestedUsername && (
 <>{' '}Next username: <code className="text-slate-300">@{selectedProfile.suggestedUsername}</code>{' '}
 (counter auto-increments after a successful mint).</>
 )}
 </p>
 )}
 </div>

 {/* Token source picker */}
 <div className="flex gap-2 p-1 rounded-lg bg-white/[0.04] border border-white/[0.06] w-fit">
 <button
 type="button"
 onClick={() => setTokenSource('manual')}
 className={`px-3 py-1.5 text-[13px] rounded-md font-medium transition-colors ${
 tokenSource === 'manual' ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-white'
 }`}
 >
 Paste token
 </button>
 <button
 type="button"
 onClick={() => setTokenSource('auto')}
 className={`px-3 py-1.5 text-[13px] rounded-md font-medium transition-colors ${
 tokenSource === 'auto' ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-white'
 }`}
 >
 Mint via Telegram account
 </button>
 </div>

 {tokenSource === 'manual' ? (
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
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
 className="flex-1 px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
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
 <div className="mt-2 p-3 rounded-lg bg-green-500/10 text-green-400 flex items-center gap-2">
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 <span>@{state.botUsername} ({state.botFirstName})</span>
 </div>
 )}

 {validationError && (
 <div className="mt-2 p-3 rounded-lg bg-red-500/10 text-red-400">
 {validationError}
 </div>
 )}
 </div>
 ) : (
 <div className="space-y-3 p-4 rounded-lg border border-white/[0.06] bg-white/[0.02]">
 <p className="text-[13px] text-slate-400">
 Pick a saved Telegram account — the dashboard will message @BotFather as that user
 to create a brand-new bot and capture its token automatically.
 </p>
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">Telegram account *</label>
 <select
 value={autoAccountId}
 onChange={(e) => setAutoAccountId(e.target.value)}
 className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 >
 <option value="">Choose an account…</option>
 {eligibleAccounts.map((a) => (
 <option key={a.id} value={a.id}>
 {a.label} ({a.phoneNumber}) — {a.botsCreatedCount}/{a.botCap} bots
 </option>
 ))}
 </select>
 {accountsQuery.data && eligibleAccounts.length === 0 && (
 <p className="text-[12px] text-amber-400 mt-1">
 No active accounts with capacity. Add one under Administration → Telegram Accounts.
 </p>
 )}
 </div>
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">Display name *</label>
 <input
 type="text"
 value={autoDisplayName}
 onChange={(e) => setAutoDisplayName(e.target.value)}
 placeholder="My new bot"
 className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 </div>
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">Bot username *</label>
 <input
 type="text"
 value={autoUsername}
 onChange={(e) => setAutoUsername(e.target.value)}
 placeholder="my_new_bot (must end in 'bot')"
 className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 </div>
 <button
 type="button"
 onClick={() => { setAutoError(null); mintMutation.mutate(); }}
 disabled={!autoAccountId || !autoDisplayName.trim() || !autoUsername.trim() || mintMutation.isPending}
 className="px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white rounded-lg font-medium transition-colors disabled:opacity-50"
 >
 {mintMutation.isPending ? 'Talking to BotFather…' : 'Mint token'}
 </button>

 {state.tokenValidated && tokenSource === 'auto' && (
 <div className="mt-2 p-3 rounded-lg bg-green-500/10 text-green-400 flex items-center gap-2">
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 <span>Created @{state.botUsername} — token ready.</span>
 </div>
 )}
 {autoError && (
 <div className="mt-2 p-3 rounded-lg bg-red-500/10 text-red-400 text-[13px]">{autoError}</div>
 )}
 </div>
 )}

 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Lobby Name *
 </label>
 <input
 type="text"
 value={state.lobbyName}
 onChange={(e) => onChange({ lobbyName: e.target.value })}
 placeholder="My Anonymous Lobby"
 className="w-full px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 <p className="text-xs text-[var(--color-text-secondary)] mt-1">
 Display name shown to users in the lobby
 </p>
 </div>
 </div>
 );
}
