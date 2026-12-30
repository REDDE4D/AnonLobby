// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, Button, Modal } from './ui';
import { clearDedupeData, type ClearDedupeResult } from '../api/moderationApi';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';

/**
 * Admin-only "Danger Zone" control to wipe all duplicate-detection data when
 * switching to a new bot token. Resets tier 0/1 (file_unique_id exact match)
 * and tier 2 (perceptual hashes). Keeps the admin media blocklist and message
 * history. Irreversible.
 */
const ClearDedupeCard: React.FC = () => {
  const { isSuperAdmin, hasPermission } = useAuth();
  const { currentBot } = useBot();
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [result, setResult] = useState<ClearDedupeResult | null>(null);

  const isAdmin =
    isSuperAdmin || (!!currentBot?.id && hasPermission(currentBot.id, 'manage_settings'));

  const mutation = useMutation({
    mutationFn: clearDedupeData,
    onSuccess: (data) => {
      setResult(data.cleared);
      setConfirmOpen(false);
      queryClient.invalidateQueries({ queryKey: ['phash-distribution'] });
    },
  });

  if (!isAdmin) return null;

  return (
    <Card>
      <h3 className="text-lg font-semibold mb-1 text-red-400">Danger Zone</h3>
      <p className="text-sm text-[var(--color-text-secondary)] mb-4">
        Clear all duplicate-detection data for a clean slate when switching to a new bot.
        Wipes file hashes (exact + perceptual), disputes, candidates, and the dedupe
        whitelist. Keeps the blocked-media list and message history. This cannot be undone.
      </p>

      {result && (
        <p className="text-sm text-emerald-400 mb-4">
          Cleared: {result.files} files, {result.disputes} disputes,{' '}
          {result.candidates} candidates, {result.whitelist} whitelist entries.
        </p>
      )}
      {mutation.isError && (
        <p className="text-sm text-red-500 mb-4">Failed to clear dedupe data.</p>
      )}

      <Button variant="danger" onClick={() => setConfirmOpen(true)}>
        Clear duplicate-detection data
      </Button>

      <Modal
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Clear duplicate-detection data?"
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              isLoading={mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              Yes, clear everything
            </Button>
          </div>
        }
      >
        <div className="text-sm text-[var(--color-text-secondary)] space-y-2">
          <p>This permanently deletes:</p>
          <ul className="list-disc pl-5">
            <li>All file hashes (exact <code>file_unique_id</code> + perceptual)</li>
            <li>All cross-user duplicate disputes and candidates</li>
            <li>The dedupe whitelist</li>
          </ul>
          <p>
            The blocked-media list and message history are <strong>kept</strong>. This action
            cannot be undone.
          </p>
        </div>
      </Modal>
    </Card>
  );
};

export default ClearDedupeCard;
