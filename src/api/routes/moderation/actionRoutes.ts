// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Action Routes
 * Handles moderation action history and moderator listing
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { queryMany, queryOne } from "../../../db";

const router = Router({ mergeParams: true });

/**
 * GET /api/moderation/actions
 * Get moderation actions with pagination, filtering, and sorting
 */
router.get("/actions", async (req: Request, res: Response) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
    const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);

    // Filtering
    const actionType = req.query.actionType as string | undefined;
    const moderatorId = req.query.moderatorId as string | undefined;
    const dateFrom = req.query.dateFrom as string | undefined;
    const dateTo = req.query.dateTo as string | undefined;
    const userSearch = req.query.userSearch as string | undefined;

    // Sorting - only allow specific fields
    const allowedSortFields = ["created_at", "type", "user_alias", "moderator_alias"];
    let sortField = "created_at";
    let sortDirection = "DESC";

    if (req.query.sortField && allowedSortFields.includes(req.query.sortField as string)) {
      sortField = req.query.sortField as string;
    }
    if (req.query.sortDirection === "asc" || req.query.sortDirection === "desc") {
      sortDirection = (req.query.sortDirection as string).toUpperCase();
    }

    // Build where conditions for each table
    const buildWhereConditions = (tableAlias: string, isDeleted: boolean = true) => {
      const conditions: string[] = [];
      const params: (string | number)[] = [];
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
    const unionParts: string[] = [];
    const allParams: (string | number)[] = [];
    let globalParamIndex = 1;

    // Add user search params at the start (will be used by all subqueries)
    if (userSearch) {
      allParams.push(`%${userSearch}%`);
      globalParamIndex++;
    }

    for (const type of actionTypes) {
      const tableConfig: Record<string, { table: string; alias: string; hasIsDeleted: boolean }> = {
        warning: { table: "warnings", alias: "w", hasIsDeleted: true },
        kick: { table: "kicks", alias: "k", hasIsDeleted: true },
        ban: { table: "bans", alias: "b", hasIsDeleted: true },
        mute: { table: "mutes", alias: "mt", hasIsDeleted: false },
      };

      const config = tableConfig[type];
      if (!config) continue;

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
    const countResult = await queryOne<{ count: string }>(countQuery, allParams);
    const total = parseInt(countResult?.count || "0");

    // Main query with pagination
    const mainQuery = `
      SELECT * FROM (${unionParts.join(" UNION ALL ")}) as combined
      ORDER BY ${sortField} ${sortDirection}${sortField !== "created_at" ? ", created_at DESC" : ""} NULLS LAST
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    const actions = await queryMany<any>(mainQuery, allParams);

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
  } catch (error) {
    logger.error("[API] Error getting moderation actions", { error });
    res.status(500).json({ error: "Failed to get moderation actions" });
  }
});

/**
 * GET /api/moderation/moderators
 * Get list of moderators for filter dropdown
 */
router.get("/moderators", async (_req: Request, res: Response) => {
  try {
    const moderators = await queryMany<any>(`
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
  } catch (error) {
    logger.error("[API] Error getting moderators", { error });
    res.status(500).json({ error: "Failed to get moderators" });
  }
});

export default router;
