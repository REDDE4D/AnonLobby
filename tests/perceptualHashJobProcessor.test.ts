// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/bot/services/mediaService', () => ({
  setFilePhash: jest.fn(),
  setFileFrameHashes: jest.fn(),
  markFilePhashStatus: jest.fn(),
}));
jest.mock('../src/bot/services/perceptualHashService', () => ({
  hashImage: jest.fn(),
  hashVideo: jest.fn(),
}));
jest.mock('../src/workers/shared/downloadTelegramFile', () => ({
  downloadTelegramFile: jest.fn(),
}));
jest.mock('../src/utils/settingsManager', () => ({
  settingsManager: {
    getPerceptualDedupeMaxFileMb: jest.fn().mockReturnValue(19),
    getPerceptualDedupeVideoFrameCount: jest.fn().mockReturnValue(5),
  },
}));

import { processPerceptualHashJob } from '../src/workers/processors/perceptualHashJobProcessor';
import {
  setFilePhash,
  setFileFrameHashes,
  markFilePhashStatus,
} from '../src/bot/services/mediaService';
import { hashImage, hashVideo } from '../src/bot/services/perceptualHashService';
import { downloadTelegramFile } from '../src/workers/shared/downloadTelegramFile';

const mockedSetFilePhash = setFilePhash as jest.MockedFunction<typeof setFilePhash>;
const mockedSetFileFrameHashes = setFileFrameHashes as jest.MockedFunction<typeof setFileFrameHashes>;
const mockedMarkStatus = markFilePhashStatus as jest.MockedFunction<typeof markFilePhashStatus>;
const mockedHashImage = hashImage as jest.MockedFunction<typeof hashImage>;
const mockedHashVideo = hashVideo as jest.MockedFunction<typeof hashVideo>;
const mockedDownload = downloadTelegramFile as jest.MockedFunction<typeof downloadTelegramFile>;

function fakeJob(data: {
  fileId: number;
  telegramFileId: string;
  fileSizeBytes?: number;
  mediaType: 'photo' | 'video' | 'animation' | 'video_note';
}) {
  return { id: 'test-job', data } as any;
}

describe('processPerceptualHashJob', () => {
  beforeEach(() => jest.clearAllMocks());

  it('photo path: download → hashImage → setFilePhash', async () => {
    const buf = Buffer.from('img');
    const h = Buffer.alloc(8, 0xaa);
    mockedDownload.mockResolvedValueOnce(buf);
    mockedHashImage.mockResolvedValueOnce(h);

    await processPerceptualHashJob(
      fakeJob({ fileId: 2, telegramFileId: 'tg', mediaType: 'photo' })
    );

    expect(mockedHashImage).toHaveBeenCalledWith(buf);
    expect(mockedSetFilePhash).toHaveBeenCalledWith(2, h);
    expect(mockedSetFileFrameHashes).not.toHaveBeenCalled();
  });

  it('video path: download → hashVideo → setFileFrameHashes', async () => {
    const buf = Buffer.from('vid');
    const frames = [Buffer.alloc(8, 0x01), Buffer.alloc(8, 0x02), Buffer.alloc(8, 0x03)];
    mockedDownload.mockResolvedValueOnce(buf);
    mockedHashVideo.mockResolvedValueOnce(frames);

    await processPerceptualHashJob(
      fakeJob({ fileId: 3, telegramFileId: 'tg', mediaType: 'video' })
    );

    expect(mockedHashVideo).toHaveBeenCalledWith(buf, 5);
    expect(mockedSetFileFrameHashes).toHaveBeenCalledWith(3, frames);
    expect(mockedSetFilePhash).not.toHaveBeenCalled();
  });

  it('animation and video_note also take the video path', async () => {
    mockedDownload.mockResolvedValue(Buffer.from('x'));
    mockedHashVideo.mockResolvedValue([Buffer.alloc(8)]);

    await processPerceptualHashJob(
      fakeJob({ fileId: 10, telegramFileId: 'a', mediaType: 'animation' })
    );
    await processPerceptualHashJob(
      fakeJob({ fileId: 11, telegramFileId: 'b', mediaType: 'video_note' })
    );

    expect(mockedHashVideo).toHaveBeenCalledTimes(2);
    expect(mockedSetFileFrameHashes).toHaveBeenCalledTimes(2);
  });

  it('skips files larger than max regardless of mediaType', async () => {
    await processPerceptualHashJob(
      fakeJob({
        fileId: 1,
        telegramFileId: 'X',
        fileSizeBytes: 50 * 1024 * 1024,
        mediaType: 'video',
      })
    );
    expect(mockedMarkStatus).toHaveBeenCalledWith(1, 'skipped');
    expect(mockedDownload).not.toHaveBeenCalled();
  });

  it('marks failed and rethrows on download error (any mediaType)', async () => {
    mockedDownload.mockRejectedValueOnce(new Error('404'));
    await expect(
      processPerceptualHashJob(
        fakeJob({ fileId: 3, telegramFileId: 'gone', mediaType: 'video' })
      )
    ).rejects.toThrow(/404/);
    expect(mockedMarkStatus).toHaveBeenCalledWith(3, 'failed');
  });

  it('marks failed on hash error (video path)', async () => {
    mockedDownload.mockResolvedValueOnce(Buffer.from('bad'));
    mockedHashVideo.mockRejectedValueOnce(new Error('ffmpeg crash'));
    await expect(
      processPerceptualHashJob(
        fakeJob({ fileId: 4, telegramFileId: 'bad', mediaType: 'video' })
      )
    ).rejects.toThrow(/ffmpeg/);
    expect(mockedMarkStatus).toHaveBeenCalledWith(4, 'failed');
  });
});
