// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { formatSettingValueForDisplay } from '../src/bot/services/settingsService';

describe('formatSettingValueForDisplay', () => {
  it('masks is_secret settings', () => {
    const setting: any = {
      key: 'test_secret',
      value: '"super-secret-token"',
      type: 'string',
      is_secret: true,
    };
    expect(formatSettingValueForDisplay(setting)).toBe('••••••');
  });

  it('does not mask non-secret settings', () => {
    // pg returns parsed JSONB values: a 'string' setting comes back as a JS string,
    // not as a JSON-encoded string with embedded quotes.
    const setting: any = {
      key: 'lobby_name',
      value: 'My Lobby',
      type: 'string',
      is_secret: false,
    };
    expect(formatSettingValueForDisplay(setting)).toBe('My Lobby');
  });
});
