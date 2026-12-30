// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// Re-export everything from modular files for backward compatibility

// Pool configuration and monitoring
export {
  pool,
  getPoolStats,
  logPoolStats,
  startPoolMonitoring,
  stopPoolMonitoring,
  drainIdleConnections,
  closePool,
  testConnection,
} from "./pool";

// Query helpers
export { query, queryOne, queryMany, queryCount } from "./queries";

// Transaction support
export { transaction } from "./transactions";

// Topic message tracking
export {
  saveTopicMessage,
  getTopicMessages,
  deleteTopicMessages,
  cleanupOldTopicMessages,
} from "./topicMessages";
