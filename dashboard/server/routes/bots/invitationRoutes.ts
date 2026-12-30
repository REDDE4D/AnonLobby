// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Invitation routes — admin invitation management for a single bot.
 * Mounted flat under /api/bots (same as all other bot sub-routes).
 * Endpoints are at /:id/invitations/...
 *
 * This file talks to the bot's PostgreSQL database directly. The BotModel in
 * MongoDB holds the bot's pgDatabase name and installDir; we derive the
 * connection string by reading the bot's own .env file (DATABASE_URL) or
 * falling back to the dashboard's POSTGRES_SUPERUSER_URL.
 */

import { Router, Request, Response } from 'express';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import crypto from 'crypto';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permissions.js';
import { BotModel } from '../../db/models.js';
import { config } from '../../config.js';
import { sendBotMessage } from '../../services/botMessenger.js';

const router = Router();

// ---------------------------------------------------------------------------
// Per-request pool helper
// ---------------------------------------------------------------------------

/**
 * Open a short-lived pg Pool for a bot's PostgreSQL database.
 * Mirrors the pattern in botAdminVerificationService: try DATABASE_URL from
 * the bot's .env file first, then fall back to the superuser URL.
 *
 * Returns null if the bot record is missing or has no pgDatabase configured.
 * The caller is responsible for calling pool.end() in a finally block.
 */
async function getBotPool(botId: string): Promise<any | null> {
  const bot = await BotModel.findById(botId, {
    pgDatabase: 1,
    installDir: 1,
    telegramBotUsername: 1,
  }).lean();

  if (!bot?.pgDatabase) return null;

  const { default: pg } = await import('pg');

  // Prefer DATABASE_URL from the bot's own .env file
  if (bot.installDir) {
    const envPath = join(bot.installDir, '.env');
    if (existsSync(envPath)) {
      try {
        const envContent = readFileSync(envPath, 'utf8');
        const match = envContent.match(/^DATABASE_URL=(.+)$/m);
        if (match) {
          const dbUrl = match[1].trim();
          return new pg.Pool({
            connectionString: dbUrl,
            max: 2,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 10000,
          });
        }
      } catch { /* fall through */ }
    }
  }

  // Fallback: superuser connection to the named database
  if (!config.postgresSuperuserUrl) return null;

  const superUrl = new URL(config.postgresSuperuserUrl);
  return new pg.Pool({
    host: superUrl.hostname,
    port: parseInt(superUrl.port || '5432'),
    user: superUrl.username,
    password: superUrl.password,
    database: bot.pgDatabase,
    max: 2,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
}

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function buildInviteLink(botUsername: string | undefined, code: string): string {
  if (!botUsername) return `(Code: ${code})`;
  return `https://t.me/${botUsername}?start=invite_${code}`;
}

function generateInviteCode(): string {
  return crypto.randomBytes(12).toString('base64url').substring(0, 16);
}

// ---------------------------------------------------------------------------
// GET /:id/invitations
// ---------------------------------------------------------------------------

/**
 * List invitations with optional filtering.
 * Query params: status, recommender_id, page (default 1), limit (default 25, max 100)
 */
router.get('/:id/invitations', requireAuth, requirePermission('moderation.view'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const status = (req.query.status as string) || undefined;
  const recommenderId = req.query.recommender_id
    ? parseInt(req.query.recommender_id as string)
    : undefined;
  const page = Math.max(1, parseInt((req.query.page as string) || '1'));
  const limit = Math.max(1, Math.min(100, parseInt((req.query.limit as string) || '25')));
  const offset = (page - 1) * limit;

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const where: string[] = [];
    const params: any[] = [];

    if (status) {
      params.push(status);
      where.push(`i.status = $${params.length}`);
    }
    if (recommenderId !== undefined) {
      params.push(recommenderId);
      where.push(`i.recommender_user_id = $${params.length}`);
    }
    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    params.push(limit, offset);
    const sql = `
      SELECT i.*,
             ru.alias       AS recommender_alias,
             ru.reputation  AS recommender_reputation,
             uu.alias       AS used_by_alias
      FROM invitations i
      LEFT JOIN users ru ON ru.id = i.recommender_user_id
      LEFT JOIN users uu ON uu.id = i.used_by_user_id
      ${whereClause}
      ORDER BY i.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;
    const rows = await pool.query(sql, params);

    const countParams = params.slice(0, params.length - 2);
    const countSql = `SELECT COUNT(*)::int AS total FROM invitations i ${whereClause}`;
    const totalRes = await pool.query(countSql, countParams);

    res.json({
      invitations: rows.rows,
      total: totalRes.rows[0].total,
      page,
      limit,
    });
  } catch (e: any) {
    res.status(500).json({ error: 'query_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

// ---------------------------------------------------------------------------
// GET /:id/invitations/stats
// ---------------------------------------------------------------------------

router.get('/:id/invitations/stats', requireAuth, requirePermission('moderation.view'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const counts = await pool.query(
      `SELECT status, COUNT(*)::int AS n FROM invitations GROUP BY status`
    );
    const strikes = await pool.query(
      `SELECT COUNT(*)::int AS total FROM invitation_strikes`
    );
    const topInviters = await pool.query(
      `SELECT u.id, u.alias, COUNT(*)::int AS used_count
       FROM invitations i
       JOIN users u ON u.id = i.recommender_user_id
       WHERE i.status = 'used'
       GROUP BY u.id, u.alias
       ORDER BY used_count DESC
       LIMIT 5`
    );
    res.json({
      byStatus: Object.fromEntries(counts.rows.map((r: any) => [r.status, r.n])),
      strikesTotal: strikes.rows[0].total,
      topInviters: topInviters.rows,
    });
  } catch (e: any) {
    res.status(500).json({ error: 'query_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

// ---------------------------------------------------------------------------
// POST /:id/invitations  — admin creates an already-approved invite
// ---------------------------------------------------------------------------

/**
 * Body: { reason?: string, expiry_hours?: number (1-8760, default 168) }
 */
router.post('/:id/invitations', requireAuth, requirePermission('moderation.actions'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : null;
  const expiryHours = Math.max(1, Math.min(8760, Number(req.body?.expiry_hours) || 168));

  // max_uses: positive integer, default 1, no upper cap (admin-trusted endpoint).
  const rawMaxUses = req.body?.max_uses;
  const maxUses =
    rawMaxUses === undefined || rawMaxUses === null || rawMaxUses === ''
      ? 1
      : Number(rawMaxUses);
  if (!Number.isInteger(maxUses) || maxUses < 1) {
    res.status(400).json({ error: 'invalid_max_uses' });
    return;
  }

  const adminTelegramId = req.dashboardUser?.telegramId;
  if (!adminTelegramId) {
    res.status(401).json({ error: 'no_admin_identity' });
    return;
  }

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const userRow = await pool.query(
      `SELECT id FROM users WHERE telegram_id = $1`,
      [adminTelegramId]
    );
    if (userRow.rows.length === 0) {
      res.status(400).json({ error: 'admin_not_in_bot_users' });
      return;
    }
    const adminUserId = userRow.rows[0].id;

    const code = generateInviteCode();
    const inserted = await pool.query(
      `INSERT INTO invitations
         (recommender_user_id, reason, invite_code, status, expires_at,
          reviewed_by_user_id, reviewed_at, max_uses)
       VALUES ($1, $2, $3, 'approved',
               NOW() + (INTERVAL '1 hour' * $4),
               $1, NOW(), $5)
       RETURNING *`,
      [adminUserId, reason, code, expiryHours, maxUses]
    );
    const invitation = inserted.rows[0];

    const bot = await BotModel.findById(botId, { telegramBotUsername: 1 }).lean();
    const link = buildInviteLink(bot?.telegramBotUsername, invitation.invite_code);

    res.status(201).json({ invitation, link });
  } catch (e: any) {
    res.status(500).json({ error: 'insert_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

// ---------------------------------------------------------------------------
// POST /:id/invitations/:invitationId/approve
// ---------------------------------------------------------------------------

router.post('/:id/invitations/:invitationId/approve', requireAuth, requirePermission('moderation.actions'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const invitationId = parseInt(req.params.invitationId);
  if (isNaN(invitationId)) {
    res.status(400).json({ error: 'invalid_invitation_id' });
    return;
  }
  const adminTelegramId = req.dashboardUser?.telegramId;
  if (!adminTelegramId) {
    res.status(401).json({ error: 'no_admin_identity' });
    return;
  }

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const adminRow = await pool.query(
      `SELECT id FROM users WHERE telegram_id = $1`,
      [adminTelegramId]
    );
    if (adminRow.rows.length === 0) {
      res.status(400).json({ error: 'admin_not_in_bot_users' });
      return;
    }
    const adminUserId = adminRow.rows[0].id;

    const result = await pool.query(
      `UPDATE invitations
       SET status = 'approved',
           reviewed_by_user_id = $2,
           reviewed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND status = 'pending_review'
       RETURNING *`,
      [invitationId, adminUserId]
    );
    if (result.rows.length === 0) {
      res.status(409).json({ error: 'already_processed_or_not_found' });
      return;
    }
    const invitation = result.rows[0];

    const bot = await BotModel.findById(botId, { telegramBotUsername: 1 }).lean();
    const link = buildInviteLink(bot?.telegramBotUsername, invitation.invite_code);

    const recommenderRow = await pool.query(
      `SELECT telegram_id FROM users WHERE id = $1`,
      [invitation.recommender_user_id]
    );
    const recommenderTelegramId = recommenderRow.rows[0]?.telegram_id;

    let notified = false;
    let notifyError: string | undefined;
    if (recommenderTelegramId) {
      const text =
        `🎟 <b>Invite Approved!</b>\n\n` +
        `Your recommendation has been approved.\n\n` +
        `📎 <b>Invite Link:</b>\n${link}\n\n` +
        `⏳ This link expires on ${new Date(invitation.expires_at).toLocaleString()}\n` +
        `⚠️ This link can only be used once.`;
      const send = await sendBotMessage(botId, recommenderTelegramId, text, { parse_mode: 'HTML' });
      notified = send.ok;
      notifyError = send.ok ? undefined : send.error;
    }

    res.json({
      approved: true,
      invitation,
      link,
      recommenderNotified: notified,
      notifyError,
    });
  } catch (e: any) {
    res.status(500).json({ error: 'approve_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

// ---------------------------------------------------------------------------
// POST /:id/invitations/:invitationId/reject
// ---------------------------------------------------------------------------

router.post('/:id/invitations/:invitationId/reject', requireAuth, requirePermission('moderation.actions'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const invitationId = parseInt(req.params.invitationId);
  if (isNaN(invitationId)) {
    res.status(400).json({ error: 'invalid_invitation_id' });
    return;
  }
  const adminTelegramId = req.dashboardUser?.telegramId;
  if (!adminTelegramId) {
    res.status(401).json({ error: 'no_admin_identity' });
    return;
  }

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const adminRow = await pool.query(
      `SELECT id FROM users WHERE telegram_id = $1`,
      [adminTelegramId]
    );
    if (adminRow.rows.length === 0) {
      res.status(400).json({ error: 'admin_not_in_bot_users' });
      return;
    }
    const adminUserId = adminRow.rows[0].id;

    const result = await pool.query(
      `UPDATE invitations
       SET status = 'rejected',
           reviewed_by_user_id = $2,
           reviewed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND status = 'pending_review'
       RETURNING *`,
      [invitationId, adminUserId]
    );
    if (result.rows.length === 0) {
      res.status(409).json({ error: 'already_processed_or_not_found' });
      return;
    }

    // Best-effort: DM the recommender to notify them of the rejection
    try {
      const recommenderRow = await pool.query(
        `SELECT telegram_id FROM users WHERE id = $1`,
        [result.rows[0].recommender_user_id]
      );
      const recommenderTelegramId = recommenderRow.rows[0]?.telegram_id;
      if (recommenderTelegramId) {
        await sendBotMessage(
          botId,
          recommenderTelegramId,
          `❌ <b>Invite Rejected</b>\n\nYour recommendation was reviewed and not approved.`,
          { parse_mode: 'HTML' }
        );
      }
    } catch { /* non-critical — don't fail the response */ }

    res.json({ rejected: true, invitation: result.rows[0] });
  } catch (e: any) {
    res.status(500).json({ error: 'reject_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

// ---------------------------------------------------------------------------
// POST /:id/invitations/:invitationId/revoke
// ---------------------------------------------------------------------------

router.post('/:id/invitations/:invitationId/revoke', requireAuth, requirePermission('moderation.actions'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const invitationId = parseInt(req.params.invitationId);
  if (isNaN(invitationId)) {
    res.status(400).json({ error: 'invalid_invitation_id' });
    return;
  }
  const adminTelegramId = req.dashboardUser?.telegramId;
  if (!adminTelegramId) {
    res.status(401).json({ error: 'no_admin_identity' });
    return;
  }

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const adminRow = await pool.query(
      `SELECT id FROM users WHERE telegram_id = $1`,
      [adminTelegramId]
    );
    if (adminRow.rows.length === 0) {
      res.status(400).json({ error: 'admin_not_in_bot_users' });
      return;
    }
    const adminUserId = adminRow.rows[0].id;

    const result = await pool.query(
      `UPDATE invitations
       SET status = 'cancelled',
           reviewed_by_user_id = $2,
           reviewed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND status = 'approved'
       RETURNING *`,
      [invitationId, adminUserId]
    );
    if (result.rows.length === 0) {
      res.status(409).json({ error: 'not_approved_or_not_found' });
      return;
    }
    res.json({ revoked: true, invitation: result.rows[0] });
  } catch (e: any) {
    res.status(500).json({ error: 'revoke_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

// ---------------------------------------------------------------------------
// GET /:id/invitations/strikes/:userId
// ---------------------------------------------------------------------------

router.get('/:id/invitations/strikes/:userId', requireAuth, requirePermission('moderation.view'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const userId = parseInt(req.params.userId);
  if (isNaN(userId)) {
    res.status(400).json({ error: 'invalid_user_id' });
    return;
  }

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const strikes = await pool.query(
      `SELECT s.*, w.reason AS warning_reason
       FROM invitation_strikes s
       LEFT JOIN warnings w ON w.id = s.warning_id
       WHERE s.inviter_user_id = $1
       ORDER BY s.created_at DESC`,
      [userId]
    );
    res.json({ strikes: strikes.rows });
  } catch (e: any) {
    res.status(500).json({ error: 'query_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

// ---------------------------------------------------------------------------
// POST /:id/invitations/strikes/:userId/reset
// ---------------------------------------------------------------------------

router.post('/:id/invitations/strikes/:userId/reset', requireAuth, requirePermission('moderation.actions'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const userId = parseInt(req.params.userId);
  if (isNaN(userId)) {
    res.status(400).json({ error: 'invalid_user_id' });
    return;
  }

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  const client = await pool.connect();
  let deletedCount = 0;
  try {
    await client.query('BEGIN');
    const del = await client.query(
      `DELETE FROM invitation_strikes WHERE inviter_user_id = $1`,
      [userId]
    );
    deletedCount = del.rowCount ?? 0;
    await client.query(
      `UPDATE users SET invite_banned = FALSE WHERE id = $1`,
      [userId]
    );
    await client.query('COMMIT');
    res.json({ deleted: deletedCount });
  } catch (e: any) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'reset_failed', detail: e?.message });
  } finally {
    client.release();
    await pool.end();
  }
});

export default router;
