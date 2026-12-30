// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Profile Routes
 *
 * CRUD + picture upload + apply for reusable bot-settings templates. Super-
 * admin only.
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import { existsSync } from 'fs';
import { copyFile, mkdir, rename, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import { config } from '../config.js';
import {
  applyViaBotApi,
  applyViaBotFather,
  buildProfilePicturePath,
  clearProfilePicture,
  createProfile,
  deleteProfile,
  getProfile,
  getProfilePicturePath,
  listProfiles,
  setProfilePicture,
  updateProfile,
  type BotProfileInput,
} from '../services/botProfileService.js';
import { BotModel } from '../db/models.js';
import { logAuditEvent } from '../services/auditLogService.js';

const router = Router();

router.use(requireAuth);
router.use(requireAdmin);

/**
 * Move a file across (potentially) different filesystems. multer writes to
 * os.tmpdir() which is often a tmpfs mount on Linux; the picture target lives
 * under data/, on the host's main filesystem. fs.rename can't cross those, so
 * we copy + unlink on EXDEV.
 */
async function moveFile(src: string, dest: string): Promise<void> {
  try {
    await rename(src, dest);
  } catch (err: any) {
    if (err?.code !== 'EXDEV') throw err;
    await copyFile(src, dest);
    await rm(src, { force: true });
  }
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

router.get('/', async (_req: Request, res: Response) => {
  try {
    const profiles = await listProfiles();
    res.json({ profiles });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to list profiles' });
  }
});

router.get('/:id', async (req: Request, res: Response) => {
  try {
    const profile = await getProfile(req.params.id);
    if (!profile) { res.status(404).json({ error: 'Profile not found' }); return; }
    res.json({ profile });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load profile' });
  }
});

router.post('/', csrfProtection, async (req: Request, res: Response) => {
  try {
    const input = req.body as BotProfileInput;
    if (!input?.label || typeof input.label !== 'string') {
      res.status(400).json({ error: 'label is required' });
      return;
    }
    const telegramId = (req as any).dashboardUser.telegramId;
    const profile = await createProfile(input, telegramId);
    await logAuditEvent({
      event: 'bot_profile_created',
      userTelegramId: telegramId,
      resourceType: 'bot_profile',
      resourceId: profile.id,
      data: { label: profile.label },
      severity: 'info',
    });
    res.json({ profile });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to create profile' });
  }
});

router.put('/:id', csrfProtection, async (req: Request, res: Response) => {
  try {
    const input = req.body as BotProfileInput;
    if (!input?.label || typeof input.label !== 'string') {
      res.status(400).json({ error: 'label is required' });
      return;
    }
    const profile = await updateProfile(req.params.id, input);
    if (!profile) { res.status(404).json({ error: 'Profile not found' }); return; }
    res.json({ profile });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to update profile' });
  }
});

router.delete('/:id', csrfProtection, async (req: Request, res: Response) => {
  try {
    const ok = await deleteProfile(req.params.id);
    if (!ok) { res.status(404).json({ error: 'Profile not found' }); return; }
    await logAuditEvent({
      event: 'bot_profile_deleted',
      userTelegramId: (req as any).dashboardUser.telegramId,
      resourceType: 'bot_profile',
      resourceId: req.params.id,
      severity: 'warning',
    });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete profile' });
  }
});

// ---------------------------------------------------------------------------
// Picture upload / serve
// ---------------------------------------------------------------------------

const ALLOWED_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/jpg'];
const MAX_PICTURE_BYTES = 5 * 1024 * 1024; // 5 MB

const upload = multer({
  dest: path.join(tmpdir(), 'bot-profile-pic-uploads'),
  limits: { fileSize: MAX_PICTURE_BYTES },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIME.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPEG/PNG images are accepted.'));
  },
});

router.post(
  '/:id/picture',
  csrfProtection,
  upload.single('picture'),
  async (req: Request, res: Response) => {
    if (!req.file) { res.status(400).json({ error: 'picture file is required' }); return; }
    try {
      await mkdir(config.botProfilePicturesDir, { recursive: true });
      const ext = path.extname(req.file.originalname || '').replace('.', '') || 'jpg';
      const target = buildProfilePicturePath(req.params.id, ext);
      await moveFile(req.file.path, target);
      const profile = await setProfilePicture(req.params.id, target);
      if (!profile) {
        await rm(target, { force: true }).catch(() => {});
        res.status(404).json({ error: 'Profile not found' });
        return;
      }
      res.json({ profile });
    } catch (err: any) {
      await rm(req.file.path, { force: true }).catch(() => {});
      res.status(500).json({ error: err.message || 'Failed to save picture' });
    }
  },
);

router.delete('/:id/picture', csrfProtection, async (req: Request, res: Response) => {
  try {
    const profile = await clearProfilePicture(req.params.id);
    if (!profile) { res.status(404).json({ error: 'Profile not found' }); return; }
    res.json({ profile });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to clear picture' });
  }
});

router.get('/:id/picture', async (req: Request, res: Response) => {
  try {
    const filePath = await getProfilePicturePath(req.params.id);
    if (!filePath || !existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.sendFile(filePath);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to read picture' });
  }
});

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

router.post('/:id/apply', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { botId, telegramAccountId } = req.body || {};
    if (!botId) { res.status(400).json({ error: 'botId is required' }); return; }

    if (telegramAccountId) {
      // Resolve username from bot record
      const bot = await BotModel.findById(botId, { telegramBotUsername: 1 }).lean();
      if (!bot?.telegramBotUsername) {
        res.status(400).json({ error: 'Bot has no telegramBotUsername on record.' });
        return;
      }
      const result = await applyViaBotFather({
        profileId: req.params.id,
        botId,
        botUsername: bot.telegramBotUsername,
        telegramAccountId,
      });
      await logAuditEvent({
        event: 'bot_profile_applied',
        userTelegramId: (req as any).dashboardUser?.telegramId,
        resourceType: 'bot',
        resourceId: botId,
        data: { profileId: req.params.id, via: 'botfather', applied: result.applied, errors: result.errors },
        severity: 'info',
      });
      res.json(result);
    } else {
      const result = await applyViaBotApi({ profileId: req.params.id, botId });
      await logAuditEvent({
        event: 'bot_profile_applied',
        userTelegramId: (req as any).dashboardUser?.telegramId,
        resourceType: 'bot',
        resourceId: botId,
        data: { profileId: req.params.id, via: 'bot_api', applied: result.applied, errors: result.errors },
        severity: 'info',
      });
      res.json(result);
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to apply profile' });
  }
});

export default router;
