// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// dashboard/src/pages/BotEnvironmentPage.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BotEnvironmentPage from './BotEnvironmentPage';

vi.mock('../api/envClient', () => ({
  getEnvValues: vi.fn(),
  updateEnvValues: vi.fn(),
}));

vi.mock('../context/BotContext', () => ({
  useBot: () => ({ currentBot: { id: 'b1' } }),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAdmin: true }),
}));

const { getEnvValues } = await import('../api/envClient');

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const allPresent: Record<string, string> = {
  BOT_TOKEN: '***',
  DATABASE_URL: '***',
  REDIS_HOST: 'localhost',
  REDIS_PORT: '6379',
  REDIS_PASSWORD: '***',
  REDIS_DB: '0',
  NODE_ENV: 'production',
  DASHBOARD_JWT_SECRET: '***',
  DASHBOARD_API_KEY: '***',
  INITIAL_ADMIN_TELEGRAM_ID: '12345',
};

describe('BotEnvironmentPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders all 10 bootstrap keys with "set" badges when populated', async () => {
    (getEnvValues as any).mockResolvedValue(allPresent);
    renderWithClient(<BotEnvironmentPage />);

    for (const key of Object.keys(allPresent)) {
      await waitFor(() => {
        expect(screen.getByText(key)).toBeInTheDocument();
      });
    }
    const setBadges = await screen.findAllByText(/^set$/i);
    expect(setBadges).toHaveLength(10);
  });

  it('renders an "unset" badge for missing keys', async () => {
    const { INITIAL_ADMIN_TELEGRAM_ID, ...rest } = allPresent;
    (getEnvValues as any).mockResolvedValue(rest);
    renderWithClient(<BotEnvironmentPage />);

    await waitFor(() => {
      expect(screen.getByText('INITIAL_ADMIN_TELEGRAM_ID')).toBeInTheDocument();
    });
    expect(await screen.findByText(/^unset$/i)).toBeInTheDocument();
  });

  it('opens the RotateBotTokenModal when the Rotate button is clicked', async () => {
    (getEnvValues as any).mockResolvedValue(allPresent);
    renderWithClient(<BotEnvironmentPage />);

    const button = await screen.findByRole('button', { name: /rotate bot_token/i });
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByLabelText(/new token/i)).toBeInTheDocument();
    });
  });
});
