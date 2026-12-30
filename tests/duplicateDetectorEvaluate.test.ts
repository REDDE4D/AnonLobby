// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/utils/settingsManager', () => ({
  settingsManager: {
    get: jest.fn().mockReturnValue(undefined),
    getDuplicateDetectionEnabled: jest.fn().mockReturnValue(true),
    getDuplicateDetectionWindowMinutes: jest.fn().mockReturnValue(30),
    getDuplicateDetectionWindowDays: jest.fn().mockReturnValue(7),
    getCrossUserDuplicateEnabled: jest.fn().mockReturnValue(true),
    getCrossUserDuplicateWindowDays: jest.fn().mockReturnValue(30),
    getCrossUserDuplicateAction: jest.fn().mockReturnValue('silent_block'),
  },
}));

jest.mock('../src/bot/services/mediaService', () => ({
  isMediaType: (t: string) => ['photo', 'video', 'animation'].includes(t),
  extractFileData: jest.fn(),
  checkDuplicateFile: jest.fn(),
  checkCrossUserDuplicateFile: jest.fn(),
  checkPreviouslyRejectedMedia: jest.fn(),
}));

import {
  isMediaType,
  extractFileData,
  checkDuplicateFile,
  checkCrossUserDuplicateFile,
} from '../src/bot/services/mediaService';
import { settingsManager } from '../src/utils/settingsManager';
import { evaluateDuplicate } from '../src/bot/middleware/relay/duplicateDetector';

const mockExtract = extractFileData as jest.MockedFunction<typeof extractFileData>;
const mockSelf = checkDuplicateFile as jest.MockedFunction<typeof checkDuplicateFile>;
const mockCross = checkCrossUserDuplicateFile as jest.MockedFunction<typeof checkCrossUserDuplicateFile>;

describe('evaluateDuplicate', () => {
  const fakeMsg = { message_id: 1 } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    mockExtract.mockReturnValue({ file_id: 'f', file_unique_id: 'u', file_size: 0 } as any);
    mockSelf.mockResolvedValue(null);
    mockCross.mockResolvedValue(null);
  });

  it('returns null for non-media', async () => {
    const result = await evaluateDuplicate(42, fakeMsg, 'text' as any);
    expect(result).toBeNull();
    expect(mockSelf).not.toHaveBeenCalled();
    expect(mockCross).not.toHaveBeenCalled();
  });

  it('returns tier 0 hit when self-dupe matches', async () => {
    mockSelf.mockResolvedValueOnce({ id: 10 } as any);
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toEqual({ tier: 0, previousMessageId: 10, action: 'silent_block' });
    expect(mockCross).not.toHaveBeenCalled();
  });

  it('falls through to tier 1 when self-dupe misses', async () => {
    mockSelf.mockResolvedValueOnce(null);
    mockCross.mockResolvedValueOnce({ id: 77 } as any);
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toEqual({ tier: 1, previousMessageId: 77, action: 'silent_block' });
  });

  it('reports the configured action on tier 1 hit', async () => {
    (settingsManager.getCrossUserDuplicateAction as jest.Mock).mockReturnValueOnce('block_no_quota');
    mockCross.mockResolvedValueOnce({ id: 77 } as any);
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toEqual({ tier: 1, previousMessageId: 77, action: 'block_no_quota' });
  });

  it('skips tier 1 when cross_user_duplicate_enabled=false', async () => {
    (settingsManager.getCrossUserDuplicateEnabled as jest.Mock).mockReturnValueOnce(false);
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toBeNull();
    expect(mockCross).not.toHaveBeenCalled();
  });

  it('returns null when both tiers miss', async () => {
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toBeNull();
  });
});
