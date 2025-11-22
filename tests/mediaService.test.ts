/**
 * Unit tests for mediaService
 * Tests message type detection and file data extraction
 */

// Mock database module before imports
jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));

import { isMediaType } from '../src/bot/services/mediaService';
import { MessageType } from '../src/types/database';

describe('Media Service', () => {
  describe('isMediaType', () => {
    it('should return false for text messages', () => {
      expect(isMediaType('text')).toBe(false);
    });

    it('should return true for photo messages', () => {
      expect(isMediaType('photo')).toBe(true);
    });

    it('should return true for video messages', () => {
      expect(isMediaType('video')).toBe(true);
    });

    it('should return true for document messages', () => {
      expect(isMediaType('document')).toBe(true);
    });

    it('should return true for audio messages', () => {
      expect(isMediaType('audio')).toBe(true);
    });

    it('should return true for voice messages', () => {
      expect(isMediaType('voice')).toBe(true);
    });

    it('should return true for animation messages', () => {
      expect(isMediaType('animation')).toBe(true);
    });

    it('should return true for sticker messages', () => {
      expect(isMediaType('sticker')).toBe(true);
    });

    it('should return true for video_note messages', () => {
      expect(isMediaType('video_note')).toBe(true);
    });
  });

  describe('Message Type Validation', () => {
    const mediaTypes: MessageType[] = [
      'photo',
      'video',
      'document',
      'audio',
      'voice',
      'animation',
      'sticker',
      'video_note',
    ];

    it('should correctly identify all media types', () => {
      mediaTypes.forEach((type) => {
        expect(isMediaType(type)).toBe(true);
      });
    });

    it('should have exactly one non-media type (text)', () => {
      const allTypes: MessageType[] = [...mediaTypes, 'text'];
      const nonMediaTypes = allTypes.filter((type) => !isMediaType(type));
      expect(nonMediaTypes).toEqual(['text']);
    });
  });
});
