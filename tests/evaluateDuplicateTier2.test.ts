// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/bot/services/mediaService', () => ({
  __esModule: true,
  isMediaType: jest.fn(),
  extractFileData: jest.fn(),
  checkDuplicateFile: jest.fn(),
  checkCrossUserDuplicateFile: jest.fn(),
  checkPreviouslyRejectedMedia: jest.fn(),
  findSimilarByPerceptualHash: jest.fn(),
  findSimilarByFrameHashes: jest.fn(),
}));
jest.mock('../src/bot/services/dedupeWhitelistService', () => ({
  isWhitelisted: jest.fn(),
}));
jest.mock('../src/bot/services/blockedMediaService', () => ({
  isMediaBlocked: jest.fn(),
}));
jest.mock('../src/db', () => ({
  queryOne: jest.fn(),
}));
jest.mock('../src/utils/settingsManager', () => ({
  settingsManager: {
    get: jest.fn().mockReturnValue(undefined),
    getDuplicateDetectionEnabled: jest.fn().mockReturnValue(true),
    getDuplicateDetectionWindowMinutes: jest.fn().mockReturnValue(30),
    getDuplicateDetectionWindowDays: jest.fn().mockReturnValue(7),
    getCrossUserDuplicateEnabled: jest.fn().mockReturnValue(true),
    getCrossUserDuplicateWindowDays: jest.fn().mockReturnValue(30),
    getCrossUserDuplicateAction: jest.fn().mockReturnValue('silent_block'),
    getPerceptualDedupeEnabled: jest.fn().mockReturnValue(true),
    getPerceptualDedupeWindowDays: jest.fn().mockReturnValue(30),
    getPerceptualDedupeHammingThresholdImages: jest.fn().mockReturnValue(6),
    getPerceptualDedupeHammingThresholdVideos: jest.fn().mockReturnValue(8),
  },
}));

import { evaluateDuplicate } from '../src/bot/middleware/relay/duplicateDetector';
import {
  isMediaType,
  extractFileData,
  checkDuplicateFile,
  checkCrossUserDuplicateFile,
  findSimilarByPerceptualHash,
} from '../src/bot/services/mediaService';
import { isWhitelisted } from '../src/bot/services/dedupeWhitelistService';
import { queryOne } from '../src/db';

const fakeMsg = { message_id: 1 } as any;

beforeEach(() => jest.clearAllMocks());

describe('evaluateDuplicate — tier 2 (perceptual hash, images)', () => {
  it('returns tier 2 when tiers 0/1 miss and pHash finds a hit', async () => {
    (isMediaType as jest.Mock).mockReturnValue(true);
    (extractFileData as jest.Mock).mockReturnValue({
      file_unique_id: 'fu',
      file_id: 'tg',
    });
    (checkDuplicateFile as jest.Mock).mockResolvedValue(null);
    (checkCrossUserDuplicateFile as jest.Mock).mockResolvedValue(null);
    (findSimilarByPerceptualHash as jest.Mock).mockResolvedValue({
      id: 42,
      phash: Buffer.alloc(8),
      first_seen_at: new Date(),
    });
    (isWhitelisted as jest.Mock).mockResolvedValue(false);
    (queryOne as jest.Mock).mockResolvedValue({ id: 7777 });

    const result = await evaluateDuplicate(
      999, // userId
      fakeMsg,
      'photo',
      { newFileId: 100, newPhash: Buffer.alloc(8) }
    );
    expect(result?.tier).toBe(2);
    expect((result as any).previousFileId).toBe(42);
    expect(result?.previousMessageId).toBe(7777);
  });

  it('does not fire tier 2 for non-image media types', async () => {
    (isMediaType as jest.Mock).mockReturnValue(true);
    (extractFileData as jest.Mock).mockReturnValue({
      file_unique_id: 'fu',
      file_id: 'tg',
    });
    (checkDuplicateFile as jest.Mock).mockResolvedValue(null);
    (checkCrossUserDuplicateFile as jest.Mock).mockResolvedValue(null);

    const result = await evaluateDuplicate(999, fakeMsg, 'video', {
      newFileId: 100,
      newPhash: Buffer.alloc(8),
    });
    expect(result).toBeNull();
    expect(findSimilarByPerceptualHash).not.toHaveBeenCalled();
  });

  it('does not fire tier 2 when the hash is not provided (caller did not compute)', async () => {
    (isMediaType as jest.Mock).mockReturnValue(true);
    (extractFileData as jest.Mock).mockReturnValue({
      file_unique_id: 'fu',
      file_id: 'tg',
    });
    (checkDuplicateFile as jest.Mock).mockResolvedValue(null);
    (checkCrossUserDuplicateFile as jest.Mock).mockResolvedValue(null);

    const result = await evaluateDuplicate(999, fakeMsg, 'photo');
    expect(result).toBeNull();
    expect(findSimilarByPerceptualHash).not.toHaveBeenCalled();
  });

  it('honors whitelist — skips a hit if the pair is whitelisted', async () => {
    (isMediaType as jest.Mock).mockReturnValue(true);
    (extractFileData as jest.Mock).mockReturnValue({
      file_unique_id: 'fu',
      file_id: 'tg',
    });
    (checkDuplicateFile as jest.Mock).mockResolvedValue(null);
    (checkCrossUserDuplicateFile as jest.Mock).mockResolvedValue(null);
    (findSimilarByPerceptualHash as jest.Mock).mockResolvedValue({
      id: 42,
      phash: Buffer.alloc(8),
      first_seen_at: new Date(),
    });
    (isWhitelisted as jest.Mock).mockResolvedValue(true);

    const result = await evaluateDuplicate(999, fakeMsg, 'photo', {
      newFileId: 100,
      newPhash: Buffer.alloc(8),
    });
    expect(result).toBeNull();
  });

  it('respects perceptual_dedupe_enabled=false', async () => {
    const sm = require('../src/utils/settingsManager').settingsManager;
    sm.getPerceptualDedupeEnabled.mockReturnValueOnce(false);
    (isMediaType as jest.Mock).mockReturnValue(true);
    (extractFileData as jest.Mock).mockReturnValue({
      file_unique_id: 'fu',
      file_id: 'tg',
    });
    (checkDuplicateFile as jest.Mock).mockResolvedValue(null);
    (checkCrossUserDuplicateFile as jest.Mock).mockResolvedValue(null);

    const result = await evaluateDuplicate(999, fakeMsg, 'photo', {
      newFileId: 100,
      newPhash: Buffer.alloc(8),
    });
    expect(result).toBeNull();
    expect(findSimilarByPerceptualHash).not.toHaveBeenCalled();
  });

  it('skips the hit when no surviving message references the matched file', async () => {
    (isMediaType as jest.Mock).mockReturnValue(true);
    (extractFileData as jest.Mock).mockReturnValue({
      file_unique_id: 'fu',
      file_id: 'tg',
    });
    (checkDuplicateFile as jest.Mock).mockResolvedValue(null);
    (checkCrossUserDuplicateFile as jest.Mock).mockResolvedValue(null);
    (findSimilarByPerceptualHash as jest.Mock).mockResolvedValue({
      id: 42,
      phash: Buffer.alloc(8),
      first_seen_at: new Date(),
    });
    (isWhitelisted as jest.Mock).mockResolvedValue(false);
    (queryOne as jest.Mock).mockResolvedValue(null);

    const result = await evaluateDuplicate(999, fakeMsg, 'photo', {
      newFileId: 100,
      newPhash: Buffer.alloc(8),
    });
    expect(result).toBeNull();
  });
});

describe('evaluateDuplicate — tier 2 (videos)', () => {
  const mockedSettings = require('../src/utils/settingsManager').settingsManager;
  beforeEach(() => {
    jest.clearAllMocks();
    mockedSettings.getDuplicateDetectionEnabled?.mockReturnValue?.(true);
    mockedSettings.getCrossUserDuplicateEnabled?.mockReturnValue?.(true);
    mockedSettings.getPerceptualDedupeEnabled?.mockReturnValue?.(true);
    mockedSettings.getPerceptualDedupeWindowDays?.mockReturnValue?.(30);
    mockedSettings.getPerceptualDedupeHammingThresholdImages?.mockReturnValue?.(6);
    mockedSettings.getPerceptualDedupeHammingThresholdVideos?.mockReturnValue?.(8);
  });

  it('returns tier 2 for a video when findSimilarByFrameHashes hits', async () => {
    const ms = require('../src/bot/services/mediaService');
    (ms.isMediaType as jest.Mock).mockReturnValue(true);
    (ms.extractFileData as jest.Mock).mockReturnValue({
      file_unique_id: 'fu',
      file_id: 'tg',
    });
    (ms.checkDuplicateFile as jest.Mock).mockResolvedValue(null);
    (ms.checkCrossUserDuplicateFile as jest.Mock).mockResolvedValue(null);
    (ms.findSimilarByFrameHashes as jest.Mock).mockResolvedValue({
      id: 77,
      frame_hashes: [Buffer.alloc(8)],
      first_seen_at: new Date(),
    });
    const ws = require('../src/bot/services/dedupeWhitelistService');
    (ws.isWhitelisted as jest.Mock).mockResolvedValue(false);
    const db = require('../src/db');
    (db.queryOne as jest.Mock).mockResolvedValue({ id: 1234 });

    const { evaluateDuplicate } = require('../src/bot/middleware/relay/duplicateDetector');
    const result = await evaluateDuplicate(999, { message_id: 1 } as any, 'video', {
      newFileId: 100,
      newFrameHashes: [Buffer.alloc(8), Buffer.alloc(8)],
    });
    expect(result?.tier).toBe(2);
    expect((result as any).previousFileId).toBe(77);
  });

  it('falls through when video tier2Ctx is missing', async () => {
    const ms = require('../src/bot/services/mediaService');
    (ms.isMediaType as jest.Mock).mockReturnValue(true);
    (ms.extractFileData as jest.Mock).mockReturnValue({
      file_unique_id: 'fu',
      file_id: 'tg',
    });
    (ms.checkDuplicateFile as jest.Mock).mockResolvedValue(null);
    (ms.checkCrossUserDuplicateFile as jest.Mock).mockResolvedValue(null);

    const { evaluateDuplicate } = require('../src/bot/middleware/relay/duplicateDetector');
    const result = await evaluateDuplicate(999, { message_id: 1 } as any, 'video');
    expect(result).toBeNull();
    expect(ms.findSimilarByFrameHashes).not.toHaveBeenCalled();
  });

  it('animation and video_note use the video tier-2 branch', async () => {
    const ms = require('../src/bot/services/mediaService');
    (ms.isMediaType as jest.Mock).mockReturnValue(true);
    (ms.extractFileData as jest.Mock).mockReturnValue({
      file_unique_id: 'fu',
      file_id: 'tg',
    });
    (ms.checkDuplicateFile as jest.Mock).mockResolvedValue(null);
    (ms.checkCrossUserDuplicateFile as jest.Mock).mockResolvedValue(null);
    (ms.findSimilarByFrameHashes as jest.Mock).mockResolvedValue(null);

    const { evaluateDuplicate } = require('../src/bot/middleware/relay/duplicateDetector');
    await evaluateDuplicate(999, { message_id: 1 } as any, 'animation', {
      newFileId: 100,
      newFrameHashes: [Buffer.alloc(8)],
    });
    await evaluateDuplicate(999, { message_id: 1 } as any, 'video_note', {
      newFileId: 101,
      newFrameHashes: [Buffer.alloc(8)],
    });
    expect(ms.findSimilarByFrameHashes).toHaveBeenCalledTimes(2);
    expect(ms.findSimilarByPerceptualHash).not.toHaveBeenCalled();
  });
});
