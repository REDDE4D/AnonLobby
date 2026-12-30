// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dispute Big-File Preview Routes
 *
 * Materializes, streams, and cleans up temporary media files for dispute
 * previews (files >20MB that cannot be fetched via the Bot API getFile endpoint).
 */

import { Router, type Request, type Response } from 'express';
import { createReadStream, statSync } from 'fs';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { csrfProtection } from '../middleware/csrf.js';
import {
  materializeDispute,
  cleanupDisputePreview,
  type PreviewSide,
  type PreviewMediaType,
} from '../services/disputePreviewService.js';
import { DisputeMaterializationModel } from '../db/models.js';

const router = Router();
router.use(requireAuth);

function botIdFrom(req: Request): string | null {
  return (req.header('X-Bot-Id') || (req.query.botId as string) || '').trim() || null;
}

// POST /api/dispute-preview/:disputeId/materialize  body: { sides: [{side,fileId,mediaType}] }
router.post(
  '/:disputeId/materialize',
  csrfProtection,
  requirePermission('moderation.actions'),
  async (req: Request, res: Response) => {
    try {
      const botId = botIdFrom(req);
      const disputeId = parseInt(req.params.disputeId, 10);
      if (!botId || !Number.isInteger(disputeId)) {
        res.status(400).json({ error: 'botId and a valid disputeId are required' });
        return;
      }
      const rawSides = Array.isArray(req.body?.sides) ? req.body.sides : [];
      const sides = rawSides
        .filter((s: any) => (s.side === 'previous' || s.side === 'new') && typeof s.fileId === 'string')
        .map((s: any) => ({
          side: s.side as PreviewSide,
          fileId: s.fileId as string,
          mediaType: (['photo', 'video', 'document'].includes(s.mediaType) ? s.mediaType : 'document') as PreviewMediaType,
        }));
      if (!sides.length) {
        res.status(400).json({ error: 'At least one valid side is required' });
        return;
      }
      const manifest = await materializeDispute({ botId, disputeId, sides });
      res.json(manifest);
    } catch (err: any) {
      res.status(502).json({ error: err.message || 'materialize_failed' });
    }
  },
);

// GET /api/dispute-preview/:disputeId/media/:side?botId=...   (Range-enabled)
router.get(
  '/:disputeId/media/:side',
  requirePermission('moderation.actions', 'moderation.view'),
  async (req: Request, res: Response) => {
    try {
      const botId = botIdFrom(req);
      const disputeId = parseInt(req.params.disputeId, 10);
      const side = req.params.side;
      if (!botId || !Number.isInteger(disputeId) || (side !== 'previous' && side !== 'new')) {
        res.status(400).json({ error: 'Bad request' });
        return;
      }
      const rec = await DisputeMaterializationModel.findById(`${botId}:${disputeId}`).lean();
      const found = rec?.sides.find((s) => s.side === side);
      if (!found) {
        res.status(404).json({ error: 'Not materialized' });
        return;
      }
      const stat = statSync(found.tempPath);
      const total = stat.size;
      res.setHeader('Content-Type', found.contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=600');

      const range = req.headers.range;
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        const start = m && m[1] ? parseInt(m[1], 10) : 0;
        const end = m && m[2] ? parseInt(m[2], 10) : total - 1;
        if (start >= total || end >= total || start > end) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        createReadStream(found.tempPath, { start, end }).pipe(res);
      } else {
        res.setHeader('Content-Length', String(total));
        createReadStream(found.tempPath).pipe(res);
      }
    } catch (err: any) {
      if (!res.headersSent) res.status(500).json({ error: err.message || 'stream_failed' });
    }
  },
);

// POST /api/dispute-preview/:disputeId/cleanup
router.post(
  '/:disputeId/cleanup',
  csrfProtection,
  requirePermission('moderation.actions'),
  async (req: Request, res: Response) => {
    try {
      const botId = botIdFrom(req);
      const disputeId = parseInt(req.params.disputeId, 10);
      if (!botId || !Number.isInteger(disputeId)) {
        res.status(400).json({ error: 'botId and a valid disputeId are required' });
        return;
      }
      await cleanupDisputePreview(botId, disputeId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'cleanup_failed' });
    }
  },
);

export default router;
