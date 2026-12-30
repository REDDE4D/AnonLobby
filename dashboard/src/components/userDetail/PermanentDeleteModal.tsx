// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { permanentDeleteUser } from '../../api/client';

interface PermanentDeleteModalProps {
  userId: number;
  alias: string;
  onClose: () => void;
  onDeleted: () => void;
}

export default function PermanentDeleteModal({ userId, alias, onClose, onDeleted }: PermanentDeleteModalProps) {
  const [confirmAlias, setConfirmAlias] = useState('');

  const deleteMutation = useMutation({
    mutationFn: () => permanentDeleteUser(userId),
    onSuccess: () => onDeleted(),
  });

  const isConfirmed = confirmAlias === alias;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <h3 className="text-[16px] font-semibold text-red-400 mb-4">Permanently Delete User</h3>

        <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-300 text-[13px] mb-4">
          <p className="font-medium mb-1">This action cannot be undone.</p>
          <p>This will permanently erase all data for <span className="font-mono font-medium text-white">{alias}</span> including messages, blocks, warnings, bans, and all moderation history.</p>
        </div>

        <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">
          Type <span className="font-mono text-red-400">{alias}</span> to confirm
        </label>
        <input
          type="text"
          value={confirmAlias}
          onChange={(e) => setConfirmAlias(e.target.value)}
          placeholder={alias}
          className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white mb-4 focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-500/50"
          autoFocus
        />

        {deleteMutation.isError && (
          <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">
            {(deleteMutation.error as any)?.response?.data?.error || 'Failed to delete user'}
          </div>
        )}

        <div className="flex gap-3">
          <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
            Cancel
          </button>
          <button
            onClick={() => deleteMutation.mutate()}
            disabled={!isConfirmed || deleteMutation.isPending}
            className="flex-1 px-4 py-2.5 bg-red-500 text-white text-[13px] font-medium rounded-lg hover:bg-red-600 disabled:opacity-50 transition-all"
          >
            {deleteMutation.isPending ? 'Deleting...' : 'Permanently Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
