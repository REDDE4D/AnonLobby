// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// dashboard/src/components/RotateBotTokenModal.tsx
import { useState } from 'react';
import { Modal, Button, Input } from './ui';
import { updateEnvValues } from '../api/envClient';

interface RotateBotTokenModalProps {
  isOpen: boolean;
  botId: string;
  onClose: () => void;
  onSuccess?: (result: { restarted: boolean }) => void;
}

const TOKEN_REGEX = /^\d+:[A-Za-z0-9_-]{30,}$/;

export default function RotateBotTokenModal({
  isOpen,
  botId,
  onClose,
  onSuccess,
}: RotateBotTokenModalProps) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const valid = TOKEN_REGEX.test(token);

  async function handleSubmit() {
    setError(null);
    setSubmitting(true);
    try {
      const result = await updateEnvValues(botId, { BOT_TOKEN: token }, true);
      if (!result.success) {
        const first = result.errors?.[0]?.error ?? 'Rotation failed';
        setError(first);
        return;
      }
      onSuccess?.({ restarted: result.restarted });
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.error ?? err?.message ?? 'Rotation failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Rotate BOT_TOKEN"
      size="md"
      footer={
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={!valid || submitting}>
            {submitting ? 'Rotating…' : 'Rotate'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-400">
          This replaces <code>BOT_TOKEN</code> in <code>.env</code> and restarts the bot.
          Active webhook sessions will reconnect.
        </p>
        <label className="block">
          <span className="block text-sm font-medium text-slate-300 mb-1">New token</span>
          <Input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="123456789:AA..."
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
