// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram Account Service
 *
 * Manages saved Telethon user-account sessions. These accounts are used to
 * drive @BotFather (via the Python bridge) for one-click bot creation and
 * token rotation.
 *
 * Session strings and api_hashes are encrypted at rest using the dashboard's
 * encryptionService. The plaintext values only exist in memory while a Python
 * subprocess is running.
 */

import { randomUUID } from 'crypto';
import {
  TelegramAccountModel,
  TelegramApiCredentialsModel,
  DashboardSettingsModel,
  type ITelegramAccount,
  type TelegramAccountStatus,
} from '../db/models.js';
import { decryptFromString, encryptToString } from './encryptionService.js';
import { runPyScript, type PyResult } from './pythonBridge.js';

// In-memory store of pending phone-code logins. Keyed by an opaque token we
// hand to the client. Cleaned up after success or 10 minutes.
interface PendingLogin {
  apiId: number;
  apiHash: string;
  phone: string;
  phoneCodeHash: string;
  pendingSession: string;
  createdAt: number;
}

const pendingLogins = new Map<string, PendingLogin>();
const PENDING_TTL_MS = 10 * 60 * 1000;

function gcPendingLogins() {
  const now = Date.now();
  for (const [k, v] of pendingLogins) {
    if (now - v.createdAt > PENDING_TTL_MS) pendingLogins.delete(k);
  }
}

// ============================================================================
// API credentials (singleton)
// ============================================================================

export interface ApiCredentialsView {
  apiId: number;
  configured: boolean;
  updatedAt: number;
}

export async function getApiCredentialsView(): Promise<ApiCredentialsView | null> {
  const doc = await TelegramApiCredentialsModel.findById('global').lean();
  if (!doc) return null;
  return {
    apiId: doc.apiId,
    configured: true,
    updatedAt: doc.updatedAt,
  };
}

export async function setApiCredentials(
  apiId: number,
  apiHash: string,
  updatedByTelegramId: number,
): Promise<void> {
  const apiHashEncrypted = encryptToString(apiHash);
  await TelegramApiCredentialsModel.updateOne(
    { _id: 'global' },
    {
      $set: {
        apiId,
        apiHashEncrypted,
        updatedAt: Date.now(),
        updatedByTelegramId,
      },
    },
    { upsert: true },
  );
}

/**
 * The Telegram account designated for dispute media previews. Returns null when
 * unset (callers should fall back to auto-picking an active account).
 */
export async function getDisputePreviewAccountId(): Promise<string | null> {
  const doc = await DashboardSettingsModel.findById('global').lean();
  return doc?.disputePreviewAccountId ?? null;
}

export async function setDisputePreviewAccountId(
  accountId: string | null,
  updatedByTelegramId: number,
): Promise<void> {
  await DashboardSettingsModel.updateOne(
    { _id: 'global' },
    { $set: { disputePreviewAccountId: accountId, updatedAt: Date.now(), updatedByTelegramId } },
    { upsert: true },
  );
}

async function loadApiCredentials(): Promise<{ apiId: number; apiHash: string }> {
  const doc = await TelegramApiCredentialsModel.findById('global').lean();
  if (!doc) {
    throw new Error('Telegram API credentials not configured. Set api_id and api_hash first.');
  }
  return {
    apiId: doc.apiId,
    apiHash: decryptFromString(doc.apiHashEncrypted),
  };
}

// ============================================================================
// Account CRUD
// ============================================================================

export interface TelegramAccountView {
  id: string;
  label: string;
  phoneNumber: string;
  telegramUserId: number;
  status: TelegramAccountStatus;
  statusMessage?: string;
  botsCreatedCount: number;
  botCap: number;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
}

function toView(doc: ITelegramAccount): TelegramAccountView {
  return {
    id: doc._id,
    label: doc.label,
    phoneNumber: doc.phoneNumber,
    telegramUserId: doc.telegramUserId,
    status: doc.status,
    statusMessage: doc.statusMessage,
    botsCreatedCount: doc.botsCreatedCount,
    botCap: doc.botCap,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    lastUsedAt: doc.lastUsedAt,
  };
}

export async function listAccounts(): Promise<TelegramAccountView[]> {
  const docs = await TelegramAccountModel.find({}).sort({ createdAt: -1 }).lean();
  return docs.map(toView);
}

export async function getAccount(id: string): Promise<TelegramAccountView | null> {
  const doc = await TelegramAccountModel.findById(id).lean();
  return doc ? toView(doc) : null;
}

export async function pickActiveAccountWithCapacity(): Promise<ITelegramAccount | null> {
  return TelegramAccountModel.findOne({
    status: 'active',
    $expr: { $lt: ['$botsCreatedCount', '$botCap'] },
  }).sort({ botsCreatedCount: 1, lastUsedAt: 1 }).lean();
}

export async function deleteAccount(id: string): Promise<boolean> {
  const res = await TelegramAccountModel.deleteOne({ _id: id });
  return res.deletedCount > 0;
}

export async function updateAccountLabel(id: string, label: string): Promise<boolean> {
  const res = await TelegramAccountModel.updateOne(
    { _id: id },
    { $set: { label, updatedAt: Date.now() } },
  );
  return res.matchedCount > 0;
}

export async function bumpBotsCreated(id: string): Promise<void> {
  await TelegramAccountModel.updateOne(
    { _id: id },
    { $inc: { botsCreatedCount: 1 }, $set: { lastUsedAt: Date.now(), updatedAt: Date.now() } },
  );
}

export async function markAccountStatus(
  id: string,
  status: TelegramAccountStatus,
  statusMessage?: string,
): Promise<void> {
  await TelegramAccountModel.updateOne(
    { _id: id },
    { $set: { status, statusMessage, updatedAt: Date.now() } },
  );
}

// ============================================================================
// Session loading (decrypted; for use by botFatherService)
// ============================================================================

export interface DecryptedAccount {
  id: string;
  apiId: number;
  apiHash: string;
  sessionString: string;
  telegramUserId: number;
  label: string;
}

export async function loadDecryptedAccount(id: string): Promise<DecryptedAccount> {
  const doc = await TelegramAccountModel.findById(id).lean();
  if (!doc) throw new Error(`Telegram account ${id} not found`);
  return {
    id: doc._id,
    apiId: doc.apiId,
    apiHash: decryptFromString(doc.apiHashEncrypted),
    sessionString: decryptFromString(doc.sessionEncrypted),
    telegramUserId: doc.telegramUserId,
    label: doc.label,
  };
}

// ============================================================================
// Phone-code login flow (two-step)
// ============================================================================

export interface SendCodeResult {
  ok: true;
  pendingId: string;
  passwordRequired: false;
}

export async function startPhoneLogin(phone: string): Promise<PyResult & { pendingId?: string }> {
  gcPendingLogins();
  const { apiId, apiHash } = await loadApiCredentials();

  const result = await runPyScript('send_code.py', { apiId, apiHash, phone });
  if (!result.ok) return result;

  const pendingId = randomUUID();
  pendingLogins.set(pendingId, {
    apiId,
    apiHash,
    phone,
    phoneCodeHash: result.phoneCodeHash,
    pendingSession: result.pendingSession,
    createdAt: Date.now(),
  });

  return { ok: true, pendingId };
}

export async function completePhoneLogin(args: {
  pendingId: string;
  code: string;
  password?: string;
  label: string;
  createdByTelegramId: number;
  /**
   * If supplied, the verified telegramUserId MUST match this. Used by the
   * "Re-login" flow to prevent overwriting one saved account with a session
   * for a different Telegram user.
   */
  expectedTelegramUserId?: number;
}): Promise<PyResult & { account?: TelegramAccountView }> {
  gcPendingLogins();
  const pending = pendingLogins.get(args.pendingId);
  if (!pending) {
    return {
      ok: false,
      error: 'pending_expired',
      message: 'Login session expired or not found. Start over.',
    };
  }

  const result = await runPyScript('verify_code.py', {
    apiId: pending.apiId,
    apiHash: pending.apiHash,
    phone: pending.phone,
    phoneCodeHash: pending.phoneCodeHash,
    pendingSession: pending.pendingSession,
    code: args.code,
    password: args.password,
  });

  if (!result.ok) {
    // Don't drop the pending — caller may retry the code, or supply password.
    return result;
  }

  // Re-login safeguard: if the operator initiated re-login for a specific
  // saved account, refuse to update it with a session for a different
  // Telegram user. They can still add the new identity as a separate account.
  if (
    typeof args.expectedTelegramUserId === 'number'
    && result.telegramUserId !== args.expectedTelegramUserId
  ) {
    return {
      ok: false,
      error: 'wrong_account',
      message:
        `This phone now belongs to a different Telegram user (id ${result.telegramUserId}, expected ${args.expectedTelegramUserId}). `
        + `Add it as a new account from the dashboard instead of re-logging.`,
    };
  }

  const account = await persistAccount({
    label: args.label,
    phoneNumber: pending.phone,
    telegramUserId: result.telegramUserId,
    apiId: pending.apiId,
    apiHash: pending.apiHash,
    sessionString: result.sessionString,
    createdByTelegramId: args.createdByTelegramId,
  });

  pendingLogins.delete(args.pendingId);
  return { ok: true, account };
}

export function discardPendingLogin(pendingId: string): void {
  pendingLogins.delete(pendingId);
}

// ============================================================================
// tdata import flow
// ============================================================================

export async function importFromTdata(args: {
  tdataPath: string;
  passcode?: string;
  label: string;
  createdByTelegramId: number;
}): Promise<PyResult & { account?: TelegramAccountView }> {
  const { apiId, apiHash } = await loadApiCredentials();

  const result = await runPyScript('import_tdata.py', {
    tdataPath: args.tdataPath,
    apiId,
    apiHash,
    passcode: args.passcode,
  }, { timeoutMs: 120_000 });

  if (!result.ok) {
    // opentele's exception machinery has bugs that can mask a wrong-passcode
    // failure with `TypeError: issubclass() arg 1 must be a class` during
    // exception matching, before any Python handler can run. Recognize the
    // signature in stderr/message and translate to a clean passcode error.
    const haystack = `${(result as any).message ?? ''}\n${(result as any).stderr ?? ''}`;
    const openteleHit = /TDataBadDecryptedDataSize|TDataWrongPasscode|TDataBadDecryptKey|TDataReadMapDataIncorrectPasscode/i.test(haystack);
    const issubclassHit = /issubclass\(\) arg 1 must be a class/i.test(haystack);
    if (openteleHit || issubclassHit) {
      return {
        ok: false,
        error: 'tdata_passcode_invalid',
        message:
          'Could not decrypt tdata. The local Telegram Desktop passcode is ' +
          'wrong, missing, or set when the tdata has none. Disable the local ' +
          'passcode in Telegram Desktop (Settings → Privacy and Security → ' +
          'Local Passcode) and re-export the tdata, or provide the correct ' +
          'passcode.',
      };
    }
    return result;
  }

  const account = await persistAccount({
    label: args.label,
    phoneNumber: result.phoneNumber || '',
    telegramUserId: result.telegramUserId,
    apiId,
    apiHash,
    sessionString: result.sessionString,
    createdByTelegramId: args.createdByTelegramId,
  });

  return { ok: true, account };
}

// ============================================================================
// Status check
// ============================================================================

export async function refreshAccountStatus(id: string): Promise<{
  ok: true;
  status: TelegramAccountStatus;
  authorized: boolean;
} | PyErr> {
  const acct = await loadDecryptedAccount(id);
  const result = await runPyScript('account_status.py', {
    apiId: acct.apiId,
    apiHash: acct.apiHash,
    sessionString: acct.sessionString,
  }, { timeoutMs: 20_000 });

  if (!result.ok) {
    if (result.error === 'logged_out' || result.error === 'frozen') {
      const status: TelegramAccountStatus = result.error === 'frozen' ? 'frozen' : 'logged_out';
      await markAccountStatus(id, status, result.message);
      return { ok: true, status, authorized: false };
    }
    await markAccountStatus(id, 'error', result.message);
    return result as any;
  }

  if (!result.authorized) {
    await markAccountStatus(id, 'logged_out', 'Account no longer authorized.');
    return { ok: true, status: 'logged_out', authorized: false };
  }

  await markAccountStatus(id, 'active', undefined);
  return { ok: true, status: 'active', authorized: true };
}

type PyErr = Extract<PyResult, { ok: false }>;

// ============================================================================
// Internal helpers
// ============================================================================

async function persistAccount(args: {
  label: string;
  phoneNumber: string;
  telegramUserId: number;
  apiId: number;
  apiHash: string;
  sessionString: string;
  createdByTelegramId: number;
}): Promise<TelegramAccountView> {
  const now = Date.now();
  const id = randomUUID();
  const doc: ITelegramAccount = {
    _id: id,
    label: args.label,
    phoneNumber: args.phoneNumber,
    telegramUserId: args.telegramUserId,
    apiId: args.apiId,
    apiHashEncrypted: encryptToString(args.apiHash),
    sessionEncrypted: encryptToString(args.sessionString),
    status: 'active',
    botsCreatedCount: 0,
    botCap: 20,
    createdByTelegramId: args.createdByTelegramId,
    createdAt: now,
    updatedAt: now,
  };

  // If this Telegram user already exists, update in place (re-login).
  const existing = await TelegramAccountModel.findOne({ telegramUserId: args.telegramUserId }).lean();
  if (existing) {
    await TelegramAccountModel.updateOne(
      { _id: existing._id },
      {
        $set: {
          label: args.label,
          phoneNumber: args.phoneNumber,
          apiId: args.apiId,
          apiHashEncrypted: doc.apiHashEncrypted,
          sessionEncrypted: doc.sessionEncrypted,
          status: 'active',
          updatedAt: now,
        },
        $unset: { statusMessage: '' },
      },
    );
    const refreshed = await TelegramAccountModel.findById(existing._id).lean();
    return toView(refreshed!);
  }

  await TelegramAccountModel.create(doc);
  return toView(doc);
}
