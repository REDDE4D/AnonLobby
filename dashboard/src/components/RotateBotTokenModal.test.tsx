// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// dashboard/src/components/RotateBotTokenModal.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import RotateBotTokenModal from './RotateBotTokenModal';

vi.mock('../api/envClient', () => ({
  updateEnvValues: vi.fn(),
}));

const { updateEnvValues } = await import('../api/envClient');

const baseProps = {
  isOpen: true,
  botId: 'b1',
  onClose: vi.fn(),
  onSuccess: vi.fn(),
};

describe('RotateBotTokenModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('disables the Rotate button when the token field is empty', () => {
    render(<RotateBotTokenModal {...baseProps} />);
    const submit = screen.getByRole('button', { name: /^rotate$/i });
    expect(submit).toBeDisabled();
  });

  it('keeps Rotate disabled when the token does not match the bot-token shape', () => {
    render(<RotateBotTokenModal {...baseProps} />);
    const input = screen.getByLabelText(/new token/i);
    fireEvent.change(input, { target: { value: 'not-a-bot-token' } });
    const submit = screen.getByRole('button', { name: /^rotate$/i });
    expect(submit).toBeDisabled();
  });

  it('enables Rotate once a syntactically valid token is entered', () => {
    render(<RotateBotTokenModal {...baseProps} />);
    const input = screen.getByLabelText(/new token/i);
    fireEvent.change(input, {
      target: { value: '1234567890:abcdefghij1234567890abcdefghij1234' },
    });
    const submit = screen.getByRole('button', { name: /^rotate$/i });
    expect(submit).not.toBeDisabled();
  });

  it('calls updateEnvValues with the new token + restart=true and closes on success', async () => {
    (updateEnvValues as any).mockResolvedValue({
      success: true,
      hotReloadable: [],
      requiresRestart: ['BOT_TOKEN'],
      restarted: true,
    });

    const onClose = vi.fn();
    const onSuccess = vi.fn();
    render(<RotateBotTokenModal {...baseProps} onClose={onClose} onSuccess={onSuccess} />);

    const validToken = '1234567890:abcdefghij1234567890abcdefghij1234';
    fireEvent.change(screen.getByLabelText(/new token/i), { target: { value: validToken } });
    fireEvent.click(screen.getByRole('button', { name: /^rotate$/i }));

    await waitFor(() => {
      expect(updateEnvValues).toHaveBeenCalledWith('b1', { BOT_TOKEN: validToken }, true);
    });
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('renders the server error inline and stays open on failure', async () => {
    (updateEnvValues as any).mockRejectedValue({
      response: { data: { error: 'invalid token format' } },
    });

    const onClose = vi.fn();
    render(<RotateBotTokenModal {...baseProps} onClose={onClose} />);

    const validToken = '1234567890:abcdefghij1234567890abcdefghij1234';
    fireEvent.change(screen.getByLabelText(/new token/i), { target: { value: validToken } });
    fireEvent.click(screen.getByRole('button', { name: /^rotate$/i }));

    await waitFor(() => {
      expect(screen.getByText(/invalid token format/i)).toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});
