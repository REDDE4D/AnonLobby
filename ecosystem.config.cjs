/**
 * PM2 Ecosystem Configuration for AnonLobby
 *
 * This file defines the process configuration for PM2.
 *
 * IMPORTANT:
 * - Only ONE worker instance should run at a time
 * - Multiple workers will cause duplicate message delivery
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
      instances: 3, // Baseline workers (auto-scaler will adjust 1-5 based on load)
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
