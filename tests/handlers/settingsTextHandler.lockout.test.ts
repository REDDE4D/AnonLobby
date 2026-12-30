// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { WIZARD_LOCKED_KEYS, isWizardLockedKey } from '../../src/bot/handlers/settingsTextHandler';

describe('settingsTextHandler — wizard-locked keys', () => {
  it('isWizardLockedKey returns true for the five wizard-managed keys', () => {
    const expected = [
      'admin_group_chat_id',
      'approval_topic_id',
      'audit_log_topic_id',
      'bot_log_topic_id',
      'flag_topic_id',
    ];
    for (const key of expected) {
      expect(isWizardLockedKey(key)).toBe(true);
    }
  });

  it('isWizardLockedKey returns false for an unrelated key', () => {
    expect(isWizardLockedKey('lobby_name')).toBe(false);
    expect(isWizardLockedKey('queue_enabled')).toBe(false);
    expect(isWizardLockedKey('appeal_enabled')).toBe(false);
  });

  it('WIZARD_LOCKED_KEYS contains exactly the expected five keys', () => {
    expect(WIZARD_LOCKED_KEYS.size).toBe(5);
    expect(WIZARD_LOCKED_KEYS.has('admin_group_chat_id')).toBe(true);
    expect(WIZARD_LOCKED_KEYS.has('approval_topic_id')).toBe(true);
    expect(WIZARD_LOCKED_KEYS.has('audit_log_topic_id')).toBe(true);
    expect(WIZARD_LOCKED_KEYS.has('bot_log_topic_id')).toBe(true);
    expect(WIZARD_LOCKED_KEYS.has('flag_topic_id')).toBe(true);
  });
});
