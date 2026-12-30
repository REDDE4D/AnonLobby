// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * BotFather automation — uses a saved Telethon user account to talk to
 * @BotFather and (a) create new bots, (b) revoke + regenerate tokens for
 * existing bots, (c) list bots an account owns.
 */

import { randomUUID } from 'crypto';
import {
  BotCreationRequestModel,
  type IBotCommandSpec,
} from '../db/models.js';
import { encryptToString } from './encryptionService.js';
import { runPyScript, type PyResult } from './pythonBridge.js';
import {
  bumpBotsCreated,
  loadDecryptedAccount,
  markAccountStatus,
} from './telegramAccountService.js';

export interface BotFatherCreateArgs {
  telegramAccountId: string;
  botName: string;
  botUsername: string;
  commands?: IBotCommandSpec[];
  provisioningJobId?: string;
  createdByTelegramId: number;
  lobbyConfig?: any;
}

export interface BotFatherCreateOk {
  ok: true;
  token: string;
  botUsername: string;
  commandsSet: boolean;
  commandsError?: string;
  requestId: string;
}

export type BotFatherCreateResult =
  | BotFatherCreateOk
  | (Extract<PyResult, { ok: false }> & { requestId: string });

export async function createBotViaBotFather(
  args: BotFatherCreateArgs,
): Promise<BotFatherCreateResult> {
  const acct = await loadDecryptedAccount(args.telegramAccountId);
  const requestId = randomUUID();

  await BotCreationRequestModel.create({
    _id: requestId,
    provisioningJobId: args.provisioningJobId,
    telegramAccountId: args.telegramAccountId,
    requestedBotName: args.botName,
    requestedBotUsername: args.botUsername,
    commands: args.commands || [],
    lobbyConfig: args.lobbyConfig,
    outcome: 'pending',
    createdByTelegramId: args.createdByTelegramId,
    createdAt: Date.now(),
  });

  const result = await runPyScript('botfather_create.py', {
    apiId: acct.apiId,
    apiHash: acct.apiHash,
    sessionString: acct.sessionString,
    botName: args.botName,
    botUsername: args.botUsername,
    commands: args.commands || [],
  }, { timeoutMs: 90_000 });

  if (!result.ok) {
    await BotCreationRequestModel.updateOne(
      { _id: requestId },
      { $set: { outcome: 'failed', errorMessage: result.message } },
    );
    if (result.error === 'logged_out' || result.error === 'frozen') {
      await markAccountStatus(
        args.telegramAccountId,
        result.error === 'frozen' ? 'frozen' : 'logged_out',
        result.message,
      );
    }
    return { ...result, requestId };
  }

  await bumpBotsCreated(args.telegramAccountId);
  await BotCreationRequestModel.updateOne(
    { _id: requestId },
    {
      $set: {
        outcome: 'succeeded',
        resultingBotToken: encryptToString(result.token),
      },
    },
  );

  return {
    ok: true,
    token: result.token,
    botUsername: result.botUsername,
    commandsSet: !!result.commandsSet,
    commandsError: result.commandsError,
    requestId,
  };
}

export interface BotFatherRevokeArgs {
  telegramAccountId: string;
  botUsername: string;
}

export type BotFatherRevokeResult =
  | { ok: true; token: string; botUsername: string }
  | Extract<PyResult, { ok: false }>;

export async function revokeBotToken(
  args: BotFatherRevokeArgs,
): Promise<BotFatherRevokeResult> {
  const acct = await loadDecryptedAccount(args.telegramAccountId);

  const result = await runPyScript('botfather_revoke.py', {
    apiId: acct.apiId,
    apiHash: acct.apiHash,
    sessionString: acct.sessionString,
    botUsername: args.botUsername,
  }, { timeoutMs: 60_000 });

  if (!result.ok) {
    if (result.error === 'logged_out' || result.error === 'frozen') {
      await markAccountStatus(
        args.telegramAccountId,
        result.error === 'frozen' ? 'frozen' : 'logged_out',
        result.message,
      );
    }
    return result;
  }

  return { ok: true, token: result.token, botUsername: result.botUsername };
}

export interface OwnedBot {
  username: string;
  name: string;
}

export type ListOwnedBotsResult =
  | { ok: true; bots: OwnedBot[] }
  | Extract<PyResult, { ok: false }>;

export async function listOwnedBots(telegramAccountId: string): Promise<ListOwnedBotsResult> {
  const acct = await loadDecryptedAccount(telegramAccountId);
  const result = await runPyScript('list_owned_bots.py', {
    apiId: acct.apiId,
    apiHash: acct.apiHash,
    sessionString: acct.sessionString,
  }, { timeoutMs: 30_000 });

  if (!result.ok) return result;
  return { ok: true, bots: result.bots || [] };
}
