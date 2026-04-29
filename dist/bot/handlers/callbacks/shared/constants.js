"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DELETION_BATCH_DELAY_MS = exports.INDIVIDUAL_MEDIA_DELAY_MS = exports.MEDIA_GROUP_BATCH_DELAY_MS = void 0;
// Timing constants for rate limiting
exports.MEDIA_GROUP_BATCH_DELAY_MS = 500; // Delay between media group batches
exports.INDIVIDUAL_MEDIA_DELAY_MS = 300; // Delay between individual media items
exports.DELETION_BATCH_DELAY_MS = 100; // Delay every 10 message deletions
