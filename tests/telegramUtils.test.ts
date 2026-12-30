// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for telegram utility functions
 * Tests message formatting and HTML escaping
 *
 * NOTE: formatAlias/formatTextMessage/formatMediaCaption now accept roleId: number
 * (not a role string) as the third parameter. Role suffixes (ADMIN, MOD) come from
 * roleCache.getById(roleId).display_tag. The roleCache is mocked below.
 *
 * The functions no longer auto-bold aliases by default; bold is only applied when
 * a reputation score is passed (rank-based styling).
 */

// Mock roleCache before importing any module that transitively imports it
const mockRoleCache = {
  getById: jest.fn(),
  getByName: jest.fn(),
  hasPermission: jest.fn(),
  hasAnyPermission: jest.fn(),
  canModerate: jest.fn(),
  invalidate: jest.fn(),
  isInitialized: jest.fn().mockReturnValue(true),
};

jest.mock('../src/bot/services/roleService', () => ({
  roleCache: mockRoleCache,
  getUserRole: jest.fn(),
  hasPermission: jest.fn(),
  hasAnyPermission: jest.fn(),
  canModerate: jest.fn(),
}));

// Mock settingsManager (used by rankService which is used by formatting)
jest.mock('../src/utils/settingsManager', () => ({
  settingsManager: {
    initialize: jest.fn(),
    get: jest.fn(),
    getWeeklyMediaRequirement: jest.fn().mockReturnValue(25),
    getInitialMediaRequirement: jest.fn().mockReturnValue(5),
    getInitialMediaWindowMinutes: jest.fn().mockReturnValue(30),
  },
}));

import {
  formatAlias,
  formatTextMessage,
  formatMediaCaption,
  escapeHtml,
  escapeMarkdown,
} from '../src/utils/telegram';

// Role ID constants used in tests (matching the mock setup below)
const ROLE_ID_USER = 1;
const ROLE_ID_MOD = 2;
const ROLE_ID_ADMIN = 3;

// Setup roleCache mock responses
function setupRoleMocks() {
  mockRoleCache.getById.mockImplementation((id: number) => {
    if (id === ROLE_ID_MOD) {
      return { id: ROLE_ID_MOD, name: 'mod', display_tag: 'MOD', emoji: null, hierarchy_level: 50 };
    }
    if (id === ROLE_ID_ADMIN) {
      return { id: ROLE_ID_ADMIN, name: 'admin', display_tag: 'ADMIN', emoji: null, hierarchy_level: 100 };
    }
    // Regular user: no display_tag
    return { id: ROLE_ID_USER, name: 'user', display_tag: null, emoji: null, hierarchy_level: 10 };
  });
}

describe('Telegram Utilities', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setupRoleMocks();
  });

  describe('escapeHtml', () => {
    it('should escape ampersands', () => {
      expect(escapeHtml('Tom & Jerry')).toBe('Tom &amp; Jerry');
    });

    it('should escape less than signs', () => {
      expect(escapeHtml('5 < 10')).toBe('5 &lt; 10');
    });

    it('should escape greater than signs', () => {
      expect(escapeHtml('10 > 5')).toBe('10 &gt; 5');
    });

    it('should escape double quotes', () => {
      expect(escapeHtml('He said "hello"')).toBe('He said &quot;hello&quot;');
    });

    it('should escape single quotes', () => {
      expect(escapeHtml("It's working")).toBe('It&#039;s working');
    });

    it('should escape multiple special characters', () => {
      const input = '<script>alert("XSS & stuff")</script>';
      const expected = '&lt;script&gt;alert(&quot;XSS &amp; stuff&quot;)&lt;/script&gt;';
      expect(escapeHtml(input)).toBe(expected);
    });

    it('should handle empty string', () => {
      expect(escapeHtml('')).toBe('');
    });

    it('should handle strings without special characters', () => {
      expect(escapeHtml('Hello World')).toBe('Hello World');
    });

    it('should escape in correct order (ampersand first)', () => {
      // Important: & must be escaped first, otherwise we'd double-escape
      expect(escapeHtml('&lt;')).toBe('&amp;lt;');
    });
  });

  describe('escapeMarkdown', () => {
    it('should escape markdown special characters', () => {
      const specialChars = '_*[]()~`>#+\\-=|{}.!';
      const escaped = escapeMarkdown(specialChars);
      // Note: backslash in input gets escaped to \\
      expect(escaped).toBe('\\_\\*\\[\\]\\(\\)\\~\\`\\>\\#\\+\\\\-\\=\\|\\{\\}\\.\\!');
    });

    it('should handle strings without special characters', () => {
      expect(escapeMarkdown('Hello World')).toBe('Hello World');
    });

    it('should escape underscores for italic prevention', () => {
      expect(escapeMarkdown('user_name')).toBe('user\\_name');
    });

    it('should escape asterisks for bold prevention', () => {
      expect(escapeMarkdown('*important*')).toBe('\\*important\\*');
    });

    it('should handle empty string', () => {
      expect(escapeMarkdown('')).toBe('');
    });
  });

  describe('formatAlias', () => {
    // Third param is now roleId: number (not a role string)
    it('should format alias with rank emoji for regular user (no display_tag)', () => {
      const result = formatAlias('🥉', 'TestUser', ROLE_ID_USER);
      expect(result).toBe('🥉 TestUser');
    });

    it('should add ADMIN suffix for admin role', () => {
      const result = formatAlias('💎', 'AdminUser', ROLE_ID_ADMIN);
      expect(result).toContain('AdminUser');
      expect(result).toContain('ADMIN');
    });

    it('should add MOD suffix for mod role', () => {
      const result = formatAlias('🥇', 'ModUser', ROLE_ID_MOD);
      expect(result).toContain('ModUser');
      expect(result).toContain('MOD');
    });

    it('should work without role parameter', () => {
      const result = formatAlias('🥈', 'TestUser');
      expect(result).toBe('🥈 TestUser');
    });

    it('should handle different rank emojis', () => {
      expect(formatAlias('🔰', 'Newcomer')).toBe('🔰 Newcomer');
      expect(formatAlias('👑', 'Master')).toBe('👑 Master');
      expect(formatAlias('💫', 'Divine')).toBe('💫 Divine');
    });
  });

  describe('formatTextMessage', () => {
    it('should format simple text message', () => {
      const result = formatTextMessage('🥉', 'TestUser', 'Hello world');
      expect(result).toContain('🥉 TestUser');
      expect(result).toContain('Hello world');
    });

    it('should escape HTML in alias', () => {
      const result = formatTextMessage('🥉', '<script>alert(1)</script>', 'Text');
      expect(result).toContain('&lt;script&gt;');
      expect(result).not.toContain('<script>');
    });

    it('should include reply indicator when replying', () => {
      const result = formatTextMessage('🥉', 'Alice', 'Response', 'Bob');
      expect(result).toContain('↩️ In reply to Bob');
      expect(result).toContain('<i>');
    });

    it('should escape HTML in reply alias', () => {
      const result = formatTextMessage('🥉', 'Alice', 'Text', '<script>XSS</script>');
      expect(result).toContain('&lt;script&gt;');
    });

    it('should add admin suffix when roleId is admin', () => {
      const result = formatTextMessage('💎', 'AdminUser', 'Message', undefined, ROLE_ID_ADMIN);
      expect(result).toContain('AdminUser');
      expect(result).toContain('ADMIN');
    });

    it('should add mod suffix when roleId is mod', () => {
      const result = formatTextMessage('🥇', 'ModUser', 'Message', undefined, ROLE_ID_MOD);
      expect(result).toContain('ModUser');
      expect(result).toContain('MOD');
    });

    it('should handle multi-line text', () => {
      const text = 'Line 1\nLine 2\nLine 3';
      const result = formatTextMessage('🥉', 'TestUser', text);
      expect(result).toContain('Line 1\nLine 2\nLine 3');
    });

    it('should separate header and message with double newline', () => {
      const result = formatTextMessage('🥉', 'TestUser', 'Message');
      expect(result).toMatch(/TestUser\n\nMessage/);
    });
  });

  describe('formatMediaCaption', () => {
    it('should format caption without original text', () => {
      const result = formatMediaCaption('🥉', 'TestUser');
      expect(result).toBe('🥉 TestUser');
    });

    it('should include original caption when provided', () => {
      const result = formatMediaCaption('🥉', 'TestUser', 'Photo caption');
      expect(result).toContain('🥉 TestUser');
      expect(result).toContain('Photo caption');
    });

    it('should escape HTML in alias', () => {
      const result = formatMediaCaption('🥉', '<b>Bold</b>');
      expect(result).toContain('&lt;b&gt;Bold&lt;/b&gt;');
    });

    it('should include reply indicator', () => {
      const result = formatMediaCaption('🥉', 'Alice', 'Caption', 'Bob');
      expect(result).toContain('↩️ In reply to Bob');
    });

    it('should add admin suffix when roleId is admin', () => {
      const result = formatMediaCaption('💎', 'AdminUser', 'Caption', undefined, ROLE_ID_ADMIN);
      expect(result).toContain('AdminUser');
      expect(result).toContain('ADMIN');
    });

    it('should handle empty caption string', () => {
      const result = formatMediaCaption('🥉', 'TestUser', '');
      // Empty string should not be added
      expect(result).toBe('🥉 TestUser');
    });

    it('should preserve original caption formatting', () => {
      const caption = 'Line 1\nLine 2';
      const result = formatMediaCaption('🥉', 'TestUser', caption);
      expect(result).toContain('Line 1\nLine 2');
    });
  });

  describe('Role Suffix Integration', () => {
    it('should consistently add role suffix across functions when admin roleId used', () => {
      const aliasResult = formatAlias('🥉', 'User', ROLE_ID_ADMIN);
      const textResult = formatTextMessage('🥉', 'User', 'Text', undefined, ROLE_ID_ADMIN);
      const captionResult = formatMediaCaption('🥉', 'User', undefined, undefined, ROLE_ID_ADMIN);

      expect(aliasResult).toContain('ADMIN');
      expect(textResult).toContain('ADMIN');
      expect(captionResult).toContain('ADMIN');
    });

    it('should handle all numeric role IDs without throwing', () => {
      const roleIds = [ROLE_ID_USER, ROLE_ID_MOD, ROLE_ID_ADMIN];
      roleIds.forEach((roleId) => {
        const result = formatAlias('🥉', 'TestUser', roleId);
        expect(typeof result).toBe('string');
        expect(result).toContain('TestUser');
      });
    });
  });

  describe('XSS Prevention', () => {
    it('should prevent script injection in alias', () => {
      const malicious = '<script>alert("XSS")</script>';
      const result = formatTextMessage('🥉', malicious, 'Text');
      expect(result).not.toContain('<script>');
      expect(result).toContain('&lt;script&gt;');
    });

    it('should prevent HTML injection in reply alias', () => {
      const malicious = '<img src=x onerror=alert(1)>';
      const result = formatTextMessage('🥉', 'Alice', 'Text', malicious);
      expect(result).not.toContain('<img');
      expect(result).toContain('&lt;img');
    });

    it('should handle nested HTML tags', () => {
      const malicious = '<div><span>text</span></div>';
      const result = formatMediaCaption('🥉', malicious);
      expect(result).toContain('&lt;div&gt;');
      expect(result).toContain('&lt;span&gt;');
    });

    it('should not escape message content (only alias)', () => {
      const text = '&amp; &lt; &gt;';
      const result = formatTextMessage('🥉', 'User', text);
      // Message content is passed through as-is
      expect(result).toContain('&amp; &lt; &gt;');
    });
  });

  describe('Edge Cases', () => {
    it('should handle very long aliases', () => {
      const longAlias = 'A'.repeat(100);
      const result = formatAlias('🥉', longAlias);
      expect(result).toContain(longAlias);
    });

    it('should handle Unicode characters in alias', () => {
      const unicodeAlias = '用户名';
      const result = formatAlias('🥉', unicodeAlias);
      expect(result).toBe('🥉 用户名');
    });

    it('should handle emojis in alias', () => {
      const emojiAlias = 'User🎉';
      const result = formatAlias('🥉', emojiAlias);
      expect(result).toBe('🥉 User🎉');
    });

    it('should handle special characters in text', () => {
      const specialText = '© ® ™ € £ ¥';
      const result = formatTextMessage('🥉', 'User', specialText);
      expect(result).toContain(specialText);
    });

    it('should handle newlines in caption', () => {
      const multilineCaption = 'Line 1\n\nLine 2\n\nLine 3';
      const result = formatMediaCaption('🥉', 'User', multilineCaption);
      expect(result).toContain('Line 1\n\nLine 2\n\nLine 3');
    });
  });
});
