"use strict";
// Re-export everything from modular files for backward compatibility
Object.defineProperty(exports, "__esModule", { value: true });
exports.cleanupOldTopicMessages = exports.deleteTopicMessages = exports.getTopicMessages = exports.saveTopicMessage = exports.transaction = exports.queryCount = exports.queryMany = exports.queryOne = exports.query = exports.testConnection = exports.closePool = exports.drainIdleConnections = exports.stopPoolMonitoring = exports.startPoolMonitoring = exports.logPoolStats = exports.getPoolStats = exports.pool = void 0;
// Pool configuration and monitoring
var pool_1 = require("./pool");
Object.defineProperty(exports, "pool", { enumerable: true, get: function () { return pool_1.pool; } });
Object.defineProperty(exports, "getPoolStats", { enumerable: true, get: function () { return pool_1.getPoolStats; } });
Object.defineProperty(exports, "logPoolStats", { enumerable: true, get: function () { return pool_1.logPoolStats; } });
Object.defineProperty(exports, "startPoolMonitoring", { enumerable: true, get: function () { return pool_1.startPoolMonitoring; } });
Object.defineProperty(exports, "stopPoolMonitoring", { enumerable: true, get: function () { return pool_1.stopPoolMonitoring; } });
Object.defineProperty(exports, "drainIdleConnections", { enumerable: true, get: function () { return pool_1.drainIdleConnections; } });
Object.defineProperty(exports, "closePool", { enumerable: true, get: function () { return pool_1.closePool; } });
Object.defineProperty(exports, "testConnection", { enumerable: true, get: function () { return pool_1.testConnection; } });
// Query helpers
var queries_1 = require("./queries");
Object.defineProperty(exports, "query", { enumerable: true, get: function () { return queries_1.query; } });
Object.defineProperty(exports, "queryOne", { enumerable: true, get: function () { return queries_1.queryOne; } });
Object.defineProperty(exports, "queryMany", { enumerable: true, get: function () { return queries_1.queryMany; } });
Object.defineProperty(exports, "queryCount", { enumerable: true, get: function () { return queries_1.queryCount; } });
// Transaction support
var transactions_1 = require("./transactions");
Object.defineProperty(exports, "transaction", { enumerable: true, get: function () { return transactions_1.transaction; } });
// Topic message tracking
var topicMessages_1 = require("./topicMessages");
Object.defineProperty(exports, "saveTopicMessage", { enumerable: true, get: function () { return topicMessages_1.saveTopicMessage; } });
Object.defineProperty(exports, "getTopicMessages", { enumerable: true, get: function () { return topicMessages_1.getTopicMessages; } });
Object.defineProperty(exports, "deleteTopicMessages", { enumerable: true, get: function () { return topicMessages_1.deleteTopicMessages; } });
Object.defineProperty(exports, "cleanupOldTopicMessages", { enumerable: true, get: function () { return topicMessages_1.cleanupOldTopicMessages; } });
