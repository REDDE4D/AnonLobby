/**
 * PM2 Ecosystem Configuration for AnonLobby
 *
 * This file defines the process configuration for PM2.
 *
 * IMPORTANT (UPDATED):
 * - Multiple workers are now SAFE with Redis distributed locking
 * - Redis SETNX provides atomic coordination across all workers
 * - Baseline: 3 workers, auto-scalable to 1-5 based on load
 *
 * Usage:
 *   pm2 start ecosystem.config.js
 *   pm2 restart ecosystem.config.js
 *   pm2 stop ecosystem.config.js
 */

module.exports = {
  apps: [
    {
      name: "NutHouse",
      script: "./dist/bot/index.js",
      instances: 1, // ALWAYS 1 - never scale horizontally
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
      name: "NutHouse-worker",
      script: "./dist/workers/relayWorker.js",
      instances: 3, // RESTORED: Back to 3 for performance (Redis locks make this safe)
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
      name: "NutHouse-autoscaler",
      script: "./dist/workers/autoScaler.js",
      instances: 1, // Always 1 - auto-scaler process
      exec_mode: "fork",
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production",
      },
      error_file: "./logs/autoscaler-error.log",
      out_file: "./logs/autoscaler-out.log",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
      merge_logs: true,
    },
    {
      name: "NutHouse-bullboard",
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
