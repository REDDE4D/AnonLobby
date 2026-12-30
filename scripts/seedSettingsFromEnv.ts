// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Pool } from 'pg';
import 'dotenv/config';

interface SeedSpec {
  dbKey: string;
  envKey: string;
  placeholder: any; // What the migration seeded; used to decide whether to overwrite.
  parse: (raw: string) => any;
}

const SEEDS: SeedSpec[] = [
  // Strings
  { dbKey: 'admin_group_chat_id',           envKey: 'ADMIN_GROUP_CHAT_ID',           placeholder: '',                  parse: (s) => s },
  { dbKey: 'backup_group_chat_id',          envKey: 'BACKUP_GROUP_CHAT_ID',          placeholder: '',                  parse: (s) => s },
  { dbKey: 'approval_topic_id',             envKey: 'APPROVAL_TOPIC_ID',             placeholder: '',                  parse: (s) => s },
  { dbKey: 'audit_log_topic_id',            envKey: 'AUDIT_LOG_TOPIC_ID',            placeholder: '',                  parse: (s) => s },
  { dbKey: 'bot_log_topic_id',              envKey: 'BOT_LOG_TOPIC_ID',              placeholder: '',                  parse: (s) => s },
  { dbKey: 'flag_topic_id',                 envKey: 'FLAG_TOPIC_ID',                 placeholder: '',                  parse: (s) => s },
  { dbKey: 'purchase_topic_id',             envKey: 'PURCHASE_TOPIC_ID',             placeholder: '',                  parse: (s) => s },
  { dbKey: 'lobby_name',                    envKey: 'LOBBY_NAME',                    placeholder: 'Anonymous Lobby',   parse: (s) => s },
  { dbKey: 'telegram_api_root',             envKey: 'TELEGRAM_API_ROOT',             placeholder: '',                  parse: (s) => s },
  { dbKey: 'telegram_files_root',           envKey: 'TELEGRAM_FILES_ROOT',           placeholder: '',                  parse: (s) => s },
  // Integers
  { dbKey: 'backup_group_reputation_threshold', envKey: 'BACKUP_GROUP_REPUTATION_THRESHOLD', placeholder: 250,    parse: (s) => parseInt(s, 10) },
  { dbKey: 'queue_worker_concurrency',      envKey: 'QUEUE_WORKER_CONCURRENCY',      placeholder: 5,                   parse: (s) => parseInt(s, 10) },
  { dbKey: 'queue_job_timeout',             envKey: 'QUEUE_JOB_TIMEOUT',             placeholder: 30000,               parse: (s) => parseInt(s, 10) },
  // Cache placeholders match the values pre-existing from migration 021 (50000/10000).
  // The seed only overwrites if the row still holds those defaults.
  { dbKey: 'cache_default_max_size',        envKey: 'CACHE_DEFAULT_MAX_SIZE',        placeholder: 50000,               parse: (s) => parseInt(s, 10) },
  { dbKey: 'cache_small_max_size',          envKey: 'CACHE_SMALL_MAX_SIZE',          placeholder: 10000,               parse: (s) => parseInt(s, 10) },
  { dbKey: 'message_mapping_retention_days', envKey: 'MESSAGE_MAPPING_RETENTION_DAYS', placeholder: 30,                parse: (s) => parseInt(s, 10) },
  // Quota settings — placeholders match migration 021 seed values; the overwrite
  // guard preserves any post-creation dashboard edits.
  { dbKey: 'weekly_media_requirement',      envKey: 'WEEKLY_MEDIA_REQUIREMENT',      placeholder: 25,                  parse: (s) => parseInt(s, 10) },
  { dbKey: 'initial_media_requirement',     envKey: 'INITIAL_MEDIA_REQUIREMENT',     placeholder: 5,                   parse: (s) => parseInt(s, 10) },
  { dbKey: 'initial_media_window_minutes',  envKey: 'INITIAL_MEDIA_WINDOW_MINUTES',  placeholder: 30,                  parse: (s) => parseInt(s, 10) },
  // Booleans
  { dbKey: 'queue_enabled',                 envKey: 'QUEUE_ENABLED',                 placeholder: true,                parse: (s) => s === 'true' },
  { dbKey: 'skip_pending_updates_on_restart', envKey: 'SKIP_PENDING_UPDATES_ON_RESTART', placeholder: false,           parse: (s) => s === 'true' },
  { dbKey: 'clear_queues_on_restart',       envKey: 'CLEAR_QUEUES_ON_RESTART',       placeholder: false,               parse: (s) => s === 'true' },
  { dbKey: 'dashboard_enabled',             envKey: 'DASHBOARD_ENABLED',             placeholder: true,                parse: (s) => s === 'true' },
];

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  let updated = 0;
  let skipped = 0;
  let unchanged = 0;
  try {
    for (const seed of SEEDS) {
      const envVal = process.env[seed.envKey];
      if (envVal === undefined || envVal === '') {
        skipped++;
        continue;
      }
      const parsed = seed.parse(envVal);
      // Read current value
      const { rows } = await pool.query<{ value: any }>(
        'SELECT value FROM bot_settings WHERE key = $1',
        [seed.dbKey]
      );
      if (rows.length === 0) {
        console.warn(`[seed] no row for ${seed.dbKey} — did you run migrations?`);
        continue;
      }
      const currentValue = rows[0].value;
      // Only overwrite if the row still holds the placeholder default
      if (JSON.stringify(currentValue) !== JSON.stringify(seed.placeholder)) {
        unchanged++;
        continue;
      }
      await pool.query(
        'UPDATE bot_settings SET value = $1, updated_at = NOW() WHERE key = $2',
        [JSON.stringify(parsed), seed.dbKey]
      );
      console.log(`[seed] ${seed.dbKey} <- ${envVal}`);
      updated++;
    }
    console.log(`\n[seed] Done. updated=${updated} unchanged=${unchanged} env-skipped=${skipped}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
