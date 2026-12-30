// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useBot } from '../../context/BotContext';
import { copyUserToBot } from '../../api/client';
import type { CopyUserResponse } from '../../api/client';

interface CopyToBotModalProps {
  telegramId: number;
  alias: string;
  onClose: () => void;
}

export default function CopyToBotModal({ telegramId, alias, onClose }: CopyToBotModalProps) {
  const { bots, currentBot } = useBot();
  const [targetBotId, setTargetBotId] = useState('');
  const [conflict, setConflict] = useState<CopyUserResponse['conflict'] | null>(null);
  const [successMessage, setSuccessMessage] = useState('');

  const availableBots = bots.filter(b => b.id !== currentBot?.id && b.status === 'connected');

  const copyMutation = useMutation({
    mutationFn: (overwrite: boolean) => copyUserToBot({
      telegramId,
      sourceBotId: currentBot!.id,
      targetBotId,
      overwrite,
    }),
    onSuccess: (data) => {
      if (!data.success && data.error === 'user_exists' && data.conflict) {
        setConflict(data.conflict);
        return;
      }
      if (!data.success && data.error === 'alias_taken') {
        return;
      }
      const targetBot = bots.find(b => b.id === targetBotId);
      setSuccessMessage(`User copied to ${targetBot?.lobbyName || targetBot?.name || 'target bot'}`);
      setConflict(null);
    },
  });

  const errorMessage = copyMutation.data?.error === 'alias_taken'
    ? `Alias "${alias}" is already taken by a different user in the target bot`
    : copyMutation.error
      ? (copyMutation.error as any)?.response?.data?.error || 'Failed to copy user'
      : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <h3 className="text-[16px] font-semibold text-white mb-4">Copy User to Bot</h3>

        {successMessage ? (
          <>
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[13px] mb-4">
              {successMessage}
            </div>
            <button onClick={onClose} className="w-full px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
              Close
            </button>
          </>
        ) : conflict ? (
          <>
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[13px] mb-4">
              <p className="font-medium mb-1">User already exists in target bot</p>
              <p>Alias: <span className="font-mono">{conflict.existingUser.alias}</span> (Rep: {conflict.existingUser.reputation})</p>
              <p className="mt-2">Overwrite their profile data?</p>
            </div>
            {errorMessage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">{errorMessage}</div>
            )}
            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
                Cancel
              </button>
              <button
                onClick={() => copyMutation.mutate(true)}
                disabled={copyMutation.isPending}
                className="flex-1 px-4 py-2.5 bg-amber-500 text-white text-[13px] font-medium rounded-lg hover:bg-amber-600 disabled:opacity-50 transition-all"
              >
                {copyMutation.isPending ? 'Copying...' : 'Overwrite'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[13px] text-[var(--color-text-secondary)] mb-4">
              Copy <span className="font-medium text-white">{alias}</span> (ID: {telegramId}) to another bot.
            </p>

            <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">
              Target Bot
            </label>
            <select
              value={targetBotId}
              onChange={(e) => setTargetBotId(e.target.value)}
              className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="">Select a bot...</option>
              {availableBots.map(bot => (
                <option key={bot.id} value={bot.id}>{bot.lobbyName || bot.name}</option>
              ))}
            </select>

            {errorMessage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">{errorMessage}</div>
            )}

            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
                Cancel
              </button>
              <button
                onClick={() => copyMutation.mutate(false)}
                disabled={!targetBotId || copyMutation.isPending}
                className="flex-1 px-4 py-2.5 bg-blue-500 text-white text-[13px] font-medium rounded-lg hover:bg-blue-600 disabled:opacity-50 transition-all"
              >
                {copyMutation.isPending ? 'Copying...' : 'Copy'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
