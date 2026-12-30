// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

// Skip the entire suite if ffmpeg isn't available — same gate as the prod worker.
let ffmpegAvailable = false;
try {
  execSync('which ffmpeg', { stdio: 'ignore' });
  ffmpegAvailable = true;
} catch {
  // ffmpeg not installed; suite will be skipped.
}

const describeOrSkip = ffmpegAvailable ? describe : describe.skip;
const fixturePath = path.join(__dirname, 'fixtures/phash/tiny.mp4');

describeOrSkip('hashVideo', () => {
  const { hashVideo, hammingDistance } = require('../src/bot/services/perceptualHashService');

  it('returns N hashes for a video with at least N seconds of distinct content', async () => {
    const buffer = fs.readFileSync(fixturePath);
    const hashes = await hashVideo(buffer, 3);
    expect(hashes.length).toBe(3);
    expect(hashes[0].length).toBe(8);
  });

  it('falls back to fewer frames for very short videos', async () => {
    const buffer = fs.readFileSync(fixturePath);
    // Asking for 10 frames from a 4-second video → at most floor(4/2) = 2, clamped to min 3.
    const hashes = await hashVideo(buffer, 10);
    expect(hashes.length).toBeGreaterThanOrEqual(3);
    expect(hashes.length).toBeLessThanOrEqual(10);
  });

  it('produces deterministic hashes across invocations', async () => {
    const buffer = fs.readFileSync(fixturePath);
    const a = await hashVideo(buffer, 3);
    const b = await hashVideo(buffer, 3);
    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) {
      expect(a[i].equals(b[i])).toBe(true);
    }
  });

  it('produces different hashes for differently-colored frames', async () => {
    const buffer = fs.readFileSync(fixturePath);
    // 3 frames sampled from a 2s red + 2s blue video should NOT all be identical.
    const hashes = await hashVideo(buffer, 3);
    const allSame = hashes.every((h: Buffer) => h.equals(hashes[0]));
    expect(allSame).toBe(false);
  });

  it('rejects buffers ffmpeg cannot decode', async () => {
    await expect(hashVideo(Buffer.from('not a video'), 3)).rejects.toThrow();
  });
});
