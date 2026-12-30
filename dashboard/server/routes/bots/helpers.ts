// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Shared helpers for bot routes.
 */

import { Request, Response, NextFunction } from 'express';
import { getManagedBotInfo } from '../../services/lifecycleService.js';

/**
 * Middleware that ensures the target bot exists AND is a managed bot
 * (i.e., its process lifecycle is controlled by this dashboard).
 */
export async function requireManagedBot(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const info = await getManagedBotInfo(req.params.id);
  if (!info) {
    res.status(404).json({ error: 'Managed bot not found' });
    return;
  }
  next();
}
