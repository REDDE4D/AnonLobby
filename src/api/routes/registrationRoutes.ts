// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Registration Routes
 * Provides bot information for multi-bot dashboard registration
 */

import { Router, Request, Response } from "express";
import { verifyDashboardApiKey } from "../middleware/authMiddleware";
import { config } from "../../utils/config";
import * as dynamicSettings from "../../utils/dynamicSettings";
import { getDashboardBot } from "../index";
import { version } from "../../../package.json";
import { isArchivePaymentsEnabled } from "../../bot/services/paymentService";

const router = Router();

/**
 * GET /api/register/info
 * Returns bot metadata for dashboard registration
 * Protected by Dashboard API key
 */
router.get("/info", verifyDashboardApiKey, async (_req: Request, res: Response) => {
  try {
    const bot = getDashboardBot();
    let botInfo: { username?: string; firstName?: string } = {};

    if (bot) {
      try {
        const me = await bot.api.getMe();
        botInfo = {
          username: me.username,
          firstName: me.first_name,
        };
      } catch (error) {
        // Bot may not be connected yet
      }
    }

    res.json({
      botUsername: botInfo.username,
      botFirstName: botInfo.firstName,
      lobbyName: dynamicSettings.getLobbyName(),
      version: version,
      features: {
        queueEnabled: dynamicSettings.getQueueEnabled(),
        dashboardEnabled: dynamicSettings.getDashboardEnabled(),
        archivePaymentsEnabled: isArchivePaymentsEnabled(),
      },
      environment: config.nodeEnv,
    });
  } catch (error) {
    console.error("[Registration] Error getting bot info:", error);
    res.status(500).json({ error: "Failed to get bot info" });
  }
});

export default router;
