/**
 * Unit tests for telegram utility functions
 * Tests message formatting and HTML escaping
 */

import {
  formatAlias,
  formatTextMessage,
  formatMediaCaption,
  escapeHtml,
  escapeMarkdown,
} from '../src/utils/telegram';
import { UserRole } from '../src/types/database';

describe('Telegram Utilities', () => {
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
    it('should format alias with rank emoji for regular user', () => {
      const result = formatAlias('🥉', 'TestUser', 'user');
      expect(result).toBe('🥉 TestUser');
    });

    it('should add ADMIN suffix for admin users', () => {
      const result = formatAlias('💎', 'AdminUser', 'admin');
      expect(result).toBe('💎 AdminUser - ADMIN');
    });

    it('should add MOD suffix for mod users', () => {
      const result = formatAlias('🥇', 'ModUser', 'mod');
      expect(result).toBe('🥇 ModUser - MOD');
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
      expect(result).toContain('🥉 <b>TestUser</b>');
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

    it('should add admin suffix', () => {
      const result = formatTextMessage('💎', 'AdminUser', 'Message', undefined, 'admin');
      expect(result).toContain('AdminUser - ADMIN');
    });

    it('should add mod suffix', () => {
      const result = formatTextMessage('🥇', 'ModUser', 'Message', undefined, 'mod');
      expect(result).toContain('ModUser - MOD');
    });

    it('should handle multi-line text', () => {
      const text = 'Line 1\nLine 2\nLine 3';
      const result = formatTextMessage('🥉', 'TestUser', text);
      expect(result).toContain('Line 1\nLine 2\nLine 3');
    });

    it('should separate header and message with double newline', () => {
      const result = formatTextMessage('🥉', 'TestUser', 'Message');
      expect(result).toMatch(/TestUser<\/b>\n\nMessage/);
    });
  });

  describe('formatMediaCaption', () => {
    it('should format caption without original text', () => {
      const result = formatMediaCaption('🥉', 'TestUser');
      expect(result).toBe('🥉 <b>TestUser</b>');
    });

    it('should include original caption when provided', () => {
      const result = formatMediaCaption('🥉', 'TestUser', 'Photo caption');
      expect(result).toContain('🥉 <b>TestUser</b>');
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

    it('should add admin suffix', () => {
      const result = formatMediaCaption('💎', 'AdminUser', 'Caption', undefined, 'admin');
      expect(result).toContain('AdminUser - ADMIN');
    });

    it('should handle empty caption string', () => {
      const result = formatMediaCaption('🥉', 'TestUser', '');
      // Empty string should not be added
      expect(result).toBe('🥉 <b>TestUser</b>');
    });

    it('should preserve original caption formatting', () => {
      const caption = 'Line 1\nLine 2';
      const result = formatMediaCaption('🥉', 'TestUser', caption);
      expect(result).toContain('Line 1\nLine 2');
    });
  });

  describe('Role Suffix Integration', () => {
    it('should consistently add role suffix across functions', () => {
      const aliasResult = formatAlias('🥉', 'User', 'admin');
      const textResult = formatTextMessage('🥉', 'User', 'Text', undefined, 'admin');
      const captionResult = formatMediaCaption('🥉', 'User', undefined, undefined, 'admin');

      expect(aliasResult).toContain('User - ADMIN');
      expect(textResult).toContain('User - ADMIN');
      expect(captionResult).toContain('User - ADMIN');
    });

    it('should handle all role types', () => {
      const roles: UserRole[] = ['user', 'mod', 'admin'];
      roles.forEach((role) => {
        const result = formatAlias('🥉', 'TestUser', role);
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
