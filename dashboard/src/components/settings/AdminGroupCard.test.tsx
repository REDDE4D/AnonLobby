// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminGroupCard } from './AdminGroupCard';

vi.mock('../../context/BotContext', () => ({
  useBot: () => ({ currentBot: { id: 'b1', name: 'Test Bot' } }),
}));

vi.mock('../ChangeAdminGroupModal', () => ({
  default: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div data-testid="modal-open">
        <button onClick={onClose}>close</button>
      </div>
    ) : null,
}));

function renderWithSettings(settings: Record<string, any[]>) {
  const qc = new QueryClient();
  qc.setQueryData(['settings'], { settings });
  return render(
    <QueryClientProvider client={qc}>
      <AdminGroupCard />
    </QueryClientProvider>
  );
}

describe('AdminGroupCard', () => {
  it('shows current admin_group_chat_id when set', () => {
    renderWithSettings({
      groups: [{ key: 'admin_group_chat_id', value: '-100abc' }],
    });
    expect(screen.getByText('-100abc')).toBeInTheDocument();
  });

  it('shows "(not configured)" when admin_group_chat_id is empty', () => {
    renderWithSettings({
      groups: [{ key: 'admin_group_chat_id', value: '' }],
    });
    expect(screen.getByText(/not configured/i)).toBeInTheDocument();
  });

  it('opens the modal when the button is clicked', () => {
    renderWithSettings({
      groups: [{ key: 'admin_group_chat_id', value: '-100abc' }],
    });
    expect(screen.queryByTestId('modal-open')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /validate/i }));
    expect(screen.getByTestId('modal-open')).toBeInTheDocument();
  });

  it('closes the modal via onClose', () => {
    renderWithSettings({
      groups: [{ key: 'admin_group_chat_id', value: '-100abc' }],
    });
    fireEvent.click(screen.getByRole('button', { name: /validate/i }));
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByTestId('modal-open')).not.toBeInTheDocument();
  });
});
