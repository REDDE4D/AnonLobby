// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import {
  dct2d,
  computePhashFromGrayscale,
  hammingDistance,
} from '../src/bot/services/perceptualHashService';

describe('perceptualHashService — pure utilities', () => {
  describe('hammingDistance', () => {
    it('returns 0 for identical buffers', () => {
      const a = Buffer.from([0xff, 0x00, 0xaa, 0x55, 0xff, 0x00, 0xaa, 0x55]);
      const b = Buffer.from([0xff, 0x00, 0xaa, 0x55, 0xff, 0x00, 0xaa, 0x55]);
      expect(hammingDistance(a, b)).toBe(0);
    });

    it('returns 64 for fully inverted 8-byte buffers', () => {
      const a = Buffer.alloc(8, 0x00);
      const b = Buffer.alloc(8, 0xff);
      expect(hammingDistance(a, b)).toBe(64);
    });

    it('returns 1 when a single bit differs', () => {
      const a = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
      const b = Buffer.from([0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
      expect(hammingDistance(a, b)).toBe(1);
    });

    it('throws if lengths differ', () => {
      expect(() => hammingDistance(Buffer.alloc(4), Buffer.alloc(8))).toThrow(
        /length/i
      );
    });
  });

  describe('dct2d', () => {
    it('returns a 32x32 matrix for a 32x32 input', () => {
      const flat = new Float64Array(32 * 32).fill(128);
      const out = dct2d(flat, 32);
      expect(out.length).toBe(32 * 32);
    });

    it('a constant input produces near-zero high-frequency coefficients', () => {
      const flat = new Float64Array(32 * 32).fill(128);
      const out = dct2d(flat, 32);
      // DC term (index 0) carries all energy; the (7,7) coefficient should be ~0.
      expect(Math.abs(out[7 * 32 + 7])).toBeLessThan(1e-6);
    });
  });

  describe('computePhashFromGrayscale', () => {
    it('produces an 8-byte buffer', () => {
      const pixels = new Uint8Array(32 * 32);
      for (let i = 0; i < pixels.length; i++) pixels[i] = i % 256;
      const hash = computePhashFromGrayscale(pixels);
      expect(hash.length).toBe(8);
    });

    it('produces identical hashes for identical inputs', () => {
      const pixels = new Uint8Array(32 * 32).fill(0);
      for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 7) % 256;
      const a = computePhashFromGrayscale(pixels);
      const b = computePhashFromGrayscale(Buffer.from(pixels));
      expect(a.equals(b)).toBe(true);
    });

    it('produces low Hamming distance for a one-pixel perturbation', () => {
      const pixels = new Uint8Array(32 * 32);
      for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 11) % 256;
      const a = computePhashFromGrayscale(pixels);
      const perturbed = new Uint8Array(pixels);
      perturbed[500] = (perturbed[500] + 5) % 256;
      const b = computePhashFromGrayscale(perturbed);
      expect(hammingDistance(a, b)).toBeLessThanOrEqual(8);
    });

    it('throws if input is not exactly 32*32 bytes', () => {
      expect(() => computePhashFromGrayscale(new Uint8Array(100))).toThrow(
        /1024/
      );
    });
  });

  describe('hashImage', () => {
    const { hashImage } = require('../src/bot/services/perceptualHashService');
    const fs = require('fs');
    const path = require('path');
    const fixDir = path.join(__dirname, 'fixtures/phash');

    it('produces the same hash for byte-identical inputs', async () => {
      const a = await hashImage(fs.readFileSync(path.join(fixDir, 'identical-a.png')));
      const b = await hashImage(fs.readFileSync(path.join(fixDir, 'identical-b.png')));
      expect(a.equals(b)).toBe(true);
    });

    it('produces an 8-byte buffer', async () => {
      const h = await hashImage(fs.readFileSync(path.join(fixDir, 'identical-a.png')));
      expect(h.length).toBe(8);
    });

    it('produces a high Hamming distance for unrelated images', async () => {
      const a = await hashImage(fs.readFileSync(path.join(fixDir, 'identical-a.png')));
      const u = await hashImage(fs.readFileSync(path.join(fixDir, 'unrelated.png')));
      // Threshold-of-6 is "duplicate" in production; unrelated images should be
      // FAR above that.
      expect(hammingDistance(a, u)).toBeGreaterThan(15);
    });

    it('rejects non-image buffers', async () => {
      await expect(hashImage(Buffer.from('not an image'))).rejects.toThrow();
    });
  });
});
