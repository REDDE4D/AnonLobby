"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.captureEvidence = captureEvidence;
exports.getEvidenceByWarningId = getEvidenceByWarningId;
exports.getEvidenceByBanId = getEvidenceByBanId;
const db_1 = require("../../db");
const mediaService_1 = require("./mediaService");
const logger_1 = require("../../utils/logger");
/**
 * Capture evidence for a moderation action (warning or ban).
 * Snapshots the message content so it survives message deletion.
 * Wrapped in try/catch — evidence capture failure never breaks the warn/ban flow.
 */
async function captureEvidence(params) {
    try {
        const { warningId, banId, flagId, messageId } = params;
        if (!warningId && !banId) {
            logger_1.logger.warn("captureEvidence called without warningId or banId");
            return;
        }
        let messageType = null;
        let caption = null;
        let fileId = null;
        let fileData = null;
        if (messageId) {
            const message = await (0, mediaService_1.getMessageByIdIncludingDeleted)(messageId);
            if (message) {
                messageType = message.type;
                caption = message.caption;
                fileId = message.file_id ?? null;
                fileData = message.file_data ?? null;
            }
        }
        await (0, db_1.query)(`INSERT INTO moderation_evidence
        (warning_id, ban_id, flag_id, message_id, message_type, caption, file_id, file_data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT DO NOTHING`, [
            warningId ?? null,
            banId ?? null,
            flagId ?? null,
            messageId ?? null,
            messageType,
            caption,
            fileId,
            fileData ? JSON.stringify(fileData) : null,
        ]);
    }
    catch (error) {
        logger_1.logger.error("Failed to capture moderation evidence (non-fatal)", {
            error,
            params,
        });
    }
}
/**
 * Get evidence for a specific moderation action.
 */
async function getEvidenceByWarningId(warningId) {
    return (0, db_1.queryOne)("SELECT * FROM moderation_evidence WHERE warning_id = $1", [warningId]);
}
async function getEvidenceByBanId(banId) {
    return (0, db_1.queryOne)("SELECT * FROM moderation_evidence WHERE ban_id = $1", [banId]);
}
