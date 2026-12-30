// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ChangeAdminGroupModal from './ChangeAdminGroupModal';

vi.mock('../api/telegramClient', () => ({
  validateAdminGroupAccess: vi.fn(),
  createForumTopics: vi.fn(),
}));
vi.mock('../api/adminGroupClient', () => ({
  applyAdminGroup: vi.fn(),
}));

const { validateAdminGroupAccess } = await import('../api/telegramClient');
const { applyAdminGroup } = await import('../api/adminGroupClient');

const baseProps = {
  botId: 'b1',
  currentAdminGroupId: '',
  currentTopicIds: {
    APPROVAL_TOPIC_ID: '',
    AUDIT_LOG_TOPIC_ID: '',
    BOT_LOG_TOPIC_ID: '',
    FLAG_TOPIC_ID: '',
    PURCHASE_TOPIC_ID: '',
  },
};

describe('ChangeAdminGroupModal — save path', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls applyAdminGroup with chatId + empty topicIds for non-forum group', async () => {
    (validateAdminGroupAccess as any).mockResolvedValue({ valid: true, isForum: false });
    (applyAdminGroup as any).mockResolvedValue({ ok: true, applied: [] });

    const onSaved = vi.fn();
    render(
      <ChangeAdminGroupModal
        isOpen={true}
        onClose={() => {}}
        onSaved={onSaved}
        {...baseProps}
      />
    );

    // Step 1: enter chat id, click Validate
    fireEvent.change(screen.getByPlaceholderText(/-100/), { target: { value: '-100new' } });
    fireEvent.click(screen.getByRole('button', { name: /validate/i }));

    // Step 3: click Save (skips topics step for non-forum)
    await waitFor(() => screen.getByRole('button', { name: /save changes/i }));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(applyAdminGroup).toHaveBeenCalledWith({
        botId: 'b1',
        chatId: '-100new',
        topicIds: {},
      });
      expect(onSaved).toHaveBeenCalled();
    });
  });

  it('shows error and does not call onSaved when applyAdminGroup returns ok=false', async () => {
    (validateAdminGroupAccess as any).mockResolvedValue({ valid: true, isForum: false });
    (applyAdminGroup as any).mockResolvedValue({ ok: false, error: 'Bot is not a member' });

    const onSaved = vi.fn();
    render(
      <ChangeAdminGroupModal
        isOpen={true}
        onClose={() => {}}
        onSaved={onSaved}
        {...baseProps}
      />
    );

    fireEvent.change(screen.getByPlaceholderText(/-100/), { target: { value: '-100bad' } });
    fireEvent.click(screen.getByRole('button', { name: /validate/i }));

    await waitFor(() => screen.getByRole('button', { name: /save changes/i }));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(applyAdminGroup).toHaveBeenCalled();
      expect(screen.getByText(/not a member/i)).toBeInTheDocument();
      expect(onSaved).not.toHaveBeenCalled();
    });
  });
});
