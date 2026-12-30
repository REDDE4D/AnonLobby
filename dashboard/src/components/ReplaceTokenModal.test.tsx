// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ReplaceTokenModal from './ReplaceTokenModal';

vi.mock('../api/telegramAccountApi', async () => {
  const actual = await vi.importActual<any>('../api/telegramAccountApi');
  return {
    ...actual,
    listTelegramAccounts: vi.fn().mockResolvedValue([]),
    replaceBotToken: vi.fn(),
  };
});
vi.mock('../api/botProfileApi', () => ({ listBotProfiles: vi.fn().mockResolvedValue([]) }));
vi.mock('../api/botClient', () => ({
  getBots: vi.fn().mockResolvedValue({ bots: [{ id: 'b1', telegramBotUsername: 'PulseBoysBot' }] }),
}));

const { replaceBotToken } = await import('../api/telegramAccountApi');

function renderModal() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onReplaced = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <ReplaceTokenModal botId="b1" onClose={vi.fn()} onReplaced={onReplaced} />
    </QueryClientProvider>,
  );
  return { onReplaced };
}

const VALID_TOKEN = '1234567890:abcdefghij1234567890abcdefghij1234';

describe('ReplaceTokenModal — repoint confirmation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows a repoint confirmation on username_mismatch and resubmits with allowIdentityChange', async () => {
    (replaceBotToken as any)
      .mockRejectedValueOnce({
        response: { data: { code: 'username_mismatch', pastedUsername: 'PulseBoyBot', oldUsername: 'PulseBoysBot' } },
      })
      .mockResolvedValueOnce({ success: true, botUsername: 'PulseBoyBot' });

    const { onReplaced } = renderModal();

    fireEvent.click(screen.getByRole('button', { name: /paste token/i }));
    fireEvent.change(screen.getByLabelText(/bot token/i), { target: { value: VALID_TOKEN } });
    fireEvent.click(screen.getByRole('button', { name: /^save token$/i }));

    const repointBtn = await screen.findByRole('button', { name: /repoint anyway/i });
    expect(screen.getAllByText(/PulseBoyBot/).length).toBeGreaterThan(0);

    fireEvent.click(repointBtn);

    await waitFor(() => {
      expect(replaceBotToken).toHaveBeenLastCalledWith(
        expect.objectContaining({ mode: 'manual', allowIdentityChange: true }),
      );
    });
    await waitFor(() => expect(onReplaced).toHaveBeenCalled());
  });
});
