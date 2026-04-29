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

// Mock fileService to avoid side effects
jest.mock('../src/bot/services/fileService', () => ({
  getOrCreateFile: jest.fn().mockResolvedValue(null),
  getFileById: jest.fn(),
  fileToFileData: jest.fn(),
}));

import { isMediaType, storeMessage } from '../src/bot/services/mediaService';
import { MessageType } from '../src/types/database';
import { queryOne } from '../src/db';

const mockedQueryOne = queryOne as jest.MockedFunction<typeof queryOne>;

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

describe('storeMessage chain_root_id population', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('inserts NULL chain_root_id when message is not a reply', async () => {
    // Single INSERT call returns the new message
    mockedQueryOne.mockResolvedValueOnce({ id: 1 } as any);

    await storeMessage(1, 100, 'text', undefined, undefined, undefined, undefined, null, null);

    // Find the INSERT call
    const insertCall = mockedQueryOne.mock.calls.find((c) =>
      typeof c[0] === 'string' && c[0].includes('INSERT INTO messages')
    );
    expect(insertCall).toBeDefined();
    const params = insertCall![1] as any[];
    // chain_root_id is the LAST parameter in the new INSERT — null when not a reply
    expect(params[params.length - 1]).toBeNull();
  });

  it('looks up parent and copies parent.chain_root_id when present', async () => {
    // First call: parent lookup returns chain_root_id=10
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: 10 } as any);
    // Second call: INSERT returns the new message
    mockedQueryOne.mockResolvedValueOnce({ id: 99 } as any);

    await storeMessage(1, 100, 'text', undefined, undefined, 50, 'alice', null, null);

    // Parent lookup
    expect(mockedQueryOne.mock.calls[0][0]).toContain('SELECT id, chain_root_id FROM messages WHERE id = $1');
    expect(mockedQueryOne.mock.calls[0][1]).toEqual([50]);
    // INSERT — chain_root_id parameter should be 10
    const insertParams = mockedQueryOne.mock.calls[1][1] as any[];
    expect(insertParams[insertParams.length - 1]).toBe(10);
  });

  it('uses parent.id as chain_root_id when parent has no chain_root_id', async () => {
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: null } as any);
    mockedQueryOne.mockResolvedValueOnce({ id: 99 } as any);

    await storeMessage(1, 100, 'text', undefined, undefined, 50, 'alice', null, null);

    const insertParams = mockedQueryOne.mock.calls[1][1] as any[];
    expect(insertParams[insertParams.length - 1]).toBe(50);
  });

  it('inserts NULL chain_root_id when reply target does not exist', async () => {
    mockedQueryOne.mockResolvedValueOnce(null as any);    // parent lookup misses
    mockedQueryOne.mockResolvedValueOnce({ id: 99 } as any);

    await storeMessage(1, 100, 'text', undefined, undefined, 50, 'alice', null, null);

    const insertParams = mockedQueryOne.mock.calls[1][1] as any[];
    expect(insertParams[insertParams.length - 1]).toBeNull();
  });
});
