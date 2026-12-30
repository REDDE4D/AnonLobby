// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Profile Service
 *
 * Reusable bot-settings templates (name, description, about, commands,
 * privacy/join/inline toggles, profile picture) that can be applied to a
 * managed bot either via @BotFather (if a Telegram user-account session is
 * provided) or via the Bot API (token-based, no profile picture).
 */

import { randomUUID } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { unlink } from 'fs/promises';
import path from 'path';
import { join } from 'path';
import {
  BotModel,
  BotProfileModel,
  type IBotProfile,
  type IBotCommandSpec,
  type BotPrivacyMode,
  type BotJoinGroupsMode,
  type BotInlineMode,
} from '../db/models.js';
import { config } from '../config.js';
import { decryptFromString, isEncryptionConfigured } from './encryptionService.js';
import { runPyScript } from './pythonBridge.js';
import { loadDecryptedAccount } from './telegramAccountService.js';

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export interface BotProfileView {
  id: string;
  label: string;
  name?: string;
  description?: string;
  aboutText?: string;
  commands: IBotCommandSpec[];
  privacy: BotPrivacyMode;
  joinGroups: BotJoinGroupsMode;
  inline: BotInlineMode;
  inlinePlaceholder?: string;
  usernamePattern?: string;
  usernameNextNumber?: number;
  suggestedUsername?: string; // pattern with * replaced by usernameNextNumber (preview)
  hasPicture: boolean;
  pictureUploadedAt?: number;
  createdAt: number;
  updatedAt: number;
  createdByTelegramId: number;
}

function toView(doc: IBotProfile): BotProfileView {
  return {
    id: doc._id,
    label: doc.label,
    name: doc.name,
    description: doc.description,
    aboutText: doc.aboutText,
    commands: doc.commands || [],
    privacy: doc.privacy,
    joinGroups: doc.joinGroups,
    inline: doc.inline,
    inlinePlaceholder: doc.inlinePlaceholder,
    usernamePattern: doc.usernamePattern,
    usernameNextNumber: doc.usernameNextNumber,
    suggestedUsername: formatUsernameFromPattern(doc.usernamePattern, doc.usernameNextNumber),
    hasPicture: !!doc.profilePicturePath && existsSync(doc.profilePicturePath),
    pictureUploadedAt: doc.profilePictureUploadedAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    createdByTelegramId: doc.createdByTelegramId,
  };
}

/** Format a pattern like "anonlobbyV*Bot" by replacing '*' with `n`. */
export function formatUsernameFromPattern(
  pattern: string | undefined,
  n: number | undefined,
): string | undefined {
  if (!pattern || typeof n !== 'number') return undefined;
  if (!pattern.includes('*')) return undefined;
  return pattern.replace('*', String(n));
}

/** Build a regex that captures the number from a pattern with one '*'. */
function patternToRegex(pattern: string): RegExp | null {
  if (!pattern.includes('*')) return null;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const [before, after] = pattern.split('*');
  return new RegExp(`^${escape(before)}(\\d+)${escape(after)}$`);
}

/**
 * If `username` matches the profile's `usernamePattern`, atomically bump
 * `usernameNextNumber` to `max(current, parsed + 1)` so the next bot
 * provisioned from this profile gets the next free number.
 *
 * Returns true if the counter advanced.
 */
export async function consumeUsernameNumber(profileId: string, username: string): Promise<boolean> {
  const profile = await BotProfileModel.findById(profileId).lean();
  if (!profile?.usernamePattern) return false;
  const regex = patternToRegex(profile.usernamePattern);
  if (!regex) return false;
  const match = regex.exec(username);
  if (!match) return false;
  const parsed = parseInt(match[1], 10);
  if (!Number.isFinite(parsed)) return false;
  const desired = parsed + 1;
  // Only advance — never roll back. Updating with $max would be ideal but
  // mongoose's findOneAndUpdate doesn't expose it cleanly here, so do an
  // explicit guarded update.
  const current = profile.usernameNextNumber ?? 0;
  if (desired <= current) return false;
  await BotProfileModel.updateOne(
    { _id: profileId, $or: [{ usernameNextNumber: { $lt: desired } }, { usernameNextNumber: { $exists: false } }] },
    { $set: { usernameNextNumber: desired, updatedAt: Date.now() } },
  );
  return true;
}

export interface BotProfileInput {
  label: string;
  name?: string;
  description?: string;
  aboutText?: string;
  commands?: IBotCommandSpec[];
  privacy?: BotPrivacyMode;
  joinGroups?: BotJoinGroupsMode;
  inline?: BotInlineMode;
  inlinePlaceholder?: string;
  usernamePattern?: string;
  usernameNextNumber?: number;
}

function clampString(s: string | undefined, max: number): string | undefined {
  if (!s) return undefined;
  return s.length > max ? s.slice(0, max) : s;
}

function sanitizeInput(input: BotProfileInput): Partial<IBotProfile> {
  // usernamePattern must contain exactly one '*'. Anything else is rejected
  // (silently dropped to undefined) so we never persist an invalid pattern.
  let pattern: string | undefined;
  if (typeof input.usernamePattern === 'string') {
    const trimmed = input.usernamePattern.trim();
    const stars = (trimmed.match(/\*/g) || []).length;
    if (trimmed.length > 0 && stars === 1) {
      pattern = trimmed.slice(0, 64);
    }
  }
  let nextNumber: number | undefined;
  if (typeof input.usernameNextNumber === 'number' && Number.isFinite(input.usernameNextNumber)) {
    nextNumber = Math.max(0, Math.floor(input.usernameNextNumber));
  }

  return {
    label: input.label.trim().slice(0, 64),
    name: clampString(input.name?.trim(), 64),
    description: clampString(input.description, 512),
    aboutText: clampString(input.aboutText, 120),
    commands: Array.isArray(input.commands)
      ? input.commands
          .filter((c) => c && typeof c.command === 'string' && typeof c.description === 'string')
          .slice(0, 100)
          .map((c) => ({
            command: c.command.replace(/^\/+/, '').slice(0, 32),
            description: c.description.slice(0, 256),
          }))
      : [],
    privacy: input.privacy ?? 'unset',
    joinGroups: input.joinGroups ?? 'unset',
    inline: input.inline ?? 'unset',
    inlinePlaceholder: clampString(input.inlinePlaceholder, 64),
    usernamePattern: pattern,
    usernameNextNumber: nextNumber,
  };
}

export async function listProfiles(): Promise<BotProfileView[]> {
  const docs = await BotProfileModel.find({}).sort({ createdAt: -1 }).lean();
  return docs.map(toView);
}

export async function getProfile(id: string): Promise<BotProfileView | null> {
  const doc = await BotProfileModel.findById(id).lean();
  return doc ? toView(doc) : null;
}

export async function createProfile(
  input: BotProfileInput,
  createdByTelegramId: number,
): Promise<BotProfileView> {
  const now = Date.now();
  const id = randomUUID();
  const sanitized = sanitizeInput(input);
  const doc: IBotProfile = {
    _id: id,
    label: sanitized.label!,
    name: sanitized.name,
    description: sanitized.description,
    aboutText: sanitized.aboutText,
    commands: sanitized.commands || [],
    privacy: sanitized.privacy!,
    joinGroups: sanitized.joinGroups!,
    inline: sanitized.inline!,
    inlinePlaceholder: sanitized.inlinePlaceholder,
    usernamePattern: sanitized.usernamePattern,
    usernameNextNumber: sanitized.usernameNextNumber,
    createdAt: now,
    updatedAt: now,
    createdByTelegramId,
  };
  await BotProfileModel.create(doc);
  return toView(doc);
}

export async function updateProfile(id: string, input: BotProfileInput): Promise<BotProfileView | null> {
  const sanitized = sanitizeInput(input);
  const res = await BotProfileModel.findByIdAndUpdate(
    id,
    {
      $set: {
        ...sanitized,
        updatedAt: Date.now(),
      },
    },
    { new: true, lean: true },
  );
  return res ? toView(res) : null;
}

export async function deleteProfile(id: string): Promise<boolean> {
  const doc = await BotProfileModel.findByIdAndDelete(id).lean();
  if (!doc) return false;
  if (doc.profilePicturePath && existsSync(doc.profilePicturePath)) {
    await unlink(doc.profilePicturePath).catch(() => {});
  }
  return true;
}

export async function setProfilePicture(id: string, absolutePath: string): Promise<BotProfileView | null> {
  const existing = await BotProfileModel.findById(id).lean();
  if (!existing) return null;
  // Best-effort cleanup of the previous file
  if (existing.profilePicturePath && existing.profilePicturePath !== absolutePath && existsSync(existing.profilePicturePath)) {
    await unlink(existing.profilePicturePath).catch(() => {});
  }
  const updated = await BotProfileModel.findByIdAndUpdate(
    id,
    {
      $set: {
        profilePicturePath: absolutePath,
        profilePictureUploadedAt: Date.now(),
        updatedAt: Date.now(),
      },
    },
    { new: true, lean: true },
  );
  return updated ? toView(updated) : null;
}

export async function clearProfilePicture(id: string): Promise<BotProfileView | null> {
  const existing = await BotProfileModel.findById(id).lean();
  if (!existing) return null;
  if (existing.profilePicturePath && existsSync(existing.profilePicturePath)) {
    await unlink(existing.profilePicturePath).catch(() => {});
  }
  const updated = await BotProfileModel.findByIdAndUpdate(
    id,
    {
      $set: { updatedAt: Date.now() },
      $unset: { profilePicturePath: '', profilePictureUploadedAt: '' },
    },
    { new: true, lean: true },
  );
  return updated ? toView(updated) : null;
}

export async function getProfilePicturePath(id: string): Promise<string | null> {
  const doc = await BotProfileModel.findById(id, { profilePicturePath: 1 }).lean();
  if (!doc?.profilePicturePath || !existsSync(doc.profilePicturePath)) return null;
  return doc.profilePicturePath;
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

export interface ApplyProfileResult {
  ok: boolean;
  via: 'botfather' | 'bot_api';
  applied: Partial<Record<ProfileApplyKey, boolean>>;
  errors: Partial<Record<ProfileApplyKey, string>>;
  message?: string;
}

export type ProfileApplyKey =
  | 'name'
  | 'description'
  | 'aboutText'
  | 'commands'
  | 'privacy'
  | 'joinGroups'
  | 'inline'
  | 'profilePicture';

async function getBotTokenForBot(botId: string): Promise<string | null> {
  const bot = await BotModel.findById(botId, { botTokenEncrypted: 1, installDir: 1 }).lean();
  if (!bot) return null;
  if (bot.botTokenEncrypted) {
    return isEncryptionConfigured() ? decryptFromString(bot.botTokenEncrypted) : bot.botTokenEncrypted;
  }
  if (bot.installDir) {
    const envPath = join(bot.installDir, '.env');
    if (existsSync(envPath)) {
      try {
        const envContent = readFileSync(envPath, 'utf8');
        const match = envContent.match(/^BOT_TOKEN=(.+)$/m);
        if (match) return match[1].trim();
      } catch { /* ignore */ }
    }
  }
  return null;
}

/**
 * Apply a profile using the fastest path that covers each field:
 *   - name / description / aboutText / commands  → Bot API (fast)
 *   - privacy / joinGroups / inline / picture     → @BotFather (Telethon)
 *
 * If the profile only sets Bot-API-supported fields, we skip the Python
 * subprocess entirely (no need to log into BotFather as a user account).
 */
export async function applyViaBotFather(args: {
  profileId: string;
  botId: string;
  botUsername: string;
  telegramAccountId: string;
}): Promise<ApplyProfileResult> {
  const profile = await BotProfileModel.findById(args.profileId).lean();
  if (!profile) {
    return { ok: false, via: 'botfather', applied: {}, errors: {}, message: 'Profile not found' };
  }

  // Step 1: do everything the Bot API can do (with the bot's own token).
  const apiResult = await applyViaBotApiInternal(profile, args.botId, { skipUnsupportedNotes: true });

  // Decide whether we need to invoke Telethon at all.
  const needsBotFather =
    profile.privacy !== 'unset' ||
    profile.joinGroups !== 'unset' ||
    profile.inline !== 'unset' ||
    !!profile.profilePicturePath;

  if (!needsBotFather) {
    return { ...apiResult, via: 'botfather' };
  }

  const acct = await loadDecryptedAccount(args.telegramAccountId);

  const result = await runPyScript('botfather_apply_profile.py', {
    apiId: acct.apiId,
    apiHash: acct.apiHash,
    sessionString: acct.sessionString,
    botUsername: args.botUsername,
    profile: {
      // name / description / about / commands already handled by Bot API above.
      name: null,
      description: null,
      aboutText: null,
      commands: null,
      privacy: profile.privacy === 'unset' ? null : profile.privacy,
      joinGroups: profile.joinGroups === 'unset' ? null : profile.joinGroups,
      inline: profile.inline === 'unset' ? null : profile.inline,
      inlinePlaceholder: profile.inlinePlaceholder,
      profilePicturePath: profile.profilePicturePath || null,
    },
  }, { timeoutMs: 3 * 60_000 });

  if (!result.ok) {
    return {
      ok: false,
      via: 'botfather',
      applied: apiResult.applied,
      errors: { ...apiResult.errors, _botfather: result.message } as any,
      message: result.message,
    };
  }

  return {
    ok: true,
    via: 'botfather',
    applied: { ...apiResult.applied, ...(result.applied || {}) },
    errors: { ...apiResult.errors, ...(result.errors || {}) },
  };
}

/**
 * Apply via the Bot API directly (no Telegram account needed).
 * Cannot set profile picture, privacy/join/inline toggles — those need BotFather.
 */
export async function applyViaBotApi(args: {
  profileId: string;
  botId: string;
}): Promise<ApplyProfileResult> {
  const profile = await BotProfileModel.findById(args.profileId).lean();
  if (!profile) {
    return { ok: false, via: 'bot_api', applied: {}, errors: {}, message: 'Profile not found' };
  }
  return applyViaBotApiInternal(profile, args.botId, { skipUnsupportedNotes: false });
}

/**
 * Bot-API portion of an apply. Used directly by applyViaBotApi and as the
 * fast-path inside applyViaBotFather.
 */
async function applyViaBotApiInternal(
  profile: IBotProfile,
  botId: string,
  options: { skipUnsupportedNotes: boolean },
): Promise<ApplyProfileResult> {
  const token = await getBotTokenForBot(botId);
  if (!token) {
    return { ok: false, via: 'bot_api', applied: {}, errors: {}, message: 'Bot token not found' };
  }

  const applied: ApplyProfileResult['applied'] = {};
  const errors: ApplyProfileResult['errors'] = {};

  const callBotApi = async (method: string, body: Record<string, any>): Promise<{ ok: boolean; description?: string }> => {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        // 15s per call — Telegram's API is normally <500ms, anything beyond
        // that is a network problem we should surface fast.
        signal: AbortSignal.timeout(15_000),
      });
      const json: any = await res.json();
      if (!json.ok) return { ok: false, description: json.description || `${method} failed` };
      return { ok: true };
    } catch (err: any) {
      return { ok: false, description: err.message || `${method} failed` };
    }
  };

  if (profile.name) {
    const r = await callBotApi('setMyName', { name: profile.name });
    applied.name = r.ok;
    if (!r.ok) errors.name = r.description!;
  }
  if (profile.description) {
    const r = await callBotApi('setMyDescription', { description: profile.description });
    applied.description = r.ok;
    if (!r.ok) errors.description = r.description!;
  }
  if (profile.aboutText) {
    const r = await callBotApi('setMyShortDescription', { short_description: profile.aboutText });
    applied.aboutText = r.ok;
    if (!r.ok) errors.aboutText = r.description!;
  }
  if (profile.commands && profile.commands.length > 0) {
    const r = await callBotApi('setMyCommands', {
      commands: profile.commands.map((c) => ({ command: c.command, description: c.description })),
    });
    applied.commands = r.ok;
    if (!r.ok) errors.commands = r.description!;
  }

  // Mark unsupported features so the UI can warn the operator (skipped when
  // a BotFather pass is going to handle them right after).
  //
  // Note: each of these *can* be set via @BotFather using a saved Telegram
  // user-account session — the limitation is the Bot API, not BotFather.
  // Pick a Telegram account in the Apply modal to route through BotFather.
  if (!options.skipUnsupportedNotes) {
    const hint = 'Pick a Telegram account in the Apply dialog to route through @BotFather, which can set this.';
    if (profile.privacy !== 'unset') errors.privacy = `Bot API has no privacy-mode setter. ${hint}`;
    if (profile.joinGroups !== 'unset') errors.joinGroups = `Bot API has no join-groups setter. ${hint}`;
    if (profile.inline !== 'unset') errors.inline = `Bot API has no inline-mode setter. ${hint}`;
    if (profile.profilePicturePath) errors.profilePicture = `Bot API has no profile-photo setter. ${hint}`;
  }

  return { ok: true, via: 'bot_api', applied, errors };
}

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

export function buildProfilePicturePath(profileId: string, ext: string): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').slice(0, 5).toLowerCase() || 'jpg';
  return path.join(config.botProfilePicturesDir, `${profileId}.${safeExt}`);
}
