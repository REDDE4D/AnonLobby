/**
 * ReplaceTokenModal — pick a saved Telegram account, talk to @BotFather to
 * revoke the bot's current token, write the new one to its .env, and restart.
 */

import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import {
  listTelegramAccounts,
  replaceBotToken,
  type TelegramAccount,
} from '../api/telegramAccountApi';

interface Props {
  botId: string;
  onClose: () => void;
  onReplaced: () => void;
}

export default function ReplaceTokenModal({ botId, onClose, onReplaced }: Props) {
  const [accountId, setAccountId] = useState('');
  const [restart, setRestart] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const accountsQuery = useQuery({
    queryKey: ['telegram-accounts'],
    queryFn: listTelegramAccounts,
  });
  const eligible: TelegramAccount[] = (accountsQuery.data || []).filter((a) => a.status === 'active');

  const mutation = useMutation({
    mutationFn: () => replaceBotToken({ botId, telegramAccountId: accountId, restart }),
    onSuccess: (res) => {
      if (res.success) onReplaced();
      else setError(res.error || 'Failed to replace token');
    },
    onError: (err: any) => setError(err.response?.data?.error || 'Failed to replace token'),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-[rgba(8,7,26,0.9)] backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-[14px] bg-[var(--color-surface-primary)] border border-white/[0.06] shadow-2xl">
        <div className="px-6 py-4 border-b border-white/[0.06]">
          <h2 className="text-[17px] font-semibold text-white">Replace bot token</h2>
        </div>
        <div className="px-6 py-4 space-y-4">
          <p className="text-[13px] text-slate-400">
            This sends <code>/revoke</code> to @BotFather as the chosen Telegram account, captures the new
            token, and writes it to the bot's <code>.env</code>. The old token is invalidated by Telegram —
            existing webhook polling will fail until the bot restarts.
          </p>
          <div>
            <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">
              Telegram account
            </label>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            >
              <option value="">Choose the account that owns this bot…</option>
              {eligible.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({a.phoneNumber})
                </option>
              ))}
            </select>
            {accountsQuery.data && eligible.length === 0 && (
              <p className="text-[12px] text-amber-400 mt-1">
                No active Telegram accounts. Add one under Administration → Telegram Accounts.
              </p>
            )}
          </div>
          <label className="flex items-center gap-2 text-[13px] text-slate-300">
            <input
              type="checkbox"
              checked={restart}
              onChange={(e) => setRestart(e.target.checked)}
              className="rounded"
            />
            Restart bot after replacing the token
          </label>
          {error && <p className="text-[12px] text-red-400">{error}</p>}
        </div>
        <div className="px-6 py-4 border-t border-white/[0.06] flex items-center justify-end gap-3">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-[13px] text-slate-400 hover:text-white"
          >
            Cancel
          </button>
          <button
            onClick={() => { setError(null); mutation.mutate(); }}
            disabled={!accountId || mutation.isPending}
            className="px-4 py-2 bg-purple-500 hover:bg-purple-600 text-white text-[13px] rounded-lg font-medium disabled:opacity-50"
          >
            {mutation.isPending ? 'Talking to BotFather…' : 'Replace token'}
          </button>
        </div>
      </div>
    </div>
  );
}
