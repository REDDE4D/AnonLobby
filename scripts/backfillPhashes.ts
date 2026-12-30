// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * One-shot backfill: enqueue perceptual-hash compute jobs for image files
 * that haven't been hashed yet.
 *
 * Usage:
 *   npm run backfill-phashes              # default: all images, no limit
 *   LIMIT=1000 npm run backfill-phashes   # cap how many jobs we enqueue this run
 *   WINDOW_DAYS=30 npm run backfill-phashes  # only files seen in the last N days (0 = unlimited)
 *
 * Idempotent: `enqueuePerceptualHashJob` uses `phash:<fileId>` as the BullMQ
 * job id, so re-runs collapse onto existing jobs.
 *
 * Safe to run while the bot is live — the worker handles new + backfilled
 * jobs identically. Watch queue depth via Bull Board.
 */

import "dotenv/config";
import { queryMany, closePool } from "../src/db";
import { enqueuePerceptualHashJob } from "../src/queue";
import { logger } from "../src/utils/logger";

interface BackfillRow {
  id: number;
  file_id: string;
  file_size: number | null;
  type: "photo" | "video" | "animation" | "video_note";
}

async function main() {
  const limit = process.env.LIMIT ? parseInt(process.env.LIMIT, 10) : null;
  const windowDays = process.env.WINDOW_DAYS
    ? parseInt(process.env.WINDOW_DAYS, 10)
    : 30;

  const typesFilter = process.env.TYPES
    ? process.env.TYPES.split(",").map((t) => t.trim()).filter(Boolean)
    : ["photo", "video", "animation", "video_note"];

  const params: unknown[] = [];
  let where = `(phash_status IS NULL OR phash_status = 'pending') AND type = ANY($1)`;
  params.push(typesFilter);
  if (windowDays > 0) {
    params.push(new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000));
    where += ` AND first_seen_at >= $${params.length}`;
  }
  let sql = `SELECT id, file_id, file_size, type FROM files WHERE ${where} ORDER BY first_seen_at DESC`;
  if (limit) {
    params.push(limit);
    sql += ` LIMIT $${params.length}`;
  }

  logger.info(`[BACKFILL] Types: ${typesFilter.join(",")}, windowDays=${windowDays}, limit=${limit ?? "none"}`);
  logger.info(`[BACKFILL] Scanning: ${sql}`);
  const rows = await queryMany<BackfillRow>(sql, params);
  logger.info(`[BACKFILL] Found ${rows.length} candidate files`);

  let enqueued = 0;
  for (const row of rows) {
    await enqueuePerceptualHashJob({
      fileId: row.id,
      telegramFileId: row.file_id,
      fileSizeBytes: row.file_size ?? undefined,
      mediaType: row.type,
    });
    enqueued++;
    if (enqueued % 100 === 0) {
      logger.info(`[BACKFILL] enqueued ${enqueued}/${rows.length}`);
    }
  }

  logger.info(`[BACKFILL] Done. Enqueued ${enqueued} jobs.`);
  await closePool();
}

main().catch((err) => {
  logger.error(`[BACKFILL] Failed: ${err?.message}`, { err });
  process.exit(1);
});
