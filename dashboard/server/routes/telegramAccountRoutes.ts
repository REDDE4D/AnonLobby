// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram Account Routes
 *
 * Endpoints for managing saved Telethon user-account sessions used to drive
 * @BotFather (one-click bot creation, token replacement). Super-admin only.
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import AdmZip from 'adm-zip';
import { mkdtemp, rm, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import { config } from '../config.js';
import {
  completePhoneLogin,
  deleteAccount,
  discardPendingLogin,
  getAccount,
  getApiCredentialsView,
  getDisputePreviewAccountId,
  importFromTdata,
  listAccounts,
  refreshAccountStatus,
  setApiCredentials,
  setDisputePreviewAccountId,
  startPhoneLogin,
  updateAccountLabel,
} from '../services/telegramAccountService.js';
import { listOwnedBots } from '../services/botFatherService.js';
import { logAuditEvent } from '../services/auditLogService.js';

const router = Router();

router.use(requireAuth);
router.use(requireAdmin);

// ---------------------------------------------------------------------------
// API credentials (singleton)
// ---------------------------------------------------------------------------

router.get('/api-credentials', async (_req: Request, res: Response) => {
  try {
    const view = await getApiCredentialsView();
    res.json({ credentials: view });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load credentials' });
  }
});

router.put('/api-credentials', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { apiId, apiHash } = req.body;
    if (!apiId || !apiHash || typeof apiId !== 'number' || typeof apiHash !== 'string') {
      res.status(400).json({ error: 'apiId (number) and apiHash (string) are required' });
      return;
    }
    if (apiHash.length < 16) {
      res.status(400).json({ error: 'apiHash looks too short' });
      return;
    }
    const telegramId = (req as any).dashboardUser.telegramId;
    await setApiCredentials(apiId, apiHash, telegramId);
    await logAuditEvent({
      event: 'telegram_api_credentials_updated',
      userTelegramId: telegramId,
      data: { apiId },
      severity: 'info',
    });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to save credentials' });
  }
});

// Which Telegram account is used for dispute media previews (null = auto-pick).
router.get('/dispute-preview-account', async (_req: Request, res: Response) => {
  try {
    const accountId = await getDisputePreviewAccountId();
    res.json({ accountId });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load setting' });
  }
});

router.put('/dispute-preview-account', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { accountId } = req.body as { accountId?: string | null };
    if (accountId !== null && accountId !== undefined && typeof accountId !== 'string') {
      res.status(400).json({ error: 'accountId must be a string or null' });
      return;
    }
    // A non-null id must reference an existing account.
    if (accountId) {
      const account = await getAccount(accountId);
      if (!account) {
        res.status(400).json({ error: 'No such Telegram account' });
        return;
      }
    }
    const telegramId = (req as any).dashboardUser.telegramId;
    await setDisputePreviewAccountId(accountId ?? null, telegramId);
    await logAuditEvent({
      event: 'dispute_preview_account_updated',
      userTelegramId: telegramId,
      data: { accountId: accountId ?? null },
      severity: 'info',
    });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to save setting' });
  }
});

// ---------------------------------------------------------------------------
// Account list / detail / delete / rename
// ---------------------------------------------------------------------------

router.get('/accounts', async (_req: Request, res: Response) => {
  try {
    const accounts = await listAccounts();
    res.json({ accounts });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to list accounts' });
  }
});

router.get('/accounts/:id', async (req: Request, res: Response) => {
  try {
    const account = await getAccount(req.params.id);
    if (!account) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    res.json({ account });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to load account' });
  }
});

router.patch('/accounts/:id', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { label } = req.body;
    if (typeof label !== 'string' || label.trim().length === 0) {
      res.status(400).json({ error: 'label is required' });
      return;
    }
    const ok = await updateAccountLabel(req.params.id, label.trim().slice(0, 64));
    if (!ok) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to update account' });
  }
});

router.delete('/accounts/:id', csrfProtection, async (req: Request, res: Response) => {
  try {
    const ok = await deleteAccount(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }
    await logAuditEvent({
      event: 'telegram_account_deleted',
      userTelegramId: (req as any).dashboardUser.telegramId,
      resourceType: 'telegram_account',
      resourceId: req.params.id,
      severity: 'warning',
    });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to delete account' });
  }
});

router.post('/accounts/:id/refresh', csrfProtection, async (req: Request, res: Response) => {
  try {
    const result = await refreshAccountStatus(req.params.id);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to refresh status' });
  }
});

router.get('/accounts/:id/owned-bots', async (req: Request, res: Response) => {
  try {
    const result = await listOwnedBots(req.params.id);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to list owned bots' });
  }
});

// ---------------------------------------------------------------------------
// Phone-code login (two-step)
// ---------------------------------------------------------------------------

router.post('/login/phone/start', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { phone } = req.body;
    if (typeof phone !== 'string' || !/^\+\d{6,18}$/.test(phone.trim())) {
      res.status(400).json({ error: 'phone must be in E.164 format (e.g. +491761234567)' });
      return;
    }
    const result = await startPhoneLogin(phone.trim());
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to start login' });
  }
});

router.post('/login/phone/verify', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { pendingId, code, password, label, expectedTelegramUserId } = req.body;
    if (typeof pendingId !== 'string' || typeof code !== 'string' || typeof label !== 'string') {
      res.status(400).json({ error: 'pendingId, code and label are required' });
      return;
    }
    const telegramId = (req as any).dashboardUser.telegramId;
    const result = await completePhoneLogin({
      pendingId,
      code: code.replace(/\s+/g, ''),
      password: typeof password === 'string' && password.length > 0 ? password : undefined,
      label: label.trim().slice(0, 64),
      createdByTelegramId: telegramId,
      expectedTelegramUserId:
        typeof expectedTelegramUserId === 'number' ? expectedTelegramUserId : undefined,
    });
    if (result.ok && result.account) {
      await logAuditEvent({
        event: 'telegram_account_added',
        userTelegramId: telegramId,
        resourceType: 'telegram_account',
        resourceId: result.account.id,
        data: { method: 'phone_code', telegramUserId: result.account.telegramUserId },
        severity: 'info',
      });
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Login failed' });
  }
});

router.post('/login/phone/cancel', csrfProtection, async (req: Request, res: Response) => {
  const { pendingId } = req.body;
  if (typeof pendingId === 'string') discardPendingLogin(pendingId);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// tdata import (upload zip → extract → import_tdata.py → cleanup)
// ---------------------------------------------------------------------------

const upload = multer({
  dest: path.join(tmpdir(), 'tg-tdata-uploads'),
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB cap
});

router.post(
  '/login/tdata',
  csrfProtection,
  upload.single('tdataZip'),
  async (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'tdataZip file upload is required' });
      return;
    }
    const { label, passcode } = req.body as { label?: string; passcode?: string };
    if (!label || typeof label !== 'string') {
      await rm(req.file.path, { force: true }).catch(() => {});
      res.status(400).json({ error: 'label is required' });
      return;
    }

    let extractDir: string | null = null;
    try {
      await mkdir(config.tdataUploadDir, { recursive: true });
      extractDir = await mkdtemp(path.join(config.tdataUploadDir, 'tdata-'));

      const zip = new AdmZip(req.file.path);
      zip.extractAllTo(extractDir, true);

      // Find the actual tdata directory inside the extract — accept either
      // "<extractDir>/tdata/..." or just "<extractDir>/...".
      const candidates = [
        path.join(extractDir, 'tdata'),
        extractDir,
      ];
      const tdataPath = candidates.find((p) => existsSync(path.join(p, 'key_datas')) || existsSync(path.join(p, 'D877F783D5D3EF8C')));
      if (!tdataPath) {
        res.status(400).json({ error: 'Uploaded zip does not look like a tdata folder (no key_datas).' });
        return;
      }

      const telegramId = (req as any).dashboardUser.telegramId;
      const result = await importFromTdata({
        tdataPath,
        passcode: typeof passcode === 'string' && passcode.length > 0 ? passcode : undefined,
        label: label.trim().slice(0, 64),
        createdByTelegramId: telegramId,
      });

      if (result.ok && result.account) {
        await logAuditEvent({
          event: 'telegram_account_added',
          userTelegramId: telegramId,
          resourceType: 'telegram_account',
          resourceId: result.account.id,
          data: { method: 'tdata', telegramUserId: result.account.telegramUserId },
          severity: 'info',
        });
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'tdata import failed' });
    } finally {
      // Always wipe the uploaded zip and extracted folder — they contain auth keys.
      await rm(req.file.path, { force: true }).catch(() => {});
      if (extractDir) {
        await rm(extractDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  },
);

export default router;
