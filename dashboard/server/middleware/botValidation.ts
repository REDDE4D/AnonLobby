/**
 * Bot Validation Middleware
 * Validates bot access and permissions
 */

import { Request, Response, NextFunction } from 'express';
import { getManagedBotInfo } from '../services/lifecycleService.js';

/**
 * Middleware to ensure bot is managed
 * Checks if bot exists and has managed=1 flag
 */
export function requireManagedBot(req: Request, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({ error: 'Bot ID required' });
    }

    const bot = getManagedBotInfo(id);
    if (!bot) {
      return res.status(403).json({
        error: 'Bot not managed',
        message: 'This operation requires a managed bot with full lifecycle control',
      });
    }

    next();
  } catch (error: any) {
    console.error('[botValidation] Error checking managed status:', error);
    res.status(500).json({ error: 'Failed to validate bot status' });
  }
}
