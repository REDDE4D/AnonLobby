"use strict";
/**
 * Action Routes
 * Handles moderation action history and moderator listing
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../../utils/logger");
const db_1 = require("../../../db");
const router = (0, express_1.Router)({ mergeParams: true });
/**
 * GET /api/moderation/actions
 * Get moderation actions with pagination, filtering, and sorting
 */
router.get("/actions", async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 50, 100);
        const offset = Math.max(parseInt(req.query.offset) || 0, 0);
        // Filtering
        const actionType = req.query.actionType;
        const moderatorId = req.query.moderatorId;
        const dateFrom = req.query.dateFrom;
        const dateTo = req.query.dateTo;
        const userSearch = req.query.userSearch;
        // Sorting - only allow specific fields
        const allowedSortFields = ["created_at", "type", "user_alias", "moderator_alias"];
        let sortField = "created_at";
        let sortDirection = "DESC";
        if (req.query.sortField && allowedSortFields.includes(req.query.sortField)) {
            sortField = req.query.sortField;
        }
        if (req.query.sortDirection === "asc" || req.query.sortDirection === "desc") {
            sortDirection = req.query.sortDirection.toUpperCase();
        }
        // Build where conditions for each table
        const buildWhereConditions = (tableAlias, isDeleted = true) => {
            const conditions = [];
            const params = [];
            let paramIndex = 1;
            if (isDeleted) {
                conditions.push(`${tableAlias}.is_deleted = FALSE`);
            }
            if (dateFrom) {
                conditions.push(`${tableAlias}.created_at >= $${paramIndex}`);
                params.push(dateFrom);
                paramIndex++;
            }
            if (dateTo) {
                conditions.push(`${tableAlias}.created_at <= $${paramIndex}`);
                params.push(dateTo);
                paramIndex++;
            }
            if (moderatorId) {
                conditions.push(`${tableAlias}.issued_by_user_id = $${paramIndex}`);
                params.push(parseInt(moderatorId));
                paramIndex++;
            }
            return { conditions, params, paramIndex };
        };
        // Determine which tables to query based on action type filter
        const actionTypes = actionType ? [actionType] : ["warning", "kick", "ban", "mute"];
        // Build the union query dynamically
        const unionParts = [];
        const allParams = [];
        let globalParamIndex = 1;
        // Add user search params at the start (will be used by all subqueries)
        if (userSearch) {
            allParams.push(`%${userSearch}%`);
            globalParamIndex++;
        }
        for (const type of actionTypes) {
            const tableConfig = {
                warning: { table: "warnings", alias: "w", hasIsDeleted: true },
                kick: { table: "kicks", alias: "k", hasIsDeleted: true },
                ban: { table: "bans", alias: "b", hasIsDeleted: true },
                mute: { table: "mutes", alias: "mt", hasIsDeleted: false },
            };
            const config = tableConfig[type];
            if (!config)
                continue;
            const { conditions } = buildWhereConditions(config.alias, config.hasIsDeleted);
            // Handle date filters
            if (dateFrom) {
                conditions.push(`${config.alias}.created_at >= $${globalParamIndex}`);
                if (unionParts.length === 0) {
                    allParams.push(dateFrom);
                    globalParamIndex++;
                }
            }
            if (dateTo) {
                conditions.push(`${config.alias}.created_at <= $${globalParamIndex}`);
                if (unionParts.length === 0 || (unionParts.length > 0 && !allParams.includes(dateTo))) {
                    allParams.push(dateTo);
                    globalParamIndex++;
                }
            }
            if (moderatorId) {
                conditions.push(`${config.alias}.issued_by_user_id = $${globalParamIndex}`);
                if (unionParts.length === 0 || (unionParts.length > 0 && !allParams.includes(parseInt(moderatorId)))) {
                    allParams.push(parseInt(moderatorId));
                    globalParamIndex++;
                }
            }
            if (userSearch) {
                conditions.push(`u.alias ILIKE $1`);
            }
            const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
            unionParts.push(`
        SELECT
          '${type}' as type,
          ${config.alias}.id,
          ${config.alias}.user_id,
          u.alias as user_alias,
          ${config.alias}.reason,
          ${config.alias}.created_at,
          ${config.alias}.issued_by_user_id,
          m.alias as moderator_alias
        FROM ${config.table} ${config.alias}
        LEFT JOIN users u ON ${config.alias}.user_id = u.id
        LEFT JOIN users m ON ${config.alias}.issued_by_user_id = m.id
        ${whereClause}
      `);
        }
        if (unionParts.length === 0) {
            res.json({ actions: [], total: 0, hasMore: false });
            return;
        }
        // Count total
        const countQuery = `SELECT COUNT(*) FROM (${unionParts.join(" UNION ALL ")}) as combined`;
        const countResult = await (0, db_1.queryOne)(countQuery, allParams);
        const total = parseInt(countResult?.count || "0");
        // Main query with pagination
        const mainQuery = `
      SELECT * FROM (${unionParts.join(" UNION ALL ")}) as combined
      ORDER BY ${sortField} ${sortDirection}${sortField !== "created_at" ? ", created_at DESC" : ""} NULLS LAST
      LIMIT ${limit}
      OFFSET ${offset}
    `;
        const actions = await (0, db_1.queryMany)(mainQuery, allParams);
        res.json({
            actions: actions.map((a) => ({
                type: a.type,
                id: a.id,
                uniqueId: `${a.type}-${a.id}`,
                userId: a.user_id,
                userAlias: a.user_alias,
                reason: a.reason,
                createdAt: a.created_at,
                moderatorId: a.issued_by_user_id,
                moderatorAlias: a.moderator_alias,
            })),
            total,
            hasMore: offset + actions.length < total,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting moderation actions", { error });
        res.status(500).json({ error: "Failed to get moderation actions" });
    }
});
/**
 * GET /api/moderation/moderators
 * Get list of moderators for filter dropdown
 */
router.get("/moderators", async (_req, res) => {
    try {
        const moderators = await (0, db_1.queryMany)(`
      SELECT DISTINCT u.id, u.alias
      FROM users u
      WHERE u.role IN ('mod', 'admin')
      ORDER BY u.alias
    `);
        res.json({
            moderators: moderators.map((m) => ({
                id: m.id,
                alias: m.alias,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting moderators", { error });
        res.status(500).json({ error: "Failed to get moderators" });
    }
});
exports.default = router;
