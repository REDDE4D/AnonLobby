// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Perceptual hashing utilities.
 *
 * pHash algorithm (images): 32×32 grayscale → 2D DCT → 8×8 low-frequency
 * block (excluding DC) → threshold against the median → 64-bit hash.
 *
 * The DCT + threshold are pure functions; image loading uses `sharp` and
 * lives in `hashImage` (Task 3).
 */

import sharp from "sharp";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import * as childProcess from "node:child_process";
import { promisify } from "node:util";

const execFile = promisify(childProcess.execFile);

/**
 * Compute the 2D Discrete Cosine Transform of an NxN matrix (row-major flat
 * Float64Array). Returns the DCT-II coefficients as an NxN flat array.
 *
 * Standard formula:
 *   C(u,v) = a(u)a(v) * sum_{x,y} pixel(x,y) * cos(...) * cos(...)
 * where a(0)=sqrt(1/N), a(k>0)=sqrt(2/N).
 *
 * O(N^4). Fine for N=32 (~1M ops).
 */
export function dct2d(input: Float64Array, n: number): Float64Array {
  const out = new Float64Array(n * n);
  const PI_2N = Math.PI / (2 * n);
  for (let u = 0; u < n; u++) {
    for (let v = 0; v < n; v++) {
      let sum = 0;
      for (let x = 0; x < n; x++) {
        for (let y = 0; y < n; y++) {
          sum +=
            input[x * n + y] *
            Math.cos((2 * x + 1) * u * PI_2N) *
            Math.cos((2 * y + 1) * v * PI_2N);
        }
      }
      const au = u === 0 ? Math.sqrt(1 / n) : Math.sqrt(2 / n);
      const av = v === 0 ? Math.sqrt(1 / n) : Math.sqrt(2 / n);
      out[u * n + v] = au * av * sum;
    }
  }
  return out;
}

/**
 * Compute a 64-bit perceptual hash from a 32×32 grayscale byte buffer
 * (row-major, one byte per pixel, 0-255).
 *
 * 1. Convert to Float64.
 * 2. 2D DCT.
 * 3. Extract the 8×8 top-left block.
 * 4. Compute the median of the 63 non-DC coefficients (skip [0,0]).
 * 5. Bit i is set iff coefficient i > median (DC included in the bit stream
 *    for compactness — its effect on Hamming distance is negligible across
 *    differing images).
 */
export function computePhashFromGrayscale(
  pixels: Uint8Array | Buffer
): Buffer {
  if (pixels.length !== 32 * 32) {
    throw new Error(
      `computePhashFromGrayscale expects 1024 bytes (32*32), got ${pixels.length}`
    );
  }
  const floats = new Float64Array(32 * 32);
  for (let i = 0; i < pixels.length; i++) floats[i] = pixels[i];
  const dct = dct2d(floats, 32);

  // Extract top-left 8×8 block in row-major order.
  const block = new Float64Array(64);
  for (let u = 0; u < 8; u++) {
    for (let v = 0; v < 8; v++) {
      block[u * 8 + v] = dct[u * 32 + v];
    }
  }

  // Median over the 63 non-DC values.
  const nonDc: number[] = [];
  for (let i = 1; i < 64; i++) nonDc.push(block[i]);
  nonDc.sort((a, b) => a - b);
  const median =
    nonDc.length % 2 === 0
      ? (nonDc[nonDc.length / 2 - 1] + nonDc[nonDc.length / 2]) / 2
      : nonDc[(nonDc.length - 1) / 2];

  // Build 64 bits — bit i set iff block[i] > median.
  const hash = Buffer.alloc(8);
  for (let i = 0; i < 64; i++) {
    if (block[i] > median) {
      hash[Math.floor(i / 8)] |= 1 << (i % 8);
    }
  }
  return hash;
}

/**
 * Hamming distance between two equal-length byte buffers.
 * Counts differing bits.
 */
export function hammingDistance(a: Buffer, b: Buffer): number {
  if (a.length !== b.length) {
    throw new Error(
      `hammingDistance: buffers must be equal length (got ${a.length} vs ${b.length})`
    );
  }
  let count = 0;
  for (let i = 0; i < a.length; i++) {
    let x = a[i] ^ b[i];
    // Brian Kernighan's bit count.
    while (x) {
      x &= x - 1;
      count++;
    }
  }
  return count;
}

/**
 * Compute a perceptual hash for an image given as a raw buffer (any format
 * sharp can decode: PNG, JPEG, WEBP, GIF, AVIF, etc.).
 *
 * Steps: decode → grayscale → resize to 32×32 (lanczos, no enlarging
 * restriction since we always go smaller) → raw bytes → pHash.
 *
 * Throws if the buffer is not a decodable image.
 */
export async function hashImage(buffer: Buffer): Promise<Buffer> {
  const raw = await sharp(buffer)
    .greyscale()
    .resize(32, 32, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer();
  if (raw.length !== 32 * 32) {
    throw new Error(
      `sharp returned ${raw.length} bytes, expected ${32 * 32} (greyscale 32x32)`
    );
  }
  return computePhashFromGrayscale(raw);
}

// ---------------------------------------------------------------------------
// Video hashing — ffmpeg frame extraction
// ---------------------------------------------------------------------------

/**
 * Probe the duration of a video file in seconds. Throws if ffprobe fails or
 * returns no duration. Uses execFile rather than fluent-ffmpeg for the
 * single call — keeps the import surface small.
 */
async function probeDurationSec(filePath: string): Promise<number> {
  const { stdout } = await execFile("ffprobe", [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    filePath,
  ]);
  const parsed = JSON.parse(stdout) as { format?: { duration?: string } };
  const dur = parsed.format?.duration ? parseFloat(parsed.format.duration) : 0;
  if (!dur || dur <= 0 || !Number.isFinite(dur)) {
    throw new Error(`ffprobe returned no duration for ${filePath}`);
  }
  return dur;
}

/**
 * Compute evenly-spaced sample timestamps, skipping the first/last 5% of
 * the video to avoid black/title frames. Clamps to at least 3 frames.
 */
function frameTimestamps(durationSec: number, requested: number): number[] {
  const margin = durationSec * 0.05;
  const usable = Math.max(durationSec - 2 * margin, durationSec * 0.5);
  const start = margin;
  // If the video is very short, fall back to floor(duration/2), but always
  // at least 3 frames so matching has something to work with.
  const halfBased = Math.floor(durationSec / 2);
  const n = Math.max(3, Math.min(requested, Math.max(3, halfBased)));
  const result: number[] = [];
  for (let i = 0; i < n; i++) {
    result.push(start + (usable * i) / (n - 1));
  }
  return result;
}

/**
 * Extract a single frame at time `t` (seconds) as a PNG byte stream.
 * Returns the PNG buffer.
 */
async function extractFrame(filePath: string, t: number): Promise<Buffer> {
  // `-ss` BEFORE `-i` does fast seek; quality is sufficient for hashing.
  // `-vframes 1 -f image2pipe -vcodec png -` writes one PNG to stdout.
  return new Promise<Buffer>((resolve, reject) => {
    const proc = childProcess.spawn("ffmpeg", [
      "-ss",
      String(t),
      "-i",
      filePath,
      "-vframes",
      "1",
      "-f",
      "image2pipe",
      "-vcodec",
      "png",
      "-loglevel",
      "error",
      "-",
    ]);
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    proc.stdout.on("data", (c) => chunks.push(c));
    proc.stderr.on("data", (c) => errChunks.push(c));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `ffmpeg frame-extract failed at t=${t}s (exit ${code}): ${Buffer.concat(
              errChunks
            ).toString()}`
          )
        );
        return;
      }
      resolve(Buffer.concat(chunks));
    });
  });
}

/**
 * Compute perceptual hashes for a video buffer.
 *
 * Strategy: write the buffer to a temp file, ffprobe for duration, sample
 * `frameCount` evenly-spaced timestamps (skipping the first/last 5% as
 * black-frame margin, clamped to min 3), extract each frame as PNG via a
 * separate ffmpeg invocation, pass each PNG through the existing hashImage
 * pipeline.
 *
 * Returns an array of 8-byte hashes (one per extracted frame).
 *
 * Throws if ffprobe/ffmpeg fail. Always cleans up the temp file.
 */
export async function hashVideo(
  buffer: Buffer,
  frameCount: number
): Promise<Buffer[]> {
  const tmpFile = path.join(os.tmpdir(), `phash-${randomUUID()}.bin`);
  await fs.writeFile(tmpFile, buffer);
  try {
    const dur = await probeDurationSec(tmpFile);
    const timestamps = frameTimestamps(dur, frameCount);
    const frames: Buffer[] = [];
    for (const t of timestamps) {
      const png = await extractFrame(tmpFile, t);
      const hash = await hashImage(png);
      frames.push(hash);
    }
    return frames;
  } finally {
    try {
      await fs.unlink(tmpFile);
    } catch (err) {
      // Best-effort cleanup; the temp dir is usually self-cleaning anyway.
    }
  }
}
