// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// dashboard/src/pages/BotEnvironmentPage.tsx
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';
import { getEnvValues } from '../api/envClient';
import { Button, PageHeader, Badge } from '../components/ui';
import RotateBotTokenModal from '../components/RotateBotTokenModal';

interface BootstrapKey {
  key: string;
  description: string;
  secret?: boolean;
}

const BOOTSTRAP_KEYS: BootstrapKey[] = [
  { key: 'BOT_TOKEN',                 description: 'Telegram bot token from @BotFather.', secret: true },
  { key: 'DATABASE_URL',              description: 'PostgreSQL connection string.', secret: true },
  { key: 'REDIS_HOST',                description: 'Redis hostname for BullMQ.' },
  { key: 'REDIS_PORT',                description: 'Redis port.' },
  { key: 'REDIS_PASSWORD',            description: 'Redis password.', secret: true },
  { key: 'REDIS_DB',                  description: 'Redis database index.' },
  { key: 'NODE_ENV',                  description: '"development" or "production".' },
  { key: 'DASHBOARD_JWT_SECRET',      description: 'JWT signing secret for dashboard sessions.', secret: true },
  { key: 'DASHBOARD_API_KEY',         description: 'API key for bot↔dashboard auth.', secret: true },
  { key: 'INITIAL_ADMIN_TELEGRAM_ID', description: 'Auto-promote first admin (one-shot bootstrap).' },
];

export default function BotEnvironmentPage() {
  const { isAdmin } = useAuth();
  const { currentBot } = useBot();
  const queryClient = useQueryClient();
  const [showRotate, setShowRotate] = useState(false);

  const { data: env = {}, isLoading, error } = useQuery({
    queryKey: ['env-values', currentBot?.id],
    queryFn: () => getEnvValues(currentBot!.id),
    enabled: !!currentBot?.id,
  });

  if (!isAdmin) return <Navigate to="/" replace />;
  if (!currentBot) return <div className="p-8 text-slate-400">No bot selected.</div>;

  return (
    <div className="p-8">
      <PageHeader
        title="Bootstrap secrets"
        description="The only env vars still required at the bootstrap layer. Edit them on the host in .env. Other operator settings live under Settings."
      />

      {isLoading && <p className="text-slate-400">Loading…</p>}
      {error && (
        <p className="text-red-400" role="alert">
          Failed to load environment.
        </p>
      )}

      {!isLoading && !error && (
        <ul className="divide-y divide-slate-800 border border-slate-800 rounded-md mb-6">
          {BOOTSTRAP_KEYS.map(({ key, description, secret }) => {
            const value = (env as Record<string, string>)[key];
            const present = value !== undefined && value !== '';
            return (
              <li key={key} className="p-4 flex items-start justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-medium text-slate-200">{key}</span>
                    {secret && <Badge variant="danger">secret</Badge>}
                  </div>
                  <p className="text-sm text-slate-500 mt-1">{description}</p>
                </div>
                <Badge variant={present ? 'success' : 'neutral'}>
                  {present ? 'set' : 'unset'}
                </Badge>
              </li>
            );
          })}
        </ul>
      )}

      <Button onClick={() => setShowRotate(true)}>Rotate BOT_TOKEN</Button>

      <RotateBotTokenModal
        isOpen={showRotate}
        botId={currentBot.id}
        onClose={() => setShowRotate(false)}
        onSuccess={({ restarted }) => {
          queryClient.invalidateQueries({ queryKey: ['env-values', currentBot.id] });
          alert(
            restarted
              ? 'BOT_TOKEN rotated and bot restarted.'
              : 'BOT_TOKEN rotated, but the restart did not complete — check bot status.'
          );
        }}
      />
    </div>
  );
}
