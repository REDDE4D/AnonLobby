// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * PM2 Ecosystem Configuration for AnonLobby
 *
 * This file defines the process configuration for PM2.
 *
 * IMPORTANT:
 * - Multiple workers are SAFE with Redis distributed locking
 * - Redis SETNX provides atomic coordination across all workers
 * - Fixed 3 workers for balanced performance
 *
 * DASHBOARD:
 * - The web dashboard is served by the main bot process (NutHouse)
 * - API routes: /api/* (auth, users, stats, settings, moderation, system)
 * - Static files: dist/dashboard/* served at root
 * - Enable with DASHBOARD_ENABLED=true in .env
 *
 * Usage:
 *   pm2 start ecosystem.config.cjs
 *   pm2 restart ecosystem.config.cjs
 *   pm2 stop ecosystem.config.cjs
 */

module.exports = {
  apps: [
    {
      name: "Lobby",
      script: "./dist/bot/index.js",
      instances: 1, // ALWAYS 1 - never scale horizontally (also serves dashboard)
      exec_mode: "fork",
      max_memory_restart: "500M",
      env: {
        NODE_ENV: "production",
      },
      error_file: "./logs/bot-error.log",
      out_file: "./logs/bot-out.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
      merge_logs: true,
    },
    {
      name: "Worker",
      script: "./dist/workers/relayWorker.js",
      instances: 3, // Fixed 3 workers (Redis locks make this safe)
      exec_mode: "fork",
      max_memory_restart: "500M",
      env: {
        NODE_ENV: "production",
      },
      error_file: "./logs/worker-error.log",
      out_file: "./logs/worker-out.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
      merge_logs: true,
    },
    {
      name: "-bullboard",
      script: "./dist/scripts/startBullBoard.js",
      instances: 1, // Always 1 - standalone dashboard
      exec_mode: "fork",
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production",
      },
      error_file: "./logs/bullboard-error.log",
      out_file: "./logs/bullboard-out.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
      merge_logs: true,
    },
  ],
};
