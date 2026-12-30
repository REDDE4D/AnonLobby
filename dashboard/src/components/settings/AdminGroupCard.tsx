// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useBot } from '../../context/BotContext';
import ChangeAdminGroupModal from '../ChangeAdminGroupModal';
import type { Setting } from '../../types';

interface SettingsQueryData {
  settings: Record<string, Setting[]>;
}

/**
 * Card surfaced above the SettingsList for the 'groups' category.
 * Shows the current admin_group_chat_id and opens the existing
 * ChangeAdminGroupModal wired to the new applyAdminGroup API path.
 */
export function AdminGroupCard() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const { currentBot } = useBot();

  const data = qc.getQueryData<SettingsQueryData>(['settings']);
  const groups = data?.settings?.groups ?? [];
  const topics = data?.settings?.topics ?? [];

  const findValue = (key: string): string => {
    const row = [...groups, ...topics].find((s) => s.key === key);
    if (!row) return '';
    return typeof row.value === 'string' ? row.value : String(row.value ?? '');
  };

  const adminGroupChatId = findValue('admin_group_chat_id');
  const currentTopicIds = {
    APPROVAL_TOPIC_ID:  findValue('approval_topic_id'),
    AUDIT_LOG_TOPIC_ID: findValue('audit_log_topic_id'),
    BOT_LOG_TOPIC_ID:   findValue('bot_log_topic_id'),
    FLAG_TOPIC_ID:      findValue('flag_topic_id'),
    PURCHASE_TOPIC_ID:  '', // env-only; not editable here
  };

  if (!currentBot?.id) {
    return null;
  }

  return (
    <>
      <div className="rounded-xl border border-blue-200 dark:border-blue-700/40 bg-blue-50 dark:bg-blue-900/10 p-4 mb-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold mb-1">Admin Group</h3>
            <p className="text-sm text-gray-700 dark:text-gray-300">
              Current chat ID:{' '}
              <code className="font-mono">
                {adminGroupChatId || '(not configured)'}
              </code>
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              Validates the bot's membership and topic IDs together. Atomic update on save.
            </p>
          </div>
          <button
            onClick={() => setOpen(true)}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg whitespace-nowrap"
          >
            Validate &amp; configure
          </button>
        </div>
      </div>

      <ChangeAdminGroupModal
        isOpen={open}
        botId={currentBot.id}
        currentAdminGroupId={adminGroupChatId}
        currentTopicIds={currentTopicIds}
        onClose={() => setOpen(false)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ['settings'] });
        }}
      />
    </>
  );
}
