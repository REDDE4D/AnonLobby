// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * ApplyProfileModal — pick a saved bot profile (and optionally a Telegram
 * account that owns the bot) and apply it. Without an account, the dashboard
 * uses the Bot API directly (no profile picture support).
 */

import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import {
  applyProfileToBot,
  listBotProfiles,
  type ApplyProfileResult,
} from '../api/botProfileApi';
import {
  listTelegramAccounts,
  type TelegramAccount,
} from '../api/telegramAccountApi';

interface Props {
  botId: string;
  onClose: () => void;
}

export default function ApplyProfileModal({ botId, onClose }: Props) {
  const [profileId, setProfileId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [result, setResult] = useState<ApplyProfileResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const profiles = useQuery({ queryKey: ['bot-profiles'], queryFn: listBotProfiles });
  const accounts = useQuery({ queryKey: ['telegram-accounts'], queryFn: listTelegramAccounts });
  const eligibleAccounts: TelegramAccount[] = (accounts.data || []).filter((a) => a.status === 'active');

  const mutation = useMutation({
    mutationFn: () => applyProfileToBot({
      profileId,
      botId,
      telegramAccountId: accountId || undefined,
    }),
    onSuccess: setResult,
    onError: (err: any) => setError(err.response?.data?.error || 'Apply failed'),
  });

  const selectedProfile = (profiles.data || []).find((p) => p.id === profileId);
  const wantsPicture = !!selectedProfile?.hasPicture;
  const hasNonApiOnlyToggles = !!selectedProfile && (
    selectedProfile.privacy !== 'unset' ||
    selectedProfile.joinGroups !== 'unset' ||
    selectedProfile.inline !== 'unset'
  );
  const showAccountWarning = (wantsPicture || hasNonApiOnlyToggles) && !accountId;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-[rgba(8,7,26,0.9)] backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-[14px] bg-[var(--color-surface-primary)] border border-white/[0.06] shadow-2xl">
        <div className="px-6 py-4 border-b border-white/[0.06]">
          <h2 className="text-[17px] font-semibold text-white">Apply bot profile</h2>
        </div>
        <div className="px-6 py-4 space-y-4">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">Profile</label>
            <select
              value={profileId}
              onChange={(e) => { setProfileId(e.target.value); setResult(null); }}
              className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            >
              <option value="">Choose a profile…</option>
              {(profiles.data || []).map((p) => (
                <option key={p.id} value={p.id}>{p.label}{p.name ? ` — ${p.name}` : ''}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">Telegram account (optional)</label>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            >
              <option value="">— none (Bot API: no picture / privacy / join / inline) —</option>
              {eligibleAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.label} ({a.phoneNumber})</option>
              ))}
            </select>
            {showAccountWarning && (
              <p className="text-[12px] text-amber-400 mt-1">
                This profile sets a profile picture or toggles that Telegram's Bot API has no setter for.
                Pick a Telegram account that owns this bot — the dashboard will use @BotFather (which does
                support all of them) to apply those fields.
              </p>
            )}
          </div>

          {result && (
            <div className="space-y-1">
              <p className="text-[12px] text-slate-400">Applied via {result.via === 'botfather' ? '@BotFather' : 'Bot API'}:</p>
              <ul className="text-[13px] space-y-0.5">
                {Object.entries(result.applied).map(([k, v]) => (
                  <li key={k} className={v ? 'text-emerald-400' : 'text-amber-400'}>
                    {v ? '✓' : '!'} {k}{!v && result.errors[k] ? ` — ${result.errors[k]}` : ''}
                  </li>
                ))}
                {Object.entries(result.errors).filter(([k]) => !(k in result.applied)).map(([k, v]) => (
                  <li key={k} className="text-amber-400">! {k} — {v}</li>
                ))}
              </ul>
            </div>
          )}

          {error && <p className="text-[12px] text-red-400">{error}</p>}
        </div>
        <div className="px-6 py-4 border-t border-white/[0.06] flex items-center justify-end gap-3">
          <button onClick={onClose} className="px-3 py-1.5 text-[13px] text-slate-400 hover:text-white">Close</button>
          <button
            onClick={() => { setError(null); mutation.mutate(); }}
            disabled={!profileId || mutation.isPending}
            className="px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white text-[13px] rounded-lg font-medium disabled:opacity-50"
          >
            {mutation.isPending ? 'Applying…' : 'Apply'}
          </button>
        </div>
      </div>
    </div>
  );
}
