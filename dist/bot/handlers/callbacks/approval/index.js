"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cleanupApprovalMedia = exports.approvalCallbacks = void 0;
const grammy_1 = require("grammy");
const approveFlow_1 = require("./approveFlow");
const blockFlow_1 = require("./blockFlow");
const rejectFlow_1 = require("./rejectFlow");
const bulkOperations_1 = require("./bulkOperations");
exports.approvalCallbacks = new grammy_1.Composer();
// Register all approval workflow handlers
exports.approvalCallbacks.use(approveFlow_1.approveFlow);
exports.approvalCallbacks.use(blockFlow_1.blockFlow);
exports.approvalCallbacks.use(rejectFlow_1.rejectFlow);
exports.approvalCallbacks.use(bulkOperations_1.bulkOperations);
// Re-export helper functions for use in other modules
var helpers_1 = require("./helpers");
Object.defineProperty(exports, "cleanupApprovalMedia", { enumerable: true, get: function () { return helpers_1.cleanupApprovalMedia; } });
