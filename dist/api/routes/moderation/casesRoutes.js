"use strict";
/**
 * Cases Routes
 * Provides a unified view of warnings and bans with evidence for the Cases dashboard page
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../../utils/logger");
const db_1 = require("../../../db");
const router = (0, express_1.Router)({ mergeParams: true });
/**
 * GET /api/moderation/cases
 * Get all warnings and bans with evidence, supporting pagination, filtering, and sorting
 */
router.get("/cases", async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 25, 100);
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const offset = (page - 1) * limit;
        // Filtering
        const caseType = req.query.type; // 'warning', 'ban', or 'all'
        const userId = req.query.userId;
        const moderatorId = req.query.moderatorId;
        const dateFrom = req.query.dateFrom;
        const dateTo = req.query.dateTo;
        const search = req.query.search;
        const hasEvidence = req.query.hasEvidence;
        // Sorting
        const allowedSortFields = ["created_at", "case_type", "user_alias", "moderator_alias"];
        let sortField = "created_at";
        let sortDirection = "DESC";
        if (req.query.sortField && allowedSortFields.includes(req.query.sortField)) {
            sortField = req.query.sortField;
        }
        if (req.query.sortDirection === "asc" || req.query.sortDirection === "desc") {
            sortDirection = req.query.sortDirection.toUpperCase();
        }
        // Build parameterized conditions
        const conditions = [];
        const params = [];
        let paramIdx = 1;
        if (userId) {
            conditions.push(`sub.user_id = $${paramIdx}`);
            params.push(parseInt(userId));
            paramIdx++;
        }
        if (moderatorId) {
            conditions.push(`sub.moderator_id = $${paramIdx}`);
            params.push(parseInt(moderatorId));
            paramIdx++;
        }
        if (dateFrom) {
            conditions.push(`sub.created_at >= $${paramIdx}`);
            params.push(dateFrom);
            paramIdx++;
        }
        if (dateTo) {
            conditions.push(`sub.created_at <= $${paramIdx}`);
            params.push(dateTo);
            paramIdx++;
        }
        if (search) {
            conditions.push(`(sub.user_alias ILIKE $${paramIdx} OR sub.reason ILIKE $${paramIdx})`);
            params.push(`%${search}%`);
            paramIdx++;
        }
        if (hasEvidence === "true") {
            conditions.push(`sub.evidence_id IS NOT NULL`);
        }
        else if (hasEvidence === "false") {
            conditions.push(`sub.evidence_id IS NULL`);
        }
        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
        // Build type filter for the UNION
        let unionParts = [];
        if (!caseType || caseType === "all" || caseType === "warning") {
            unionParts.push(`
        SELECT
          'warning' as case_type,
          w.id as action_id,
          w.user_id,
          w.issued_by_user_id as moderator_id,
          w.reason,
          w.created_at,
          me.id as evidence_id,
          me.flag_id,
          me.message_id as evidence_message_id,
          me.message_type,
          me.caption as evidence_caption,
          me.file_id as evidence_file_id,
          me.file_data as evidence_file_data,
          u.alias as user_alias,
          u.telegram_id as user_telegram_id,
          mod_u.alias as moderator_alias,
          f.file_id as telegram_file_id,
          f.mime_type,
          f.width,
          f.height,
          f.duration,
          f.file_size,
          f.thumbnail
        FROM warnings w
        LEFT JOIN moderation_evidence me ON me.warning_id = w.id
        LEFT JOIN files f ON f.id = COALESCE(me.file_id, (SELECT m2.file_id FROM messages m2 WHERE m2.id = me.message_id))
        LEFT JOIN users u ON u.id = w.user_id
        LEFT JOIN users mod_u ON mod_u.id = w.issued_by_user_id
        WHERE w.is_deleted = FALSE
      `);
        }
        if (!caseType || caseType === "all" || caseType === "ban") {
            unionParts.push(`
        SELECT
          'ban' as case_type,
          b.id as action_id,
          b.user_id,
          b.issued_by_user_id as moderator_id,
          b.reason,
          b.created_at,
          me.id as evidence_id,
          me.flag_id,
          me.message_id as evidence_message_id,
          me.message_type,
          me.caption as evidence_caption,
          me.file_id as evidence_file_id,
          me.file_data as evidence_file_data,
          u.alias as user_alias,
          u.telegram_id as user_telegram_id,
          mod_u.alias as moderator_alias,
          f.file_id as telegram_file_id,
          f.mime_type,
          f.width,
          f.height,
          f.duration,
          f.file_size,
          f.thumbnail
        FROM bans b
        LEFT JOIN moderation_evidence me ON me.ban_id = b.id
        LEFT JOIN files f ON f.id = COALESCE(me.file_id, (SELECT m2.file_id FROM messages m2 WHERE m2.id = me.message_id))
        LEFT JOIN users u ON u.id = b.user_id
        LEFT JOIN users mod_u ON mod_u.id = b.issued_by_user_id
        WHERE b.is_deleted = FALSE
      `);
        }
        if (unionParts.length === 0) {
            res.json({ cases: [], total: 0, page, limit });
            return;
        }
        const unionQuery = unionParts.join(" UNION ALL ");
        // Count query
        const countSql = `SELECT COUNT(*) as count FROM (${unionQuery}) sub ${whereClause}`;
        const countResult = await (0, db_1.queryOne)(countSql, params);
        const total = parseInt(countResult?.count || "0");
        // Data query with sorting and pagination
        const dataSql = `
      SELECT * FROM (${unionQuery}) sub
      ${whereClause}
      ORDER BY ${sortField} ${sortDirection}
      LIMIT $${paramIdx} OFFSET $${paramIdx + 1}
    `;
        const cases = await (0, db_1.queryMany)(dataSql, [...params, limit, offset]);
        // Format response
        const formattedCases = cases.map((c) => ({
            caseType: c.case_type,
            actionId: c.action_id,
            userId: c.user_id,
            userAlias: c.user_alias,
            userTelegramId: c.user_telegram_id,
            moderatorId: c.moderator_id,
            moderatorAlias: c.moderator_alias,
            reason: c.reason,
            createdAt: c.created_at,
            hasEvidence: c.evidence_id !== null && !!(c.message_type || c.evidence_caption || c.telegram_file_id),
            evidence: c.evidence_id ? {
                flagId: c.flag_id,
                messageId: c.evidence_message_id,
                messageType: c.message_type,
                caption: c.evidence_caption,
                fileId: c.telegram_file_id,
                fileData: c.evidence_file_data,
                mimeType: c.mime_type,
                width: c.width,
                height: c.height,
                duration: c.duration,
                fileSize: c.file_size,
                thumbnail: c.thumbnail,
            } : null,
        }));
        res.json({
            cases: formattedCases,
            total,
            page,
            limit,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error fetching moderation cases", { error });
        res.status(500).json({ error: "Failed to fetch cases" });
    }
});
/**
 * GET /api/moderation/cases/:type/:id
 * Get a single case with full evidence detail
 */
router.get("/cases/:type/:id", async (req, res) => {
    try {
        const { type, id } = req.params;
        const actionId = parseInt(id);
        if (isNaN(actionId) || (type !== "warning" && type !== "ban")) {
            res.status(400).json({ error: "Invalid case type or ID" });
            return;
        }
        const table = type === "warning" ? "warnings" : "bans";
        const evidenceCol = type === "warning" ? "warning_id" : "ban_id";
        const caseData = await (0, db_1.queryOne)(`SELECT
        t.id as action_id,
        t.user_id,
        t.issued_by_user_id as moderator_id,
        t.reason,
        t.created_at,
        t.is_deleted,
        me.id as evidence_id,
        me.flag_id,
        me.message_id as evidence_message_id,
        me.message_type,
        me.caption as evidence_caption,
        me.file_id as evidence_file_id,
        me.file_data as evidence_file_data,
        u.alias as user_alias,
        u.telegram_id as user_telegram_id,
        u.username as user_username,
        mod_u.alias as moderator_alias,
        mod_u.username as moderator_username,
        f.file_id as telegram_file_id,
        f.mime_type,
        f.width,
        f.height,
        f.duration,
        f.file_size,
        f.thumbnail,
        fl.reason as flag_reason,
        fl.created_at as flag_created_at,
        fl_reporter.alias as flag_reporter_alias
      FROM ${table} t
      LEFT JOIN moderation_evidence me ON me.${evidenceCol} = t.id
      LEFT JOIN files f ON f.id = COALESCE(me.file_id, (SELECT m2.file_id FROM messages m2 WHERE m2.id = me.message_id))
      LEFT JOIN users u ON u.id = t.user_id
      LEFT JOIN users mod_u ON mod_u.id = t.issued_by_user_id
      LEFT JOIN flags fl ON fl.id = me.flag_id
      LEFT JOIN users fl_reporter ON fl_reporter.id = fl.flagged_by_user_id
      WHERE t.id = $1`, [actionId]);
        if (!caseData) {
            res.status(404).json({ error: "Case not found" });
            return;
        }
        res.json({
            caseType: type,
            actionId: caseData.action_id,
            userId: caseData.user_id,
            userAlias: caseData.user_alias,
            userTelegramId: caseData.user_telegram_id,
            userUsername: caseData.user_username,
            moderatorId: caseData.moderator_id,
            moderatorAlias: caseData.moderator_alias,
            moderatorUsername: caseData.moderator_username,
            reason: caseData.reason,
            createdAt: caseData.created_at,
            isDeleted: caseData.is_deleted,
            hasEvidence: caseData.evidence_id !== null && !!(caseData.message_type || caseData.evidence_caption || caseData.telegram_file_id),
            evidence: caseData.evidence_id ? {
                flagId: caseData.flag_id,
                messageId: caseData.evidence_message_id,
                messageType: caseData.message_type,
                caption: caseData.evidence_caption,
                fileId: caseData.telegram_file_id,
                fileData: caseData.evidence_file_data,
                mimeType: caseData.mime_type,
                width: caseData.width,
                height: caseData.height,
                duration: caseData.duration,
                fileSize: caseData.file_size,
                thumbnail: caseData.thumbnail,
            } : null,
            flag: caseData.flag_id ? {
                id: caseData.flag_id,
                reason: caseData.flag_reason,
                createdAt: caseData.flag_created_at,
                reporterAlias: caseData.flag_reporter_alias,
            } : null,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error fetching case detail", { error });
        res.status(500).json({ error: "Failed to fetch case" });
    }
});
exports.default = router;
