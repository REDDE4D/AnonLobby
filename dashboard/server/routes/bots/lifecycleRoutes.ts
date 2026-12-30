// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Managed bot lifecycle routes (start/stop/restart, logs, env-config, etc.).
 *
 * These routes only apply to "managed" bots — bots whose process lifecycle
 * is controlled by this dashboard. The requireManagedBot middleware validates
 * this before each handler.
 */

import { Router, Request, Response } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permissions.js';
import {
  startBot,
  stopBot,
  restartBot,
  getBotProcessStatus,
  getBotLogs,
  getBotEnvConfig,
  updateBotEnvConfig,
  runBotMigrations,
  deleteFullBot,
  deactivateBot,
  activateBot,
  isBotDeactivated,
} from '../../services/lifecycleService.js';
import { getBotById } from '../../services/botRegistry.js';
import { logAuditEvent } from '../../services/auditLogService.js';
import { requireManagedBot } from './helpers.js';
import { createBotViaBotFather, revokeBotToken } from '../../services/botFatherService.js';
import { encryptToString } from '../../services/encryptionService.js';
import { BotModel } from '../../db/models.js';
import { consumeUsernameNumber } from '../../services/botProfileService.js';

const router = Router();

/**
 * POST /api/bots/:id/start
 */
router.post('/:id/start', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const isDeactivated = await isBotDeactivated(req.params.id);
    if (isDeactivated) {
      res.status(400).json({ error: 'Bot is deactivated. Activate it before starting.' });
      return;
    }
    await startBot(req.params.id);
    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error starting bot:', error);
    res.status(500).json({ error: 'Failed to start bot' });
  }
});

/**
 * POST /api/bots/:id/stop
 */
router.post('/:id/stop', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    await stopBot(req.params.id);
    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error stopping bot:', error);
    res.status(500).json({ error: 'Failed to stop bot' });
  }
});

/**
 * POST /api/bots/:id/restart
 */
router.post('/:id/restart', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const botId = req.params.id;
    const bot = await getBotById(botId);

    await restartBot(botId);

    // Log bot restart to audit log
    if (bot) {
      await logAuditEvent({
        event: 'bot_restarted',
        resourceType: 'bot',
        resourceId: botId,
        severity: 'info',
        data: {
          lobbyName: bot.lobbyName,
          botName: bot.name,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error restarting bot:', error);
    res.status(500).json({ error: 'Failed to restart bot' });
  }
});

/**
 * POST /api/bots/:id/deactivate
 */
router.post('/:id/deactivate', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const botId = req.params.id;
    const bot = await getBotById(botId);

    await deactivateBot(botId, req.dashboardUser?.telegramId);

    if (bot) {
      await logAuditEvent({
        event: 'bot.deactivated',
        resourceType: 'bot',
        resourceId: botId,
        userTelegramId: req.dashboardUser?.telegramId,
        severity: 'warning',
        data: {
          botName: bot.name,
          lobbyName: bot.lobbyName,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error deactivating bot:', error);
    res.status(500).json({ error: 'Failed to deactivate bot' });
  }
});

/**
 * POST /api/bots/:id/activate
 */
router.post('/:id/activate', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const botId = req.params.id;
    const bot = await getBotById(botId);

    await activateBot(botId);

    if (bot) {
      await logAuditEvent({
        event: 'bot.activated',
        resourceType: 'bot',
        resourceId: botId,
        userTelegramId: req.dashboardUser?.telegramId,
        severity: 'info',
        data: {
          botName: bot.name,
          lobbyName: bot.lobbyName,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error activating bot:', error);
    res.status(500).json({ error: 'Failed to activate bot' });
  }
});

/**
 * GET /api/bots/:id/processes
 */
router.get('/:id/processes', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const status = await getBotProcessStatus(req.params.id);
    res.json(status);
  } catch (error) {
    console.error('[Bots] Error getting processes:', error);
    res.status(500).json({ error: 'Failed to get process status' });
  }
});

/**
 * GET /api/bots/:id/logs
 */
router.get('/:id/logs', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const logType = (req.query.type as string) || 'bot-out';
    const validTypes = ['bot-out', 'bot-error', 'worker-out', 'worker-error'];
    if (!validTypes.includes(logType)) {
      res.status(400).json({ error: `Invalid log type. Must be one of: ${validTypes.join(', ')}` });
      return;
    }

    const lines = parseInt(req.query.lines as string) || 200;
    const logs = await getBotLogs(req.params.id, logType as any, Math.min(lines, 1000));
    res.json({ logs, type: logType });
  } catch (error) {
    console.error('[Bots] Error getting logs:', error);
    res.status(500).json({ error: 'Failed to get logs' });
  }
});

/**
 * GET /api/bots/:id/env-config
 */
router.get('/:id/env-config', requirePermission('environment.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const envConfig = await getBotEnvConfig(req.params.id);
    res.json({ config: envConfig });
  } catch (error) {
    console.error('[Bots] Error getting env config:', error);
    res.status(500).json({ error: 'Failed to get configuration' });
  }
});

/**
 * PUT /api/bots/:id/env-config
 */
router.put('/:id/env-config', requirePermission('environment.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const { updates } = req.body;
    if (!updates || typeof updates !== 'object') {
      res.status(400).json({ error: 'Updates object is required' });
      return;
    }

    await updateBotEnvConfig(req.params.id, updates);
    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error updating env config:', error);
    res.status(500).json({ error: 'Failed to update configuration' });
  }
});

/**
 * POST /api/bots/:id/run-migrations
 */
router.post('/:id/run-migrations', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const output = await runBotMigrations(req.params.id);
    res.json({ success: true, output });
  } catch (error: any) {
    console.error('[Bots] Error running migrations:', error);
    // execSync errors include stdout/stderr from the failed command
    const output = error?.stderr?.toString() || error?.stdout?.toString() || error?.message || 'Unknown error';
    res.status(500).json({ error: `Migration failed: ${output}` });
  }
});

/**
 * POST /api/bots/:id/replace-token
 *
 * Three modes:
 *   mode = "revoke" (default) — talk to @BotFather as the saved Telegram
 *      account, /revoke the current token, persist the new one. Use when the
 *      account still owns the bot.
 *
 *   mode = "newbot" — talk to @BotFather and /newbot to mint a brand-new bot
 *      under a new username. Use when the original bot is deleted, frozen,
 *      or owned by a different account. The bot's lobby data (DB, settings)
 *      stays intact — only the Telegram identity changes.
 *
 *   mode = "manual" — accept a pasted token (no BotFather call), verify it
 *      with getMe, then persist it. Use to resync .env/Mongo when the stored
 *      token has drifted but the operator already has a working token in hand.
 *
 * Request body (revoke mode):
 *   { mode?: "revoke", telegramAccountId: string, restart?: boolean }
 *
 * Request body (newbot mode):
 *   {
 *     mode: "newbot",
 *     telegramAccountId: string,
 *     newBotName: string,
 *     newBotUsername: string,           // must end in "bot", 5-32 chars
 *     profileId?: string,               // optional — bumps usernameNextNumber
 *     restart?: boolean
 *   }
 *
 * Request body (manual mode):
 *   { mode: "manual", token: string, restart?: boolean }
 */
export async function replaceBotTokenHandler(req: Request, res: Response) {
  try {
    const botId = req.params.id;
      const {
        telegramAccountId,
        restart = true,
        mode = 'revoke',
        newBotName,
        newBotUsername,
        profileId,
        token: pastedToken,
        allowIdentityChange = false,
      } = req.body || {};

      if (mode !== 'revoke' && mode !== 'newbot' && mode !== 'manual') {
        res.status(400).json({ error: 'mode must be "revoke", "newbot", or "manual"' });
        return;
      }
      // BotFather modes need a Telegram account to act as. Manual paste does not.
      if (mode !== 'manual' && (!telegramAccountId || typeof telegramAccountId !== 'string')) {
        res.status(400).json({ error: 'telegramAccountId is required' });
        return;
      }

      const bot = await getBotById(botId);
      if (!bot) {
        res.status(404).json({ error: 'Bot not found' });
        return;
      }

      let newToken: string;
      let newUsername: string;
      const oldUsername = bot.telegramBotUsername;
      let identityChanged = false;

      if (mode === 'manual') {
        if (typeof pastedToken !== 'string' || !/^\d+:[A-Za-z0-9_-]{20,}$/.test(pastedToken.trim())) {
          res.status(400).json({ error: 'token must be a valid Telegram bot token (e.g. 123456789:ABC-...)' });
          return;
        }
        const trimmed = pastedToken.trim();
        // Verify the pasted token works against Telegram before persisting it,
        // so we never overwrite a working DB record with a broken token.
        let getMeData: any;
        try {
          const r = await fetch(`https://api.telegram.org/bot${trimmed}/getMe`, {
            signal: AbortSignal.timeout(10000),
          });
          getMeData = await r.json();
          if (!getMeData?.ok) {
            res.status(400).json({
              error: `Telegram rejected the pasted token: ${getMeData?.description || 'unknown error'} (HTTP ${r.status})`,
              code: 'token_invalid',
            });
            return;
          }
        } catch (err: any) {
          res.status(502).json({
            error: `Could not reach Telegram to validate token: ${err?.message || err}`,
            code: 'telegram_unreachable',
          });
          return;
        }
        const pastedUsername = String(getMeData.result?.username || '');
        const isMismatch = !!(oldUsername && pastedUsername && pastedUsername.toLowerCase() !== oldUsername.toLowerCase());
        if (isMismatch && !allowIdentityChange) {
          res.status(400).json({
            error: `Pasted token belongs to @${pastedUsername} but this bot is @${oldUsername}. Confirm to repoint this bot to the new identity.`,
            code: 'username_mismatch',
            pastedUsername,
            oldUsername,
            newBotId: getMeData.result?.id,
          });
          return;
        }
        if (isMismatch) {
          identityChanged = true;
          console.log(`[Bots] replace-token mode=manual REPOINT bot=${botId} @${oldUsername} -> @${pastedUsername}`);
        } else {
          console.log(`[Bots] replace-token mode=manual bot=${botId} username=@${pastedUsername}`);
        }
        newToken = trimmed;
        newUsername = pastedUsername || oldUsername || '';
      } else if (mode === 'revoke') {
        if (!oldUsername) {
          res.status(400).json({
            error: 'Bot has no telegramBotUsername on record. Use mode="newbot" instead.',
          });
          return;
        }
        console.log(`[Bots] replace-token mode=revoke bot=${botId} username=@${oldUsername}`);
        const result = await revokeBotToken({
          telegramAccountId,
          botUsername: oldUsername,
        });
        if (!result.ok) {
          console.warn(`[Bots] revokeBotToken failed: ${result.error}: ${result.message}`);
          res.status(502).json({
            error: result.message || `BotFather /revoke failed (${result.error})`,
            code: result.error,
          });
          return;
        }
        newToken = result.token;
        newUsername = oldUsername;
      } else {
        // mode === "newbot"
        if (!newBotName || !newBotUsername) {
          res.status(400).json({
            error: 'newBotName and newBotUsername are required for mode="newbot"',
          });
          return;
        }
        if (!/^[A-Za-z0-9_]{5,32}$/.test(String(newBotUsername)) || !/bot$/i.test(String(newBotUsername))) {
          res.status(400).json({
            error: 'newBotUsername must be 5-32 characters, alphanumeric/underscore, ending in "bot"',
          });
          return;
        }

        console.log(`[Bots] replace-token mode=newbot bot=${botId} new=@${newBotUsername}`);
        const createResult = await createBotViaBotFather({
          telegramAccountId,
          botName: String(newBotName).slice(0, 64),
          botUsername: String(newBotUsername),
          createdByTelegramId: req.dashboardUser?.telegramId || 0,
          // commands intentionally omitted — operator can re-apply a profile after
        });
        if (!createResult.ok) {
          console.warn(`[Bots] createBotViaBotFather failed: ${createResult.error}: ${createResult.message}`);
          res.status(502).json({
            error: createResult.message || `BotFather /newbot failed (${createResult.error})`,
            code: createResult.error,
          });
          return;
        }
        newToken = createResult.token;
        newUsername = createResult.botUsername;

        // Bump profile counter when applicable.
        if (typeof profileId === 'string' && profileId) {
          try {
            await consumeUsernameNumber(profileId, newUsername);
          } catch (err) {
            console.warn('[Bots] consumeUsernameNumber failed:', err);
          }
        }
      }

      // Persist: .env BOT_TOKEN + Mongo (botTokenEncrypted, telegramBotUsername)
      try {
        await updateBotEnvConfig(botId, { BOT_TOKEN: newToken });
      } catch (err: any) {
        console.error('[Bots] updateBotEnvConfig failed:', err);
        const captureSource = mode === 'manual' ? 'Pasted token validated' : 'Token captured from BotFather';
        res.status(500).json({
          error: `${captureSource}, but writing it to .env failed: ${err.message || err}`,
          code: 'env_write_failed',
          tokenCaptured: true,
        });
        return;
      }
      const update: Record<string, any> = {
        botTokenEncrypted: encryptToString(newToken),
        updatedAt: Math.floor(Date.now() / 1000),
      };
      if (newUsername !== oldUsername) {
        update.telegramBotUsername = newUsername;
      }
      await BotModel.updateOne({ _id: botId }, { $set: update });

      // Restart is non-fatal. The token has been swapped successfully even if
      // PM2 has trouble; a manual restart will pick the new token up.
      let restartError: string | null = null;
      if (restart) {
        try {
          await restartBot(botId);
        } catch (err: any) {
          const stderr = err?.stderr?.toString?.() || '';
          const stdout = err?.stdout?.toString?.() || '';
          restartError = (stderr || stdout || err.message || String(err)).slice(0, 500);
          console.warn('[Bots] restartBot failed (non-fatal):', restartError);
        }
      }

      await logAuditEvent({
        event:
          mode === 'newbot' ? 'bot.identity_replaced'
          : mode === 'manual' ? 'bot.token_replaced_manual'
          : 'bot.token_replaced',
        resourceType: 'bot',
        resourceId: botId,
        userTelegramId: req.dashboardUser?.telegramId,
        severity: 'warning',
        data: {
          botName: bot.name,
          telegramAccountId,
          mode,
          oldUsername,
          newUsername,
          identityChanged,
          restarted: !!restart,
        },
      });

      res.json({
        success: true,
        mode,
        botUsername: newUsername,
        restarted: !!restart && !restartError,
        restartError: restartError || undefined,
      });
    } catch (error: any) {
      const detail = error?.stderr?.toString?.() || error?.message || String(error);
      console.error('[Bots] Error replacing token:', error);
      res.status(500).json({
        error: `replace-token crashed: ${detail.slice(0, 500)}`,
        code: 'unexpected_exception',
      });
    }
  }

router.post('/:id/replace-token', requireAdmin, requireManagedBot, replaceBotTokenHandler);

/**
 * DELETE /api/bots/:id/full-delete
 */
router.delete('/:id/full-delete', requireAdmin, requireManagedBot, async (req: Request, res: Response) => {
  try {
    const { dropDatabase, removeFiles } = req.body || {};

    await deleteFullBot(req.params.id, { dropDatabase, removeFiles });
    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error deleting bot:', error);
    res.status(500).json({ error: 'Failed to delete bot' });
  }
});

export default router;
