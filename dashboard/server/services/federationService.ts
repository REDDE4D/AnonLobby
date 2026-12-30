// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Federation Service
 * Manages lobby federation groups — linking multiple bots as separate lobbies
 * with shared administration.
 */

import { v4 as uuidv4 } from 'uuid';
import {
  FederationGroupModel,
  FederationUserAssignmentModel,
  PendingBanSyncModel,
  BotModel,
  type IFederationGroup,
  type IFederationSettings,
  type IFederationUserAssignment,
} from '../db/models.js';
import { logAuditEvent } from './auditLogService.js';
import { getDecryptedApiKey } from './botRegistry.js';

// ============================================================================
// Federation Group CRUD
// ============================================================================

export async function createFederationGroup(
  name: string,
  botIds: string[],
  settings: Partial<IFederationSettings>,
  adminGroupChatId?: string,
  userTelegramId?: number,
): Promise<IFederationGroup> {
  // Validate all bot IDs exist
  const existingBots = await BotModel.find({ _id: { $in: botIds } }).select('_id').lean();
  const existingBotIds = new Set(existingBots.map(b => b._id));
  const missing = botIds.filter(id => !existingBotIds.has(id));
  if (missing.length > 0) {
    throw new Error(`Bots not found: ${missing.join(', ')}`);
  }

  // Check none are already in another federation
  await ensureBotsNotFederated(botIds);

  const now = Math.floor(Date.now() / 1000);
  const group = await FederationGroupModel.create({
    _id: uuidv4(),
    name,
    botIds,
    adminGroupChatId,
    settings: {
      autoSyncBans: settings.autoSyncBans ?? true,
      globalAliases: settings.globalAliases ?? true,
      autoBalance: settings.autoBalance ?? true,
      sharedAdminGroup: settings.sharedAdminGroup ?? false,
    },
    createdAt: now,
    updatedAt: now,
  });

  await logAuditEvent({
    event: 'federation.group.created',
    data: { name, botIds, settings: group.settings },
    userTelegramId,
    resourceType: 'federation_group',
    resourceId: group._id,
  });

  return group.toObject();
}

export async function getFederationGroup(id: string): Promise<IFederationGroup | null> {
  const group = await FederationGroupModel.findById(id).lean();
  return group;
}

export async function getAllFederationGroups(): Promise<IFederationGroup[]> {
  return FederationGroupModel.find().sort({ createdAt: -1 }).lean();
}

export async function updateFederationGroup(
  id: string,
  updates: Partial<Pick<IFederationGroup, 'name' | 'adminGroupChatId' | 'settings'>>,
  userTelegramId?: number,
): Promise<IFederationGroup | null> {
  const group = await FederationGroupModel.findById(id);
  if (!group) return null;

  if (updates.name !== undefined) group.name = updates.name;
  if (updates.adminGroupChatId !== undefined) group.adminGroupChatId = updates.adminGroupChatId;
  if (updates.settings) {
    group.settings = { ...group.settings, ...updates.settings } as any;
  }
  group.updatedAt = Math.floor(Date.now() / 1000);

  await group.save();

  await logAuditEvent({
    event: 'federation.group.updated',
    data: updates,
    userTelegramId,
    resourceType: 'federation_group',
    resourceId: id,
  });

  return group.toObject();
}

export async function deleteFederationGroup(
  id: string,
  userTelegramId?: number,
): Promise<boolean> {
  const group = await FederationGroupModel.findByIdAndDelete(id);
  if (!group) return false;

  // Clean up pending ban syncs for this federation
  await PendingBanSyncModel.deleteMany({ federationId: id });

  // Note: user assignments are intentionally NOT deleted (users stay in their bots)

  await logAuditEvent({
    event: 'federation.group.deleted',
    data: { name: group.name, botIds: group.botIds },
    userTelegramId,
    resourceType: 'federation_group',
    resourceId: id,
    severity: 'warning',
  });

  return true;
}

// ============================================================================
// Bot membership
// ============================================================================

export async function addBotToFederation(
  federationId: string,
  botId: string,
  userTelegramId?: number,
): Promise<IFederationGroup | null> {
  // Validate bot exists
  const bot = await BotModel.findById(botId);
  if (!bot) throw new Error(`Bot not found: ${botId}`);

  // Check bot isn't already in a federation
  await ensureBotsNotFederated([botId]);

  const group = await FederationGroupModel.findByIdAndUpdate(
    federationId,
    {
      $addToSet: { botIds: botId },
      $set: { updatedAt: Math.floor(Date.now() / 1000) },
    },
    { new: true },
  );

  if (!group) return null;

  await logAuditEvent({
    event: 'federation.bot.added',
    data: { botId, botName: bot.name, federationName: group.name },
    userTelegramId,
    resourceType: 'federation_group',
    resourceId: federationId,
  });

  return group.toObject();
}

export async function removeBotFromFederation(
  federationId: string,
  botId: string,
  userTelegramId?: number,
): Promise<IFederationGroup | null> {
  const group = await FederationGroupModel.findByIdAndUpdate(
    federationId,
    {
      $pull: { botIds: botId },
      $set: { updatedAt: Math.floor(Date.now() / 1000) },
    },
    { new: true },
  );

  if (!group) return null;

  // Clean up pending ban syncs for this bot
  await PendingBanSyncModel.deleteMany({ federationId, targetBotId: botId });

  await logAuditEvent({
    event: 'federation.bot.removed',
    data: { botId, federationName: group.name },
    userTelegramId,
    resourceType: 'federation_group',
    resourceId: federationId,
    severity: 'warning',
  });

  return group.toObject();
}

// ============================================================================
// Lookup helpers
// ============================================================================

export async function getFederationForBot(botId: string): Promise<IFederationGroup | null> {
  return FederationGroupModel.findOne({ botIds: botId }).lean();
}

export async function getPeerBotIds(federationId: string, excludeBotId: string): Promise<string[]> {
  const group = await FederationGroupModel.findById(federationId).select('botIds').lean();
  if (!group) return [];
  return group.botIds.filter(id => id !== excludeBotId);
}

// ============================================================================
// User assignment
// ============================================================================

export async function getUserAssignment(
  telegramId: number,
  federationId: string,
): Promise<IFederationUserAssignment | null> {
  return FederationUserAssignmentModel.findOne({ telegramId, federationId }).lean();
}

export async function createUserAssignment(
  telegramId: number,
  federationId: string,
  assignedBotId: string,
): Promise<IFederationUserAssignment> {
  const assignment = await FederationUserAssignmentModel.create({
    telegramId,
    federationId,
    assignedBotId,
    assignedAt: Math.floor(Date.now() / 1000),
  });
  return assignment.toObject();
}

export async function updateUserAssignment(
  telegramId: number,
  federationId: string,
  targetBotId: string,
  sourceBotId: string,
): Promise<IFederationUserAssignment | null> {
  const assignment = await FederationUserAssignmentModel.findOneAndUpdate(
    { telegramId, federationId },
    {
      $set: {
        assignedBotId: targetBotId,
        transferredFrom: sourceBotId,
        transferredAt: Math.floor(Date.now() / 1000),
      },
    },
    { new: true },
  );
  return assignment?.toObject() ?? null;
}

export async function getUserCountPerBot(
  federationId: string,
): Promise<Record<string, number>> {
  const result = await FederationUserAssignmentModel.aggregate([
    { $match: { federationId } },
    { $group: { _id: '$assignedBotId', count: { $sum: 1 } } },
  ]);
  const counts: Record<string, number> = {};
  for (const row of result) {
    counts[row._id] = row.count;
  }
  return counts;
}

/**
 * Fetch live active user counts and max lobby size from each bot's API.
 * Returns null for unreachable bots so callers can distinguish "zero users"
 * from "bot is down" (and avoid routing users to dead instances).
 */
export async function fetchLiveUserCountsWithCapacity(
  botIds: string[],
): Promise<Record<string, { count: number; maxLobbySize: number } | null>> {
  const results: Record<string, { count: number; maxLobbySize: number } | null> = {};

  await Promise.all(
    botIds.map(async (botId) => {
      try {
        const apiKey = await getDecryptedApiKey(botId);
        const bot = await BotModel.findById(botId).select('apiUrl').lean();
        if (!apiKey || !bot?.apiUrl) { results[botId] = null; return; }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const response = await fetch(`${bot.apiUrl}/api/federation/user-count`, {
            headers: { 'X-Dashboard-API-Key': apiKey },
            signal: controller.signal,
          });
          if (response.ok) {
            const data = await response.json() as any;
            results[botId] = {
              count: data?.count ?? 0,
              maxLobbySize: data?.maxLobbySize ?? 0,
            };
          } else {
            results[botId] = null;
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch {
        results[botId] = null;
      }
    }),
  );

  return results;
}

export async function getLeastLoadedBotId(
  federationId: string,
  botIds: string[],
): Promise<string> {
  // Fetch live active user counts from each bot's API for accurate balancing.
  // The MongoDB assignment count includes banned/archived/unapproved users and
  // doesn't reflect actual lobby load.
  const liveData = await fetchLiveUserCountsWithCapacity(botIds);
  const hasLiveData = botIds.some(id => liveData[id] !== null);

  if (hasLiveData) {
    let minCount = Infinity;
    let leastLoadedBotId = botIds[0];
    for (const botId of botIds) {
      const data = liveData[botId];
      if (data === null) continue; // Skip unreachable bots
      if (data.count < minCount) {
        minCount = data.count;
        leastLoadedBotId = botId;
      }
    }
    return leastLoadedBotId;
  }

  // Fallback to MongoDB assignment counts if all bots are unreachable
  const counts = await getUserCountPerBot(federationId);
  let minCount = Infinity;
  let leastLoadedBotId = botIds[0];
  for (const botId of botIds) {
    const count = counts[botId] || 0;
    if (count < minCount) {
      minCount = count;
      leastLoadedBotId = botId;
    }
  }
  return leastLoadedBotId;
}

/**
 * Find a bot in the federation that has capacity for new users.
 * Returns the least-loaded bot with available capacity, or null if all are full.
 * Also reassigns the user's federation assignment to the found bot.
 */
export async function findAvailableBotWithCapacity(
  telegramId: number,
  federationId: string,
  excludeBotId: string,
): Promise<{ botId: string; botUsername?: string } | null> {
  const group = await FederationGroupModel.findById(federationId).lean();
  if (!group) return null;

  const candidateBotIds = group.botIds.filter(id => id !== excludeBotId);
  if (candidateBotIds.length === 0) return null;

  const liveData = await fetchLiveUserCountsWithCapacity(candidateBotIds);

  // Find bots with available capacity, sorted by least loaded
  const available: Array<{ botId: string; count: number }> = [];
  for (const botId of candidateBotIds) {
    const data = liveData[botId];
    if (data === null) continue; // Skip unreachable
    // maxLobbySize of 0 means unlimited capacity
    if (data.maxLobbySize === 0 || data.count < data.maxLobbySize) {
      available.push({ botId, count: data.count });
    }
  }

  if (available.length === 0) return null;

  // Pick the least loaded bot
  available.sort((a, b) => a.count - b.count);
  const targetBotId = available[0].botId;

  // Reassign the user to the target bot
  const existing = await getUserAssignment(telegramId, federationId);
  if (existing) {
    await updateUserAssignment(telegramId, federationId, targetBotId, excludeBotId);
  } else {
    await createUserAssignment(telegramId, federationId, targetBotId);
  }

  const bot = await BotModel.findById(targetBotId).select('telegramBotUsername').lean();
  return { botId: targetBotId, botUsername: bot?.telegramBotUsername };
}

// ============================================================================
// Internal helpers
// ============================================================================

async function ensureBotsNotFederated(botIds: string[]): Promise<void> {
  const existing = await FederationGroupModel.findOne({
    botIds: { $in: botIds },
  }).lean();

  if (existing) {
    const overlap = botIds.filter(id => existing.botIds.includes(id));
    throw new Error(
      `Bot(s) ${overlap.join(', ')} already in federation "${existing.name}"`,
    );
  }
}
